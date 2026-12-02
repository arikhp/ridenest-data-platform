import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { City, CityRevenueRow, DailyRow, FleetRow, Freshness, Live, MaintenanceRow, Me, MonthlyRow, RetentionRow, Summary, ZoneRow } from "./api";
import { DailyTrend, FleetEfficiency, MaintenanceByIssue, MonthlyRevenue, RetentionCurves } from "./charts";
import { Badge, Card, Kpi, Segmented, State } from "./components";
import { ago, change, dayLong, dec1, eur, eurCompact, num, pct } from "./format";
import { describe, STATUS_LABEL, worst } from "./freshness";
import { CITY_COLOR, CITY_NAME } from "./theme";
import { useApi } from "./useApi";
import { Icon, type IconName } from "./icons";
import Demand from "./Demand";
import Sidebar from "./Sidebar";
import Topbar from "./Topbar";
import { useTheme } from "./useTheme";
import Welcome from "./Welcome";

type Preset = "7" | "30" | "90" | "365";
const PRESETS: { value: Preset; label: string }[] = [
  { value: "7", label: "7 days" }, { value: "30", label: "30 days" }, { value: "90", label: "90 days" }, { value: "365", label: "12 months" },
];
const CITIES: { value: City; label: string }[] = (["ALL", "TLV", "BER", "LIS"] as City[]).map((c) => ({ value: c, label: CITY_NAME[c] }));
// Live data lands every 10 minutes (API ingestion), so polling faster only keeps the BI warehouse awake.
const LIVE_POLL_MS = 10 * 60_000;
// MapLibre is large: load it only when the map section renders, so the KPIs appear first.
const MapView = lazy(() => import("./MapView"));

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export default function App() {
  const [theme, toggleTheme] = useTheme();
  // Coming back from another screen (e.g. #admin -> #demand): the section did not exist when the hash changed.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (!id) return;
    const t = window.setTimeout(() => document.getElementById(id)?.scrollIntoView(), 400);
    return () => window.clearTimeout(t);
  }, []);
  const [preset, setPreset] = useState<Preset>("30");
  const [city, setCity] = useState<City>("ALL");
  // The filter bar sticks under the (sticky) top bar: publish the top bar's height as --topbar-h.
  const topbar = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = topbar.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => document.documentElement.style.setProperty("--topbar-h", `${el.offsetHeight}px`));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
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

  const userName = me.data?.display_name ?? me.data?.name ?? "";
  const vsLabel = `vs prior ${preset === "365" ? "12 months" : `${preset} days`}`;

  return (
    <div className="shell">
      <Welcome name={userName} ready={!!summary.data && !me.loading} asOf={last ? dayLong(last) : undefined} />
      <Sidebar theme={theme} onTheme={toggleTheme} user={userName} />
      <div className="main">
        <Topbar title="Executive Dashboard" env={env} userName={userName} barRef={topbar} />

        <div className="page">
          <div className="filters">
            <Segmented label="Period" icon="calendar" value={preset} options={PRESETS} onChange={setPreset} />
            <Segmented label="City" icon="pin" value={city} options={CITIES} onChange={setCity} />
            <span className="period">
              {fresh.data && (
                <Badge status={overall} icon="database" title={fresh.data.sources.map(describe).join("\n")}>
                  {STATUS_LABEL[overall]} · data through {dayLong(fresh.data.last_day)}
                </Badge>
              )}
            </span>
          </div>

          <section id="overview" className="kpis">
            <Kpi icon={<Icon name="money" size={18} />} label="Collected revenue" loading={summary.loading} value={eurCompact(cur?.collected_eur)} delta={change(cur?.collected_eur, prior?.collected_eur)} caption={vsLabel} />
            <Kpi icon={<Icon name="route" size={18} />} label="Trips" loading={summary.loading} value={num(cur?.trips)} delta={change(cur?.trips, prior?.trips)} caption={vsLabel} />
            <Kpi icon={<Icon name="riders" size={18} />} label="Active riders / day" loading={summary.loading} value={num(cur?.avg_daily_active_riders)} delta={change(cur?.avg_daily_active_riders, prior?.avg_daily_active_riders)} caption={vsLabel} />
            <Kpi icon={<Icon name="tag" size={18} />} label="Average fare" loading={summary.loading} value={eur(cur?.avg_fare_eur)} delta={change(cur?.avg_fare_eur, prior?.avg_fare_eur)} caption={vsLabel} />
            <Kpi icon={<Icon name="check" size={18} />} label="Collection rate" loading={summary.loading} value={pct(cur?.collection_rate)} delta={change(cur?.collection_rate, prior?.collection_rate)} caption="Collected ÷ gross fares" />
            <Kpi icon={<Icon name="scooter" size={18} />} label="Trips per vehicle / day" loading={summary.loading} value={dec1(cur?.trips_per_deployable_vehicle)} delta={change(cur?.trips_per_deployable_vehicle, prior?.trips_per_deployable_vehicle)} caption="Per deployable vehicle" />
          </section>

          <div className="grid g-2-1">
            <Card title="Daily revenue trend" busy={daily.loading && !!daily.data} icon="revenue" subtitle={`${CITY_NAME[city]} · ${periodLabel}`}>
              <State loading={daily.loading} error={daily.error} empty={!daily.data?.rows.length}>
                <DailyTrend rows={daily.data?.rows ?? []} />
              </State>
            </Card>
            <Card title="Revenue by city" busy={byCity.loading && !!byCity.data} icon="pie" subtitle={`Share of collected revenue · ${periodLabel}`}>
              <State loading={byCity.loading} error={byCity.error} empty={!byCity.data?.rows.length}>
                <CityShare rows={byCity.data?.rows ?? []} />
              </State>
            </Card>
          </div>

          <Card
            id="live"
            title="Right now" icon="live"
            subtitle="Live fleet status and weather, refreshed every 10 minutes"
            className={`live ${live.loading && live.data ? "live-loading" : ""}`}
            busy={live.loading && !!live.data}
            right={fresh.data && (stream.length
              ? <Badge status={worst(stream.map((s) => s.status))} icon="clock">Updated {ago(liveAge)}</Badge>
              : <Badge status="missing">No live data</Badge>)}
          >
            {live.loading && !live.data ? (
              <div className="live-grid live-loading" aria-busy>
                {(["TLV", "BER", "LIS"] as const).filter((c) => city === "ALL" || c === city).map((c) => (
                  <div className="live-city" key={c} style={{ borderTopColor: CITY_COLOR[c] }}>
                    <div className="live-head"><strong>{CITY_NAME[c]}</strong><span className="ph ph-line" style={{ width: 90, marginTop: 0 }} /></div>
                    <div className="live-stats">
                      {(["ride", "parking", "batteryLow", "battery"] as const).map((i) => (
                        <div className="stat" key={i}><span className="stat-icon tone-blue" aria-hidden><Icon name={i} size={17} /></span><div><span className="ph ph-tile" style={{ width: 44 }} /></div></div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : <State loading={live.loading} error={live.error} empty={!live.data} height={120}>
              <div className="live-grid">
                {(["TLV", "BER", "LIS"] as const).filter((c) => city === "ALL" || c === city).map((c) => {
                  const f = live.data?.fleet.find((r) => r.city_code === c);
                  const w = live.data?.weather.find((r) => r.city_code === c);
                  return (
                    <div className="live-city" key={c} style={{ borderTopColor: CITY_COLOR[c] }}>
                      <div className="live-head">
                        <strong>{CITY_NAME[c]}</strong>
                        {w ? <span className="weather"><Icon name={WEATHER_ICON[w.weather_group] ?? "cloud"} size={18} />{w.temperature_c.toFixed(0)}°C · {w.weather_group[0]?.toUpperCase()}{w.weather_group.slice(1)}{w.precipitation_mm > 0 ? ` · ${w.precipitation_mm} mm` : ""}</span> : <span className="weather muted">no weather</span>}
                      </div>
                      {f ? (
                        <div className="live-stats">
                          <Stat icon="ride" tone="blue" value={num(f.vehicles_in_ride)} label="in a ride" />
                          <Stat icon="parking" tone="green" value={num(f.vehicles_available)} label="available" />
                          <Stat icon="batteryLow" tone={f.vehicles_low_battery / Math.max(f.vehicles_reporting, 1) > 0.15 ? "warn" : "amber"} value={num(f.vehicles_low_battery)} label="battery < 20%" />
                          <Stat icon="battery" tone="teal" value={`${dec1(f.avg_battery_pct)}%`} label="avg battery" />
                        </div>
                      ) : (
                        <p className="muted small">No vehicle readings in the last 2 hours.</p>
                      )}
                    </div>
                  );
                })}
              </div>
            </State>}
          </Card>

          <Demand city={city} />

          <Card id="map" title="Map" icon="pin" subtitle="Where trips start and end over the selected period, and where every vehicle is right now" className="map-card">
            {params ? (
              <Suspense fallback={<div className="state skeleton" style={{ minHeight: 460 }} />}>
                <MapView city={city} start={params.start} end={params.end} />
              </Suspense>
            ) : <div className="state skeleton" style={{ minHeight: 460 }} />}
          </Card>

          <div id="revenue" className="grid g-1-1">
            <Card title="Monthly revenue" busy={monthly.loading && !!monthly.data} icon="bars" subtitle="Last 13 months · lighter bars are partial months">
              <State loading={monthly.loading} error={monthly.error} empty={!monthly.data?.rows.length}>
                <MonthlyRevenue rows={monthly.data?.rows ?? []} />
              </State>
            </Card>
            <Card title="Top start zones" busy={zones.loading && !!zones.data} icon="trophy" subtitle={`By trips · ${periodLabel}`}>
              <State loading={zones.loading} error={zones.error} empty={!zones.data?.rows.length}>
                <ZonesTable rows={zones.data?.rows ?? []} />
              </State>
            </Card>
          </div>

          <div id="fleet" className="grid g-1-1">
            <Card title="Fleet efficiency" busy={fleet.loading && !!fleet.data} icon="scooter" subtitle="Trips per deployable vehicle and share of the day on a trip">
              <State loading={fleet.loading} error={fleet.error} empty={!fleet.data?.rows.length}>
                <FleetEfficiency rows={fleet.data?.rows ?? []} />
              </State>
            </Card>
            <Card title="Maintenance cost by issue" busy={maint.loading && !!maint.data} icon="wrench" subtitle="Months in the selected period">
              <State loading={maint.loading} error={maint.error} empty={!maint.data?.rows.length}>
                <MaintenanceByIssue rows={maint.data?.rows ?? []} />
              </State>
            </Card>
          </div>

          <Card id="riders" title="Rider retention" busy={retention.loading && !!retention.data} icon="repeat" subtitle="Share of each monthly cohort riding again, months 0–6">
            <State loading={retention.loading} error={retention.error} empty={!retention.data?.rows.length} height={200} emptyText="Not enough history yet: retention needs at least one full cohort month after the first month of data.">
              <RetentionCurves rows={retention.data?.rows ?? []} />
            </State>
          </Card>

          <footer className="foot">
            <Icon name="database" size={14} /> Data: Snowflake GOLD (dbt), refreshed nightly; live fleet and weather from the 10-minute API ingestion; demand and conversion from the 30-minute app clickstream.
            {fresh.data && <> History {dayLong(fresh.data.first_day)} – {dayLong(fresh.data.last_day)}.</>}
          </footer>
        </div>
      </div>
    </div>
  );
}

const WEATHER_ICON: Record<string, IconName> = { clear: "sun", cloudy: "cloud", fog: "fog", rain: "rain", snow: "snow", storm: "storm", other: "cloud" };

function Stat({ icon, tone, value, label }: { icon: IconName; tone: string; value: string; label: string }) {
  return (
    <div className="stat">
      <span className={`stat-icon tone-${tone}`} aria-hidden><Icon name={icon} size={17} /></span>
      <div><span className={`big ${tone === "warn" ? "warn-text" : ""}`}>{value}</span><span>{label}</span></div>
    </div>
  );
}

function CityShare({ rows }: { rows: CityRevenueRow[] }) {
  const total = rows.reduce((a, r) => a + r.collected_eur, 0) || 1;
  const sorted = [...rows].sort((a, b) => b.collected_eur - a.collected_eur);
  return (
    <div className="share">
      {sorted.map((r) => {
        const share = r.collected_eur / total;
        return (
          <div className="share-row" key={r.city_code}>
            <div className="share-head"><strong><Icon name="pin" size={15} />{CITY_NAME[r.city_code] ?? r.city_code}</strong><span>{eurCompact(r.collected_eur)} · {num(r.trips)} trips</span></div>
            <div className="share-track">
              <div className="share-fill" style={{ width: `${Math.max(share * 100, 12)}%`, background: CITY_COLOR[r.city_code] }}>
                <span>{pct(share, 0)}</span>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ZonesTable({ rows }: { rows: ZoneRow[] }) {
  const max = Math.max(...rows.map((r) => r.trips), 1);
  return (
    <table className="zones">
      <thead><tr><th>#</th><th>Zone</th><th className="r"><Icon name="route" size={14} /> Trips</th><th className="r"><Icon name="money" size={14} /> Revenue</th></tr></thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={r.zone_id}>
            <td className="rank"><span className={i < 3 ? `medal m${i + 1}` : ""}>{i + 1}</span></td>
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
