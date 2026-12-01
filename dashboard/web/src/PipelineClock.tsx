import type { ObjectHistory } from "./api";
import { NIGHTLY_RUN_MIN, NIGHTLY_UTC_MIN, type Next } from "./clock";

/* A 24-hour analog clock in UTC (midnight at the top, one turn per day) with the pipelines drawn on it:
   - the hand: now
   - the arc at 02:30: the nightly batch run window, coloured by tonight's result
   - 48 dots on the rim: each half hour of the last 24 h, filled when app events were loaded in it */
const S = 200, C = S / 2, R = 84;
const angle = (minOfDay: number) => (minOfDay / 1440) * 2 * Math.PI - Math.PI / 2;
const pt = (minOfDay: number, r: number) => [C + r * Math.cos(angle(minOfDay)), C + r * Math.sin(angle(minOfDay))] as const;

function arc(fromMin: number, toMin: number, r: number): string {
  const [x1, y1] = pt(fromMin, r), [x2, y2] = pt(toMin, r);
  const large = (toMin - fromMin + 1440) % 1440 > 720 ? 1 : 0;
  return `M${x1},${y1} A${r},${r} 0 ${large} 1 ${x2},${y2}`;
}

export default function PipelineClock({ now, nightly, app, start }: { now: Date; nightly: Next; app?: ObjectHistory; start?: string }) {
  const nowMin = now.getUTCHours() * 60 + now.getUTCMinutes() + now.getUTCSeconds() / 60;
  const [hx, hy] = pt(nowMin, R - 16);
  const [tx, ty] = pt(nowMin + 720, 12);
  const hhmm = `${String(now.getUTCHours()).padStart(2, "0")}:${String(now.getUTCMinutes()).padStart(2, "0")}`;
  const t0 = start ? new Date(start) : null;
  const dots = Array.from({ length: 48 }, (_, i) => {
    const binStart = t0 ? new Date(t0.getTime() + i * 30 * 60_000) : null;
    const m = binStart ? binStart.getUTCHours() * 60 + binStart.getUTCMinutes() + 15 : i * 30 + 15;
    const b = app?.bins[i];
    const tone = !b || !b.loads ? "none" : b.failed ? "bad" : b.empty ? "warn" : "ok";
    return { m, tone, key: i };
  });
  const short = nightly.text.replace("next run in ", "in ").replace(" tables missed tonight's run", " missed");
  return (
    <figure className="pclock" aria-label={`Pipeline clock: ${hhmm} UTC. Nightly batch ${nightly.text}.`}>
      <svg width={S} height={S} viewBox={`0 0 ${S} ${S}`} role="img">
        <circle cx={C} cy={C} r={R + 10} className="pc-face" />
        {Array.from({ length: 24 }, (_, h) => {
          const [x1, y1] = pt(h * 60, R + 6), [x2, y2] = pt(h * 60, h % 6 ? R + 2 : R - 2);
          return <line key={h} x1={x1} y1={y1} x2={x2} y2={y2} className={h % 6 ? "pc-tick" : "pc-tick pc-tick-major"} />;
        })}
        {[0, 6, 12, 18].map((h) => {
          const [x, y] = pt(h * 60, R - 12);
          return <text key={h} x={x} y={y} className="pc-hour" textAnchor="middle" dominantBaseline="central">{String(h).padStart(2, "0")}</text>;
        })}
        {dots.map((d) => {
          const [x, y] = pt(d.m, R - 26);
          return <circle key={d.key} cx={x} cy={y} r={2.3} className={`pc-dot pc-dot-${d.tone}`} />;
        })}
        <path d={arc(NIGHTLY_UTC_MIN, NIGHTLY_UTC_MIN + NIGHTLY_RUN_MIN, R + 2)} className={`pc-night pc-night-${nightly.tone}`} />
        {(() => { const [x, y] = pt(NIGHTLY_UTC_MIN + NIGHTLY_RUN_MIN / 2, R + 17); return <text x={x} y={y} className="pc-moon" textAnchor="middle" dominantBaseline="central">☾</text>; })()}
        <line x1={tx} y1={ty} x2={hx} y2={hy} className="pc-hand" />
        <circle cx={hx} cy={hy} r={3.2} className="pc-hand-tip" />
        <circle cx={C} cy={C} r={4} className="pc-pin" />
        <text x={C} y={C + 24} className="pc-time" textAnchor="middle">{hhmm}</text>
        <text x={C} y={C + 37} className="pc-utc" textAnchor="middle">UTC</text>
      </svg>
      <figcaption>
        <span className={`pc-cap next-${nightly.tone}`} title={nightly.title}><span className="pc-key pc-key-night" />Nightly 02:30 · {short}</span>
        <span className="pc-cap"><span className="pc-key pc-key-dot" />App events, each half hour of the last 24 h</span>
      </figcaption>
    </figure>
  );
}
