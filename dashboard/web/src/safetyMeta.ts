// Pure helpers for the Live safety section (tested without a browser).
import type { AlertType } from "./api";
import type { IconName } from "./icons";

export const ALERT_META: Record<AlertType, { label: string; short: string; color: string; icon: IconName; unit: (v: number) => string }> = {
  crash: { label: "Crash / fall", short: "Crashes", color: "#dc2626", icon: "crash", unit: (v) => `${v.toFixed(1)} g impact` },
  theft: { label: "Moved while locked", short: "Possible thefts", color: "#7c3aed", icon: "lock", unit: (v) => `${v.toFixed(0)} km/h while locked` },
  tayelet_speed: { label: "Speeding on the Tayelet", short: "Tayelet speeding", color: "#ea580c", icon: "speed", unit: (v) => `${v.toFixed(0)} km/h in a 15 km/h zone` },
  battery_pack: { label: "Failing battery pack", short: "Battery packs", color: "#ca8a04", icon: "batteryLow", unit: (v) => `${(v * 1000).toFixed(0)} mV cell spread` },
};
export const ALERT_ORDER: AlertType[] = ["crash", "theft", "tayelet_speed", "battery_pack"];

export const VEHICLE_COLOR: Record<string, string> = { parked: "#94a3b8", riding: "#2563eb", fallen: "#dc2626" };
export const VEHICLE_LABEL: Record<string, string> = { parked: "Parked", riding: "Riding", fallen: "Fallen" };

/** Tayelet (beach promenade) centre line, [lon, lat]: same as dbt on_tayelet() and the generator. */
export const TAYELET_LINE: [number, number][] = [[34.751, 32.054], [34.773, 32.097]];

/** "18:42" in Tel Aviv time from a UTC timestamp without zone ("2026-11-30T16:42:00"). */
export function tlvTime(utcIso: string, withDate = false): string {
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(utcIso) ? utcIso : `${utcIso}Z`);
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", hour: "2-digit", minute: "2-digit", ...(withDate ? { day: "numeric", month: "short" } : {}) }).format(d);
}
