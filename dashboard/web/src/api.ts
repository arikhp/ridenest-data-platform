// Typed client for dashboard/api. Same origin: the container serves both, and Entra sign-in covers both.
export type City = "ALL" | "TLV" | "BER" | "LIS";
export type Status = "ok" | "warn" | "stale" | "missing";

export interface Period { city: City; start: string; end: string }
export interface Source { source: string; kind: "batch" | "stream"; latest_data_at_utc: string | null; refreshed_at_utc: string | null; sla_minutes: number; age_minutes: number | null; status: Status }
export interface Freshness { overall: Status; sources: Source[]; first_day: string; last_day: string }
export interface Totals { days: number; trips: number; gross_fare_eur: number; collected_eur: number; collection_rate: number | null; avg_fare_eur: number | null; avg_daily_active_riders: number | null; promo_share: number | null; trips_per_deployable_vehicle: number | null; avg_utilization_pct: number | null }
export interface Summary { period: Period; previous: { start: string; end: string }; current: Totals; prior: Totals }
export interface DailyRow { date_day: string; trips: number; collected_eur: number; gross_fare_eur: number; active_riders: number; collection_rate: number }
export interface CityRevenueRow { city_code: Exclude<City, "ALL">; trips: number; collected_eur: number; collection_rate: number }
export interface MonthlyRow { month_start: string; trips: number; active_riders: number; collected_eur: number; collection_rate: number; days_with_trips: number }
export interface ZoneRow { zone_id: string; zone_name: string; city_code: string; trips: number; collected_eur: number }
export interface FleetRow { date_day: string; fleet_size: number; deployable_vehicles: number; vehicles_in_maintenance: number; trips_per_deployable_vehicle: number; avg_utilization_pct: number; avg_battery_pct: number }
export interface MaintenanceRow { issue: string; tickets: number; open_tickets: number; total_cost_eur: number; avg_repair_hours: number | null }
export interface RetentionRow { cohort_month: string; months_since_first_trip: number; cohort_size: number; retention_rate: number }
export interface FleetLiveRow { city_code: City; vehicles_reporting: number; vehicles_in_ride: number; vehicles_available: number; vehicles_low_battery: number; avg_battery_pct: number; last_reading_at_utc: string }
export interface WeatherLiveRow { city_code: Exclude<City, "ALL">; observed_at_utc: string; temperature_c: number; precipitation_mm: number; wind_kmh: number; weather_group: string }
export interface Live { fleet: FleetLiveRow[]; weather: WeatherLiveRow[] }
export interface Me { name: string | null; display_name: string | null; env: string }
export type AlertType = "crash" | "theft" | "tayelet_speed" | "battery_pack";
export interface SafetyLive { as_of_utc: string; is_live: boolean; vehicles_reporting: number; vehicles_riding: number; avg_riding_speed_kmh: number | null; readings_last_minute: number; crashes_60m: number; thefts_60m: number; tayelet_speeding_60m: number; battery_pack_60m: number }
export interface SafetyTrendRow { minute_utc: string; vehicles_reporting: number; vehicles_riding: number; readings: number; avg_riding_speed_kmh: number | null }
export interface SafetyAlert { alert_type: AlertType; severity: "critical" | "high" | "medium" | "low"; vehicle_id: string; first_seen_utc: string; lat: number; lon: number; peak_value: number }
export interface Safety { live: SafetyLive | null; trend: SafetyTrendRow[]; alerts: SafetyAlert[] }

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function get<T>(path: string, params: Record<string, string | number | undefined> = {}, signal?: AbortSignal): Promise<T> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") qs.set(k, String(v));
  const res = await fetch(`${path}${qs.size ? `?${qs}` : ""}`, { signal, credentials: "same-origin", headers: { Accept: "application/json" } });
  // An expired sign-in comes back as a redirect to the login page: reload to sign in again.
  if (res.redirected && !res.url.includes("/api/")) { window.location.reload(); throw new ApiError(401, "signed out"); }
  if (!res.ok) throw new ApiError(res.status, `${path} → HTTP ${res.status}`);
  return (await res.json()) as T;
}
