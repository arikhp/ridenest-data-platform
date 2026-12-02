"""Data volume check for the Admin screen: rows loaded per BRONZE table per day over the last 14 days, and whether
the latest day is far below normal. Freshness alone misses a load that arrives on time but half empty.

- Normal = the median of the loaded days among the 7 days before the day being judged (needs 3 such days).
- Continuous feeds (APIs, app events) are also judged on today so far, against the share of the day that has passed.
- Nightly tables are judged on today's load once the nightly run should be done (04:00 UTC), else on yesterday's.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from statistics import median
from typing import Any

DAYS = 14
LOW = 0.7  # below 70% of normal: flagged
MIN_BASELINE_DAYS = 3
NIGHTLY_DONE_UTC_H = 4
TODAY_MIN_HOURS = 3  # too early in the day to judge a continuous feed before this


def continuous(table: str) -> bool:
    return table.startswith(("RAW_API_", "RAW_APP_"))


def _day(v: Any) -> date | None:
    if v in (None, ""):
        return None
    t = v if isinstance(v, datetime) else datetime.fromisoformat(str(v).replace("Z", "+00:00"))
    if t.tzinfo is None:
        t = t.replace(tzinfo=UTC)
    return t.astimezone(UTC).date()


def daily(rows: list[dict], today: date) -> list[dict]:
    """COPY_HISTORY rows -> 14 days (oldest first, today last), zero-filled: {day, rows, files, failed}."""
    out = {today - timedelta(days=i): {"rows": 0, "files": 0, "failed": 0} for i in range(DAYS)}
    for r in rows:
        d = _day(r.get("last_load_time"))
        if d not in out:
            continue
        ok = str(r.get("status") or "").lower() == "loaded"
        out[d]["files"] += 1
        out[d]["rows"] += int(r.get("row_count") or 0) if ok else 0
        out[d]["failed"] += int(not ok)
    return [{"day": d.isoformat(), **v} for d, v in sorted(out.items())]


def _baseline(days: list[dict], before: int) -> float | None:
    """Median rows of the loaded days among the 7 days before index `before`."""
    prior = [d["rows"] for d in days[max(0, before - 7) : before] if d["files"] and d["rows"]]
    return float(median(prior)) if len(prior) >= MIN_BASELINE_DAYS else None


def _judge(rows: int, expected: float) -> str:
    if rows == 0:
        return "missing"
    return "low" if rows < LOW * expected else "ok"


def assess(table: str, days: list[dict], now: datetime) -> dict:
    """{status: ok|low|missing|no_baseline, day, rows, expected, ratio, note} for the day that matters most."""
    today_i = len(days) - 1
    hours = now.hour + now.minute / 60
    # Candidates: (label, day index, rows, expected rows).
    cands: list[tuple[str, int, int, float]] = []
    if continuous(table):
        base = _baseline(days, today_i - 1)
        if base is not None:
            cands.append(("yesterday", today_i - 1, days[today_i - 1]["rows"], base))
            if hours >= TODAY_MIN_HOURS:
                cands.append(("today so far", today_i, days[today_i]["rows"], base * hours / 24))
        fallback = today_i - 1
    else:
        i = today_i if hours >= NIGHTLY_DONE_UTC_H else today_i - 1
        base = _baseline(days, i)
        if base is not None:
            cands.append(("today's load" if i == today_i else "yesterday's load", i, days[i]["rows"], base))
        fallback = i
    if not cands:
        d = days[fallback]
        return {
            "status": "no_baseline",
            "usual": None,
            "day": d["day"],
            "rows": d["rows"],
            "expected": None,
            "ratio": None,
            "note": "Not enough history yet to know what a normal day looks like.",
        }
    rank = {"missing": 2, "low": 1, "ok": 0}
    label, i, rows, expected = max(cands, key=lambda c: (rank[_judge(c[2], c[3])], -c[2] / c[3]))
    status = _judge(rows, expected)
    ratio = round(rows / expected, 2)
    pct = f"{round(ratio * 100)}%"
    note = {
        "ok": f"{label.capitalize()} looks normal: {pct} of a usual day.",
        "low": f"{label.capitalize()} is only {pct} of a usual day.",
        "missing": f"Nothing loaded {label}."
        if label.startswith(("yesterday", "today so far"))
        else f"Nothing in {label}.",
    }[status]
    return {
        "usual": round(base),
        "status": status,
        "day": days[i]["day"],
        "rows": rows,
        "expected": round(expected),
        "ratio": ratio,
        "note": note,
    }
