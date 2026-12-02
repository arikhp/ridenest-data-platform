from datetime import date

from app import main
from app import queries as q
from app.cache import TTLCache


def calls_for(db, sql):
    return [p for s, p in db.calls if s == sql]


def test_health_reports_freshness_without_business_data(client):
    r = client.get("/api/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok" and body["snowflake"] == "ok"
    assert {s["source"] for s in body["sources"]} == {"trips", "weather"}
    assert "trips" not in str({k: v for k, v in body.items() if k != "sources"})


def test_health_is_503_when_snowflake_fails(client, db):
    db.fail = True
    r = client.get("/api/health")
    assert r.status_code == 503 and r.json()["snowflake"] == "error"


def test_default_period_is_30_days_ending_on_newest_data(client, db):
    r = client.get("/api/daily")
    assert r.status_code == 200
    assert r.json()["period"] == {"city": "ALL", "start": "2026-10-30", "end": "2026-11-28"}
    (params,) = calls_for(db, q.KPI_DAILY)
    assert params == {"city": "ALL", "start": date(2026, 10, 30), "end": date(2026, 11, 28)}


def test_end_is_clamped_to_newest_data(client):
    r = client.get("/api/daily?start=2026-11-01&end=2027-03-01")
    assert r.json()["period"]["end"] == "2026-11-28"


def test_city_is_validated_and_never_interpolated(client, db):
    assert client.get("/api/daily?city=TLV'%20or%201=1--").status_code == 422
    assert client.get("/api/daily?city=BER").status_code == 200
    assert calls_for(db, q.KPI_DAILY)[-1]["city"] == "BER"
    assert "%(city)s" in q.KPI_DAILY  # bound by the driver, not formatted into the SQL


def test_bad_ranges_are_rejected(client):
    assert client.get("/api/daily?start=2026-11-20&end=2026-11-10").status_code == 422
    assert client.get("/api/daily?start=2024-01-01&end=2026-11-28").status_code == 422


def test_summary_compares_with_the_previous_period_of_equal_length(client, db):
    r = client.get("/api/summary?start=2026-11-19&end=2026-11-28")
    body = r.json()
    assert body["previous"] == {"start": "2026-11-09", "end": "2026-11-18"}
    assert body["current"]["trips"] == 1000 and body["current"]["trips_per_deployable_vehicle"] == 3.2
    assert [p["start"] for p in calls_for(db, q.KPI_TOTALS)] == [date(2026, 11, 19), date(2026, 11, 9)]


def test_results_are_cached(client, db):
    client.get("/api/daily")
    client.get("/api/daily")
    assert len(calls_for(db, q.KPI_DAILY)) == 1


def test_refresh_rereads_cached_results_older_than_a_minute(client, db, monkeypatch):
    t = [0.0]
    monkeypatch.setattr(main, "cache", TTLCache(clock=lambda: t[0]))
    client.get("/api/daily")
    t[0] = 30
    client.get("/api/daily?refresh=1")
    assert len(calls_for(db, q.KPI_DAILY)) == 1  # pressed again within a minute: shared result
    t[0] = 120
    client.get("/api/daily")
    assert len(calls_for(db, q.KPI_DAILY)) == 1  # no refresh asked: the 5-minute cache still answers
    client.get("/api/daily?refresh=1")
    assert len(calls_for(db, q.KPI_DAILY)) == 2


def test_top_zones_limit_is_bounded(client):
    assert client.get("/api/zones/top?limit=100").status_code == 422
    assert client.get("/api/zones/top?limit=5").status_code == 200


def test_me_reads_the_signed_in_user_header(client):
    r = client.get("/api/me", headers={"X-MS-CLIENT-PRINCIPAL-NAME": "ceo@ridenest.example"})
    assert r.json()["name"] == "ceo@ridenest.example"
    assert r.json()["display_name"] is None


def test_me_reads_the_display_name_claim(client):
    import base64
    import json

    principal = {
        "auth_typ": "aad",
        "claims": [{"typ": "preferred_username", "val": "dana@x"}, {"typ": "name", "val": "Dana Levi"}],
    }
    hdr = base64.b64encode(json.dumps(principal).encode()).decode()
    assert client.get("/api/me", headers={"X-MS-CLIENT-PRINCIPAL": hdr}).json()["display_name"] == "Dana Levi"
    assert client.get("/api/me", headers={"X-MS-CLIENT-PRINCIPAL": "not base64!"}).json()["display_name"] is None


def test_internal_errors_do_not_leak_details(client, db):
    from fastapi.testclient import TestClient

    from app import main

    db.fail = True
    r = TestClient(main.app, raise_server_exceptions=False).get("/api/daily")
    assert r.status_code == 500 and r.json() == {"detail": "internal error"}


def test_map_demand_returns_geojson_and_hides_small_cells(client, db):
    boundary = '{"type":"Polygon","coordinates":[[[34.78,32.08],[34.79,32.08],[34.79,32.09],[34.78,32.08]]]}'
    db.answers[q.MAP_DEMAND] = [
        {"h3_cell": "892db0cc12fffff", "trips_started": 12, "trips_ended": 9, "boundary": boundary}
    ]
    r = client.get("/api/map/demand?map_city=TLV&start=2026-11-20&end=2026-11-28")
    assert r.status_code == 200
    body = r.json()
    (f,) = body["geojson"]["features"]
    assert f["geometry"]["type"] == "Polygon" and f["properties"] == {"h3": "892db0cc12fffff", "starts": 12, "ends": 9}
    (params,) = calls_for(db, q.MAP_DEMAND)
    assert params["city"] == "TLV" and params["min_trips"] == q.MIN_CELL_TRIPS >= 3


def test_map_needs_a_single_city(client):
    assert client.get("/api/map/demand?map_city=ALL").status_code == 422
    assert client.get("/api/map/vehicles").status_code == 422


def test_map_vehicles_are_points(client, db):
    db.answers[q.MAP_VEHICLES] = [
        {
            "vehicle_id": "V-1",
            "vehicle_type": "e-scooter",
            "lat": 52.5,
            "lon": 13.4,
            "status": "available",
            "battery_pct": 80,
            "reading_at_utc": "2026-11-29T20:00:00",
        }
    ]
    (f,) = client.get("/api/map/vehicles?map_city=BER").json()["geojson"]["features"]
    assert f["geometry"] == {"type": "Point", "coordinates": [13.4, 52.5]} and f["properties"]["status"] == "available"


def test_demand_is_empty_before_the_first_window(client, db):
    assert client.get("/api/demand").json() == {"city": "ALL", "summary": None, "trend": [], "zones": []}
    assert not any(sql in (q.DEMAND_TREND, q.DEMAND_ZONES) for sql, _ in db.calls)


def test_demand_returns_both_periods_trend_and_zones(client, db):
    db.answers[q.DEMAND_SUMMARY] = [
        {"period": "last_24h", "city_code": "TLV", "est_lost_rides": 412, "unmet_search_rate": 0.27},
        {"period": "last_hour", "city_code": "TLV", "est_lost_rides": 31, "unmet_search_rate": 0.36},
    ]
    db.answers[q.DEMAND_TREND] = [{"window_utc": "2026-12-01T16:00:00", "app_to_ride_rate": 0.11}]
    db.answers[q.DEMAND_ZONES] = [{"zone_id": "TLV-Z2", "zone_name": "Rothschild", "est_lost_revenue_eur": 88.4}]
    body = client.get("/api/demand?city=TLV").json()
    assert body["summary"]["last_24h"]["est_lost_rides"] == 412 and body["summary"]["last_hour"]["est_lost_rides"] == 31
    assert body["trend"][0]["app_to_ride_rate"] == 0.11 and body["zones"][0]["zone_id"] == "TLV-Z2"
    assert all(params == {"city": "TLV"} for sql, params in db.calls if sql in (q.DEMAND_SUMMARY, q.DEMAND_ZONES))


def test_demand_city_is_validated(client):
    assert client.get("/api/demand?city=PAR").status_code == 422
    assert client.get("/api/demand/hex?map_city=ALL").status_code == 422


def test_demand_hex_returns_polygons(client, db):
    db.answers[q.DEMAND_HEX] = [
        {
            "h3_cell": "893f1d4",
            "searching_sessions": 12,
            "unmet_sessions": 5,
            "unmet_search_rate": 0.4167,
            "boundary": '{"type":"Polygon","coordinates":[[[34.77,32.06],[34.78,32.06],[34.78,32.07],[34.77,32.06]]]}',
        },
    ]
    (f,) = client.get("/api/demand/hex?map_city=TLV").json()["geojson"]["features"]
    assert f["geometry"]["type"] == "Polygon" and f["properties"]["unmet"] == 5
