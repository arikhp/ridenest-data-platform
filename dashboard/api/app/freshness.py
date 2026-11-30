"""Freshness status for the "data as of" badge: ok / warn (past the SLA) / stale (past 2x the SLA) / missing."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any


def _parse(ts: str | None) -> datetime | None:
    if not ts:
        return None
    dt = datetime.fromisoformat(ts)
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def evaluate(rows: list[dict[str, Any]], now: datetime | None = None) -> list[dict[str, Any]]:
    now = now or datetime.now(UTC)
    out = []
    for r in rows:
        latest = _parse(r.get("latest_data_at_utc"))
        sla = float(r.get("sla_minutes") or 0)
        if latest is None:
            age, status = None, "missing"
        else:
            age = round((now - latest).total_seconds() / 60, 1)
            status = "ok" if age <= sla else ("warn" if age <= 2 * sla else "stale")
        out.append({**r, "age_minutes": age, "status": status})
    return out


def overall(evaluated: list[dict[str, Any]]) -> str:
    order = ["ok", "warn", "stale", "missing"]
    return max((e["status"] for e in evaluated), key=order.index, default="missing")
