import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import type { City, CityRevenueRow, DailyRow, FleetRow, Freshness, Live, MaintenanceRow, Me, MonthlyRow, RetentionRow, Summary, ZoneRow } from "./api";
import { DailyTrend, FleetEfficiency, MaintenanceByIssue, MonthlyRevenue, RetentionCurves, RevenueByCity } from "./charts";
import { Badge, Card, Kpi, Segmented, State } from "./components";
import { ago, change, dayLong, dec1, eur, eurCompact, num, pct } from "./format";
import { describe, STATUS_LABEL, worst } from "./freshness";
import { CITY_COLOR, CITY_NAME } from "./theme";
import { useApi } from "./useApi";
import { LogoMark } from "./Logo";
import Welcome from "./Welcome";

type Preset = "7" | "30" | "90" | "365";
const PRESETS: { value: Preset; label: string }[] = [
  { value: "7", label: "7 days" }, { value: "30", label: "30 days" }, { value: "90", label: "90 days" }, { value: "365", label: "12 months" },
];
const CITIES: { value: City; label: string }[] = (["ALL", "TLV", "BER", "LIS"] as City[]).map((c) => ({ value: c, label: CITY_NAME[c] }));
const LIVE_POLL_MS = 60_000;
// MapLibre is large: load it only when the map section renders, so the KPIs appear first.
const MapView = lazy(() => import("./MapView"));

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

type Theme = "light" | "dark";
function savedTheme(): Theme {
  try { return localStorage.getItem("rn-theme") === "dark" ? "dark" : "light"; } catch { return "light"; }
}

export default function App() {
  const [theme, setTheme] = useState<Theme>(savedTheme);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem("rn-theme", theme); } catch { /* private mode */ }
  }, [theme]);
  const [preset, setPreset] = useState<Preset>("30");
  const [city, setCity] = useState<City>("ALL");
  const fresh = useApi<Freshness>("/api/freshness", {}, LIVE_POLL_MS);
  const me = useApi<Me>("/api/me", {});
  const last = fresh.data?.last_day;
  const params = useMemo(() => (last ? { city, start: addDays(last, -(Number(preset) - 1)), end: last } : null), [city, preset, last]);
  const p = params ?? { city };

  const summary = useApi<Summary>("/api/summary", p);
  const daily = useApi<{ rows: DailyRow[] }>("/api/daily", p);
  const byCity = useApi<{ rows: CityRevenueRow[] }>("/api/revenue/by-city", p);
  const monthly = useApi<{ rows: MonthlyRow[] }>("/api/revenue/monthly", p);
  const zones = useApi<{ rows: ZoneRow[] }>("/api/zones/top", { ...p, limit: 8 });
  const fleet = useApi<{ rows: FleetRow[] }>("/api/fleet", p);
  const maint = useApi<{ rows: MaintenanceRow[] }>("/api/maintenance", p);
  const retention = useApi<{ rows: RetentionRow[] }>("/api/retention", p);
  const live = useApi<Live>("/api/live", {}, LIVE_POLL_MS);

  const env = me.data?.env ?? "";
  const cur = summary.data?.current;
  const prior = summary.data?.prior;
  const overall = fresh.data ? worst(fresh.data.sources.map((s) => s.status)) : "missing";
  const periodLabel = params ? `${dayLong(params.start)} – ${dayLong(params.end)}` : "";
  const stream = fresh.data?.sources.filter((s) => s.kind === "stream") ?? [];
  const liveAge = stream.length ? Math.max(...stream.map((s) => s.age_minutes ?? Infinity)) : null;

  return (
    <div className="page">
      <Welcome name={me.data?.display_name ?? me.data?.name} ready={!!summary.data && !me.loading} asOf={last ? dayLong(last) : undefined} />
      <header className="top">
        <div className="brand">
          <LogoMark size={42} />
          <div>
            <h1>RideNest Executive Overview</h1>
            <p className="sub">E-scooter &amp; e-bike rental · Tel Aviv · Berlin · Lisbon</p>
          </div>
          {env && env !== "prod" && <span className={`env env-${env}`}>{env}</span>}
        </div>
        <div className="top-right">
          {fresh.data && (
            <Badge status={overall} title={fresh.data.sources.map(describe).join("\n")}>
              {STATUS_LABEL[overall]} · {fresh.data.sources.map(describe).join(" · ")}
            </Badge>
          )}
          <button className="theme-toggle" onClick={() => setTheme(theme === "light" ? "dark" : "light")}
            aria-label={theme === "light" ? "Switch to dark theme" : "Switch to light theme"} title={theme === "light" ? "Dark theme" : "Light theme"}>
            {theme === "light" ? "☾" : "☀"}
          </button>
          {me.data?.name && <span className="user" title={`Signed in with Microsoft Entra ID as ${me.data.name}`}>{me.data.display_name ?? me.data.name}</span>}
        </div>
      </header>

      <div className="filters">
        <Segmented label="Period" value={preset} options={PRESETS} onChange={setPreset} />
        <Segmented label="City" value={city} options={CITIES} onChange={setCity} />
        <span className="period">{periodLabel}</span>
      </div>

      <section className="kpis">
        <Kpi label="Collected revenue" value={eurCompact(cur?.collected_eur)} delta={change(cur?.collected_eur, prior?.collected_eur)} />
        <Kpi label="Trips" value={num(cur?.trips)} delta={change(cur?.trips, prior?.trips)} />
        <Kpi label="Active riders / day" value={num(cur?.avg_daily_active_riders)} delta={change(cur?.avg_daily_active_riders, prior?.avg_daily_active_riders)} />
        <Kpi label="Average fare" value={eur(cur?.avg_fare_eur)} delta={change(cur?.avg_fare_eur, prior?.avg_fare_eur)} />
        <Kpi label="Collection rate" value={pct(cur?.collection_rate)} delta={change(cur?.collection_rate, prior?.collection_rate)} />
        <Kpi label="Trips per vehicle / day" value={dec1(cur?.trips_per_deployable_vehicle)} delta={change(cur?.trips_per_deployable_vehicle, prior?.trips_per_deployable_vehicle)} />
      </section>

      <Card
        title="Right now"
        subtitle="Live fleet status and weather, refreshed every minute"
        className="live"
        right={fresh.data && (stream.length
          ? <Badge status={worst(stream.map((s) => s.status))}>Updated {ago(liveAge)}</Badge>
          : <Badge status="missing">No live data</Badge>)}
      >
        <State loading={live.loading} error={live.error} empty={!live.data} height={120}>
          <div className="live-grid">
            {(["TLV", "BER", "LIS"] as const).filter((c) => city === "ALL" || c === city).map((c) => {
              const f = live.data?.fleet.find((r) => r.city_code === c);
              const w = live.data?.weather.find((r) => r.city_code === c);
              return (
                <div className="live-city" key={c} style={{ borderTopColor: CITY_COLOR[c] }}>
                  <div className="live-head">
                    <strong>{CITY_NAME[c]}</strong>
                    {w ? <span className="weather">{w.temperature_c.toFixed(0)}°C · {w.weather_group}{w.precipitation_mm > 0 ? ` · ${w.precipitation_mm} mm` : ""}</span> : <span className="weather muted">no weather</span>}
                  </div>
                  {f ? (
                    <div className="live-stats">
                      <div><span className="big">{num(f.vehicles_in_ride)}</span><span>in a ride</span></div>
                      <div><span className="big">{num(f.vehicles_available)}</span><span>available</span></div>
                      <div><span className={`big ${f.vehicles_low_battery / Math.max(f.vehicles_reporting, 1) > 0.15 ? "warn-text" : ""}`}>{num(f.vehicles_low_battery)}</span><span>battery &lt; 20%</span></div>
                      <div><span className="big">{dec1(f.avg_battery_pct)}%</span><span>avg battery</span></div>
                    </div>
                  ) : (
                    <p className="muted small">No vehicle readings in the last 2 hours.</p>
                  )}
                </div>
              );
            })}
          </div>
        </State>
      </Card>

      <Card title="Map" subtitle="Where trips start and end over the selected period, and where every vehicle is right now" className="map-card">
        {params ? (
          <Suspense fallback={<div className="state skeleton" style={{ minHeight: 460 }} />}>
            <MapView city={city} start={params.start} end={params.end} />
          </Suspense>
        ) : <div className="state skeleton" style={{ minHeight: 460 }} />}
      </Card>

      <div className="grid g-2-1">
        <Card title="Daily revenue and trips" subtitle={`${CITY_NAME[city]} · ${periodLabel}`}>
          <State loading={daily.loading} error={daily.error} empty={!daily.data?.rows.length}>
            <DailyTrend rows={daily.data?.rows ?? []} />
          </State>
        </Card>
        <Card title="Revenue by city" subtitle={periodLabel}>
          <State loading={byCity.loading} error={byCity.error} empty={!byCity.data?.rows.length}>
            <RevenueByCity rows={byCity.data?.rows ?? []} />
          </State>
        </Card>
      </div>

      <div className="grid g-1-1">
        <Card title="Monthly revenue" subtitle="Last 13 months · lighter bars are partial months">
          <State loading={monthly.loading} error={monthly.error} empty={!monthly.data?.rows.length}>
            <MonthlyRevenue rows={monthly.data?.rows ?? []} />
          </State>
        </Card>
        <Card title="Fleet efficiency" subtitle="Trips per deployable vehicle and share of the day on a trip">
          <State loading={fleet.loading} error={fleet.error} empty={!fleet.data?.rows.length}>
            <FleetEfficiency rows={fleet.data?.rows ?? []} />
          </State>
        </Card>
      </div>

      <div className="grid g-1-1-1">
        <Card title="Top start zones" subtitle={`By trips · ${periodLabel}`}>
          <State loading={zones.loading} error={zones.error} empty={!zones.data?.rows.length}>
            <ZonesTable rows={zones.data?.rows ?? []} />
          </State>
        </Card>
        <Card title="Maintenance cost by issue" subtitle="Months in the selected period">
          <State loading={maint.loading} error={maint.error} empty={!maint.data?.rows.length}>
            <MaintenanceByIssue rows={maint.data?.rows ?? []} />
          </State>
        </Card>
        <Card title="Rider retention" subtitle="Share of each monthly cohort riding again, months 0–6">
          <State loading={retention.loading} error={retention.error} empty={!retention.data?.rows.length} emptyText="Not enough history yet: retention needs at least one full cohort month after the first month of data.">
            <RetentionCurves rows={retention.data?.rows ?? []} />
          </State>
        </Card>
      </div>

      <footer className="foot">
        Data: Snowflake GOLD (dbt), refreshed nightly; live fleet and weather from the 10-minute API ingestion.
        {fresh.data && <> History {dayLong(fresh.data.first_day)} – {dayLong(fresh.data.last_day)}.</>}
      </footer>
    </div>
  );
}

function ZonesTable({ rows }: { rows: ZoneRow[] }) {
  const max = Math.max(...rows.map((r) => r.trips), 1);
  return (
    <table className="zones">
      <thead><tr><th>Zone</th><th className="r">Trips</th><th className="r">Revenue</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.zone_id}>
            <td>
              <div className="zone-name"><i style={{ background: CITY_COLOR[r.city_code] }} />{r.zone_name}<span className="muted"> · {CITY_NAME[r.city_code] ?? r.city_code}</span></div>
              <div className="bar"><span style={{ width: `${(r.trips / max) * 100}%`, background: CITY_COLOR[r.city_code] }} /></div>
            </td>
            <td className="r">{num(r.trips)}</td>
            <td className="r">{eurCompact(r.collected_eur)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
