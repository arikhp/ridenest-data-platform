import { useEffect, useState } from "react";
import type { AdminObject, ObjectStatus } from "./api";

/* Live clocks for the Admin screen. Everything ticks in the browser: no extra API or Snowflake calls. */

export const NIGHTLY_UTC_MIN = 2 * 60 + 30; // daily.yml is dispatched at 02:30 UTC
export const NIGHTLY_RUN_MIN = 90; // a normal nightly run finishes well within this

/** Current time, re-read every `everyMs` and whenever the tab becomes visible again. */
export function useNow(everyMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = () => setNow(new Date());
    const id = window.setInterval(tick, everyMs);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(id); document.removeEventListener("visibilitychange", tick); };
  }, [everyMs]);
  return now;
}

const MIN = 60_000;
const minutes = (from: Date, to: Date) => Math.floor((to.getTime() - from.getTime()) / MIN);

/** "4 min", "7 h 12 min", "2 d 3 h". */
export function dur(m: number): string {
  m = Math.max(0, Math.round(m));
  if (m < 1) return "<1 min";
  if (m < 60) return `${m} min`;
  if (m < 24 * 60) { const h = Math.floor(m / 60), r = m % 60; return r ? `${h} h ${r} min` : `${h} h`; }
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60);
  return h ? `${d} d ${h} h` : `${d} d`;
}

/** The most recent nightly start (02:30 UTC) at or before `now`. */
export function lastNightly(now: Date): Date {
  const t = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, NIGHTLY_UTC_MIN));
  if (t > now) t.setUTCDate(t.getUTCDate() - 1);
  return t;
}

/** Age and status recomputed for this moment: an on-time object turns late as soon as it passes its limit. */
export function live(o: AdminObject, now: Date): AdminObject {
  if (!o.refreshed_at) return o;
  const age = Math.max(0, minutes(new Date(o.refreshed_at), now));
  let status: ObjectStatus = o.status;
  let note = o.note;
  if (o.status === "ok" && o.max_age_minutes != null && age > o.max_age_minutes) {
    // Only Snowflake can say it is late (it may have refreshed since the last check): ask, don't assume.
    status = "checking";
    note = `No refresh seen for ${dur(age)} (limit ${dur(o.max_age_minutes)}); checking Snowflake now.`;
  } else if (o.status === "ok" && o.schedule !== "view") {
    note = note.replace(/^Refreshed .*? ago/, `Refreshed ${dur(age)} ago`);
  }
  return { ...o, age_minutes: age, status, note };
}

export type NextTone = "ok" | "warn" | "late" | "idle";
export interface Next { text: string; tone: NextTone; title: string }

/** When the next refresh is expected. Streams and dynamic tables: an estimate from their cadence. Nightly: exact. */
export function nextRefresh(o: AdminObject, now: Date): Next {
  if (o.schedule === "view" || o.kind === "view") return { text: "always live", tone: "idle", title: "A view has no refresh of its own." };
  if (o.status === "on_demand" || o.status === "untracked") return { text: "by hand", tone: "idle", title: "Not scheduled in this environment." };
  if (o.status === "checking") return { text: "checking…", tone: "warn", title: "Past its limit on this clock; asking Snowflake whether it refreshed." };
  if (!o.refreshed_at) return { text: "never ran", tone: "late", title: "It has never refreshed." };
  const last = new Date(o.refreshed_at);
  if (o.schedule === "batch") {
    const run = lastNightly(now);
    if (last >= run) {
      const next = new Date(run.getTime() + 24 * 60 * MIN);
      return { text: `in ${dur(minutes(now, next))}`, tone: "ok", title: "Next nightly run at 02:30 UTC." };
    }
    const since = minutes(run, now);
    if (since <= NIGHTLY_RUN_MIN) return { text: "running now", tone: "warn", title: `The nightly run started ${dur(since)} ago.` };
    return { text: `overdue ${dur(since - NIGHTLY_RUN_MIN)}`, tone: "late", title: "Tonight's run should have refreshed it by now." };
  }
  const cadence = o.cadence_minutes ?? 10;
  const due = minutes(now, new Date(last.getTime() + cadence * MIN));
  if (due > 0) return { text: `in ~${dur(due)}`, tone: "ok", title: `Expected about every ${cadence} min (an estimate).` };
  const age = minutes(last, now);
  if (o.max_age_minutes == null || age <= o.max_age_minutes) return { text: "due now", tone: "idle", title: `Due about now (it may already have run since the last check); late after ${dur(o.max_age_minutes ?? cadence)}.` };
  return { text: `overdue ${dur(age - o.max_age_minutes)}`, tone: "late", title: `Should have refreshed within ${dur(o.max_age_minutes)}.` };
}

/** The nightly batch, for the bottom line and the Data Factory box. */
export function nightly(objects: AdminObject[], now: Date): Next {
  const batch = objects.filter((o) => o.schedule === "batch");
  if (!batch.length || batch.every((o) => o.status === "on_demand")) return { text: "not scheduled here", tone: "idle", title: "This environment has no nightly run." };
  const run = lastNightly(now);
  const stale = batch.filter((o) => !o.refreshed_at || new Date(o.refreshed_at) < run);
  const since = minutes(run, now);
  if (!stale.length) return { text: `next run in ${dur(24 * 60 - since)}`, tone: "ok", title: "Nightly run at 02:30 UTC." };
  if (since <= NIGHTLY_RUN_MIN) return { text: `running now (${dur(since)})`, tone: "warn", title: `${stale.length} tables still waiting for tonight's run.` };
  return { text: `${stale.length} tables missed tonight's run`, tone: "late", title: "Tonight's run did not refresh everything." };
}
