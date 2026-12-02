import { lazy, Suspense } from "react";
import { CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { City, Demand as DemandData, DemandPeriod, DemandTrendRow, DemandZone } from "./api";
import { Badge, Card, State } from "./components";
import { dec1, eurCompact, num, pct } from "./format";
import { Icon, type IconName } from "./icons";
import { ageMinutes, clock, demandStatus } from "./demandMeta";
import { C, CITY_COLOR, CITY_NAME } from "./theme";
import { useApi } from "./useApi";

// The models refresh every hour; a 20-minute poll shows each refresh soon enough without keeping the
// BI warehouse awake (each poll is a Snowflake query).
const POLL_MS = 20 * 60_000;
const DemandMap = lazy(() => import("./DemandMap"));

type Tile = { icon: IconName; label: string; value: (p: DemandPeriod) => string; tip: string; tone?: "bad" };
// Tooltips: one short plain-words sentence each (no formulas).
const TILES: Tile[] = [
  { icon: "walk", label: "Lost rides", value: (p) => num(p.est_lost_rides), tone: "bad",
    tip: "Rides we probably missed: someone searched, the closest scooter was over 200 m away, and they gave up." },
  { icon: "euro", label: "Lost revenue", value: (p) => eurCompact(p.est_lost_revenue_eur), tone: "bad",
    tip: "What those missed rides would have paid us, at today's usual fare." },
  { icon: "phone", label: "App → ride", value: (p) => pct(p.app_to_ride_rate),
    tip: "Out of every 100 times the app is opened, how many end in a ride." },
  { icon: "search", label: "Searches with no scooter near", value: (p) => pct(p.unmet_search_rate),
    tip: "How often a rider looked for a scooter and the closest one was too far to walk to." },
  { icon: "lock", label: "Unlock failures", value: (p) => pct(p.unlock_failure_rate),
    tip: "How often a scooter would not unlock: offline, battery too low, or payment declined." },
  { icon: "card", label: "Payment failures", value: (p) => pct(p.payment_failure_rate),
    tip: "How often charging the rider after a ride did not go through." },
  { icon: "bug", label: "App errors per 1,000 sessions", value: (p) => dec1(p.app_errors_per_1k_sessions),
    tip: "App crashes and failed screens. A sudden jump usually means something is down." },
];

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
      subtitle={`${CITY_NAME[city]} · lost rides from the app clickstream, refreshed every hour`}
      className="demand"
      busy={d.loading && !!d.data}
      right={d.data && (day
        ? <Badge status={demandStatus(age)} icon="clock">Updated {clock(day.as_of_utc)}</Badge>
        : <Badge status="missing">No app data yet</Badge>)}
    >
      {d.loading && !d.data ? (
        <div className="demand-tiles" aria-busy>
          {TILES.map((t) => (
            <div key={t.label} className={`dtile dtile-loading ${t.tone === "bad" ? "bad" : ""}`}>
              <div className="dtile-top"><span className="dtile-icon" aria-hidden><Icon name={t.icon} size={16} /></span><span className="dtile-label">{t.label}</span></div>
              <span className="ph ph-tile" />
              <span className="ph ph-line" />
            </div>
          ))}
        </div>
      ) : <State loading={d.loading} error={d.error} empty={!day} height={140}
        emptyText="The app clickstream has not been modelled yet. It fills every hour once the pipeline runs.">
        {day && (
          <div aria-busy={d.loading}>
            <div className="demand-tiles">
              {TILES.map((t) => (
                <div key={t.label} className={`dtile ${t.tone === "bad" ? "bad" : ""} ${d.loading ? "dtile-loading" : ""}`}>
                  <div className="dtile-top">
                    <span className="dtile-icon" aria-hidden><Icon name={t.icon} size={16} /></span>
                    <span className="dtile-label">{t.label}</span>
                    <span className="tip">
                      <button type="button" className="tip-btn" aria-label={`What "${t.label}" means`} aria-describedby={`tip-${t.icon}-${t.label.length}`}><Icon name="info" size={15} /></button>
                      <span role="tooltip" id={`tip-${t.icon}-${t.label.length}`} className="tip-box">
                        <strong><span className="dtile-icon" aria-hidden><Icon name={t.icon} size={15} /></span>{t.label}</strong>
                        <span>{t.tip}</span>
                        <em><Icon name="clock" size={13} />Last 24 h · updated every hour</em>
                      </span>
                    </span>
                  </div>
                  <div className="dtile-value">{t.value(day)}</div>
                  <div className="dtile-cap"><Icon name="calendar" size={13} />24 h{hour ? <><span className="sep" /><Icon name="clock" size={13} />last hour {t.value(hour)}</> : null}</div>
                </div>
              ))}
            </div>
            <div className="grid g-2-1 demand-grid">
              <div>
                <h3 className="mini-title"><Icon name="search" size={16} />Searches with no scooter near, and <Icon name="phone" size={16} />app → ride, per 30 minutes</h3>
                <Trend rows={d.data?.trend ?? []} />
              </div>
              <div>
                <h3 className="mini-title"><Icon name="scooter" size={16} /><Icon name="arrow" size={14} />Where to send scooters now</h3>
                <Zones rows={d.data?.zones ?? []} />
              </div>
            </div>
            <h3 className="mini-title"><Icon name="hexagon" size={16} />Where riders found no scooter, last hour</h3>
            <Suspense fallback={<div className="state skeleton" style={{ minHeight: 380 }} />}>
              <DemandMap city={city} />
            </Suspense>
          </div>
        )}
      </State>}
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
        <Legend content={() => (
          <div className="dlegend">
            <span><Icon name="search" size={14} /><i style={{ background: "#e0603f" }} />Searches with no scooter near</span>
            <span><Icon name="phone" size={14} /><i style={{ background: C.primary }} />App → ride</span>
          </div>
        )} />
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
      <thead><tr><th><Icon name="trophy" size={14} /></th><th><Icon name="pin" size={14} /> Zone</th><th className="r"><Icon name="walk" size={14} /> Lost rides</th><th className="r"><Icon name="euro" size={14} /> Lost revenue</th></tr></thead>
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
