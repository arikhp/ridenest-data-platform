import type { Monitor, Night, NightlyData, SpendData, VolumeData, VolumeTable } from "./api";
import { Card, State } from "./components";
import { compact } from "./adminMeta";
import { dur } from "./clock";
import { Icon, type IconName } from "./icons";
import type { Loadable } from "./useApi";

const dayShort = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
const dateLong = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(iso));

/* ---------------- Data volume: rows loaded per day, 14 days, latest day judged against a usual day ---------------- */

const VSTATUS: Record<VolumeTable["status"], { label: string; icon: IconName; tone: string }> = {
  ok: { label: "Normal", icon: "check", tone: "ok" },
  low: { label: "Low", icon: "alert", tone: "late" },
  missing: { label: "Nothing loaded", icon: "alert", tone: "late" },
  no_baseline: { label: "Learning", icon: "hourglass", tone: "idle" },
};

export function volumeIssues(v: VolumeData | null): number {
  return v ? v.tables.filter((t) => t.status === "low" || t.status === "missing").length : 0;
}

export function VolumePanel({ v }: { v: Loadable<VolumeData> }) {
  const tables = [...(v.data?.tables ?? [])].sort((a, b) => rank(b) - rank(a) || a.name.localeCompare(b.name));
  const issues = volumeIssues(v.data);
  return (
    <Card title="Data volume" icon="rows" busy={v.loading && !!v.data}
      subtitle="Rows loaded into Bronze each day for the last 14 days. A day far below a usual day is flagged, even if it arrived on time."
      right={v.data && <span className={`badge ${issues ? "stale" : "ok"}`}><i /><Icon name={issues ? "alert" : "check"} size={15} />{issues ? `${issues} below normal` : "All normal"}</span>}>
      <State loading={v.loading} error={v.error} empty={!v.data?.tables.length} height={240} emptyText="No Bronze tables to check here.">
        {v.data?.warnings.length ? <p className="admin-warn"><Icon name="info" size={16} />{v.data.warnings.join(" ")}</p> : null}
        <div className="vol-list">
          {tables.map((t) => <VolumeRow key={t.name} t={t} lowRatio={v.data?.low_ratio ?? 0.7} />)}
        </div>
        <p className="vol-key">
          <span><i className="vk vk-ok" />A day's rows</span>
          <span><i className="vk vk-bad" />The day that was flagged</span>
          <span><i className="vk vk-today" />Today, still filling</span>
          <span><i className="vk-line" />A usual day</span>
        </p>
      </State>
    </Card>
  );
}

const rank = (t: VolumeTable) => ({ missing: 3, low: 2, ok: 1, no_baseline: 0 })[t.status];

function VolumeRow({ t, lowRatio }: { t: VolumeTable; lowRatio: number }) {
  const s = VSTATUS[t.status];
  const fullDay = t.usual; // a usual full day of rows
  const max = Math.max(1, fullDay ?? 0, ...t.days.map((d) => d.rows));
  const H = 44;
  return (
    <div className={`vol-row vol-${s.tone}`}>
      <div className="vol-name">
        <span className="aobj-icon" aria-hidden><Icon name={t.continuous ? "repeat" : "moon"} size={15} /></span>
        <span className="aobj-text">
          <strong>{t.name}</strong>
          <span className="muted">{t.continuous ? "Arrives all day" : "Loaded nightly"}{fullDay ? ` · usually ~${compact(fullDay)} rows a day` : ""}</span>
        </span>
      </div>
      <div className="vol-bars" style={{ height: H }} role="img"
        aria-label={`${t.name}: ${t.days.map((d) => `${dayShort(d.day)} ${d.rows} rows`).join(", ")}`}>
        {fullDay ? <span className="vol-usual" style={{ bottom: (fullDay / max) * H }} title={`A usual day: ~${compact(fullDay)} rows`} /> : null}
        {fullDay ? <span className="vol-low" style={{ bottom: (fullDay * lowRatio / max) * H }} /> : null}
        {t.days.map((d, i) => {
          const today = i === t.days.length - 1;
          const flagged = d.day === t.day && (t.status === "low" || t.status === "missing");
          return (
            <span key={d.day} className={`vol-bar ${today ? "is-today" : ""} ${flagged ? "is-bad" : ""} ${d.failed ? "has-failed" : ""}`}
              style={{ height: d.rows ? Math.max(2, (d.rows / max) * H) : 2 }}
              title={`${dayShort(d.day)}${today ? " (today, so far)" : ""}: ${d.rows.toLocaleString("en-GB")} rows in ${d.files} file${d.files === 1 ? "" : "s"}${d.failed ? `, ${d.failed} failed` : ""}`} />
          );
        })}
      </div>
      <div className="vol-verdict">
        <span className={`apill apill-${s.tone}`}><Icon name={s.icon} size={14} />{s.label}</span>
        <span className="muted">{t.note}</span>
      </div>
    </div>
  );
}

/* ---------------- Nightly runs: duration per night, split by step ---------------- */

const STEP_CLASS: Record<string, string> = { Generate: "ns-gen", "Data Factory": "ns-adf", dbt: "ns-dbt" };
const STEP_ICON: Record<string, IconName> = { Generate: "layers", "Data Factory": "cloud", dbt: "bolt" };

export function NightlyPanel({ n, env }: { n: Loadable<NightlyData>; env: string }) {
  const nights = n.data?.nights ?? [];
  const last = nights[nights.length - 1];
  const typical = n.data?.typical_minutes ?? null;
  const max = Math.max(1, typical ?? 0, ...nights.map((x) => x.minutes ?? 0));
  const H = 150;
  const slower = last?.minutes != null && typical != null && last.minutes > typical * 1.5;
  return (
    <Card title="Nightly runs" icon="moon" busy={n.loading && !!n.data}
      subtitle="How long each of the last 14 nightly runs took, split into its three steps. A run that keeps getting longer will soon miss its window."
      right={n.data && (n.data.failed
        ? <span className={`badge ${last && last.conclusion !== "success" ? "stale" : "idle"}`}><i /><Icon name="alert" size={15} />{n.data.failed} of {nights.length} failed</span>
        : nights.length ? <span className="badge ok"><i /><Icon name="check" size={15} />No failures</span> : null)}>
      <State loading={n.loading} error={n.error} empty={!nights.length} height={200}
        emptyText={n.data?.warnings.length ? n.data.warnings.join(" ") : env === "dev" ? "Dev has no nightly run: its data is loaded by hand." : "No nightly runs found yet."}>
        <div className="nr-summary">
          {last && <span className={`nr-stat ${last.conclusion === "success" ? "" : "bad"}`}><Icon name="moon" size={16} />Latest run: <strong>{last.minutes != null ? dur(last.minutes) : "running"}</strong>{last.conclusion !== "success" && last.conclusion ? ` · ${last.conclusion}` : ""}</span>}
          {typical != null && <span className="nr-stat"><Icon name="target" size={16} />Usual run: <strong>{dur(typical)}</strong></span>}
          {slower && <span className="nr-stat bad"><Icon name="alert" size={16} />Last night took {Math.round((last!.minutes! / typical!) * 10) / 10}× the usual time</span>}
        </div>
        <div className="nr-chart" style={{ height: H + 24 }}>
          {typical != null && <span className="nr-typical" style={{ bottom: 24 + (typical / max) * H }}><em>usual {dur(typical)}</em></span>}
          {nights.map((x, i) => <NightBar key={`${x.started_at}-${i}`} x={x} max={max} H={H} />)}
        </div>
        <p className="vol-key">
          {(["Generate", "Data Factory", "dbt"] as const).map((s) => <span key={s}><i className={`vk ${STEP_CLASS[s]}`} /><Icon name={STEP_ICON[s]} size={13} />{s}</span>)}
          <span><i className="vk ns-other" />Setup</span>
          <span><i className="vk vk-fail" />Failed</span>
          <span><Icon name="external" size={13} />Click a bar to open the run on GitHub</span>
        </p>
      </State>
    </Card>
  );
}

function NightBar({ x, max, H }: { x: Night; max: number; H: number }) {
  const failed = x.conclusion === "failure" || x.conclusion === "cancelled";
  const title = [
    `${x.started_at ? dateLong(x.started_at) : ""}: ${x.minutes != null ? dur(x.minutes) : "running"}${failed ? ` (${x.conclusion})` : ""}`,
    ...x.steps.map((s) => `${s.name}: ${s.minutes != null ? dur(s.minutes) : "—"}${s.conclusion && s.conclusion !== "success" ? ` (${s.conclusion})` : ""}`),
    x.event === "workflow_dispatch" ? "Started on time by the 02:30 dispatch" : "Started by GitHub's backup schedule",
  ].join("\n");
  const other = Math.max(0, (x.minutes ?? 0) - x.steps.reduce((a, s) => a + (s.minutes ?? 0), 0));
  return (
    <a className={`nr-col ${failed ? "is-failed" : ""}`} href={x.url ?? undefined} target="_blank" rel="noopener noreferrer" title={title}>
      <span className="nr-stack" style={{ height: Math.max(3, ((x.minutes ?? 0) / max) * H) }}>
        {other > 0 && <span className="ns-other" style={{ flexGrow: other }} />}
        {[...x.steps].reverse().map((s) => <span key={s.name} className={`${STEP_CLASS[s.name]} ${s.conclusion === "failure" ? "ns-failed" : ""}`} style={{ flexGrow: s.minutes ?? 0 }} />)}
      </span>
      <span className="nr-day">{x.started_at ? dateLong(x.started_at) : "now"}</span>
    </a>
  );
}

/* ---------------- Spend: credits used this cycle vs quota, and where each lands at this pace ---------------- */

/** Tab flag: only a failing latest run needs attention; older failures were repaired by later runs. */
export function nightlyIssue(n: NightlyData | null): number {
  const last = n?.nights[n.nights.length - 1];
  return last && last.conclusion !== "success" && last.conclusion !== "in_progress" ? 1 : 0;
}

export function spendIssues(s: SpendData | null): number {
  return s ? s.monitors.filter((m) => m.status !== "ok").length : 0;
}

export function SpendPanel({ s }: { s: Loadable<SpendData> }) {
  const ms = s.data?.monitors ?? [];
  const used = ms.reduce((a, m) => a + m.used, 0);
  const quota = ms.reduce((a, m) => a + m.quota, 0);
  const projected = ms.reduce((a, m) => a + m.projected, 0);
  return (
    <Card title="Snowflake spend" icon="snowflake" busy={s.loading && !!s.data}
      subtitle="Credits used this month by each of this environment's warehouses, against its monthly limit. A warehouse stops when it reaches 100%."
      right={ms.length > 0 && <span className="badge live-clock"><Icon name="snowflake" size={15} />{used.toFixed(2)} of {quota} credits · on pace for {projected.toFixed(1)}</span>}>
      <State loading={s.loading} error={s.error} empty={!ms.length} height={200}
        emptyText={s.data?.warnings.length ? s.data.warnings.join(" ") : "No credit monitors visible here yet."}>
        <div className="spend-grid">{ms.map((m) => <Gauge key={m.name} m={m} />)}</div>
        <p className="vol-key">
          <span><i className="vk vk-gfill" />Used so far this month</span>
          <span><i className="vk-tick" />Where it lands by the reset, at this pace</span>
        </p>
      </State>
    </Card>
  );
}

function Gauge({ m }: { m: Monitor }) {
  const R = 54, C = 70, W = 12;
  const frac = (v: number) => Math.max(0, Math.min(1, m.quota ? v / m.quota : 0));
  const pt = (f: number) => [C + R * Math.cos(Math.PI * (1 - f)), 70 - R * Math.sin(Math.PI * (1 - f))] as const;
  const arc = (f: number) => { const [x, y] = pt(f); return `M${C - R},70 A${R},${R} 0 0 1 ${x},${y}`; };
  const [px, py] = pt(frac(m.projected));
  const [qx1, qy1] = [C + (R - W) * Math.cos(Math.PI * (1 - frac(m.projected))), 70 - (R - W) * Math.sin(Math.PI * (1 - frac(m.projected)))];
  const end = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(new Date(m.cycle_end));
  const tone = m.status === "over" ? "late" : m.status === "high" ? "warn" : "ok";
  const verdict = m.early ? `Too early in the cycle to tell where it lands; resets ${end}.` : m.status === "over"
    ? `At this pace it hits its limit before ${end} and stops.`
    : m.status === "high" ? `Close to its limit; resets ${end}.` : `Comfortably inside its limit; resets ${end}.`;
  return (
    <div className={`gauge gauge-${tone}`}>
      <svg viewBox="0 0 140 84" width="180" role="img" aria-label={`${m.label}: ${m.used} of ${m.quota} credits used, on pace for ${m.projected}`}>
        <path d={arc(1)} className="g-track" strokeWidth={W} fill="none" />
        {m.used > 0 && <path d={arc(frac(m.used))} className="g-fill" strokeWidth={W} fill="none" />}
        {!m.early && <line x1={qx1} y1={qy1} x2={px} y2={py} className="g-proj" />}
        <text x={C} y={60} textAnchor="middle" className="g-pct">{m.pct ?? 0}%</text>
        <text x={C} y={76} textAnchor="middle" className="g-sub">{m.used.toFixed(2)} / {m.quota}</text>
      </svg>
      <div className="gauge-text">
        <strong><Icon name={m.label === "Dashboard" ? "bars" : m.label === "Pipelines" ? "pipe" : m.label === "Sanity app" ? "shield" : "radar"} size={15} />{m.label}</strong>
        <span className="muted">{m.about}</span>
        <span className={`gauge-verdict next-${tone === "late" ? "late" : tone === "warn" ? "warn" : "ok"}`}>
          <Icon name={m.status === "ok" ? "check" : "alert"} size={13} />{m.early ? verdict : <>On pace for {m.projected.toFixed(1)} credits · {verdict}</>}
        </span>
        <span className="muted small"><Icon name="clock" size={12} /> {m.days_left} days left in this cycle</span>
      </div>
    </div>
  );
}
