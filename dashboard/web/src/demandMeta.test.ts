import { describe, expect, it } from "vitest";
import { ageMinutes, demandStatus, unmetStops } from "./demandMeta";

describe("demand helpers", () => {
  it("ages a zone-less UTC timestamp", () => {
    expect(ageMinutes("2026-12-01T17:00:00", Date.parse("2026-12-01T17:45:00Z"))).toBe(45);
    expect(ageMinutes(null)).toBeNull();
  });
  it("grades freshness for the hourly refresh", () => {
    expect(demandStatus(40)).toBe("ok");
    expect(demandStatus(120)).toBe("ok");
    expect(demandStatus(180)).toBe("warn");
    expect(demandStatus(400)).toBe("stale");
    expect(demandStatus(null)).toBe("missing");
  });
  it("scales the heat ramp to the busiest cell, never below 4", () => {
    expect(unmetStops(20)).toEqual([0, "#fde7df", 5, "#f9b39c", 10, "#f07b5f", 20, "#c2402a"]);
    expect(unmetStops(1)[6]).toBe(4);
  });
});
