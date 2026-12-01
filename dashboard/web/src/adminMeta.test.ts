import { describe, expect, it } from "vitest";
import type { AdminObject } from "./api";
import { limit, matches } from "./adminMeta";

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
