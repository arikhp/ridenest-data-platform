"""Snowflake spend for the Admin screen: this env's resource monitors (credits used this cycle vs the monthly quota)
and where each will land by the end of its cycle at the current pace. A warehouse stops when its monitor hits 100%.

Monitors reset monthly on the day they were created (not on the 1st), so each one has its own cycle.
"""

from __future__ import annotations

import calendar
from datetime import UTC, datetime
from typing import Any

# What each warehouse does, by monitor name suffix (RM_RIDENEST_<ENV><suffix>).
LABELS = {
    "": ("Pipelines", "Nightly loads and dbt builds"),
    "_BI": ("Dashboard", "This dashboard and the Fabric report"),
    "_DEMAND": ("Lost-rides radar", "The hourly app clickstream models"),
    "_SANITY": ("Sanity app", "The data checks app in Snowflake, only while open"),
}


MIN_DAYS_TO_PROJECT = 3


def _t(v: Any) -> datetime:
    t = v if isinstance(v, datetime) else datetime.fromisoformat(str(v).replace("Z", "+00:00"))
    return (t if t.tzinfo else t.replace(tzinfo=UTC)).astimezone(UTC)


def _add_month(t: datetime, n: int, day: int) -> datetime:
    m = t.month - 1 + n
    y, m = t.year + m // 12, m % 12 + 1
    return t.replace(year=y, month=m, day=min(day, calendar.monthrange(y, m)[1]))


def cycle(start: datetime, now: datetime) -> tuple[datetime, datetime]:
    """The monthly cycle (from, to) that contains `now`, anchored on the monitor's start day."""
    day = start.day
    c = _add_month(start, (now.year - start.year) * 12 + now.month - start.month, day)
    if c > now:
        c = _add_month(c, -1, day)
    return c, _add_month(c, 1, day)


def monitors(rows: list[dict], env: str, now: datetime) -> list[dict]:
    prefix = f"RM_RIDENEST_{env.upper()}"
    out = []
    for r in rows:
        name = str(r.get("name") or "")
        if not name.startswith(prefix) or name[len(prefix) :] not in LABELS:
            continue
        label, about = LABELS[name[len(prefix) :]]
        quota = float(r.get("credit_quota") or 0)
        used = float(r.get("used_credits") or 0)
        frm, to = cycle(_t(r["start_time"]), now)
        elapsed = max((now - frm).total_seconds(), 3600) / 86400
        days = (to - frm).total_seconds() / 86400
        projected = round(used / elapsed * days, 2)
        pct = round(used / quota * 100) if quota else None
        # Too early in a cycle a single busy day projects wildly: judge the pace only after 3 days.
        early = elapsed < MIN_DAYS_TO_PROJECT
        status = "high" if pct is not None and pct >= 75 else "ok"
        if quota and projected > quota and not early:
            status = "over"
        out.append(
            {
                "name": name,
                "label": label,
                "about": about,
                "quota": quota,
                "used": round(used, 2),
                "pct": pct,
                "projected": projected,
                "cycle_start": frm.isoformat(),
                "cycle_end": to.isoformat(),
                "days_left": round((to - now).total_seconds() / 86400, 1),
                "status": status,
                "early": early,
            }
        )
    order = list(LABELS.values())
    return sorted(out, key=lambda m: [lab for lab, _ in order].index(m["label"]))
