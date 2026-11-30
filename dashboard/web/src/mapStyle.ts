// Pure helpers for the map (tested without a browser).
export type MapCity = "TLV" | "BER" | "LIS";
export type Metric = "starts" | "ends";

export const CITY_CENTER: Record<MapCity, [number, number]> = { TLV: [34.78, 32.08], BER: [13.4, 52.515], LIS: [-9.14, 38.725] };

export const STATUS_COLOR: Record<string, string> = { available: "#2a9d8f", in_ride: "#4361ee", low_battery: "#e9a23b", maintenance: "#c0392b" };
export const STATUS_LABEL: Record<string, string> = { available: "Available", in_ride: "In a ride", low_battery: "Low battery", maintenance: "Maintenance" };

/** Light → dark sequential ramp; stops at 0, 25%, 50%, 100% of the busiest hexagon. */
export const DEMAND_RAMP = ["#fff3c4", "#f6c453", "#e07a3f", "#9e2a4b"];

export function demandStops(max: number): (number | string)[] {
  const m = Math.max(max, 4);
  return [0, DEMAND_RAMP[0], m * 0.25, DEMAND_RAMP[1], m * 0.5, DEMAND_RAMP[2], m, DEMAND_RAMP[3]];
}

/** [[west, south], [east, north]] around all coordinates; null when there are none. */
export function bounds(coords: [number, number][]): [[number, number], [number, number]] | null {
  if (!coords.length) return null;
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const [x, y] of coords) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
  return [[w, s], [e, n]];
}

export function mapCityFor(globalCity: string, current: MapCity): MapCity {
  return globalCity === "TLV" || globalCity === "BER" || globalCity === "LIS" ? globalCity : current;
}

/** Only the coordinates within ~0.35° of the city centre: drops data still on screen from the previously selected city. */
export function nearCity(coords: [number, number][], city: MapCity, maxDeg = 0.35): [number, number][] {
  const [cx, cy] = CITY_CENTER[city];
  return coords.filter(([x, y]) => Math.abs(x - cx) <= maxDeg && Math.abs(y - cy) <= maxDeg);
}
