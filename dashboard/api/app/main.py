"""RideNest executive dashboard API (FastAPI). Serves the React build too, so one container is the whole app.

Auth: Container Apps built-in Entra sign-in sits in front of the container and only lets assigned users through;
it passes the user as X-MS-CLIENT-PRINCIPAL-NAME. /api/health is the only path open without sign-in (CI smoke
tests) and returns no business data.
"""

import base64
import binascii
import contextvars
import json
import logging
import time
from datetime import UTC, date, datetime, timedelta
from typing import Annotated, Any

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from . import admin, history, nightly, spend, volume
from . import queries as q
from .cache import TTLCache
from .db import QueryRunner, Snowflake
from .freshness import evaluate, overall
from .settings import settings

log = logging.getLogger("dashboard")
CITIES = ("ALL", "TLV", "BER", "LIS")
MAX_RANGE_DAYS = 400

app = FastAPI(title="RideNest executive dashboard", docs_url=None, redoc_url=None, openapi_url=None)
cache = TTLCache()
_db: QueryRunner | None = None


def get_db() -> QueryRunner:
    global _db
    if _db is None:
        _db = Snowflake(settings)
    return _db


Db = Annotated[QueryRunner, Depends(get_db)]


def _key(sql: str, params: dict[str, Any]) -> tuple:
    return (sql, tuple(sorted((k, str(v)) for k, v in params.items())))


# Refresh button: a request with ?refresh=1 re-reads anything cached more than a minute ago. The minute floor means a
# viewer hammering the button (or several viewers at once) still shares one set of Snowflake queries.
REFRESH_FLOOR_S = 60.0
_refreshing: contextvars.ContextVar[bool] = contextvars.ContextVar("refreshing", default=False)


@app.middleware("http")
async def refresh_flag(request: Request, call_next):
    token = _refreshing.set(request.query_params.get("refresh") == "1")
    try:
        return await call_next(request)
    finally:
        _refreshing.reset(token)


def run(db: QueryRunner, sql: str, ttl: float | None = None, **params: Any) -> list[dict[str, Any]]:
    return cache.get_or_set(
        _key(sql, params),
        settings.cache_ttl_s if ttl is None else ttl,
        lambda: db.query(sql, params),
        REFRESH_FLOOR_S if _refreshing.get() else None,
    )


# Admin screen: a viewer may ask for a fresh check (?fresh=1) when something looks late, at most once a minute overall.
ADMIN_FRESH_EVERY_S = 60.0
_admin_forced_at = -1e9


def data_range(db: QueryRunner) -> tuple[date, date]:
    r = run(db, q.DATA_RANGE)[0]
    if not r.get("last_day"):
        raise HTTPException(503, "no data loaded yet")
    return date.fromisoformat(r["first_day"]), date.fromisoformat(r["last_day"])


class Period:
    """?city=&start=&end= (dates). Default: the 30 days ending on the newest day with data."""

    def __init__(
        self,
        db: Db,
        city: Annotated[str, Query(pattern="^(ALL|TLV|BER|LIS)$")] = "ALL",
        start: date | None = None,
        end: date | None = None,
    ):
        first, last = data_range(db)
        self.end = min(end or last, last)
        self.start = start or (self.end - timedelta(days=29))
        if self.start > self.end:
            raise HTTPException(422, "start must not be after end")
        if (self.end - self.start).days > MAX_RANGE_DAYS:
            raise HTTPException(422, f"range is limited to {MAX_RANGE_DAYS} days")
        self.city = city
        self.first_day, self.last_day = first, last

    @property
    def previous(self) -> tuple[date, date]:
        span = (self.end - self.start).days + 1
        return self.start - timedelta(days=span), self.start - timedelta(days=1)

    def params(self) -> dict[str, Any]:
        return {"city": self.city, "start": self.start, "end": self.end}

    def meta(self) -> dict[str, Any]:
        return {"city": self.city, "start": self.start.isoformat(), "end": self.end.isoformat()}


P = Annotated[Period, Depends()]


@app.exception_handler(Exception)
async def unhandled(_: Request, exc: Exception):
    log.exception("request failed: %s", exc)
    return JSONResponse({"detail": "internal error"}, status_code=500)


@app.get("/api/health")
def health(db: Db):
    try:
        fresh = evaluate(run(db, q.FRESHNESS, ttl=settings.live_cache_ttl_s))
    except Exception as exc:  # health must answer even when Snowflake doesn't
        log.warning("health: snowflake unavailable: %s", exc)
        return JSONResponse({"status": "degraded", "env": settings.env, "snowflake": "error"}, status_code=503)
    return {
        "status": "ok",
        "env": settings.env,
        "snowflake": "ok",
        "freshness": overall(fresh),
        "sources": [
            {k: f[k] for k in ("source", "kind", "latest_data_at_utc", "age_minutes", "status")} for f in fresh
        ],
    }


def display_name(principal_b64: str | None) -> str | None:
    """The `name` claim from Easy Auth's X-MS-CLIENT-PRINCIPAL (base64 JSON); None if absent or malformed."""
    if not principal_b64:
        return None
    try:
        claims = json.loads(base64.b64decode(principal_b64)).get("claims", [])
    except (ValueError, binascii.Error, AttributeError):
        return None
    for c in claims if isinstance(claims, list) else []:
        if isinstance(c, dict) and c.get("typ") == "name" and isinstance(c.get("val"), str) and c["val"].strip():
            return c["val"].strip()[:100]
    return None


@app.get("/api/me")
def me(request: Request):
    return {
        "name": request.headers.get("x-ms-client-principal-name"),
        "display_name": display_name(request.headers.get("x-ms-client-principal")),
        "env": settings.env,
    }


@app.get("/api/freshness")
def freshness(db: Db):
    fresh = evaluate(run(db, q.FRESHNESS, ttl=settings.live_cache_ttl_s))
    first, last = data_range(db)
    return {"overall": overall(fresh), "sources": fresh, "first_day": first.isoformat(), "last_day": last.isoformat()}


@app.get("/api/summary")
def summary(db: Db, p: P):
    cur = {**run(db, q.KPI_TOTALS, **p.params())[0], **run(db, q.FLEET_TOTALS, **p.params())[0]}
    ps, pe = p.previous
    prev_params = {"city": p.city, "start": ps, "end": pe}
    prev = {**run(db, q.KPI_TOTALS, **prev_params)[0], **run(db, q.FLEET_TOTALS, **prev_params)[0]}
    return {
        "period": p.meta(),
        "previous": {"start": ps.isoformat(), "end": pe.isoformat()},
        "current": cur,
        "prior": prev,
    }


@app.get("/api/daily")
def daily(db: Db, p: P):
    return {"period": p.meta(), "rows": run(db, q.KPI_DAILY, **p.params())}


@app.get("/api/revenue/by-city")
def revenue_by_city(db: Db, p: P):
    return {"period": p.meta(), "rows": run(db, q.REVENUE_BY_CITY, start=p.start, end=p.end)}


@app.get("/api/revenue/monthly")
def revenue_monthly(db: Db, p: P):
    return {"period": p.meta(), "rows": run(db, q.REVENUE_MONTHLY, city=p.city, end=p.end)}


@app.get("/api/zones/top")
def top_zones(db: Db, p: P, limit: Annotated[int, Query(ge=1, le=25)] = 10):
    return {"period": p.meta(), "rows": run(db, q.TOP_ZONES, limit=limit, **p.params())}


@app.get("/api/fleet")
def fleet(db: Db, p: P):
    return {"period": p.meta(), "rows": run(db, q.FLEET_DAILY, **p.params())}


@app.get("/api/maintenance")
def maintenance(db: Db, p: P):
    return {"period": p.meta(), "rows": run(db, q.MAINTENANCE_BY_ISSUE, **p.params())}


@app.get("/api/retention")
def retention(db: Db, p: P):
    return {"period": p.meta(), "rows": run(db, q.RETENTION, city=p.city, end=p.end)}


@app.get("/api/live")
def live(db: Db):
    ttl = settings.live_cache_ttl_s
    return {"fleet": run(db, q.FLEET_LIVE, ttl=ttl), "weather": run(db, q.WEATHER_LIVE, ttl=ttl)}


MapCity = Annotated[str, Query(pattern="^(TLV|BER|LIS)$")]


def _feature(geometry: dict[str, Any], **props: Any) -> dict[str, Any]:
    return {"type": "Feature", "geometry": geometry, "properties": props}


@app.get("/api/map/demand")
def map_demand(db: Db, p: P, map_city: Annotated[MapCity, Query(alias="map_city")]):
    rows = run(db, q.MAP_DEMAND, city=map_city, start=p.start, end=p.end, min_trips=q.MIN_CELL_TRIPS)
    features = [
        _feature(json.loads(r["boundary"]), h3=r["h3_cell"], starts=r["trips_started"], ends=r["trips_ended"])
        for r in rows
    ]
    return {
        "period": {**p.meta(), "city": map_city},
        "min_trips": q.MIN_CELL_TRIPS,
        "geojson": {"type": "FeatureCollection", "features": features},
    }


@app.get("/api/map/vehicles")
def map_vehicles(db: Db, map_city: Annotated[MapCity, Query(alias="map_city")]):
    rows = run(db, q.MAP_VEHICLES, ttl=settings.live_cache_ttl_s, city=map_city)
    features = [
        _feature(
            {"type": "Point", "coordinates": [r["lon"], r["lat"]]},
            id=r["vehicle_id"],
            type=r["vehicle_type"],
            status=r["status"],
            battery=r["battery_pct"],
            at=r["reading_at_utc"],
        )
        for r in rows
    ]
    return {"city": map_city, "geojson": {"type": "FeatureCollection", "features": features}}


@app.get("/api/demand")
def demand(db: Db, city: Annotated[str, Query(pattern="^(ALL|TLV|BER|LIS)$")] = "ALL"):
    """Lost-rides radar: last 24 h and last hour per city, the 30-minute trend and the zones to rebalance.
    `summary` is null until the first app-clickstream window has been modelled."""
    ttl = settings.live_cache_ttl_s
    rows = run(db, q.DEMAND_SUMMARY, ttl=ttl, city=city)
    periods = {r["period"]: r for r in rows if r.get("period")}
    if not periods:
        return {"city": city, "summary": None, "trend": [], "zones": []}
    return {
        "city": city,
        "summary": {"last_24h": periods.get("last_24h"), "last_hour": periods.get("last_hour")},
        "trend": run(db, q.DEMAND_TREND, ttl=ttl, city=city),
        "zones": run(db, q.DEMAND_ZONES, ttl=ttl, city=city),
    }


@app.get("/api/demand/hex")
def demand_hex(db: Db, map_city: Annotated[MapCity, Query(alias="map_city")]):
    rows = run(db, q.DEMAND_HEX, ttl=settings.live_cache_ttl_s, city=map_city)
    features = [
        _feature(
            json.loads(r["boundary"]),
            h3=r["h3_cell"],
            searches=r["searching_sessions"],
            unmet=r["unmet_sessions"],
            rate=r["unmet_search_rate"],
        )
        for r in rows
    ]
    return {"city": map_city, "geojson": {"type": "FeatureCollection", "features": features}}


@app.get("/api/admin/objects")
def admin_objects(db: Db, fresh: bool = False):
    """Admin screen: every pipe, table, dynamic table and view of this env with its last refresh and status.
    Each metadata query is optional: if the role can't see one kind yet, the others still show.
    Cached 5 min so several viewers share one set of queries (each wakes the BI warehouse). `fresh=1` skips the cache
    (rate-limited): the screen asks for it before showing anything as late, so a stale cache never shows a false alarm."""
    global _admin_forced_at
    ttl = 300.0
    warnings: list[str] = []
    if fresh and time.monotonic() - _admin_forced_at >= ADMIN_FRESH_EVERY_S:
        _admin_forced_at = time.monotonic()
        for sql in (q.ADMIN_TABLES, q.ADMIN_PIPES, q.ADMIN_DYNAMIC_TABLES):
            cache.forget(_key(sql, {}))
        for p in run(db, q.ADMIN_PIPES, ttl=ttl):
            cache.forget(
                _key(q.ADMIN_PIPE_STATUS, {"pipe": f"{p['pipe_catalog']}.{p['pipe_schema']}.{p['pipe_name']}"})
            )

    def safe(sql: str, what: str, ttl_s: float = ttl, warn: bool = True, **params: Any) -> list[dict[str, Any]]:
        try:
            return run(db, sql, ttl=ttl_s, **params)
        except Exception as exc:  # noqa: BLE001 - shown on the screen instead of failing the whole page
            log.warning("admin metadata %s failed: %s", what, exc)
            if warn:
                warnings.append(f"Could not read {what}.")
            return []

    tables = safe(q.ADMIN_TABLES, "tables")
    pipes = safe(q.ADMIN_PIPES, "pipes")
    for p in pipes:
        fq = f"{p['pipe_catalog']}.{p['pipe_schema']}.{p['pipe_name']}"
        st = safe(q.ADMIN_PIPE_STATUS, f"the status of {p['pipe_name']}", pipe=fq)
        p["status"] = st[0]["status"] if st else None
    dynamic = safe(q.ADMIN_DYNAMIC_TABLES, "dynamic tables")
    refs: dict[tuple[str, str], list[tuple[str, str]]] = {}
    for t in tables:
        if t.get("table_type") == "VIEW":
            key = (t["table_schema"], t["table_name"])
            rows = safe(
                q.ADMIN_VIEW_REFS,
                f"what {key[1]} reads",
                3600,
                False,
                database=settings.snowflake_database,
                schema=key[0],
                name=key[1],
            )
            refs[key] = [(r["referenced_schema_name"], r["referenced_object_name"]) for r in rows]
    out = admin.build(settings.env, datetime.now(UTC), tables, pipes, dynamic, refs)
    for o in out["objects"]:
        o["url"] = admin.snowsight_url(
            settings.snowflake_account, settings.snowflake_database, o["schema"], o["name"], o["kind"]
        )
    out["warnings"] = warnings
    return out


@app.get("/api/admin/history")
def admin_history(db: Db):
    """Last 24 h of loads (BRONZE tables and their pipes) and dynamic-table refreshes, in 48 half-hour bins."""
    ttl = 1800.0
    warnings: list[str] = []
    events: list = []
    try:
        tables = run(db, q.ADMIN_TABLES, ttl=900.0)
    except Exception as exc:  # noqa: BLE001
        log.warning("admin history tables failed: %s", exc)
        tables = []
    for t in tables:
        if t.get("table_schema") == "BRONZE" and t.get("table_type") != "VIEW":
            key = f"BRONZE.{t['table_name']}"
            try:
                events += history.copy_events(key, run(db, q.ADMIN_COPY_HISTORY, ttl=ttl, table=key))
            except Exception as exc:  # noqa: BLE001
                log.warning("admin copy history %s failed: %s", key, exc)
                warnings.append(f"Could not read the load history of {t['table_name']}.")
    try:
        events += history.dt_events(run(db, q.ADMIN_DT_HISTORY, ttl=ttl))
    except Exception as exc:  # noqa: BLE001
        log.warning("admin dynamic table history failed: %s", exc)
        warnings.append("Could not read the dynamic table refresh history.")
    now = datetime.now(UTC)
    start, end = history.window(now)
    return {
        "start": start.isoformat(),
        "end": end.isoformat(),
        "bin_minutes": history.BIN_MIN,
        "objects": history.bin_events(now, events),
        "warnings": warnings,
    }


def _bronze_tables(db: QueryRunner) -> list[str]:
    tables = run(db, q.ADMIN_TABLES, ttl=900.0)
    return sorted(
        t["table_name"] for t in tables if t.get("table_schema") == "BRONZE" and t.get("table_type") != "VIEW"
    )


@app.get("/api/admin/volume")
def admin_volume(db: Db):
    """Rows loaded per BRONZE table per day (14 days) and whether the latest day is far below normal."""
    now = datetime.now(UTC)
    warnings: list[str] = []
    out = []
    try:
        names = _bronze_tables(db)
    except Exception as exc:  # noqa: BLE001
        log.warning("admin volume tables failed: %s", exc)
        names, warnings = [], ["Could not list the BRONZE tables."]
    for name in names:
        try:
            rows = run(db, q.ADMIN_COPY_HISTORY, ttl=1800.0, table=f"BRONZE.{name}")
        except Exception as exc:  # noqa: BLE001
            log.warning("admin volume %s failed: %s", name, exc)
            warnings.append(f"Could not read the load history of {name}.")
            continue
        days = volume.daily(rows, now.date())
        out.append(
            {"name": name, "continuous": volume.continuous(name), "days": days, **volume.assess(name, days, now)}
        )
    return {"tables": out, "warnings": warnings, "low_ratio": volume.LOW}


_nightly_steps: dict[int, dict | None] = {}


@app.get("/api/admin/nightly")
def admin_nightly():
    """The last 14 nightly runs of this env (GitHub Actions `daily`), with each step's duration."""
    try:
        return cache.get_or_set(
            ("nightly", settings.env),
            1800.0,
            lambda: nightly.history(settings.github_repo, settings.env, nightly.github_fetch, _nightly_steps),
            REFRESH_FLOOR_S if _refreshing.get() else None,
        ) | {"warnings": []}
    except Exception as exc:  # noqa: BLE001 - GitHub down or rate-limited: say so on the screen
        log.warning("admin nightly failed: %s", exc)
        return {
            "nights": [],
            "typical_minutes": None,
            "failed": 0,
            "warnings": ["Could not reach GitHub for the run history."],
        }


@app.get("/api/admin/spend")
def admin_spend(db: Db):
    """This env's Snowflake resource monitors: credits used this cycle, quota and the end-of-cycle projection."""
    try:
        rows = run(db, q.ADMIN_RESOURCE_MONITORS, ttl=900.0)
    except Exception as exc:  # noqa: BLE001
        log.warning("admin spend failed: %s", exc)
        return {"monitors": [], "warnings": ["Could not read the credit monitors."]}
    return {"monitors": spend.monitors(rows, settings.env, datetime.now(UTC)), "warnings": []}


# ---- React build (dashboard/web/dist), with SPA fallback ----
if (settings.static_dir / "index.html").exists():
    app.mount("/assets", StaticFiles(directory=settings.static_dir / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        if path.startswith("api/"):
            raise HTTPException(404)
        f = settings.static_dir / path
        if path and f.is_file() and settings.static_dir in f.resolve().parents:
            return FileResponse(f)
        return FileResponse(settings.static_dir / "index.html", headers={"Cache-Control": "no-cache"})
