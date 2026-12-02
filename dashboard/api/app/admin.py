"""Admin screen: every Snowflake pipe, table, dynamic table and view of this env, when it last refreshed, and whether
that is acceptable.

Pure functions only (the endpoint in main.py runs the metadata queries); the BI role sees this metadata through
metadata-only grants (MONITOR on pipes / dynamic tables, REFERENCES on BRONZE/SILVER tables), never the rows.

Rules ("acceptable age"):
  stream   PIPE_API_* / RAW_API_*            every 10 min (ingest Function)       late after 30 min
  app      PIPE_APP_EVENTS / RAW_APP_EVENTS  every 30 min (app clickstream)       late after 75 min
  dynamic  dynamic tables                    their own target lag                 late after 2 x target lag
  batch    other tables (BRONZE RAW_*, dbt)  nightly 02:30 UTC (daily.yml)        late after 26 h
  view     views                             live: as fresh as what they read     worst of their sources
An object whose schedule does not run in this env (dev has no ingest timer and no nightly run) is "on_demand";
a view whose sources can't be traced (e.g. one over INFORMATION_SCHEMA) is "untracked".
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from .purposes import purpose

DAILY_MAX_MIN = 26 * 60
LAYERS = ("INGESTION", "BRONZE", "SILVER", "GOLD")
# Schedules that run in each env; dynamic tables are scheduled by Snowflake itself everywhere.
SCHEDULED: dict[str, set[str]] = {
    "dev": {"dynamic"},
    "local": {"dynamic"},
}
ALL_SCHEDULES = {"stream", "app", "dynamic", "batch"}

ABOUT = {
    "pipe": "Snowpipe: loads each new file from the Azure lake into BRONZE as soon as it lands.",
    "stream": "Raw rows loaded by its Snowpipe from the API ingestion every 10 minutes.",
    "app": "Raw app events loaded by its Snowpipe every 30 minutes.",
    "batch": "Rebuilt or reloaded by the nightly batch run.",
    "dynamic": "Snowflake refreshes it by itself to stay within its target lag.",
    "view": "Always live: it is exactly as fresh as the tables it reads.",
}


# Snowsight object pages: https://app.snowflake.com/<org>/<account>/#/data/databases/<DB>/schemas/<SCHEMA>/<type>/<NAME>
SNOWSIGHT_TYPE = {"pipe": "pipe", "table": "table", "dynamic_table": "dynamic-table", "view": "view"}


def snowsight_url(account: str, database: str, schema: str, name: str, kind: str) -> str | None:
    """account = "<ORG>-<ACCOUNT>" (settings.snowflake_account)."""
    org, _, acct = account.partition("-")
    if not (org and acct and database):
        return None
    return (
        f"https://app.snowflake.com/{org.lower()}/{acct.lower()}/#/data/databases/{database}"
        f"/schemas/{schema}/{SNOWSIGHT_TYPE[kind]}/{name}"
    )


@dataclass(frozen=True)
class Rule:
    schedule: str  # stream | app | dynamic | batch
    expected: str
    max_age_min: int
    cadence_min: int  # how often it is expected to refresh (drives the "next refresh" countdown on the screen)


def _ts(v: Any) -> datetime | None:
    if v in (None, ""):
        return None
    if isinstance(v, datetime):
        return v
    return datetime.fromisoformat(str(v).replace("Z", "+00:00"))


def rule_for(kind: str, name: str, target_lag_sec: int | None = None) -> Rule:
    if kind == "dynamic_table":
        lag = max(1, round((target_lag_sec or 1800) / 60))
        return Rule("dynamic", f"every {lag} min", 2 * lag, lag)
    if "APP_EVENTS" in name and (kind == "pipe" or name.startswith("RAW_")):
        return Rule("app", "every 30 min", 75, 30)
    if kind == "pipe" or name.startswith("RAW_API_"):
        return Rule("stream", "every 10 min", 30, 10)
    return Rule("batch", "nightly 02:30 UTC", DAILY_MAX_MIN, 24 * 60)


def _age(now: datetime, at: datetime | None) -> int | None:
    return None if at is None else max(0, int((now - at).total_seconds() // 60))


def _fmt_age(minutes: int) -> str:
    if minutes < 90:
        return f"{minutes} min"
    if minutes < 48 * 60:
        return f"{minutes / 60:.1f} h".replace(".0 h", " h")
    return f"{minutes // 1440} days"


def judge(env: str, rule: Rule, refreshed_at: datetime | None, now: datetime, failure: str | None = None) -> dict:
    age = _age(now, refreshed_at)
    if failure:
        return {"status": "late", "note": failure, "age_minutes": age}
    if rule.schedule not in SCHEDULED.get(env, ALL_SCHEDULES):
        return {
            "status": "on_demand",
            "note": f"Not scheduled in {env}: it only refreshes when we load it by hand.",
            "age_minutes": age,
        }
    if age is None:
        return {"status": "late", "note": "Never refreshed.", "age_minutes": None}
    if age <= rule.max_age_min:
        return {
            "status": "ok",
            "note": f"Refreshed {_fmt_age(age)} ago, within the {_fmt_age(rule.max_age_min)} limit.",
            "age_minutes": age,
        }
    return {
        "status": "late",
        "note": f"Last refresh {_fmt_age(age)} ago; should be within {_fmt_age(rule.max_age_min)}.",
        "age_minutes": age,
    }


def _pipe_failure(st: dict) -> str | None:
    state = st.get("executionState")
    if state and state != "RUNNING":
        return f"The pipe is {state.lower().replace('_', ' ')}, so new files are not loading."
    if (st.get("pendingFileCount") or 0) > 50:
        return f"{st['pendingFileCount']} files are waiting to load."
    return None


def _dt_failure(dt: dict) -> str | None:
    state = (dt.get("scheduling_state") or "").upper()
    if state and state != "ACTIVE":
        return f"Refreshes are {state.lower()}."
    last = (dt.get("last_completed_refresh_state") or "").upper()
    if last and last not in ("SUCCEEDED", "SKIPPED"):
        return "The last refresh failed."
    return None


def build(
    env: str,
    now: datetime,
    tables: list[dict],
    pipes: list[dict],
    dynamic: list[dict],
    view_refs: dict[tuple[str, str], list[tuple[str, str]]],
) -> dict:
    objects: dict[tuple[str, str], dict] = {}

    for p in pipes:
        st = p.get("status") or {}
        if isinstance(st, str):
            st = json.loads(st) if st else {}
        name, schema = p["pipe_name"], p["pipe_schema"]
        rule = rule_for("pipe", name)
        at = _ts(st.get("lastIngestedTimestamp"))
        objects[(schema, name)] = {
            "layer": "INGESTION",
            "schema": schema,
            "name": name,
            "kind": "pipe",
            "about": ABOUT["pipe"],
            "refreshed_at": at.isoformat() if at else None,
            "expected": rule.expected,
            "max_age_minutes": rule.max_age_min,
            "schedule": rule.schedule,
            "cadence_minutes": rule.cadence_min,
            **judge(env, rule, at, now, _pipe_failure(st)),
        }

    dts = {(d["schema_name"], d["name"]): d for d in dynamic}
    for t in tables:
        schema, name = t["table_schema"], t["table_name"]
        if t.get("table_type") == "VIEW":
            continue
        is_dt = (schema, name) in dts or str(t.get("is_dynamic", "")).upper() == "YES"
        d = dts.get((schema, name), {})
        kind = "dynamic_table" if is_dt else "table"
        rule = rule_for(kind, name, d.get("target_lag_sec"))
        at = _ts(d.get("latest_data_timestamp")) if is_dt else _ts(t.get("last_altered"))
        if is_dt and at is None:
            at = _ts(t.get("last_altered"))
        objects[(schema, name)] = {
            "layer": schema,
            "schema": schema,
            "name": name,
            "kind": kind,
            "about": ABOUT["dynamic" if is_dt else rule.schedule],
            "refreshed_at": at.isoformat() if at else None,
            "expected": rule.expected,
            "max_age_minutes": rule.max_age_min,
            "schedule": rule.schedule,
            "cadence_minutes": rule.cadence_min,
            "rows": t.get("row_count"),
            **judge(env, rule, at, now, _dt_failure(d) if is_dt else None),
        }

    views = [(t["table_schema"], t["table_name"]) for t in tables if t.get("table_type") == "VIEW"]
    resolving: set[tuple[str, str]] = set()

    def resolve(key: tuple[str, str]) -> dict | None:
        if key in objects:
            return objects[key]
        if key not in view_refs or key in resolving:
            return None
        resolving.add(key)
        srcs = [o for o in (resolve(r) for r in view_refs[key]) if o]
        resolving.discard(key)
        schema, name = key
        times = [_ts(s["refreshed_at"]) for s in srcs]
        statuses = {s["status"] for s in srcs}
        status = (
            "untracked"
            if not srcs
            else "late"
            if "late" in statuses
            else "on_demand"
            if "on_demand" in statuses
            else "ok"
        )
        oldest = min((t for t in times if t), default=None)
        worst = next((s for s in srcs if s["status"] == "late"), None)
        if not srcs:
            note = "The tables it reads can't be seen from the dashboard, so there is nothing to time."
        elif worst:
            note = f"Reads {worst['name']}, which is late."
        elif status == "on_demand":
            note = f"Reads data that is not scheduled in {env}."
        else:
            note = (
                "The table it reads is on time." if len(srcs) == 1 else f"All {len(srcs)} tables it reads are on time."
            )
        objects[key] = {
            "layer": schema,
            "schema": schema,
            "name": name,
            "kind": "view",
            "about": ABOUT["view"],
            "refreshed_at": oldest.isoformat() if oldest else None,
            "expected": "live",
            "max_age_minutes": None,
            "schedule": "view",
            "cadence_minutes": None,
            "status": status,
            "note": note,
            "age_minutes": _age(now, oldest),
            "sources": [s["name"] for s in srcs],
        }
        return objects[key]

    for v in views:
        resolve(v)

    comments = {(t["table_schema"], t["table_name"]): t.get("comment") for t in tables}
    comments |= {(p["pipe_schema"], p["pipe_name"]): p.get("comment") for p in pipes}
    for o in objects.values():
        o["purpose"] = purpose(o["name"], o["kind"], comments.get((o["schema"], o["name"])))

    order = {layer: i for i, layer in enumerate(LAYERS)}
    rows = sorted(objects.values(), key=lambda o: (order.get(o["layer"], 9), o["kind"] == "view", o["name"]))
    counts = {s: sum(1 for o in rows if o["status"] == s) for s in ("ok", "late", "on_demand", "untracked")}
    return {"env": env, "checked_at": now.isoformat(), "summary": {"total": len(rows), **counts}, "objects": rows}
