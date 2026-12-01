from datetime import UTC, datetime, timedelta

from app import history
from app import queries as q

NOW = datetime(2026, 12, 1, 19, 40, tzinfo=UTC)


def test_window_is_48_half_hours_ending_on_the_next_boundary():
    start, end = history.window(NOW)
    assert end == datetime(2026, 12, 1, 20, 0, tzinfo=UTC) and end - start == timedelta(hours=24)
    assert history.window(datetime(2026, 12, 1, 20, 0, tzinfo=UTC))[1] == datetime(2026, 12, 1, 20, 0, tzinfo=UTC)


def test_loads_are_binned_and_empty_file_loads_flagged_but_not_empty_refreshes():
    ev = history.copy_events(
        "BRONZE.RAW_APP_EVENTS",
        [
            {
                "pipe_name": "PIPE_APP_EVENTS",
                "last_load_time": NOW - timedelta(minutes=5),
                "row_count": 100,
                "status": "Loaded",
            },
            {
                "pipe_name": "PIPE_APP_EVENTS",
                "last_load_time": NOW - timedelta(minutes=8),
                "row_count": 0,
                "status": "Loaded",
            },
            {"pipe_name": None, "last_load_time": NOW - timedelta(hours=3), "row_count": 7, "status": "Load failed"},
            {
                "pipe_name": None,
                "last_load_time": NOW - timedelta(hours=30),
                "row_count": 9,
                "status": "Loaded",
            },  # too old
        ],
    ) + history.dt_events(
        [
            {
                "schema_name": "GOLD",
                "name": "APP_SESSIONS",
                "state": "SUCCEEDED",
                "refresh_end_time": NOW,
                "rows_inserted": 0,
            },
        ]
    )
    out = history.bin_events(NOW, ev)
    t = out["BRONZE.RAW_APP_EVENTS"]
    assert (t["loads"], t["rows"], t["empty"], t["failed"], t["last_rows"]) == (3, 107, 1, 1, 100)
    assert t["bins"][-1] == {"loads": 2, "rows": 100, "failed": 0, "empty": 1}  # 19:30-20:00 bin
    assert out["BRONZE.PIPE_APP_EVENTS"]["loads"] == 2  # only Snowpipe loads count for the pipe
    assert out["GOLD.APP_SESSIONS"]["empty"] == 0  # a refresh with nothing new is not "empty"


def test_endpoint_reads_each_bronze_table_and_dynamic_tables(client, db):
    db.answers[q.ADMIN_TABLES] = [
        {"table_schema": "BRONZE", "table_name": "RAW_API_WEATHER", "table_type": "BASE TABLE"},
        {"table_schema": "GOLD", "table_name": "FCT_TRIPS", "table_type": "BASE TABLE"},
    ]
    r = client.get("/api/admin/history")
    assert r.status_code == 200 and len(r.json()["objects"]) == 0
    assert [p for s, p in db.calls if s == q.ADMIN_COPY_HISTORY] == [{"table": "BRONZE.RAW_API_WEATHER"}]
    assert any(s == q.ADMIN_DT_HISTORY for s, _ in db.calls)
