import { describe as d, expect, it } from "vitest";
import type { Source } from "./api";
import { describe, worst } from "./freshness";

const src = (o: Partial<Source>): Source => ({ source: "trips", kind: "batch", latest_data_at_utc: "2026-11-28T00:00:00", refreshed_at_utc: null, sla_minutes: 2880, age_minutes: 100, status: "ok", ...o });

d("freshness", () => {
  it("describes batch by day and stream by age", () => {
    expect(describe(src({}))).toBe("Trips & revenue: through 28 Nov 2026");
    expect(describe(src({ source: "vehicle_telemetry", kind: "stream", age_minutes: 7 }))).toBe("Live fleet: 7 min ago");
    expect(describe(src({ source: "weather", latest_data_at_utc: null }))).toBe("Weather: no data yet");
  });
  it("lets the worst status win", () => {
    expect(worst(["ok", "warn", "ok"])).toBe("warn");
    expect(worst(["ok", "stale", "warn"])).toBe("stale");
    expect(worst([])).toBe("ok");
  });
});
