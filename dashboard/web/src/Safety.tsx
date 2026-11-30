import { lazy, Suspense } from "react";
import { Area, ComposedChart, CartesianGrid, Line, ResponsiveContainer, Tooltip, XAxis, YAxis, Legend } from "recharts";
import type { Safety as SafetyData, SafetyAlert, SafetyTrendRow } from "./api";
import { Badge, Card, State } from "./components";
import { dec1, num } from "./format";
import { Icon, type IconName } from "./icons";
import { ALERT_META, ALERT_ORDER, tlvTime } from "./safetyMeta";
import { C } from "./theme";
import { useApi } from "./useApi";

// The stream's gold tables refresh every 10 minutes (Dynamic Tables); a 5-minute poll shows each refresh soon enough.
const POLL_MS = 5 * 60_000;
const SafetyMap = lazy(() => import("./SafetyMap"));

export default function Safety() {
  const s = useApi<SafetyData>("/api/safety", {}, POLL_MS);
  const live = s.data?.live ?? null;
  const counts: Record<string, number> = live
    ? { crash: live.crashes_60m, theft: live.thefts_60m, tayelet_speed: live.tayelet_speeding_60m, battery_pack: live.battery_pack_60m }
    : {};

  return (
    <Card
      id="safety"
      title="Live safety · Tel Aviv"
      icon="shield"
      subtitle="1 Hz telemetry from every scooter (load sessions) · crashes, thefts, promenade speeding, failing batteries"
      className="safety"
      right={s.data && (live
        ? live.is_live
          ? <Badge status="ok" icon="pulse">Live · {tlvTime(live.as_of_utc)} Tel Aviv</Badge>
          : <Badge status="warn" icon="clock">Last session · {tlvTime(live.as_of_utc, true)}</Badge>
        : <Badge status="missing">No session yet</Badge>)}
    >
      <State loading={s.loading} error={s.error} empty={!live} height={140}
        emptyText="No high-frequency data yet. Start a load session (GitHub Actions › load-session) to stream the Tel Aviv fleet at 1 reading per second.">
        {live && (
          <>
            <div className="safety-stats">
              <Tile icon="scooter" tone="blue" value={num(live.vehicles_reporting)} label="scooters reporting" />
              <Tile icon="ride" tone="green" value={num(live.vehicles_riding)} label="riding now" />
              <Tile icon="speed" tone="teal" value={live.avg_riding_speed_kmh == null ? "—" : `${dec1(live.avg_riding_speed_kmh)} km/h`} label="average riding speed" />
              <Tile icon="pulse" tone="amber" value={num(live.readings_last_minute)} label="readings in the last minute" />
            </div>
            <div className="alert-tiles" role="list" aria-label="Alerts in the last 60 minutes">
              {ALERT_ORDER.map((t) => (
                <div key={t} role="listitem" className={`alert-tile ${counts[t] ? "hot" : ""}`} style={{ ["--ac" as string]: ALERT_META[t].color }}>
                  <span className="alert-icon" aria-hidden><Icon name={ALERT_META[t].icon} size={18} /></span>
                  <div><strong>{num(counts[t] ?? 0)}</strong><span>{ALERT_META[t].short} · 60 min</span></div>
                </div>
              ))}
            </div>
            <div className="safety-grid">
              <Suspense fallback={<div className="state skeleton" style={{ minHeight: 420 }} />}>
                <SafetyMap />
              </Suspense>
              <AlertFeed alerts={s.data?.alerts ?? []} />
            </div>
            <h3 className="mini-title"><Icon name="live" size={16} />Fleet activity per minute · hour before {tlvTime(live.as_of_utc)}</h3>
            <Trend rows={s.data?.trend ?? []} />
          </>
        )}
      </State>
    </Card>
  );
}

function Tile({ icon, tone, value, label }: { icon: IconName; tone: string; value: string; label: string }) {
  return (
    <div className="stat">
      <span className={`stat-icon tone-${tone}`} aria-hidden><Icon name={icon} size={17} /></span>
      <div><span className="big">{value}</span><span>{label}</span></div>
    </div>
  );
}

function AlertFeed({ alerts }: { alerts: SafetyAlert[] }) {
  return (
    <div className="alert-feed">
      <div className="feed-head"><Icon name="crash" size={16} /><strong>Latest alerts</strong><span className="muted">{num(alerts.length)} shown</span></div>
      {alerts.length === 0 ? (
        <p className="muted small">No alerts in the last 2 hours of data.</p>
      ) : (
        <ol>
          {alerts.map((a) => {
            const m = ALERT_META[a.alert_type];
            return (
              <li key={`${a.alert_type}-${a.vehicle_id}-${a.first_seen_utc}`}>
                <span className="feed-dot" style={{ background: m.color }} aria-hidden><Icon name={m.icon} size={14} /></span>
                <div>
                  <div className="feed-line"><strong>{m.label}</strong><time>{tlvTime(a.first_seen_utc)}</time></div>
                  <div className="muted small">{a.vehicle_id} · {m.unit(a.peak_value)}</div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

function Trend({ rows }: { rows: SafetyTrendRow[] }) {
  const axis = { stroke: C.axis, fontSize: 12, tickLine: false, axisLine: false } as const;
  return (
    <ResponsiveContainer width="100%" height={200}>
      <ComposedChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <defs>
          <linearGradient id="riding" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={C.primary} stopOpacity={0.3} />
            <stop offset="100%" stopColor={C.primary} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid stroke={C.grid} vertical={false} />
        <XAxis dataKey="minute_utc" tickFormatter={(v) => tlvTime(String(v))} {...axis} minTickGap={40} />
        <YAxis yAxisId="v" tickFormatter={num} {...axis} width={44} />
        <YAxis yAxisId="s" orientation="right" tickFormatter={(v) => `${v}`} {...axis} width={36} unit=" km/h" hide />
        <Tooltip contentStyle={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, color: "var(--text)" }}
          labelFormatter={(l) => `${tlvTime(String(l))} Tel Aviv`} formatter={(v: number, n) => (n === "Average riding speed" ? `${dec1(v)} km/h` : num(v))} />
        <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
        <Area isAnimationActive={false} yAxisId="v" type="monotone" dataKey="vehicles_riding" name="Scooters riding" stroke={C.primary} fill="url(#riding)" strokeWidth={2.2} />
        <Line isAnimationActive={false} yAxisId="s" type="monotone" dataKey="avg_riding_speed_kmh" name="Average riding speed" stroke={C.accent} strokeWidth={1.6} strokeDasharray="5 4" dot={false} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}
