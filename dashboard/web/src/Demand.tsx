import { lazy, Suspense } from "react";
import { CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { City, Demand as DemandData, DemandPeriod, DemandTrendRow, DemandZone } from "./api";
import { Badge, Card, State } from "./components";
import { dec1, eurCompact, num, pct } from "./format";
import { Icon, type IconName } from "./icons";
import { ageMinutes, clock, demandStatus } from "./demandMeta";
import { C, CITY_COLOR, CITY_NAME } from "./theme";
import { useApi } from "./useApi";

// The models refresh every 30 minutes; a 10-minute poll shows each refresh soon enough without keeping the
// BI warehouse awake (each poll is a Snowflake query).
const POLL_MS = 10 * 60_000;
const DemandMap = lazy(() => import("./DemandMap"));

type Tile = { icon: IconName; label: string; value: (p: DemandPeriod) => string; what: string; how: string; tone?: "bad" };
// Tooltip text: what it means (plain words), then the exact rule. Same logic as dbt models/gold/demand/exec_demand_summary.sql.
const TILES: Tile[] = [
  { icon: "route", label: "Lost rides", value: (p) => num(p.est_lost_rides), tone: "bad",
    what: "Rides we probably lost because a rider searched and the nearest scooter was more than 200 m away, so they gave up.",
    how: "unmet sessions × (rides ÷ served sessions). Unmet = searched, nearest scooter > 200 m. Served = searched, scooter within 200 m: the share of those that rode is applied to the unmet ones." },
  { icon: "money", label: "Lost revenue", value: (p) => eurCompact(p.est_lost_revenue_eur), tone: "bad",
    what: "What those lost rides would have paid us.",
    how: "lost rides × average fare of the rides in the same city and period, in EUR (Tel Aviv fares converted from ILS at the reference rate)." },
  { icon: "check", label: "App → ride", value: (p) => pct(p.app_to_ride_rate),
    what: "Out of every 100 app sessions, how many ended in a ride.",
    how: "rides ÷ app sessions. A session runs from opening the app until it goes to the background." },
  { icon: "pin", label: "Searches with no scooter near", value: (p) => pct(p.unmet_search_rate),
    what: "How often a rider looked for a scooter and the closest one was too far to walk to.",
    how: "unmet sessions ÷ searching sessions. Unmet: the nearest available scooter at search time was more than 200 m away." },
  { icon: "lock", label: "Unlock failures", value: (p) => pct(p.unlock_failure_rate),
    what: "How often a scooter refused to unlock: offline, battery too low, or payment declined.",
    how: "failed unlock attempts ÷ all unlock attempts. Retries count as separate attempts, so a ride can follow a failed attempt." },
  { icon: "money", label: "Payment failures", value: (p) => pct(p.payment_failure_rate),
    what: "How often charging the rider after a ride failed.",
    how: "failed payments ÷ all payments (one payment per finished ride)." },
  { icon: "alert", label: "App errors per 1,000 sessions", value: (p) => dec1(p.app_errors_per_1k_sessions),
    what: "Crashes and failed screens in the app. A sudden jump usually means an outage.",
    how: "app error events ÷ app sessions × 1,000." },
];
const SCOPE = "Big number: last 24 hours of data; caption: last hour. From the app clickstream, refreshed every 30 minutes.";

export default function Demand({ city }: { city: City }) {
  const d = useApi<DemandData>("/api/demand", { city }, POLL_MS);
  const day = d.data?.summary?.last_24h ?? null;
  const hour = d.data?.summary?.last_hour ?? null;
  const age = ageMinutes(day?.as_of_utc);
  return (
    <Card
      id="demand"
      title="Demand & conversion"
      icon="radar"
      subtitle={`${CITY_NAME[city]} · lost rides from the app clickstream, refreshed every 30 minutes`}
      className="demand"
      right={d.data && (day
        ? <Badge status={demandStatus(age)} icon="clock">Updated {clock(day.as_of_utc)}</Badge>
        : <Badge status="missing">No app data yet</Badge>)}
    >
      <State loading={d.loading} error={d.error} empty={!day} height={140}
        emptyText="The app clickstream has not been modelled yet. It fills every 30 minutes once the pipeline runs.">
        {day && (
          <>
            <div className="demand-tiles">
              {TILES.map((t) => (
                <div key={t.label} className={`dtile ${t.tone === "bad" ? "bad" : ""}`}>
                  <div className="dtile-top">
                    <span className="dtile-icon" aria-hidden><Icon name={t.icon} size={16} /></span>
                    <span className="dtile-label">{t.label}</span>
                    <span className="tip">
                      <button type="button" className="tip-btn" aria-label={`How "${t.label}" is calculated`} aria-describedby={`tip-${t.icon}-${t.label.length}`}><Icon name="info" size={15} /></button>
                      <span role="tooltip" id={`tip-${t.icon}-${t.label.length}`} className="tip-box">
                        <strong>{t.label}</strong>
                        <span>{t.what}</span>
                        <code>{t.how}</code>
                        <em>{SCOPE}</em>
                      </span>
                    </span>
                  </div>
                  <div className="dtile-value">{t.value(day)}</div>
                  <div className="dtile-cap">last 24 h{hour ? ` · last hour ${t.value(hour)}` : ""}</div>
                </div>
              ))}
            </div>
            <div className="grid g-2-1 demand-grid">
              <div>
                <h3 className="mini-title"><Icon name="live" size={16} />Unmet searches and conversion, every 30 minutes (24 h)</h3>
                <Trend rows={d.data?.trend ?? []} />
              </div>
              <div>
                <h3 className="mini-title"><Icon name="scooter" size={16} />Where to send scooters now</h3>
                <Zones rows={d.data?.zones ?? []} />
              </div>
            </div>
            <h3 className="mini-title"><Icon name="map" size={16} />Searches with no scooter nearby, last hour</h3>
            <Suspense fallback={<div className="state skeleton" style={{ minHeight: 380 }} />}>
              <DemandMap city={city} />
            </Suspense>
          </>
        )}
      </State>
    </Card>
  );
}

function Trend({ rows }: { rows: DemandTrendRow[] }) {
  const axis = { stroke: C.axis, fontSize: 12, tickLine: false, axisLine: false } as const;
  if (!rows.length) return <div className="state" style={{ minHeight: 220 }}>No windows yet.</div>;
  return (
    <ResponsiveContainer width="100%" height={240}>
      <ComposedChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid stroke={C.grid} vertical={false} />
        <XAxis dataKey="window_utc" tickFormatter={(v) => clock(String(v))} {...axis} minTickGap={40} />
        <YAxis tickFormatter={(v) => pct(v, 0)} {...axis} width={44} domain={[0, "auto"]} />
        <Tooltip contentStyle={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, color: "var(--text)" }}
          labelFormatter={(l) => clock(String(l))} formatter={(v: number) => pct(v)} />
        <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
        <Line isAnimationActive={false} type="monotone" dataKey="unmet_search_rate" name="Searches with no scooter near" stroke="#e0603f" strokeWidth={2.4} dot={false} />
        <Line isAnimationActive={false} type="monotone" dataKey="app_to_ride_rate" name="App → ride" stroke={C.primary} strokeWidth={2} strokeDasharray="5 4" dot={false} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

function Zones({ rows }: { rows: DemandZone[] }) {
  if (!rows.length) return <div className="state" style={{ minHeight: 220 }}>No lost rides in the last hour.</div>;
  const max = Math.max(...rows.map((r) => r.est_lost_revenue_eur ?? 0), 1);
  return (
    <table className="zones">
      <thead><tr><th>#</th><th>Zone</th><th className="r">Lost rides</th><th className="r">Lost revenue</th></tr></thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={r.zone_id}>
            <td className="rank"><span className={i < 3 ? `medal m${i + 1}` : ""}>{i + 1}</span></td>
            <td>
              <div className="zone-name"><i style={{ background: CITY_COLOR[r.city_code] }} />{r.zone_name}<span className="muted"> · {CITY_NAME[r.city_code]}</span></div>
              <div className="bar"><span style={{ width: `${((r.est_lost_revenue_eur ?? 0) / max) * 100}%`, background: "#e0603f" }} /></div>
            </td>
            <td className="r">{num(r.est_lost_rides)}</td>
            <td className="r">{eurCompact(r.est_lost_revenue_eur)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
