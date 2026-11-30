import { describe as d, expect, it } from "vitest";
import { ago, change, dayLong, eurCompact, pct } from "./format";

d("format", () => {
  it("compacts euros", () => {
    expect(eurCompact(51633.43)).toBe("€51.6k");
    expect(eurCompact(2_345_678)).toBe("€2.35M");
    expect(eurCompact(950)).toBe("€950");
    expect(eurCompact(null)).toBe("—");
  });
  it("computes change vs prior, null without a prior", () => {
    expect(change(110, 100)).toBeCloseTo(0.1);
    expect(change(90, 100)).toBeCloseTo(-0.1);
    expect(change(5, 0)).toBeNull();
    expect(change(5, null)).toBeNull();
  });
  it("formats percent and dates in UTC", () => {
    expect(pct(0.9695)).toBe("97.0%");
    expect(dayLong("2026-11-28")).toBe("28 Nov 2026");
  });
  it("says how long ago", () => {
    expect(ago(0.2)).toBe("just now");
    expect(ago(12)).toBe("12 min ago");
    expect(ago(180)).toBe("3 h ago");
    expect(ago(4000)).toBe("3 days ago");
    expect(ago(null)).toBe("no data");
  });
});
