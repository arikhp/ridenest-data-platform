import type { ReactNode } from "react";
import type { Status } from "./api";
import { Icon, type IconName } from "./icons";

/** `busy`: a request for this card is in flight; a thin bar runs along its top edge. */
export function Card({ title, subtitle, children, className = "", right, id, icon, busy = false }: { title: string; subtitle?: string; children: ReactNode; className?: string; right?: ReactNode; id?: string; icon?: IconName; busy?: boolean }) {
  return (
    <section className={`card ${className} ${busy ? "is-busy" : ""}`} id={id} aria-busy={busy}>
      {busy && <span className="busy-bar" aria-hidden />}
      <header className="card-head">
        {icon && <span className="card-icon" aria-hidden><Icon name={icon} size={20} /></span>}
        <div className="card-titles">
          <h2>{title}</h2>
          {subtitle && <p className="sub">{subtitle}</p>}
        </div>
        {right}
      </header>
      <div className="card-body">{children}</div>
    </section>
  );
}

/** `loading`: first load shows placeholder bars; a reload keeps the old number under a shimmer and spins the icon. */
export function Kpi({ label, value, delta, caption, icon, invert = false, loading = false }: { label: string; value: string; delta: number | null; caption?: string; icon?: ReactNode; invert?: boolean; loading?: boolean }) {
  const good = delta == null ? null : invert ? delta < 0 : delta > 0;
  const cls = delta == null || Math.abs(delta) < 0.0005 ? "flat" : good ? "up" : "down";
  const first = loading && value === "—";
  return (
    <div className={`kpi ${loading ? "kpi-loading" : ""}`} aria-busy={loading}>
      <div className="kpi-top"><span className="kpi-label">{label}</span>{icon && <span className={`kpi-icon ${cls}`} aria-hidden>{loading ? <span className="spin" /> : icon}</span>}</div>
      <div className="kpi-row">
        {first ? <span className="ph ph-value" /> : <span className="kpi-value">{value}</span>}
        {!first && delta != null && <span className={`pill ${cls}`}>{delta > 0 ? "↑" : delta < 0 ? "↓" : "■"} {delta > 0 ? "+" : ""}{(delta * 100).toFixed(1)}%</span>}
      </div>
      <div className="kpi-caption">{first ? <span className="ph ph-line" /> : delta == null ? "No prior period to compare" : caption}</div>
    </div>
  );
}

export function Badge({ status, children, title, icon }: { status: Status; children: ReactNode; title?: string; icon?: IconName }) {
  return <span className={`badge ${status}`} title={title}><i />{icon && <Icon name={icon} size={15} />}{children}</span>;
}

/** Placeholder while a chart, table or map loads for the first time: bars rising in a wave, a spinner and a label. */
export function Loading({ height = 260, label = "Loading…" }: { height?: number; label?: string }) {
  const bars = Math.max(6, Math.min(16, Math.round(height / 22)));
  return (
    <div className="loading-ph" style={{ minHeight: height }} role="status" aria-label={label}>
      <div className="lp-bars" aria-hidden style={{ height: Math.max(60, height - 70) }}>
        {Array.from({ length: bars }, (_, i) => <span key={i} style={{ animationDelay: `${(i * 0.09).toFixed(2)}s`, height: `${30 + ((i * 37) % 55)}%` }} />)}
      </div>
      <span className="lp-label"><span className="spin" aria-hidden />{label}</span>
    </div>
  );
}

export function State({ loading, error, empty, children, height = 260, emptyText = "No data for this selection yet." }: { loading: boolean; error: string | null; empty?: boolean; children: ReactNode; height?: number; emptyText?: string }) {
  if (error) return <div className="state error" style={{ minHeight: height }}>Couldn't load this view. It will retry with the next refresh.</div>;
  if (loading && empty) return <Loading height={height} />;
  if (empty) return <div className="state" style={{ minHeight: height }}>{emptyText}</div>;
  return <>{children}</>;
}

export function Segmented<T extends string>({ value, options, onChange, label, icon }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; label: string; icon?: IconName }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {icon && <span className="seg-icon" aria-hidden><Icon name={icon} size={16} /></span>}
      {options.map((o) => (
        <button key={o.value} role="radio" aria-checked={value === o.value} className={value === o.value ? "on" : ""} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
