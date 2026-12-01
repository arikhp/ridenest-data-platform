import type { ObjectHistory } from "./api";
import { compact } from "./adminMeta";

/* Last 24 h of one object, 48 half-hour bars: a bar = data loaded (taller = more rows), a gap = nothing happened,
   amber dot = a file load that brought 0 rows ("on time but empty"), red bar = a failed load or refresh. */
const W = 150, H = 30, N = 48, STEP = W / N, BAR = STEP - 0.8;

export default function LoadStrip({ h, verb }: { h: ObjectHistory; verb: "loads" | "refreshes" }) {
  const max = Math.max(1, ...h.bins.map((b) => b.rows));
  const title = `Last 24 h: ${h.loads} ${verb}, ${h.rows.toLocaleString("en-GB")} rows` +
    (h.empty ? `, ${h.empty} empty` : "") + (h.failed ? `, ${h.failed} failed` : "") + ". Each bar is 30 minutes; now is on the right.";
  return (
    <span className="lstrip" title={title}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title}>
        <line x1={0} x2={W} y1={H - 0.5} y2={H - 0.5} className="ls-base" />
        {h.bins.map((b, i) => {
          const x = i * STEP;
          if (b.failed) return <rect key={i} x={x} y={2} width={BAR} height={H - 2} rx={0.8} className="ls-failed" />;
          if (!b.loads) return null;
          if (b.empty) return <circle key={i} cx={x + BAR / 2} cy={H - 3} r={2} className="ls-empty" />;
          if (!b.rows) return <rect key={i} x={x} y={H - 3} width={BAR} height={2.5} rx={0.6} className="ls-tick" />;
          const hgt = Math.max(3, Math.sqrt(b.rows / max) * (H - 3));
          return <rect key={i} x={x} y={H - hgt} width={BAR} height={hgt} rx={0.8} className="ls-ok" />;
        })}
      </svg>
      <span className="ls-meta">
        {h.loads} {verb} · {compact(h.rows)} rows
        {h.empty > 0 && <span className="ls-chip ls-chip-warn">{h.empty} empty</span>}
        {h.failed > 0 && <span className="ls-chip ls-chip-bad">{h.failed} failed</span>}
      </span>
    </span>
  );
}
