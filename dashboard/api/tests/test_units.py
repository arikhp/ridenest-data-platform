from datetime import UTC, date, datetime
from decimal import Decimal

from app.cache import TTLCache
from app.db import rows_to_dicts
from app.freshness import evaluate, overall

NOW = datetime(2026, 11, 29, 20, 0, tzinfo=UTC)


def test_freshness_statuses():
    rows = [
        {"source": "a", "latest_data_at_utc": "2026-11-29T19:45:00", "sla_minutes": 30},  # 15 min
        {"source": "b", "latest_data_at_utc": "2026-11-29T19:15:00", "sla_minutes": 30},  # 45 min
        {"source": "c", "latest_data_at_utc": "2026-11-29T18:00:00", "sla_minutes": 30},  # 120 min
        {"source": "d", "latest_data_at_utc": None, "sla_minutes": 30},
    ]
    ev = evaluate(rows, NOW)
    assert [e["status"] for e in ev] == ["ok", "warn", "stale", "missing"]
    assert ev[0]["age_minutes"] == 15.0
    assert overall(ev[:2]) == "warn" and overall([]) == "missing"


def test_ttl_cache_expires():
    t = [0.0]
    c = TTLCache(clock=lambda: t[0])
    n = [0]

    def compute():
        n[0] += 1
        return n[0]

    assert c.get_or_set("k", 10, compute) == 1
    assert c.get_or_set("k", 10, compute) == 1
    t[0] = 11
    assert c.get_or_set("k", 10, compute) == 2


def test_cache_max_age_recomputes_older_entries_only():
    t = [0.0]
    c = TTLCache(clock=lambda: t[0])
    n = [0]

    def compute():
        n[0] += 1
        return n[0]

    assert c.get_or_set("k", 300, compute) == 1
    t[0] = 30
    assert c.get_or_set("k", 300, compute, max_age_s=60) == 1  # younger than a minute: reused
    t[0] = 90
    assert c.get_or_set("k", 300, compute, max_age_s=60) == 2  # older: re-read
    assert c.get_or_set("k", 300, compute) == 2


def test_rows_to_dicts_makes_json_safe_values():
    out = rows_to_dicts(["DATE_DAY", "EUR"], [(date(2026, 11, 28), Decimal("12.50"))])
    assert out == [{"date_day": "2026-11-28", "eur": 12.5}]
