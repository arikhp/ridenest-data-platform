import pytest
from fastapi.testclient import TestClient

from app import main
from app import queries as q


class FakeDb:
    """Answers each known SQL with canned rows and records every call (sql, params)."""

    def __init__(self):
        self.calls = []
        self.fail = False
        self.answers = {
            q.DATA_RANGE: [{"first_day": "2025-11-27", "last_day": "2026-11-28"}],
            q.FRESHNESS: [
                {
                    "source": "trips",
                    "kind": "batch",
                    "latest_data_at_utc": "2026-11-28T00:00:00",
                    "refreshed_at_utc": None,
                    "sla_minutes": 2880,
                },
                {
                    "source": "weather",
                    "kind": "stream",
                    "latest_data_at_utc": "2026-11-29T19:20:00",
                    "refreshed_at_utc": None,
                    "sla_minutes": 30,
                },
            ],
            q.KPI_TOTALS: [{"days": 30, "trips": 1000, "collected_eur": 5000.0, "gross_fare_eur": 5200.0}],
            q.FLEET_TOTALS: [{"trips_per_deployable_vehicle": 3.2, "avg_utilization_pct": 0.05}],
        }

    def query(self, sql, params=None):
        self.calls.append((sql, params or {}))
        if self.fail:
            raise RuntimeError("snowflake down")
        return self.answers.get(sql, [])


@pytest.fixture
def db():
    return FakeDb()


@pytest.fixture
def client(db):
    main.cache.clear()
    main.app.dependency_overrides[main.get_db] = lambda: db
    yield TestClient(main.app)
    main.app.dependency_overrides.clear()
