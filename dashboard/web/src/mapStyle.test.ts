import { describe, expect, it } from "vitest";
import { bounds, demandStops, mapCityFor, nearCity } from "./mapStyle";

describe("map helpers", () => {
  it("builds increasing colour stops from the busiest hexagon", () => {
    const s = demandStops(200);
    expect(s.filter((v) => typeof v === "number")).toEqual([0, 50, 100, 200]);
    expect(demandStops(1).filter((v) => typeof v === "number")).toEqual([0, 1, 2, 4]); // never a zero-width ramp
  });
  it("computes bounds", () => {
    expect(bounds([[34.7, 32.0], [34.9, 32.1], [34.8, 32.05]])).toEqual([[34.7, 32.0], [34.9, 32.1]]);
    expect(bounds([])).toBeNull();
  });
  it("follows the page's city filter, keeps its own choice on All", () => {
    expect(mapCityFor("BER", "TLV")).toBe("BER");
    expect(mapCityFor("ALL", "LIS")).toBe("LIS");
  });
});

describe("nearCity", () => {
  it("drops coordinates of another city (stale data while the new city loads)", () => {
    const tlv: [number, number] = [34.78, 32.08];
    const ber: [number, number] = [13.41, 52.52];
    expect(nearCity([tlv, ber], "BER")).toEqual([ber]);
    expect(nearCity([tlv], "LIS")).toEqual([]);
  });
});
