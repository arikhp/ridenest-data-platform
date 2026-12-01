"""RideNest API ingestion (Azure Functions, Python v2 model).

  ingest_timer   every 10 min (disabled in dev via AzureWebJobs.ingest_timer.Disabled)
  GET /api/backfill?from=<iso>&to=<iso>&sources=a,b   function key; re-pulls a range (max 7 days)
  nightly_dispatch / health_dispatch   on-time GitHub workflow triggers (enabled only in prod; ridenest_ingest/scheduler.py)

Identity: the app's system-assigned managed identity (lake: Blob Data Contributor; state account: Blob Data Owner).
"""

from __future__ import annotations

import json
import logging
import os

import azure.functions as func
from azure.core.exceptions import ResourceNotFoundError
from azure.identity import DefaultAzureCredential
from azure.storage.blob import BlobServiceClient, ContentSettings
from ridenest_ingest import core, scheduler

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
    summary = core.run_scheduled(_context())
    logging.info("ingest summary %s", json.dumps(summary))
    for source, s in summary.items():
        if s["behind_windows"]:
            logging.warning("%s is %d windows behind; catching up over the next runs", source, s["behind_windows"])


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
        summary = core.run_backfill(_context(), core.parse_ts(params["from"]), core.parse_ts(params["to"]), sources)
    except (ValueError, KeyError) as exc:
        return func.HttpResponse(json.dumps({"error": str(exc)}), status_code=400, mimetype="application/json")
    logging.info("backfill %s %s -> %s", params, sources, json.dumps(summary))
    return func.HttpResponse(json.dumps(summary), mimetype="application/json")


# ---- On-time GitHub workflow triggers (prod only: AzureWebJobs.<name>.Disabled in the other envs) ----
def _dispatch(workflow: str, inputs: dict[str, str]) -> None:
    token = os.environ.get("GITHUB_DISPATCH_TOKEN")
    if not scheduler.token_usable(token):
        logging.warning("GITHUB_DISPATCH_TOKEN not set or Key Vault secret missing; %s not dispatched", workflow)
        return
    scheduler.dispatch(os.environ["GITHUB_REPO"], workflow, inputs, token)
    logging.info("dispatched %s %s", workflow, json.dumps(inputs))


@app.timer_trigger(schedule="0 30 2 * * *", arg_name="timer", run_on_startup=False, use_monitor=True)
def nightly_dispatch(timer: func.TimerRequest) -> None:
    """02:30 UTC: the nightly batch for yesterday, preprod and prod together (identical data)."""
    _dispatch("daily.yml", {"env": "preprod+prod"})


@app.timer_trigger(schedule="0 17 * * * *", arg_name="timer", run_on_startup=False, use_monitor=True)
def health_dispatch(timer: func.TimerRequest) -> None:
    """Hourly: Snowpipe status + BRONZE freshness of the 10-minute API ingestion (prod)."""
    _dispatch("streaming-health.yml", {"env": "prod"})
