"""RideNest API ingestion (Azure Functions, Python v2 model).

  ingest_timer   every 10 min (disabled in dev via AzureWebJobs.ingest_timer.Disabled)
  GET /api/backfill?from=<iso>&to=<iso>&sources=a,b   function key; re-pulls a range (max 7 days)
  the same timer writes the app clickstream every closed 30-minute window (ridenest_ingest/app_events.py)
  (prod) the same timer also dispatches the nightly / hourly GitHub workflows on time (ridenest_ingest/scheduler.py)

Identity: the app's system-assigned managed identity (lake: Blob Data Contributor; state account: Blob Data Owner).
"""

from __future__ import annotations

import json
import logging
import os
from datetime import datetime, timedelta, timezone

import azure.functions as func
from azure.core.exceptions import ResourceNotFoundError
from azure.identity import DefaultAzureCredential
from azure.storage.blob import BlobServiceClient, ContentSettings
from ridenest_ingest import app_events, core, scheduler

app = func.FunctionApp(http_auth_level=func.AuthLevel.FUNCTION)
_credential = DefaultAzureCredential()


class BlobStore:
    def __init__(self, account_url: str, container: str, content_type: str):
        self.container = BlobServiceClient(account_url, credential=_credential).get_container_client(container)
        self.content_type = content_type

    def put(self, path: str, data: bytes) -> None:
        self.container.upload_blob(
            path, data, overwrite=True, content_settings=ContentSettings(content_type=self.content_type)
        )

    def get(self, path: str) -> bytes | None:
        try:
            return self.container.download_blob(path).readall()
        except ResourceNotFoundError:
            return None


def _context() -> core.Context:
    return core.Context(
        transport=core.urllib_transport,
        lake=BlobStore(os.environ["LAKE_BLOB_URL"], "bronze", "application/x-ndjson"),
        state=BlobStore(os.environ["STATE_BLOB_URL"], "ingest-state", "application/json"),
        mock_api_base_url=os.environ["MOCK_API_BASE_URL"],
        mock_api_key=os.environ["MOCK_API_KEY"],
    )


@app.timer_trigger(schedule="0 */10 * * * *", arg_name="timer", run_on_startup=False, use_monitor=True)
def ingest_timer(timer: func.TimerRequest) -> None:
    ctx = _context()
    if os.environ.get("WORKFLOW_SCHEDULER_ENABLED") == "true":
        try:
            _dispatch_due(ctx)
        except Exception:  # a GitHub hiccup must never stop the ingestion
            logging.exception("workflow dispatch failed; retried on the next tick")
    summary = core.run_scheduled(ctx)
    logging.info("ingest summary %s", json.dumps(summary))
    for source, s in summary.items():
        if s["behind_windows"]:
            logging.warning("%s is %d windows behind; catching up over the next runs", source, s["behind_windows"])
    try:  # app clickstream: every closed 30-minute window (after the 10-minute API pulls, never instead of them)
        ae = app_events.run_scheduled(ctx, datetime.now(timezone.utc))
        logging.info("app_events summary %s", json.dumps(ae))
        if ae["waiting_for_plans"]:
            logging.warning(
                "app_events waiting for trip plans %s (published by the nightly daily.yml run)", ae["waiting_for_plans"]
            )
    except Exception:
        logging.exception("app_events failed; retried on the next tick")


@app.route(route="backfill", methods=["GET", "POST"])
def backfill(req: func.HttpRequest) -> func.HttpResponse:
    """GET /api/backfill?from=<iso>&to=<iso>&sources=a,b   (POST with the same fields as JSON also works)."""
    try:
        if req.method == "GET":
            params = {"from": req.params["from"], "to": req.params["to"]}
            sources = tuple(s for s in req.params.get("sources", "").split(",") if s) or core.SOURCES
        else:
            params = req.get_json()
            sources = tuple(params.get("sources") or core.SOURCES)
        ctx, start, end = _context(), core.parse_ts(params["from"]), core.parse_ts(params["to"])
        summary = (
            core.run_backfill(ctx, start, end, tuple(s for s in sources if s != "app_events"))
            if set(sources) - {"app_events"}
            else {}
        )
        if "app_events" in sources:  # 30-minute windows, max 2 days per call (about 10M events)
            if end - start > timedelta(days=2):
                raise ValueError("app_events backfill is limited to 2 days per call")
            summary["app_events"] = app_events.run_backfill(
                ctx, start, min(end, app_events.floor_window(datetime.now(timezone.utc)))
            )
    except (ValueError, KeyError) as exc:
        return func.HttpResponse(json.dumps({"error": str(exc)}), status_code=400, mimetype="application/json")
    logging.info("backfill %s %s -> %s", params, sources, json.dumps(summary))
    return func.HttpResponse(json.dumps(summary), mimetype="application/json")


# ---- On-time GitHub workflow triggers (prod only: WORKFLOW_SCHEDULER_ENABLED) ----
def _dispatch_due(ctx: core.Context) -> None:
    token = os.environ.get("GITHUB_DISPATCH_TOKEN")
    if not scheduler.token_usable(token):
        logging.warning("GITHUB_DISPATCH_TOKEN not set or Key Vault secret missing; nothing dispatched")
        return
    raw = ctx.state.get("scheduler.json")
    sent = json.loads(raw) if raw else {}
    for key, workflow, inputs, period in scheduler.due_dispatches(datetime.now(timezone.utc), sent):
        scheduler.dispatch(os.environ["GITHUB_REPO"], workflow, inputs, token)
        sent[key] = period
        ctx.state.put("scheduler.json", json.dumps(sent).encode())  # after each send: never twice for one period
        logging.info("dispatched %s %s for %s", workflow, json.dumps(inputs), period)
