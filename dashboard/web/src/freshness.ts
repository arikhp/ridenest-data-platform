import type { Source, Status } from "./api";
import { ago, dayLong } from "./format";

export const STATUS_LABEL: Record<Status, string> = { ok: "Up to date", warn: "Delayed", stale: "Stale", missing: "No data" };

/** One line per source for the header, e.g. "Trips & revenue: through 28 Nov 2026". */
export function describe(s: Source): string {
  const name = s.source === "trips" ? "Trips & revenue" : s.source === "vehicle_telemetry" ? "Live fleet" : s.source === "weather" ? "Weather" : s.source;
  if (!s.latest_data_at_utc) return `${name}: no data yet`;
  return s.kind === "batch" ? `${name}: through ${dayLong(s.latest_data_at_utc)}` : `${name}: ${ago(s.age_minutes)}`;
}

/** Worst status wins, so one late source turns the badge amber. */
export function worst(statuses: Status[]): Status {
  const order: Status[] = ["ok", "warn", "stale", "missing"];
  return statuses.reduce<Status>((w, s) => (order.indexOf(s) > order.indexOf(w) ? s : w), "ok");
}
