// Pure helpers for the Demand & conversion section (tested without a browser).

/** "18:30" UTC timestamp (no zone, from Snowflake) shown in the viewer's local time. */
export function clock(utcIso: string): string {
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(utcIso) ? utcIso : `${utcIso}Z`);
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(d);
}

/** Minutes between a UTC timestamp and now (null if missing). */
export function ageMinutes(utcIso: string | null | undefined, now = Date.now()): number | null {
  if (!utcIso) return null;
  const t = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(utcIso) ? utcIso : `${utcIso}Z`);
  return Number.isNaN(t) ? null : Math.max(0, Math.round((now - t) / 60_000));
}

/** Badge status for the hourly demand refresh (30-minute windows): fresh within 2 h, late up to 4 h, stale after. */
export function demandStatus(age: number | null): "ok" | "warn" | "stale" | "missing" {
  if (age == null) return "missing";
  return age <= 120 ? "ok" : age <= 240 ? "warn" : "stale";
}

/** Unmet-demand ramp (light -> coral), stops at 0, 25%, 50%, 100% of the busiest hexagon. */
export const UNMET_RAMP = ["#fde7df", "#f9b39c", "#f07b5f", "#c2402a"];
export function unmetStops(max: number): (number | string)[] {
  const m = Math.max(max, 4);
  return [0, UNMET_RAMP[0], m * 0.25, UNMET_RAMP[1], m * 0.5, UNMET_RAMP[2], m, UNMET_RAMP[3]];
}
