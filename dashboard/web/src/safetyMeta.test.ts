import { describe, expect, it } from "vitest";
import { ALERT_META, ALERT_ORDER, tlvTime } from "./safetyMeta";

describe("safety helpers", () => {
  it("formats UTC timestamps in Tel Aviv time (UTC+2 in winter)", () => {
    expect(tlvTime("2026-11-30T16:42:00")).toBe("18:42");
    expect(tlvTime("2026-11-30T23:05:00Z", true)).toBe("1 Dec, 01:05");
  });
  it("has metadata for every alert type, in severity order", () => {
    expect(ALERT_ORDER).toEqual(["crash", "theft", "tayelet_speed", "battery_pack"]);
    expect(ALERT_META.battery_pack.unit(0.231)).toBe("231 mV cell spread");
  });
});
