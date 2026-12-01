"""RideNest app clickstream ("analytics export"), one gzip NDJSON file per city per 30-minute window.

Mock of a vendor app-analytics export (Segment / Amplitude style). Built around the REAL trips of the day: the nightly
batch run writes `plan/trips/<local date>.json` (generator/ridenest_gen.py --export-trip-plan) for today and tomorrow,
and every `ride_start` here is one of those trips, so the clickstream reconciles with the trips table the batch
loads the next night. Around them: sessions that never became a ride.

  converted     app_open, map_view (+ vehicle_impression per pin), search (nearest scooter <= 190 m), vehicle_tap,
                unlock_attempt (6% fail first, then succeed), ride_start, ride_heartbeat every 15 s, ride_end, payment
  unmet         searched, nearest scooter > 200 m: gave up                      (the lost rides)
  near_abandon  a scooter was close, but the rider left anyway
  unlock_fail   tried to unlock, failed twice (iot_offline / low_battery / payment_declined), gave up
  browse        opened the app, looked at the map, left
  app_error     ~0.4% of sessions; some windows have an incident (5%)

Deterministic: every value is a function of (seed, window, city, session number), so preprod and prod write
identical files and a window can be regenerated. A session belongs to the window it starts in (its later events,
e.g. a ride ending after the window, are in the same file).

Files: bronze/raw/app_events/yyyy/MM/dd/HH/app_events_<city>_<yyyymmddTHHMM>_<version>.json.gz -> Event Grid -> Snowpipe.
"""

from __future__ import annotations

import gzip
import hashlib
import json
import logging
import math
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

log = logging.getLogger("ridenest_ingest.app_events")

WINDOW = timedelta(minutes=30)
SETTLE = timedelta(minutes=5)  # trips plan is per day; app SDKs upload a few minutes late
MAX_CATCH_UP = 4  # windows per timer run (2 h)
CITY_TZ = {"TLV": "Asia/Jerusalem", "BER": "Europe/Berlin", "LIS": "Europe/Lisbon"}
OS = (("ios", 0.46), ("android", 0.54))
FAIL_REASONS = (("iot_offline", 0.45), ("low_battery", 0.35), ("payment_declined", 0.20))
ERRORS = ("E_MAP_TILE", "E_API_TIMEOUT", "E_PAYMENT_SDK", "E_BLE_UNLOCK")
# Bumped whenever the generator's output changes: new file names, so Snowpipe loads a regenerated window
# (it never reloads a file name it has seen). v2 (2026-12-01): unmet demand tuned to ~20-28% a day, 35-38% at peaks.
GENERATOR_VERSION = "v2"


def unit(*parts) -> float:
    h = hashlib.blake2b("|".join(map(str, parts)).encode(), digest_size=8).digest()
    return int.from_bytes(h, "big") / 2**64


class Rng:
    """Tiny deterministic generator (xorshift64*), seeded from a string: fast enough for millions of events."""

    def __init__(self, key: str):
        self.s = int.from_bytes(hashlib.blake2b(key.encode(), digest_size=8).digest(), "big") or 1

    def random(self) -> float:
        x = self.s
        x ^= (x >> 12) & 0xFFFFFFFFFFFFFFFF
        x ^= (x << 25) & 0xFFFFFFFFFFFFFFFF
        x ^= (x >> 27) & 0xFFFFFFFFFFFFFFFF
        self.s = x
        return ((x * 2685821657736338717) & 0xFFFFFFFFFFFFFFFF) / 2**64

    def randint(self, a: int, b: int) -> int:
        return a + int(self.random() * (b - a + 1))

    def uniform(self, a: float, b: float) -> float:
        return a + (b - a) * self.random()

    def pick(self, seq):
        return seq[int(self.random() * len(seq))]

    def weighted(self, pairs):
        r, acc = self.random(), 0.0
        for v, w in pairs:
            acc += w
            if r < acc:
                return v
        return pairs[-1][0]

    def id(self) -> str:
        return f"{int(self.random() * 2**64):016x}{int(self.random() * 2**64):016x}"


def floor_window(ts: datetime) -> datetime:
    ts = ts.astimezone(timezone.utc)
    return ts - timedelta(minutes=ts.minute % 30, seconds=ts.second, microseconds=ts.microsecond)


def blob_path(city: str, window: datetime) -> str:
    return f"raw/app_events/{window:%Y/%m/%d/%H}/app_events_{city}_{window:%Y%m%dT%H%M}_{GENERATOR_VERSION}.json.gz"


def plan_dates(window: datetime) -> list[str]:
    """Local dates (any city) that a UTC window can contain trips of."""
    return sorted(
        {
            (window + d).astimezone(ZoneInfo(tz)).date().isoformat()
            for tz in CITY_TZ.values()
            for d in (timedelta(0), WINDOW - timedelta(seconds=1))
        }
    )


def unmet_share(city: str, local: datetime, zone_shortage: float) -> float:
    """Share of extra searches that find no scooter within 200 m: worst in the commute peaks, in short zones."""
    h = local.hour + local.minute / 60
    peak = 0.24 * math.exp(-((h - 8.5) ** 2) / 1.2) + 0.21 * math.exp(-((h - 18.0) ** 2) / 2.0)
    return min(0.6, (0.035 + peak) * zone_shortage)


def _iso(ts: datetime) -> str:
    return ts.strftime("%Y-%m-%dT%H:%M:%S.") + f"{ts.microsecond // 1000:03d}Z"


def _near(rng: Rng, lat: float, lon: float, km: float) -> tuple[float, float]:
    r, a = km * math.sqrt(rng.random()), 2 * math.pi * rng.random()
    return round(lat + r * math.cos(a) / 111, 6), round(lon + r * math.sin(a) / (111 * math.cos(math.radians(lat))), 6)


def generate_window(plans: dict[str, dict], window: datetime, seed: int = 42) -> dict[str, list[dict]]:
    """All sessions starting in [window, window + 30 min), per city."""
    end = window + WINDOW
    zones = next(iter(plans.values()))["zones"]
    out: dict[str, list[dict]] = {c: [] for c in CITY_TZ}
    trips = [
        t
        for p in plans.values()
        for t in p["trips"]
        if window <= datetime.fromisoformat(t["start_utc"].replace("Z", "+00:00")) < end
    ]
    riders = {c: next((p["riders"][c] for p in plans.values() if p["riders"].get(c)), []) for c in CITY_TZ}
    for city in CITY_TZ:
        czones = [z for z in zones if z["city"] == city]
        ctrips = [t for t in trips if t["city"] == city]
        if czones and riders[city]:
            out[city] = _city_sessions(seed, window, city, czones, ctrips, riders[city])
    return out


def _city_sessions(seed: int, window: datetime, city: str, czones: list, ctrips: list, rider_ids: list) -> list[dict]:
    """All sessions of one city starting in the window."""
    rng = Rng(f"{seed}|{window.isoformat()}|{city}")
    incident = unit(seed, window.isoformat(), city, "incident") < 0.03
    ev: list[dict] = []

    def emit(kind, ts, sess, **kw):
        ev.append({"event_id": rng.id(), "event_type": kind, "event_ts": _iso(ts), "city": city, **sess, **kw})

    def session(rider_id, start, lat, lon, app_version=None):
        sid = rng.id()
        sess = {
            "session_id": sid,
            "rider_id": rider_id,
            "device_os": rng.weighted(OS),
            "app_version": app_version or rng.pick(("5.2.0", "5.3.1", "5.4.0")),
        }
        emit("app_open", start, sess, lat=lat, lon=lon)
        if rng.random() < (0.05 if incident else 0.004):
            emit("app_error", start + timedelta(seconds=rng.uniform(1, 20)), sess, error_code=rng.pick(ERRORS))
        return sess

    def map_views(sess, t, lat, lon, n, pins_lo, pins_hi):
        for _ in range(n):
            t += timedelta(seconds=rng.uniform(3, 25))
            pins = rng.randint(pins_lo, pins_hi)
            emit("map_view", t, sess, lat=lat, lon=lon, vehicles_visible=pins)
            for _ in range(pins):
                emit("vehicle_impression", t, sess, distance_m=rng.randint(20, 1200))
        return t

    # 1. sessions that became a real trip
    for trip in ctrips:
        ride = datetime.fromisoformat(trip["start_utc"].replace("Z", "+00:00"))
        ride_end = max(ride + timedelta(seconds=60), datetime.fromisoformat(trip["end_utc"].replace("Z", "+00:00")))
        t0 = ride - timedelta(seconds=rng.uniform(40, 240))
        sess = session(trip["rider_id"], t0, trip["lat"], trip["lon"], trip["app_version"])
        t = map_views(sess, t0, trip["lat"], trip["lon"], rng.randint(3, 8), 20, 60)
        emit(
            "search",
            t + timedelta(seconds=4),
            sess,
            lat=trip["lat"],
            lon=trip["lon"],
            nearest_vehicle_m=rng.randint(15, 190),
        )
        emit("vehicle_tap", t + timedelta(seconds=12), sess, vehicle_id=trip["vehicle_id"])
        if rng.random() < 0.06:
            emit(
                "unlock_attempt",
                ride - timedelta(seconds=25),
                sess,
                vehicle_id=trip["vehicle_id"],
                unlock_result="fail",
                fail_reason=rng.weighted(FAIL_REASONS),
            )
        emit("unlock_attempt", ride - timedelta(seconds=3), sess, vehicle_id=trip["vehicle_id"], unlock_result="ok")
        emit(
            "ride_start",
            ride,
            sess,
            trip_id=trip["trip_id"],
            vehicle_id=trip["vehicle_id"],
            lat=trip["lat"],
            lon=trip["lon"],
        )
        hb = ride + timedelta(seconds=15)
        while hb < ride_end and hb < ride + timedelta(minutes=40):
            emit("ride_heartbeat", hb, sess, trip_id=trip["trip_id"])
            hb += timedelta(seconds=15)
        emit("ride_end", ride_end, sess, trip_id=trip["trip_id"], vehicle_id=trip["vehicle_id"])
        emit(
            "payment",
            ride_end + timedelta(seconds=rng.uniform(5, 60)),
            sess,
            trip_id=trip["trip_id"],
            amount=trip["fare"],
            currency=trip["currency"],
            payment_method=trip["payment_method"],
            payment_status=trip["payment_status"],
        )
        emit("app_background", ride_end + timedelta(seconds=rng.uniform(60, 120)), sess)

    # 2. sessions that did not: proportional to the window's trips, shaped by hour and zone
    n = max(len(ctrips), 1)
    for z in czones:
        shortage = 0.6 + 1.2 * unit(seed, z["zone_id"], "shortage")  # some zones are chronically short
        share = len([1 for t in ctrips if abs(t["lat"] - z["lat"]) + abs(t["lon"] - z["lon"]) < 0.03]) / n or 1 / len(
            czones
        )
        local = window.astimezone(ZoneInfo(CITY_TZ[city]))
        base = n * share
        counts = {
            "unmet": base * unmet_share(city, local, shortage),
            "near_abandon": base * 0.25,
            "unlock_fail": base * 0.04,
            "browse": base * 3.0,
        }
        for kind, expect in counts.items():
            k = int(expect) + (rng.random() < expect - int(expect))
            for _ in range(k):
                t0 = window + timedelta(seconds=rng.uniform(0, WINDOW.total_seconds() - 1))
                lat, lon = _near(rng, z["lat"], z["lon"], 0.9)
                sess = session(rng.pick(rider_ids), t0, lat, lon)
                if kind == "browse":
                    t = map_views(sess, t0, lat, lon, rng.randint(2, 5), 20, 50)
                elif kind == "unmet":
                    t = map_views(sess, t0, lat, lon, rng.randint(2, 5), 0, 6)
                    for _ in range(rng.randint(1, 2)):
                        t += timedelta(seconds=rng.uniform(5, 30))
                        emit("search", t, sess, lat=lat, lon=lon, nearest_vehicle_m=rng.randint(220, 1100))
                elif kind == "near_abandon":
                    t = map_views(sess, t0, lat, lon, rng.randint(1, 4), 15, 40)
                    emit(
                        "search",
                        t + timedelta(seconds=5),
                        sess,
                        lat=lat,
                        lon=lon,
                        nearest_vehicle_m=rng.randint(40, 190),
                    )
                    t += timedelta(seconds=10)
                else:  # unlock_fail
                    t = map_views(sess, t0, lat, lon, 1, 15, 40)
                    vid = f"V{rng.randint(1, 2000):05d}"
                    emit(
                        "search",
                        t + timedelta(seconds=4),
                        sess,
                        lat=lat,
                        lon=lon,
                        nearest_vehicle_m=rng.randint(15, 150),
                    )
                    for _ in range(2):
                        t += timedelta(seconds=rng.uniform(10, 40))
                        emit(
                            "unlock_attempt",
                            t,
                            sess,
                            vehicle_id=vid,
                            unlock_result="fail",
                            fail_reason=rng.weighted(FAIL_REASONS),
                        )
                emit("app_background", t + timedelta(seconds=rng.uniform(5, 60)), sess)
    return ev


def write_window(ctx, plans: dict[str, dict], window: datetime) -> int:
    total = 0
    for city, events in generate_window(plans, window).items():
        if not events:
            continue
        body = gzip.compress("".join(json.dumps(e, separators=(",", ":")) + "\n" for e in events).encode(), 6, mtime=0)
        ctx.lake.put(blob_path(city, window), body)
        total += len(events)
    log.info("app_events %s: %d events", window.isoformat(), total)
    return total


def load_plans(ctx, window: datetime) -> dict[str, dict] | None:
    plans = {}
    for d in plan_dates(window):
        raw = ctx.lake.get(f"plan/trips/{d}.json")
        if raw is None:
            return None
        plans[d] = json.loads(raw)
    return plans


def run_scheduled(ctx, now: datetime) -> dict:
    """Timer: write every closed 30-minute window since the cursor (state/app_events.json). Waits (cursor stays)
    while a needed trip plan is missing, e.g. before the nightly run published today's."""
    target_end = floor_window(now - SETTLE)
    raw = ctx.state.get("app_events.json")
    cursor = datetime.fromisoformat(json.loads(raw)["next_window"]) if raw else target_end - WINDOW
    done, events, waiting = 0, 0, None
    while cursor < target_end and done < MAX_CATCH_UP:
        plans = load_plans(ctx, cursor)
        if plans is None:
            waiting = plan_dates(cursor)
            break
        events += write_window(ctx, plans, cursor)
        cursor += WINDOW
        done += 1
        ctx.state.put(
            "app_events.json", json.dumps({"next_window": cursor.isoformat(), "updated_at": now.isoformat()}).encode()
        )
    return {"windows": done, "events": events, "waiting_for_plans": waiting}


def run_backfill(ctx, start: datetime, end: datetime) -> dict:
    w, done, events = floor_window(start), 0, 0
    while w < end:
        plans = load_plans(ctx, w)
        if plans is None:
            raise ValueError(f"trip plans missing for {plan_dates(w)}")
        events += write_window(ctx, plans, w)
        w += WINDOW
        done += 1
    return {"windows": done, "events": events}
