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
export interface DemandPeriod { as_of_utc: string; period: "last_24h" | "last_hour"; city_code: City; sessions: number; searching_sessions: number; unmet_sessions: number; rides: number; revenue_eur: number | null; app_to_ride_rate: number | null; unmet_search_rate: number | null; est_lost_rides: number | null; est_lost_revenue_eur: number | null; unlock_failure_rate: number | null; payment_failure_rate: number | null; app_errors_per_1k_sessions: number | null }
export interface DemandTrendRow { window_utc: string; sessions: number; rides: number; unmet_sessions: number; app_to_ride_rate: number | null; unmet_search_rate: number | null }
export interface DemandZone { zone_id: string; zone_name: string; city_code: Exclude<City, "ALL">; unmet_sessions: number; est_lost_rides: number | null; est_lost_revenue_eur: number | null }
export interface Demand { city: City; summary: { last_24h: DemandPeriod | null; last_hour: DemandPeriod | null } | null; trend: DemandTrendRow[]; zones: DemandZone[] }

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

// Admin screen (/api/admin/objects): Snowflake objects and how fresh they are.
export type ObjectKind = "pipe" | "table" | "dynamic_table" | "view";
// "checking" is client-only: past its limit on the browser clock, waiting for Snowflake to confirm.
export type ObjectStatus = "ok" | "late" | "on_demand" | "untracked" | "checking";
export interface AdminObject {
  layer: "INGESTION" | "BRONZE" | "SILVER" | "GOLD"; schema: string; name: string; kind: ObjectKind; about: string;
  refreshed_at: string | null; age_minutes: number | null; expected: string; max_age_minutes: number | null;
  status: ObjectStatus; note: string; rows?: number | null; sources?: string[]; url?: string | null; purpose?: string; schedule?: "stream" | "app" | "dynamic" | "batch" | "view"; cadence_minutes?: number | null;
}
export interface AdminData {
  env: string; checked_at: string; warnings: string[];
  summary: { total: number; ok: number; late: number; on_demand: number; untracked: number };
  objects: AdminObject[];
}

// Admin screen history (/api/admin/history): last 24 h in 48 half-hour bins per object ("SCHEMA.NAME").
export interface HistoryBin { loads: number; rows: number; failed: number; empty: number }
export interface ObjectHistory { bins: HistoryBin[]; loads: number; rows: number; failed: number; empty: number; last_rows: number | null }
export interface AdminHistory { start: string; end: string; bin_minutes: number; objects: Record<string, ObjectHistory>; warnings: string[] }

// Admin insights: data volume (/api/admin/volume), nightly runs (/api/admin/nightly), spend (/api/admin/spend).
export interface VolumeDay { day: string; rows: number; files: number; failed: number }
export interface VolumeTable {
  name: string; continuous: boolean; days: VolumeDay[];
  status: "ok" | "low" | "missing" | "no_baseline"; usual: number | null; day: string; rows: number; expected: number | null; ratio: number | null; note: string;
}
export interface VolumeData { tables: VolumeTable[]; warnings: string[]; low_ratio: number }
export interface NightStep { name: "Generate" | "Data Factory" | "dbt"; minutes: number | null; conclusion: string | null }
export interface Night { started_at: string | null; minutes: number | null; conclusion: string | null; url: string | null; event: string; steps: NightStep[] }
export interface NightlyData { nights: Night[]; typical_minutes: number | null; failed: number; warnings: string[] }
export interface Monitor {
  name: string; label: string; about: string; quota: number; used: number; pct: number | null; projected: number;
  cycle_start: string; cycle_end: string; days_left: number; status: "ok" | "high" | "over"; early: boolean;
}
export interface SpendData { monitors: Monitor[]; warnings: string[] }
