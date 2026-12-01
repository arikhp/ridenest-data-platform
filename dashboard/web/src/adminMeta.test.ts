import { describe, expect, it } from "vitest";
import type { AdminObject } from "./api";
import { bottomLine, compact, freshness, groupHealth, limit, matches } from "./adminMeta";

const o = (over: Partial<AdminObject>): AdminObject => ({
  layer: "GOLD", schema: "GOLD", name: "FCT_TRIPS", kind: "table", about: "", refreshed_at: null, age_minutes: 5,
  expected: "nightly 02:30 UTC", max_age_minutes: 1560, status: "ok", note: "", ...over,
});

describe("admin filters", () => {
  it("groups not scheduled and not tracked as idle", () => {
    expect(matches(o({ status: "on_demand" }), "idle", "all", "")).toBe(true);
    expect(matches(o({ status: "untracked" }), "idle", "all", "")).toBe(true);
    expect(matches(o({ status: "late" }), "idle", "all", "")).toBe(false);
  });
  it("filters by kind and by name or schema, case-insensitive", () => {
    expect(matches(o({ kind: "view" }), "all", "pipe", "")).toBe(false);
    expect(matches(o({}), "all", "all", "trips")).toBe(true);
    expect(matches(o({}), "all", "all", "gold")).toBe(true);
    expect(matches(o({}), "all", "all", "weather")).toBe(false);
  });
  it("formats the acceptable age", () => {
    expect(limit(30)).toBe("30 min");
    expect(limit(1560)).toBe("26 h");
    expect(limit(null)).toBe("—");
  });
});

describe("bottom line", () => {
  it("names the late objects first", () => {
    const b = bottomLine([o({ status: "late", name: "RAW_API_WEATHER" }), o({})], "prod");
    expect(b.tone).toBe("late");
    expect(b.text).toContain("1 of 2 objects are late: RAW_API_WEATHER");
  });
  it("explains a mostly unscheduled env and an all-good one", () => {
    expect(bottomLine([o({ status: "on_demand" }), o({ status: "on_demand" }), o({})], "dev").tone).toBe("idle");
    expect(bottomLine([o({}), o({ status: "untracked" })], "prod").text).toBe("All good: 1 of 2 objects are on time, 1 has no clock to check.");
  });
});

describe("group health", () => {
  it("is red when one object is late, green when all are on time, grey otherwise", () => {
    expect(groupHealth([o({}), o({ status: "late" })]).tone).toBe("late");
    expect(groupHealth([o({ age_minutes: 9 }), o({ age_minutes: 3 })])).toEqual({ tone: "ok", ok: 2, total: 2, newestAge: 3 });
    expect(groupHealth([o({}), o({ status: "on_demand" })]).tone).toBe("idle");
    expect(groupHealth([]).tone).toBe("idle");
  });
});

describe("group health ignores untracked objects", () => {
  it("keeps a box green when its only grey object has no clock", () => {
    expect(groupHealth([o({}), o({ status: "untracked" })])).toMatchObject({ tone: "ok", ok: 1, total: 1 });
  });
});

describe("compact numbers and freshness bars", () => {
  it("compacts row counts", () => {
    expect([compact(840), compact(1500), compact(144812), compact(4739842), compact(1_000_000)]).toEqual(["840", "1.5k", "145k", "4.7M", "1M"]);
  });
  it("fills the bar by age over the limit, amber from 70 %, red at 100 %", () => {
    expect(freshness(o({ age_minutes: 6, max_age_minutes: 30 }))).toEqual({ pct: 20, tone: "ok" });
    expect(freshness(o({ age_minutes: 24, max_age_minutes: 30 }))?.tone).toBe("warn");
    expect(freshness(o({ age_minutes: 45, max_age_minutes: 30 }))).toEqual({ pct: 100, tone: "late" });
    expect(freshness(o({ status: "on_demand" }))).toBeNull();
  });
});
