import json
import math

import hf_gen as g

T0 = 1_796_000_000  # a fixed second (2026-11-30)


def fleet(n=300):
    return g.build_fleet(n, 42, None)


def test_fleet_size_ids_and_zones():
    f = fleet(250)
    assert len(f) == 250 and len({v.vehicle_id for v in f}) == 250
    assert all(v.vehicle_id.startswith("VT") and v.zone_id in g.TLV_ZONES for v in f)


def test_roster_vehicles_come_first(tmp_path):
    roster = [
        {
            "vehicle_id": "V00002",
            "city": "TLV",
            "home_zone_id": "TLV-Z1",
            "lat": 32.09,
            "lon": 34.78,
            "vehicle_type": "scooter",
        },
        {
            "vehicle_id": "V00003",
            "city": "BER",
            "home_zone_id": "BER-Z1",
            "lat": 52.5,
            "lon": 13.4,
            "vehicle_type": "scooter",
        },
    ]
    p = tmp_path / "r.json"
    p.write_text(json.dumps(roster))
    f = g.build_fleet(3, 42, p)
    assert [v.vehicle_id for v in f] == ["V00002", "VT00001", "VT00002"]


def test_deterministic_across_runs():
    v = fleet(5)[3]
    a = [g.upload(42, v, T0 + 10 * k) for k in range(30)]
    g.plan.cache_clear()
    b = [g.upload(42, v, T0 + 10 * k) for k in range(30)]
    assert a == b
    assert g.upload(7, v, T0) != g.upload(42, v, T0)


def test_upload_covers_previous_ten_seconds():
    rec = g.upload(42, fleet(1)[0], T0)
    assert len(rec["readings"]) == 10 and rec["city"] == "TLV"
    assert rec["readings"][0]["ts"] < rec["readings"][-1]["ts"] < rec["sent_at"]


def test_upload_groups_partition_the_fleet():
    f = fleet(400)
    groups = g.upload_groups(42, f)
    assert sum(map(len, groups)) == 400 and all(groups)


def test_positions_are_continuous_and_in_tel_aviv():
    for v in fleet(60):
        prev = None
        for t in range(T0, T0 + 4 * g.SLOT, 1):
            r = g.reading(42, v, t)
            assert 31.95 < r["lat"] < 32.20 and 34.70 < r["lon"] < 34.90
            if prev and r["status"] != "fallen":
                km = math.dist((r["lat"], r["lon"]), (prev["lat"], prev["lon"])) * 111
                # <= ~25 km/h for a second; allowed jumps: the daily spot change at local midnight and the
                # recovery of a stolen scooter at the end of its slot
                recovered = t % g.SLOT == 0 and g.plan(42, v, t - g.SLOT).theft is not None
                assert km < 0.03 or recovered or g.datetime.fromtimestamp(t, g.TLV_TZ).hour == 0
            prev = r


def test_anomalies_occur_and_are_shaped_right():
    seen = {"crash": 0, "theft": 0, "tayelet_speeding": 0, "failing_pack": 0}
    slots = [T0 - T0 % g.SLOT + k * g.SLOT for k in range(0, 48, 4)]  # a day, every 2 hours
    for v, slot in ((v, s) for v in g.build_fleet(3000, 42, None) for s in slots):
        p = g.plan(42, v, slot)
        if p.crash_at is not None:
            assert g.reading(42, v, p.crash_at)["accel_g"] >= 3.5
            assert g.reading(42, v, p.crash_at + 5)["status"] == "fallen" or p.crash_at + 5 >= p.ride[0] + p.ride[1]
            seen["crash"] += 1
        if p.theft:
            r = g.reading(42, v, p.theft[0] + 60)
            assert r["locked"] and r["speed_kmh"] > 0
            seen["theft"] += 1
        if p.ride and p.ride[3] and p.ride[4] > g.TAYELET_LIMIT_KMH:
            seen["tayelet_speeding"] += 1
        r = g.reading(42, v, T0)
        if r["cell_max_v"] - r["cell_min_v"] > 0.1:
            seen["failing_pack"] += 1
    assert all(seen.values()), seen
