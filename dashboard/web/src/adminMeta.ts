import type { AdminObject, ObjectKind, ObjectStatus } from "./api";
import type { IconName } from "./icons";

export type StatusFilter = "all" | "ok" | "late" | "idle";
export type KindFilter = "all" | ObjectKind;

export const STATUS: Record<ObjectStatus, { label: string; tone: "ok" | "late" | "idle" }> = {
  ok: { label: "On time", tone: "ok" },
  late: { label: "Late", tone: "late" },
  on_demand: { label: "Not scheduled", tone: "idle" },
  untracked: { label: "Not tracked", tone: "idle" },
};

export const KIND: Record<ObjectKind, { label: string; icon: IconName }> = {
  pipe: { label: "Pipe", icon: "pipe" },
  table: { label: "Table", icon: "table" },
  dynamic_table: { label: "Dynamic table", icon: "bolt" },
  view: { label: "View", icon: "eye" },
};

export const LAYER: Record<AdminObject["layer"], { title: string; icon: IconName; blurb: string }> = {
  INGESTION: { title: "Ingestion", icon: "pipe", blurb: "Snowpipes that move new files from the Azure lake into Snowflake" },
  BRONZE: { title: "Bronze", icon: "database", blurb: "Raw data, exactly as it arrived" },
  SILVER: { title: "Silver", icon: "layers", blurb: "Cleaned, typed and de-duplicated data" },
  GOLD: { title: "Gold", icon: "trophy", blurb: "Business-ready tables and views the dashboard reads" },
};

export function matches(o: AdminObject, status: StatusFilter, kind: KindFilter, q: string): boolean {
  if (status !== "all" && STATUS[o.status].tone !== status) return false;
  if (kind !== "all" && o.kind !== kind) return false;
  const s = q.trim().toLowerCase();
  return !s || o.name.toLowerCase().includes(s) || o.schema.toLowerCase().includes(s);
}

/** "30 min", "26 h" — the acceptable age, or "—" for live views. */
export function limit(minutes: number | null): string {
  if (minutes == null) return "—";
  if (minutes < 90) return `${minutes} min`;
  return `${Math.round(minutes / 60)} h`;
}
