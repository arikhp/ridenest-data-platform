"""ScootTrack Live: 1 Hz telemetry of the Tel Aviv fleet, produced to Event Hubs (Kafka protocol) in real time.

Each scooter takes one reading per second and uploads its last 10 readings every 10 seconds (one Kafka record per
upload, key = vehicle_id). Uploads are spread over the 10 seconds by a per-vehicle offset, so the stream is smooth:
5,000 scooters -> 500 records/s, 5,000 readings/s, ~18M readings/hour.

Deterministic: every reading is a pure function of (seed, vehicle, second), like the batch generator and the
10-minute mock API. Two consumers of the same session (preprod, prod) therefore load identical data, and replaying
a time range reproduces it exactly.

Fleet: the 795 Tel Aviv vehicles of the batch fleet (same ids, so they join to dim_vehicle; roster exported by
generator/ridenest_gen.py --export-fleet) plus pilot scooters VT00001.. up to --vehicles, spread over the same zones.

Behaviour per vehicle:
  * parked at a daily spot near its home zone (locked, speed 0); rides are round trips from that spot, so positions
    are continuous; ride probability follows Tel Aviv commute peaks (local time)
  * ~7% of rides go along the Tayelet (beach promenade, 15 km/h zone); some riders speed there
  * battery: 36-hour sawtooth; ~0.4% of vehicles have a failing pack (cell voltage spread grows during the day)
  * anomalies for the alert models: crash (accelerometer spike, then a fallen scooter), theft (moving while locked)

  python hf_gen.py --vehicles 500 --dry-run 3        # print 3 seconds of uploads, no Kafka
  python hf_gen.py --vehicles 5000                   # produce until stopped (env EVENTHUB_CONNECTION, KAFKA_*)
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import signal
import sys
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path
from zoneinfo import ZoneInfo

TLV_TZ = ZoneInfo("Asia/Jerusalem")
UPLOAD_EVERY = 10  # seconds of readings per upload
SLOT = 1800  # ride planning slot (seconds)
# Batch-fleet zone centres (generator/ridenest_gen.py ZONE_CENTRES["TLV"]); pilot vehicles use the same zones.
TLV_ZONES = {
    "TLV-Z1": (32.0905, 34.7820),  # Old North
    "TLV-Z2": (32.0640, 34.7770),  # Rothschild
    "TLV-Z3": (32.0505, 34.7680),  # Jaffa
    "TLV-Z4": (32.0575, 34.7720),  # Florentin
    "TLV-Z5": (32.1130, 34.8050),  # Ramat Aviv
}
# Tayelet: beach promenade from Jaffa port to the old Tel Aviv port (15 km/h zone).
TAYELET = ((32.0540, 34.7510), (32.0970, 34.7730))
TAYELET_LIMIT_KMH = 15
FIRMWARE = ("3.4.1", "3.5.0")


def unit(*parts) -> float:
    """Stable pseudo-random number in [0, 1) from the parts (independent of Python's hash seed)."""
    h = hashlib.blake2b("|".join(map(str, parts)).encode(), digest_size=8).digest()
    return int.from_bytes(h, "big") / 2**64


@dataclass(frozen=True)
class Vehicle:
    vehicle_id: str
    zone_id: str
    lat: float
    lon: float


def build_fleet(n: int, seed: int, roster_path: Path | None) -> list[Vehicle]:
    fleet: list[Vehicle] = []
    if roster_path and roster_path.exists():
        for r in json.loads(roster_path.read_text()):
            if r["city"] == "TLV":
                fleet.append(Vehicle(r["vehicle_id"], r["home_zone_id"], r["lat"], r["lon"]))
    fleet = sorted(fleet, key=lambda v: v.vehicle_id)[:n]
    zones = sorted(TLV_ZONES)
    i = 0
    while len(fleet) < n:
        i += 1
        z = zones[int(unit(seed, "pilot-zone", i) * len(zones))]
        fleet.append(Vehicle(f"VT{i:05d}", z, *TLV_ZONES[z]))
    return fleet


def jitter(lat: float, lon: float, u1: float, u2: float, km: float) -> tuple[float, float]:
    """A point within `km` of (lat, lon), denser towards the centre (u1 -> distance, u2 -> bearing)."""
    r, a = km * u1, 2 * math.pi * u2
    return lat + r * math.cos(a) / 111, lon + r * math.sin(a) / (111 * math.cos(math.radians(lat)))


def ride_probability(slot_start: int) -> float:
    local = datetime.fromtimestamp(slot_start, TLV_TZ)
    h = local.hour + local.minute / 60
    base = 0.03 if h < 6 else 0.14
    peak = 0.30 * math.exp(-((h - 8.5) ** 2) / 1.5) + 0.32 * math.exp(-((h - 18.0) ** 2) / 3.0)
    return min(0.6, base + peak)


Ride = tuple[int, int, tuple[float, float], bool, float]  # start, duration, turnaround point, tayelet, speed


@dataclass(frozen=True)
class Plan:
    spot: tuple[float, float]  # where the vehicle is parked this day
    ride: Ride | None  # starts in this slot, may run into the next one
    crash_at: int | None  # second of the crash during the ride
    theft: tuple[int, int, float] | None  # start, duration, bearing (radians)


@lru_cache(maxsize=80_000)
def raw_ride(seed: int, v: Vehicle, slot_start: int) -> Ride | None:
    """The ride this vehicle would start in the slot, before checking that it is back from its previous one."""
    if unit(seed, v.vehicle_id, slot_start, "ride") >= ride_probability(slot_start):
        return None
    dur = 360 + int(unit(seed, v.vehicle_id, slot_start, "dur") * 960)  # 6-22 minutes
    start = slot_start + int(unit(seed, v.vehicle_id, slot_start, "start") * SLOT)  # anywhere in the slot
    if unit(seed, v.vehicle_id, slot_start, "tayelet") < 0.07:
        f = unit(seed, v.vehicle_id, slot_start, "tay-f")
        far = (TAYELET[0][0] + (TAYELET[1][0] - TAYELET[0][0]) * f, TAYELET[0][1] + (TAYELET[1][1] - TAYELET[0][1]) * f)
        speeder = unit(seed, v.vehicle_id, slot_start, "speeder") < 0.35
        u = unit(seed, v.vehicle_id, slot_start, "spd")
        return start, dur, far, True, (18 + 7 * u) if speeder else (10 + 4 * u)
    other = sorted(TLV_ZONES)[int(unit(seed, v.vehicle_id, slot_start, "dest") * len(TLV_ZONES))]
    u_a, u_b = unit(seed, v.vehicle_id, slot_start, "d-a"), unit(seed, v.vehicle_id, slot_start, "d-b")
    far = jitter(*TLV_ZONES[other], u_a, u_b, 0.8)
    return start, dur, far, False, 13 + 9 * unit(seed, v.vehicle_id, slot_start, "spd")


def _end(r: Ride | None) -> int:
    return r[0] + r[1] if r else 0


@lru_cache(maxsize=40_000)
def plan(seed: int, v: Vehicle, slot_start: int) -> Plan:
    day = datetime.fromtimestamp(slot_start, TLV_TZ).date().isoformat()
    spot = jitter(v.lat, v.lon, unit(seed, v.vehicle_id, day, "spot-a"), unit(seed, v.vehicle_id, day, "spot-b"), 1.2)
    ride = raw_ride(seed, v, slot_start)
    prev = raw_ride(seed, v, slot_start - SLOT)
    if ride and _end(prev) > ride[0]:
        ride = None  # still out on the previous slot's ride
    crash_at = theft = None
    if ride and unit(seed, v.vehicle_id, slot_start, "crash") < 0.002:
        crash_at = ride[0] + int(ride[1] * (0.3 + 0.4 * unit(seed, v.vehicle_id, slot_start, "crash-t")))
    elif not ride and unit(seed, v.vehicle_id, slot_start, "theft") < 0.0006:
        # last 8 minutes of the slot: any ride of the previous slot (<= 22 min, started in it) has ended by then
        theft = (slot_start + 1320, 480, 2 * math.pi * unit(seed, v.vehicle_id, slot_start, "bearing"))
    return Plan(spot, ride, crash_at, theft)


def reading(seed: int, v: Vehicle, t: int) -> dict:
    """The reading vehicle v takes at UNIX second t."""
    slot = t - t % SLOT
    p = plan(seed, v, slot)
    lat, lon = p.spot
    speed = heading = 0.0
    locked, status, accel = True, "parked", 0.02 * unit(seed, v.vehicle_id, t, "acc")
    # a ride that started in this slot, or one from the previous slot that is still going
    active = next((q for q in (p, plan(seed, v, slot - SLOT)) if q.ride and q.ride[0] <= t < _end(q.ride)), None)
    if active:
        start, dur, far, _tayelet, base_speed = active.ride
        home = active.spot
        if active.crash_at is not None and t >= active.crash_at:  # fell over and stays down until the ride would end
            frac = (active.crash_at - start) / dur
            locked, status = False, "fallen"
            accel = 3.5 + 2.5 * unit(seed, v.vehicle_id, t, "spike") if t == active.crash_at else 0.05
        else:
            frac = (t - start) / dur
            locked, status = False, "riding"
            speed = max(0.0, base_speed * (0.85 + 0.3 * unit(seed, v.vehicle_id, t, "spd")))
            accel = 0.1 + 0.6 * unit(seed, v.vehicle_id, t, "acc")
        leg = 2 * frac if frac < 0.5 else 2 * (1 - frac)  # out and back: positions stay continuous
        lat = home[0] + (far[0] - home[0]) * leg
        lon = home[1] + (far[1] - home[1]) * leg
        if status == "riding":
            heading = math.degrees(math.atan2(far[1] - home[1], far[0] - home[0])) % 360
            heading = heading if frac < 0.5 else (heading + 180) % 360
    elif p.theft and t >= p.theft[0]:
        # carried 2 km while the lock reports "locked", then left there; ops recover it when the slot ends
        start, dur, bearing = p.theft
        km = 2.0 * min(1.0, (t - start) / dur)
        lat += km * math.cos(bearing) / 111
        lon += km * math.sin(bearing) / (111 * math.cos(math.radians(lat)))
        if t < start + dur:
            speed, heading = 6 + 8 * unit(seed, v.vehicle_id, t, "spd"), math.degrees(bearing) % 360
            accel = 0.3 + 0.5 * unit(seed, v.vehicle_id, t, "acc")
    # battery: 36-hour sawtooth per vehicle; failing packs drift apart during the (local) day
    phase = unit(seed, v.vehicle_id, "phase")
    battery = 100 - 92 * ((t / 129_600 + phase) % 1)
    cell_avg = 3.30 + 0.90 * battery / 100
    spread = 0.02 + 0.04 * unit(seed, v.vehicle_id, t // 600, "cell")
    if unit(seed, v.vehicle_id, "failing-pack") < 0.004:
        local_hour = datetime.fromtimestamp(t, TLV_TZ).hour
        spread += 0.10 + 0.30 * local_hour / 23
    return {
        "ts": datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "lat": round(lat, 6),
        "lon": round(lon, 6),
        "speed_kmh": round(speed, 1),
        "heading_deg": round(heading),
        "battery_pct": round(battery, 1),
        "cell_min_v": round(cell_avg - spread / 2, 3),
        "cell_max_v": round(cell_avg + spread / 2, 3),
        "accel_g": round(accel, 2),
        "locked": locked,
        "status": status,
    }


def upload(seed: int, v: Vehicle, t_end: int) -> dict:
    """The record vehicle v sends at UNIX second t_end: its readings of [t_end - 10, t_end)."""
    return {
        "vehicle_id": v.vehicle_id,
        "city": "TLV",
        "home_zone_id": v.zone_id,
        "firmware": FIRMWARE[unit(seed, v.vehicle_id, "fw") < 0.7],
        "sent_at": datetime.fromtimestamp(t_end, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "readings": [reading(seed, v, t) for t in range(t_end - UPLOAD_EVERY, t_end)],
    }


def upload_groups(seed: int, fleet: list[Vehicle]) -> list[list[Vehicle]]:
    """groups[k] = vehicles that upload at seconds where t % 10 == k."""
    groups: list[list[Vehicle]] = [[] for _ in range(UPLOAD_EVERY)]
    for v in fleet:
        groups[int(unit(seed, v.vehicle_id, "upload-offset") * UPLOAD_EVERY)].append(v)
    return groups


def kafka_producer():
    from confluent_kafka import Producer  # only needed when producing

    conn = os.environ["EVENTHUB_CONNECTION"]
    namespace = conn.split("Endpoint=sb://", 1)[1].split(".", 1)[0]
    return Producer(
        {
            "bootstrap.servers": os.environ.get("KAFKA_BOOTSTRAP", f"{namespace}.servicebus.windows.net:9093"),
            "security.protocol": "SASL_SSL",
            "sasl.mechanism": "PLAIN",
            "sasl.username": "$ConnectionString",
            "sasl.password": conn,
            "compression.type": "none",  # Event Hubs Standard rejects compressed batches (UNSUPPORTED_FOR_MESSAGE_FORMAT)
            "linger.ms": 100,
            "batch.size": 512_000,
            "acks": "1",
            "request.timeout.ms": 60_000,
            "metadata.max.age.ms": 180_000,
            "queue.buffering.max.messages": 200_000,
        }
    )


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--vehicles", type=int, default=int(os.environ.get("HF_VEHICLES", "5000")))
    ap.add_argument("--seed", type=int, default=int(os.environ.get("HF_SEED", "42")))
    ap.add_argument("--roster", type=Path, default=Path(__file__).with_name("fleet_roster.json"))
    ap.add_argument("--topic", default=os.environ.get("KAFKA_TOPIC", "tlv-telemetry"))
    ap.add_argument(
        "--dry-run", type=int, metavar="SECONDS", help="print the uploads of N seconds instead of producing"
    )
    ap.add_argument(
        "--duration-min",
        type=float,
        default=float(os.environ.get("HF_DURATION_MIN", "0")),
        help="stop producing after N minutes, then idle (a Container App would restart an exited process)",
    )
    args = ap.parse_args()

    fleet = build_fleet(args.vehicles, args.seed, args.roster)
    groups = upload_groups(args.seed, fleet)
    now = int(time.time())
    if args.dry_run:
        for t in range(now, now + args.dry_run):
            for v in groups[t % UPLOAD_EVERY]:
                print(json.dumps(upload(args.seed, v, t), separators=(",", ":")))
        return 0

    producer = kafka_producer()
    stop = False

    def _stop(*_):
        nonlocal stop
        stop = True

    signal.signal(signal.SIGTERM, _stop)
    signal.signal(signal.SIGINT, _stop)
    errors, last_error = 0, ""

    def on_delivery(err, _msg):
        nonlocal errors, last_error
        if err is not None:
            errors += 1
            last_error = str(err)

    print(f"producing {len(fleet)} vehicles -> {args.topic} (~{len(fleet)} readings/s)", flush=True)
    t, sent, readings, lag_max, t_log = now + 1, 0, 0, 0.0, time.time()
    t_stop = now + int(args.duration_min * 60) if args.duration_min > 0 else None
    while not stop and (t_stop is None or t < t_stop):
        wait = t - time.time()
        if wait > 0:
            time.sleep(wait)
        lag_max = max(lag_max, -wait)
        for v in groups[t % UPLOAD_EVERY]:
            rec = upload(args.seed, v, t)
            while True:
                try:
                    producer.produce(
                        args.topic,
                        key=v.vehicle_id,
                        value=json.dumps(rec, separators=(",", ":")),
                        on_delivery=on_delivery,
                    )
                    break
                except BufferError:
                    producer.poll(0.5)
            sent += 1
            readings += len(rec["readings"])
        producer.poll(0)
        t += 1
        if time.time() - t_log >= 60:
            print(
                f"{datetime.now(timezone.utc):%H:%M:%S} sent {sent} uploads / {readings} readings in the last minute, "
                f"max lag {lag_max:.1f}s, delivery errors {errors}{f' ({last_error})' if errors else ''}, queue {len(producer)}",
                flush=True,
            )
            sent = readings = errors = 0
            lag_max, t_log = 0.0, time.time()
    producer.flush(30)
    print(
        f"stopped producing at {datetime.fromtimestamp(t, timezone.utc):%H:%M:%S}Z, {errors} delivery errors",
        flush=True,
    )
    while t_stop is not None and not stop:  # session over: stay idle until the session tears the app down
        time.sleep(5)
    return 0


if __name__ == "__main__":
    sys.exit(main())
