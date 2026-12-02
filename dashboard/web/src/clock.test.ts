import { describe, expect, it } from "vitest";
import type { AdminObject } from "./api";
import { dur, lastNightly, live, nextRefresh, nightly } from "./clock";

const NOW = new Date("2026-12-01T19:00:00Z");
const ago = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();
const o = (over: Partial<AdminObject>): AdminObject => ({
  layer: "BRONZE", schema: "BRONZE", name: "RAW_API_WEATHER", kind: "table", about: "", refreshed_at: ago(4), age_minutes: 4,
  expected: "every 10 min", max_age_minutes: 30, status: "ok", note: "Refreshed 4 min ago, within the 30 min limit.",
  schedule: "stream", cadence_minutes: 10, ...over,
});

describe("clock", () => {
  it("formats durations", () => {
    expect([dur(0.2), dur(4), dur(60), dur(432), dur(1500)]).toEqual(["<1 min", "4 min", "1 h", "7 h 12 min", "1 d 1 h"]);
  });
  it("finds the last 02:30 UTC", () => {
    expect(lastNightly(NOW).toISOString()).toBe("2026-12-01T02:30:00.000Z");
    expect(lastNightly(new Date("2026-12-01T01:00:00Z")).toISOString()).toBe("2026-11-30T02:30:00.000Z");
  });
  it("ages tick and an on-time object past its limit is re-checked, not marked late", () => {
    const later = new Date(NOW.getTime() + 27 * 60_000); // 31 min old
    const x = live(o({}), later);
    expect(x.age_minutes).toBe(31);
    expect(x.status).toBe("checking"); // red only once Snowflake confirms
    expect(live(o({}), NOW).note).toBe("Refreshed 4 min ago, within the 30 min limit.");
  });
  it("counts down to the next refresh, then due, then overdue", () => {
    expect(nextRefresh(o({}), NOW).text).toBe("in ~6 min");
    expect(nextRefresh(o({ refreshed_at: ago(15) }), NOW)).toMatchObject({ text: "due now", tone: "idle" });
    expect(nextRefresh(o({ refreshed_at: ago(40) }), NOW)).toMatchObject({ text: "overdue 10 min", tone: "late" });
    expect(nextRefresh(o({ kind: "view", schedule: "view" }), NOW).text).toBe("always live");
    expect(nextRefresh(o({ status: "on_demand" }), NOW).text).toBe("by hand");
  });
  it("nightly: next run, running, missed", () => {
    const b = (refreshed: string) => o({ schedule: "batch", cadence_minutes: 1440, max_age_minutes: 1560, refreshed_at: refreshed });
    expect(nextRefresh(b("2026-12-01T03:10:00Z"), NOW).text).toBe("in 7 h 30 min");
    expect(nightly([b("2026-12-01T03:10:00Z")], NOW).text).toBe("next run in 7 h 30 min");
    const early = new Date("2026-12-01T03:00:00Z");
    expect(nightly([b("2026-11-30T03:10:00Z")], early)).toMatchObject({ text: "running now (30 min)", tone: "warn" });
    expect(nightly([b("2026-11-30T03:10:00Z")], NOW)).toMatchObject({ tone: "late" });
    expect(nightly([o({ schedule: "batch", status: "on_demand" })], NOW).text).toBe("not scheduled here");
  });
});
