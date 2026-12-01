import gzip
import json
from datetime import datetime, timedelta, timezone

from conftest import MemoryStore
from ridenest_ingest import app_events as a

ZONES = [
    {"zone_id": "TLV-Z1", "city": "TLV", "name": "Old North", "lat": 32.0905, "lon": 34.782},
    {"zone_id": "TLV-Z2", "city": "TLV", "name": "Rothschild", "lat": 32.064, "lon": 34.777},
    {"zone_id": "BER-Z1", "city": "BER", "name": "Mitte", "lat": 52.52, "lon": 13.405},
    {"zone_id": "LIS-Z1", "city": "LIS", "name": "Baixa", "lat": 38.71, "lon": -9.139},
]
W = datetime(2026, 12, 1, 6, 0, tzinfo=timezone.utc)  # 08:00 in Tel Aviv: morning peak


def trip(i, city, start):
    return {
        "trip_id": f"T{i}",
        "rider_id": f"R{i}",
        "vehicle_id": f"V{i:05d}",
        "city": city,
        "start_utc": start.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "end_utc": (start + timedelta(minutes=9)).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "lat": 32.064 if city == "TLV" else 52.52,
        "lon": 34.777 if city == "TLV" else 13.405,
        "fare": 13.1,
        "currency": "ILS",
        "app_version": "5.4.0",
        "payment_method": "card",
        "payment_status": "succeeded",
    }


def plan(day="2026-12-01"):
    trips = [trip(i, "TLV", W + timedelta(minutes=i % 60)) for i in range(40)] + [
        trip(100, "BER", W + timedelta(minutes=5))
    ]
    return {"date": day, "zones": ZONES, "riders": {"TLV": ["R1", "R2"], "BER": ["R9"], "LIS": ["R7"]}, "trips": trips}


def plans_for(window):
    return {d: plan(d) | {"trips": plan()["trips"] if d == "2026-12-01" else []} for d in a.plan_dates(window)}


def test_deterministic():
    assert a.generate_window(plans_for(W), W) == a.generate_window(plans_for(W), W)


def test_every_trip_in_the_window_rides_exactly_once():
    out = a.generate_window(plans_for(W), W)
    rides = [e["trip_id"] for evs in out.values() for e in evs if e["event_type"] == "ride_start"]
    in_window = [
        t["trip_id"] for t in plan()["trips"] if t["start_utc"] < (W + a.WINDOW).strftime("%Y-%m-%dT%H:%M:%SZ")
    ]
    assert sorted(rides) == sorted(in_window)


def test_session_kinds_have_the_right_signals():
    evs = [e for evs in a.generate_window(plans_for(W), W).values() for e in evs]
    by_session = {}
    for e in evs:
        by_session.setdefault(e["session_id"], []).append(e)
    rode = [s for s in by_session.values() if any(e["event_type"] == "ride_start" for e in s)]
    unmet = [
        s for s in by_session.values() if any(e["event_type"] == "search" and e["nearest_vehicle_m"] > 200 for e in s)
    ]
    assert rode and unmet
    assert all(e["nearest_vehicle_m"] <= 190 for s in rode for e in s if e["event_type"] == "search")
    assert not any(e["event_type"] == "ride_start" for s in unmet for e in s)  # nobody far from a scooter rode
    assert all(len({e["event_id"] for e in s}) == len(s) for s in by_session.values())


def test_peak_has_more_unmet_searches_than_night():
    def unmet(w):
        p = {
            d: plan(d) | {"trips": [trip(i, "TLV", w + timedelta(minutes=i % 30)) for i in range(40)]}
            for d in a.plan_dates(w)
        }
        return sum(
            1
            for evs in a.generate_window(p, w).values()
            for e in evs
            if e["event_type"] == "search" and e["nearest_vehicle_m"] > 200
        )

    assert unmet(W) > unmet(W.replace(hour=0))  # 08:00 vs 02:00 Tel Aviv


def test_plan_dates_cover_every_city_local_day():
    assert a.plan_dates(datetime(2026, 12, 1, 22, 0, tzinfo=timezone.utc)) == ["2026-12-01", "2026-12-02"]


def test_scheduled_run_writes_gzip_files_and_waits_for_missing_plans():
    lake, state = MemoryStore(), MemoryStore()
    ctx = type("Ctx", (), {"lake": lake, "state": state})()
    for d, p in plans_for(W).items():
        lake.put(f"plan/trips/{d}.json", json.dumps(p).encode())
    state.put("app_events.json", json.dumps({"next_window": W.isoformat()}).encode())
    r = a.run_scheduled(ctx, W + timedelta(hours=1, minutes=6))  # two closed windows; the 2nd has no trips
    assert r["windows"] == 2 and r["events"] > 0 and r["waiting_for_plans"] is None
    rows = gzip.decompress(lake.get(a.blob_path("TLV", W))).decode().splitlines()
    assert json.loads(rows[0])["city"] == "TLV"
    # a window whose plan is missing is not written and the cursor stays
    nxt = W + 2 * a.WINDOW
    lake.files.pop("plan/trips/2026-12-01.json")
    r = a.run_scheduled(ctx, nxt + timedelta(hours=1))
    assert r["windows"] == 0 and r["waiting_for_plans"]
    assert json.loads(state.get("app_events.json"))["next_window"] == nxt.isoformat()
