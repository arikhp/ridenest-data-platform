from datetime import UTC, datetime, timedelta

from app import admin, main
from app import queries as q

NOW = datetime(2026, 12, 1, 19, 0, tzinfo=UTC)


def ago(minutes):
    return (NOW - timedelta(minutes=minutes)).isoformat()


def t(schema, name, minutes, kind="BASE TABLE", dynamic="NO"):
    return {
        "table_schema": schema,
        "table_name": name,
        "table_type": kind,
        "is_dynamic": dynamic,
        "last_altered": ago(minutes),
        "row_count": 10,
    }


def pipe(name, minutes, state="RUNNING"):
    st = f'{{"executionState":"{state}","pendingFileCount":0,"lastIngestedTimestamp":"{ago(minutes)}"}}'
    return {"pipe_catalog": "RIDENEST_PROD", "pipe_schema": "BRONZE", "pipe_name": name, "status": st}


def by_name(out):
    return {o["name"]: o for o in out["objects"]}


def test_each_kind_has_its_own_acceptable_age():
    out = by_name(
        admin.build(
            "prod",
            NOW,
            [
                t("BRONZE", "RAW_API_WEATHER", 25),
                t("BRONZE", "RAW_APP_EVENTS", 80),
                t("GOLD", "FCT_TRIPS", 25 * 60),
                t("GOLD", "MART_REVENUE_DAILY", 27 * 60),
                t("GOLD", "DEMAND_FUNNEL_30MIN", 500, dynamic="YES"),
            ],
            [pipe("PIPE_API_WEATHER", 31), pipe("PIPE_APP_EVENTS", 40)],
            [
                {
                    "schema_name": "GOLD",
                    "name": "DEMAND_FUNNEL_30MIN",
                    "target_lag_sec": 1800,
                    "latest_data_timestamp": ago(50),
                    "last_completed_refresh_state": "SUCCEEDED",
                    "scheduling_state": "ACTIVE",
                }
            ],
            {},
        )
    )
    assert out["RAW_API_WEATHER"]["status"] == "ok"  # stream: within 30 min
    assert out["PIPE_API_WEATHER"]["status"] == "late"  # 31 > 30
    assert out["RAW_APP_EVENTS"]["status"] == "late" and out["PIPE_APP_EVENTS"]["status"] == "ok"  # app: 75 min
    assert out["FCT_TRIPS"]["status"] == "ok" and out["MART_REVENUE_DAILY"]["status"] == "late"  # nightly: 26 h
    dt = out["DEMAND_FUNNEL_30MIN"]
    assert dt["kind"] == "dynamic_table" and dt["status"] == "ok" and dt["age_minutes"] == 50  # data time, 2 x lag


def test_failures_are_red_even_when_recent():
    out = by_name(
        admin.build(
            "prod",
            NOW,
            [t("GOLD", "APP_SESSIONS", 1, dynamic="YES")],
            [pipe("PIPE_APP_EVENTS", 1, state="STOPPED_BY_ERROR")],
            [
                {
                    "schema_name": "GOLD",
                    "name": "APP_SESSIONS",
                    "target_lag_sec": 1800,
                    "latest_data_timestamp": ago(5),
                    "last_completed_refresh_state": "FAILED",
                    "scheduling_state": "ACTIVE",
                }
            ],
            {},
        )
    )
    assert out["PIPE_APP_EVENTS"]["status"] == "late" and "stopped by error" in out["PIPE_APP_EVENTS"]["note"]
    assert out["APP_SESSIONS"]["status"] == "late" and "failed" in out["APP_SESSIONS"]["note"]


def test_views_follow_their_sources_and_dev_schedules_are_on_demand():
    tables = [
        t("GOLD", "FCT_TRIPS", 30 * 60),
        t("GOLD", "EXEC_ZONE_DAILY", 0, kind="VIEW"),
        t("GOLD", "EXEC_TOP", 0, kind="VIEW"),
        t("GOLD", "EXEC_FRESHNESS", 0, kind="VIEW"),
    ]
    refs = {
        ("GOLD", "EXEC_ZONE_DAILY"): [("GOLD", "FCT_TRIPS")],
        ("GOLD", "EXEC_TOP"): [("GOLD", "EXEC_ZONE_DAILY")],
        ("GOLD", "EXEC_FRESHNESS"): [],
    }
    prod = by_name(admin.build("prod", NOW, tables, [], [], refs))
    assert prod["EXEC_ZONE_DAILY"]["status"] == "late" and prod["EXEC_ZONE_DAILY"]["age_minutes"] == 30 * 60
    assert prod["EXEC_TOP"]["status"] == "late"  # view over a view
    assert prod["EXEC_FRESHNESS"]["status"] == "untracked"
    dev = admin.build("dev", NOW, tables, [], [], refs)
    assert by_name(dev)["FCT_TRIPS"]["status"] == "on_demand" and dev["summary"]["late"] == 0


def test_endpoint_reports_partial_results_and_never_fails(client, db):
    db.answers[q.ADMIN_TABLES] = [t("GOLD", "FCT_TRIPS", 60)]
    db.answers[q.ADMIN_PIPES] = [{"pipe_catalog": "RIDENEST_DEV", "pipe_schema": "BRONZE", "pipe_name": "PIPE_X"}]
    r = client.get("/api/admin/objects")
    assert r.status_code == 200
    body = r.json()
    assert {o["name"] for o in body["objects"]} == {"FCT_TRIPS", "PIPE_X"}
    status_calls = [p for s, p in db.calls if s == q.ADMIN_PIPE_STATUS]
    assert status_calls == [{"pipe": "RIDENEST_DEV.BRONZE.PIPE_X"}]  # one constant name per pipe


def test_snowsight_links_point_at_the_object_page():
    url = admin.snowsight_url("QKVPWRB-GB28666", "RIDENEST_DEV", "GOLD", "APP_SESSIONS", "dynamic_table")
    assert url == (
        "https://app.snowflake.com/qkvpwrb/gb28666/#/data/databases/RIDENEST_DEV/schemas/GOLD/dynamic-table/APP_SESSIONS"
    )
    assert admin.snowsight_url("", "RIDENEST_DEV", "GOLD", "X", "view") is None


def test_every_object_gets_an_operational_purpose():
    tables = [
        t("GOLD", "FCT_TRIPS", 60),
        t("GOLD", "NEW_MART", 60) | {"comment": "Brand new mart. Second sentence."},
        t("GOLD", "OTHER", 60),
    ]
    out = by_name(admin.build("prod", NOW, tables, [pipe("PIPE_APP_EVENTS", 5)], [], {}))
    assert out["FCT_TRIPS"]["purpose"].startswith("Every valid trip")  # curated sentence
    assert out["NEW_MART"]["purpose"] == "Brand new mart."  # first sentence of the Snowflake comment
    assert out["OTHER"]["purpose"] and out["PIPE_APP_EVENTS"]["purpose"]  # generic fallback / curated


def test_objects_carry_their_schedule_for_the_countdowns():
    out = by_name(admin.build("prod", NOW, [t("GOLD", "FCT_TRIPS", 60)], [pipe("PIPE_API_WEATHER", 5)], [], {}))
    assert (out["FCT_TRIPS"]["schedule"], out["FCT_TRIPS"]["cadence_minutes"]) == ("batch", 1440)
    assert (out["PIPE_API_WEATHER"]["schedule"], out["PIPE_API_WEATHER"]["cadence_minutes"]) == ("stream", 10)


def test_fresh_check_skips_the_cache_at_most_once_a_minute(client, db, monkeypatch):
    db.answers[q.ADMIN_TABLES] = [t("GOLD", "FCT_TRIPS", 60)]
    client.get("/api/admin/objects")
    calls = lambda: sum(1 for s, _ in db.calls if s == q.ADMIN_TABLES)  # noqa: E731
    assert calls() == 1
    client.get("/api/admin/objects")
    assert calls() == 1  # cached
    monkeypatch.setattr(main, "_admin_forced_at", -1e9)
    client.get("/api/admin/objects?fresh=1")
    assert calls() == 2  # fresh
    client.get("/api/admin/objects?fresh=1")
    assert calls() == 2  # rate-limited: a second fresh check within a minute uses the cache
