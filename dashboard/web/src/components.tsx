import type { ReactNode } from "react";
import type { Status } from "./api";
import { pct } from "./format";

export function Card({ title, subtitle, children, className = "", right }: { title: string; subtitle?: string; children: ReactNode; className?: string; right?: ReactNode }) {
  return (
    <section className={`card ${className}`}>
      <header className="card-head">
        <div>
          <h2>{title}</h2>
          {subtitle && <p className="sub">{subtitle}</p>}
        </div>
        {right}
      </header>
      <div className="card-body">{children}</div>
    </section>
  );
}

export function Kpi({ label, value, delta, hint, invert = false }: { label: string; value: string; delta: number | null; hint?: string; invert?: boolean }) {
  const good = delta == null ? null : invert ? delta < 0 : delta > 0;
  const cls = delta == null || Math.abs(delta) < 0.0005 ? "flat" : good ? "up" : "down";
  return (
    <div className="kpi">
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{value}</div>
      <div className={`kpi-delta ${cls}`} title={hint}>
        {delta == null ? "no prior period" : `${delta > 0 ? "▲" : delta < 0 ? "▼" : "■"} ${pct(Math.abs(delta))} vs prior period`}
      </div>
    </div>
  );
}

export function Badge({ status, children, title }: { status: Status; children: ReactNode; title?: string }) {
  return <span className={`badge ${status}`} title={title}><i />{children}</span>;
}

export function State({ loading, error, empty, children, height = 260, emptyText = "No data for this selection yet." }: { loading: boolean; error: string | null; empty?: boolean; children: ReactNode; height?: number; emptyText?: string }) {
  if (error) return <div className="state error" style={{ minHeight: height }}>Couldn't load this view. It will retry with the next refresh.</div>;
  if (loading && empty) return <div className="state skeleton" style={{ minHeight: height }} />;
  if (empty) return <div className="state" style={{ minHeight: height }}>{emptyText}</div>;
  return <>{children}</>;
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} role="radio" aria-checked={value === o.value} className={value === o.value ? "on" : ""} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
