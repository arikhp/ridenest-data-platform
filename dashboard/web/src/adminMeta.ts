import type { AdminObject, ObjectKind, ObjectStatus } from "./api";
import type { IconName } from "./icons";

export type StatusFilter = "all" | "ok" | "late" | "idle";
export type KindFilter = "all" | ObjectKind;

// tone = which status filter it belongs to; pill = its colour (defaults to tone).
export const STATUS: Record<ObjectStatus, { label: string; tone: "ok" | "late" | "idle"; icon: IconName; pill?: "warn" }> = {
  ok: { label: "On time", tone: "ok", icon: "check" },
  checking: { label: "Checking…", tone: "ok", icon: "refresh", pill: "warn" },
  late: { label: "Late", tone: "late", icon: "alert" },
  on_demand: { label: "Not scheduled", tone: "idle", icon: "pause" },
  untracked: { label: "Not tracked", tone: "idle", icon: "info" },
};

/** Icon for how an object refreshes. */
export function scheduleIcon(o: AdminObject): IconName {
  if (o.kind === "view") return "eye";
  if (o.kind === "dynamic_table") return "bolt";
  if (o.expected.startsWith("nightly")) return "moon";
  return "repeat";
}

/** One plain sentence for the top of the screen. */
export function bottomLine(objects: AdminObject[], env: string): { tone: "ok" | "late" | "idle"; icon: IconName; text: string } {
  const late = objects.filter((o) => o.status === "late");
  const ok = objects.filter((o) => o.status === "ok" || o.status === "checking").length;
  const idle = objects.length - late.length - ok;
  if (late.length) {
    const names = late.slice(0, 3).map((o) => o.name).join(", ");
    const more = late.length > 3 ? ` and ${late.length - 3} more` : "";
    return { tone: "late", icon: "alert", text: `${late.length} of ${objects.length} objects are late: ${names}${more}. Start with the earliest layer.` };
  }
  if (idle > ok) {
    return { tone: "idle", icon: "pause", text: `Nothing is late. In ${env || "this environment"} only ${ok} objects refresh by themselves; the other ${idle} load only when we run them by hand.` };
  }
  return { tone: "ok", icon: "check", text: `All good: ${ok} of ${objects.length} objects are on time${idle ? `, ${idle} ${idle === 1 ? "has" : "have"} no clock to check` : ""}.` };
}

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

export type Tone = "ok" | "late" | "idle";
export interface GroupHealth { tone: Tone; ok: number; total: number; newestAge: number | null }

/** Health of a group of objects (a box in the flow diagram): red if any is late, green if all on time, else grey.
 *  "Not tracked" objects (no clock to check) are left out. */
export function groupHealth(all: AdminObject[]): GroupHealth {
  const objects = all.filter((o) => o.status !== "untracked");
  const total = objects.length;
  const ok = objects.filter((o) => o.status === "ok" || o.status === "checking").length;
  const late = objects.some((o) => o.status === "late");
  const ages = objects.map((o) => o.age_minutes).filter((a): a is number => a != null);
  const tone: Tone = late ? "late" : total > 0 && ok === total ? "ok" : "idle";
  return { tone, ok, total, newestAge: ages.length ? Math.min(...ages) : null };
}

/** 4,739,842 -> "4.7M", 144,812 -> "145k", 840 -> "840". */
export function compact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}k`;
  if (n >= 1_000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return String(n);
}

/** Age as a share of the limit, for the freshness bar (null when there is no limit to compare against). */
export function freshness(o: AdminObject): { pct: number; tone: "ok" | "warn" | "late" } | null {
  if (o.max_age_minutes == null || o.age_minutes == null || o.status === "on_demand" || o.status === "untracked") return null;
  const r = o.age_minutes / o.max_age_minutes;
  return { pct: Math.min(100, Math.round(r * 100)), tone: r >= 1 ? "late" : r >= 0.7 ? "warn" : "ok" };
}
