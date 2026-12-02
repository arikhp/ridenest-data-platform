from datetime import UTC, date, datetime, timedelta

from app import main, nightly, spend, volume
from app import queries as q

NOW = datetime(2026, 12, 2, 15, 0, tzinfo=UTC)
TODAY = NOW.date()


def loads(per_day: dict[int, int], at_hour: int = 12) -> list[dict]:
    """{days ago: rows} -> COPY_HISTORY rows, one file per day."""
    return [
        {
            "last_load_time": datetime.combine(TODAY - timedelta(days=ago), datetime.min.time(), UTC)
            .replace(hour=at_hour)
            .isoformat(),
            "row_count": n,
            "status": "Loaded",
        }
        for ago, n in per_day.items()
    ]


def test_daily_is_14_zero_filled_days_oldest_first():
    days = volume.daily(loads({0: 5, 3: 7}), TODAY)
    assert len(days) == 14 and days[-1]["day"] == TODAY.isoformat()
    assert [d["rows"] for d in days][-4:] == [7, 0, 0, 5]


def test_failed_files_count_but_bring_no_rows():
    rows = loads({1: 100}) + [{"last_load_time": NOW.isoformat(), "row_count": 50, "status": "LOAD_FAILED"}]
    today = volume.daily(rows, TODAY)[-1]
    assert today == {"day": TODAY.isoformat(), "rows": 0, "files": 1, "failed": 1}


def test_nightly_table_flags_a_load_far_below_normal():
    days = volume.daily(loads({0: 400, 1: 1000, 2: 1000, 3: 1100, 4: 900}), TODAY)
    a = volume.assess("RAW_TRIP_EVENTS", days, NOW)
    assert a["status"] == "low" and a["day"] == TODAY.isoformat() and a["expected"] == 1000


def test_nightly_table_before_the_run_judges_yesterday():
    days = volume.daily(loads({1: 1000, 2: 1000, 3: 1000, 4: 1000}), TODAY)
    a = volume.assess("RAW_TRIP_EVENTS", days, NOW.replace(hour=1))
    assert a["status"] == "ok" and a["day"] == (TODAY - timedelta(days=1)).isoformat()


def test_missing_nightly_load_is_flagged():
    days = volume.daily(loads({1: 1000, 2: 1000, 3: 1000, 4: 1000}), TODAY)
    assert volume.assess("RAW_TRIP_EVENTS", days, NOW)["status"] == "missing"


def test_continuous_feed_is_judged_on_today_so_far():
    # Normal ~2400/day; at 15:00 we expect ~1500 so far; 300 is far below.
    days = volume.daily(loads({0: 300, 1: 2400, 2: 2400, 3: 2400, 4: 2400}), TODAY)
    a = volume.assess("RAW_API_VEHICLE_TELEMETRY", days, NOW)
    assert a["status"] == "low" and a["day"] == TODAY.isoformat() and a["expected"] == 1500


def test_continuous_feed_on_pace_is_ok():
    days = volume.daily(loads({0: 1500, 1: 2400, 2: 2400, 3: 2400, 4: 2400}), TODAY)
    assert volume.assess("RAW_APP_EVENTS", days, NOW)["status"] == "ok"


def test_too_little_history_has_no_baseline():
    days = volume.daily(loads({0: 10, 1: 10}), TODAY)
    assert volume.assess("RAW_TRIP_EVENTS", days, NOW)["status"] == "no_baseline"


def job(env, start="2026-12-02T02:30:00Z", end="2026-12-02T03:10:00Z", conclusion="success"):
    return {
        "name": f"daily {env}",
        "started_at": start,
        "completed_at": end,
        "conclusion": conclusion,
        "html_url": "u",
        "steps": [
            {
                "name": "1/3 Generate the day's source data",
                "started_at": "2026-12-02T02:31:00Z",
                "completed_at": "2026-12-02T02:36:00Z",
                "conclusion": "success",
            },
            {
                "name": "2/3 Data Factory PL_INGEST_DAILY",
                "started_at": "2026-12-02T02:36:00Z",
                "completed_at": "2026-12-02T02:51:00Z",
                "conclusion": "success",
            },
            {
                "name": "3/3 dbt source freshness + build",
                "started_at": "2026-12-02T02:51:00Z",
                "completed_at": "2026-12-02T03:09:00Z",
                "conclusion": conclusion,
            },
        ],
    }


def test_nightly_history_keeps_this_envs_job_and_step_durations():
    calls = []

    def fetch(path):
        calls.append(path)
        if path.endswith("branch=main"):
            return {
                "workflow_runs": [
                    {"id": 2, "status": "completed", "event": "workflow_dispatch"},
                    {"id": 1, "status": "completed", "event": "schedule"},
                ]
            }
        if "/runs/2/" in path:
            return {"jobs": [job("preprod"), job("prod", conclusion="failure")]}
        return {"jobs": [{"name": "daily prod", "conclusion": "skipped", "steps": []}]}

    cache: dict = {}
    h = nightly.history("o/r", "prod", fetch, cache)
    assert [n["conclusion"] for n in h["nights"]] == ["failure"]  # the skipped backup-cron run is left out
    assert [(s["name"], s["minutes"]) for s in h["nights"][0]["steps"]] == [
        ("Generate", 5.0),
        ("Data Factory", 15.0),
        ("dbt", 18.0),
    ]
    assert h["failed"] == 1
    n = len(calls)
    nightly.history("o/r", "prod", fetch, cache)
    assert len(calls) == n + 1  # finished runs' jobs are cached: only the run list is fetched again


def monitor(name, quota, used, start="2026-11-25T19:00:00+00:00"):
    return {"name": name, "credit_quota": str(quota), "used_credits": str(used), "start_time": start}


def test_spend_keeps_this_envs_monitors_and_projects_the_cycle():
    rows = [
        monitor("RM_RIDENEST_PREPROD", 5, 1.0),
        monitor("RM_RIDENEST_PREPROD_BI", 3, 2.4),
        monitor("RM_RIDENEST_PROD", 10, 9),
        monitor("RM_ACCOUNT_ADMIN", 10, 9),
    ]
    m = spend.monitors(rows, "preprod", NOW)
    assert [x["label"] for x in m] == ["Pipelines", "Dashboard"]
    pipes, bi = m
    assert pipes["cycle_start"].startswith("2026-11-25") and pipes["cycle_end"].startswith("2026-12-25")
    assert pipes["status"] == "ok" and bi["pct"] == 80 and bi["status"] == "over"  # 2.4 in ~7 days -> ~10 by the 25th


def test_spend_cycle_rolls_over_on_the_start_day():
    frm, to = spend.cycle(datetime(2026, 1, 31, tzinfo=UTC), datetime(2026, 3, 5, tzinfo=UTC))
    assert (frm.date(), to.date()) == (date(2026, 2, 28), date(2026, 3, 31))


def test_volume_endpoint(client, db):
    db.answers[q.ADMIN_TABLES] = [
        {"table_schema": "BRONZE", "table_name": "RAW_TRIP_EVENTS", "table_type": "BASE TABLE"},
        {"table_schema": "GOLD", "table_name": "FCT_TRIPS", "table_type": "BASE TABLE"},
    ]
    db.answers[q.ADMIN_COPY_HISTORY] = loads({0: 10})
    body = client.get("/api/admin/volume").json()
    assert [t["name"] for t in body["tables"]] == ["RAW_TRIP_EVENTS"]
    assert len(body["tables"][0]["days"]) == 14


def test_nightly_endpoint_reports_github_trouble(client, monkeypatch):
    def boom(path):
        raise OSError("rate limited")

    monkeypatch.setattr(nightly, "github_fetch", boom)
    body = client.get("/api/admin/nightly").json()
    assert body["nights"] == [] and body["warnings"]


def test_spend_endpoint(client, db, monkeypatch):
    monkeypatch.setattr(main.settings.__class__, "env", "dev", raising=False)
    db.answers[q.ADMIN_RESOURCE_MONITORS] = [monitor("RM_RIDENEST_DEV_BI", 3, 1)]
    body = client.get("/api/admin/spend").json()
    assert body["warnings"] == []


def test_spend_does_not_project_in_the_first_days_of_a_cycle():
    m = spend.monitors([monitor("RM_RIDENEST_DEV_DEMAND", 3, 0.1, start="2026-12-01T17:00:00+00:00")], "dev", NOW)
    assert m[0]["status"] == "ok" and m[0]["early"] is True
