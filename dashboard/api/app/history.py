"""24-hour load / refresh history for the Admin screen, grouped into 48 half-hour bins per object.

A bin holds: loads (files loaded or refreshes run), rows, failed, empty (a *file load* that brought 0 rows: the
"on time but empty" warning). Dynamic-table refreshes that insert nothing are normal (no new data) and never count
as empty.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

BIN_MIN = 30
BINS = 24 * 60 // BIN_MIN


def window(now: datetime) -> tuple[datetime, datetime]:
    """48 bins ending at the next half-hour boundary."""
    end = now.replace(second=0, microsecond=0)
    if end.minute % BIN_MIN or now.second or now.microsecond:
        end += timedelta(minutes=BIN_MIN - end.minute % BIN_MIN)
    return end - timedelta(minutes=BIN_MIN * BINS), end


def _ts(v: Any) -> datetime | None:
    if v in (None, ""):
        return None
    return v if isinstance(v, datetime) else datetime.fromisoformat(str(v).replace("Z", "+00:00"))


def bin_events(now: datetime, events: list[tuple[str, Any, int | None, bool, bool]]) -> dict[str, dict]:
    """events: (object key, time, rows, ok, is_file_load) -> {key: {bins, loads, rows, failed, empty, last_rows}}."""
    start, end = window(now)
    out: dict[str, dict] = {}
    last_at: dict[str, datetime] = {}
    for key, t, rows, ok, is_load in events:
        at = _ts(t)
        if at is None or not (start <= at < end):
            continue
        o = out.setdefault(
            key,
            {
                "bins": [{"loads": 0, "rows": 0, "failed": 0, "empty": 0} for _ in range(BINS)],
                "loads": 0,
                "rows": 0,
                "failed": 0,
                "empty": 0,
                "last_rows": None,
            },
        )
        b = o["bins"][int((at - start).total_seconds() // (BIN_MIN * 60))]
        n = int(rows or 0)
        empty = int(ok and is_load and n == 0)
        for d in (b, o):
            d["loads"] += 1
            d["rows"] += n
            d["failed"] += int(not ok)
            d["empty"] += empty
        if key not in last_at or at >= last_at[key]:
            last_at[key], o["last_rows"] = at, n
    return out


def copy_events(table_key: str, rows: list[dict]) -> list[tuple[str, Any, int | None, bool, bool]]:
    """One BRONZE table's COPY_HISTORY -> events for the table and, for Snowpipe loads, for its pipe."""
    ev = []
    schema = table_key.split(".")[0]
    for r in rows:
        ok = str(r.get("status") or "").lower() == "loaded"
        ev.append((table_key, r.get("last_load_time"), r.get("row_count"), ok, True))
        if r.get("pipe_name"):
            ev.append((f"{schema}.{r['pipe_name']}", r.get("last_load_time"), r.get("row_count"), ok, True))
    return ev


def dt_events(rows: list[dict]) -> list[tuple[str, Any, int | None, bool, bool]]:
    return [
        (
            f"{r['schema_name']}.{r['name']}",
            r.get("refresh_end_time"),
            r.get("rows_inserted"),
            str(r.get("state") or "").upper() in ("SUCCEEDED", "SKIPPED"),
            False,
        )
        for r in rows
    ]
