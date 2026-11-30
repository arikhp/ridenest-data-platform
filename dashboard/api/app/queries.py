"""Every SQL statement the dashboard runs. Only the GOLD exec_* contract (dbt/models/gold/exec) is read, and every
value comes in as a bind parameter. Ratios over a range are recomputed from sums, never averaged."""

FRESHNESS = """
select source, kind, latest_data_at_utc, refreshed_at_utc, sla_minutes
from exec_freshness order by kind, source
"""

KPI_TOTALS = """
select
    count(*)                                              as days,
    coalesce(sum(trips), 0)                               as trips,
    coalesce(sum(gross_fare_eur), 0)                      as gross_fare_eur,
    coalesce(sum(collected_eur), 0)                       as collected_eur,
    div0(sum(collected_eur), sum(gross_fare_eur))         as collection_rate,
    div0(sum(gross_fare_eur), sum(trips))                 as avg_fare_eur,
    avg(active_riders)                                    as avg_daily_active_riders,
    div0(sum(promo_trips), sum(trips))                    as promo_share
from exec_kpi_daily
where city_code = %(city)s and date_day between %(start)s and %(end)s
"""

FLEET_TOTALS = """
select
    div0(sum(trips), sum(deployable_vehicles))                                   as trips_per_deployable_vehicle,
    div0(sum(avg_utilization_pct * deployable_vehicles), sum(deployable_vehicles)) as avg_utilization_pct
from exec_fleet_daily
where city_code = %(city)s and date_day between %(start)s and %(end)s
"""

KPI_DAILY = """
select date_day, trips, collected_eur, gross_fare_eur, active_riders, collection_rate
from exec_kpi_daily
where city_code = %(city)s and date_day between %(start)s and %(end)s
order by date_day
"""

REVENUE_BY_CITY = """
select city_code, sum(trips) as trips, sum(collected_eur) as collected_eur,
       div0(sum(collected_eur), sum(gross_fare_eur)) as collection_rate
from exec_kpi_daily
where city_code <> 'ALL' and date_day between %(start)s and %(end)s
group by city_code order by collected_eur desc
"""

REVENUE_MONTHLY = """
select month_start, trips, active_riders, collected_eur, collection_rate, days_with_trips
from exec_revenue_monthly
where city_code = %(city)s and month_start >= dateadd('month', -12, date_trunc('month', %(end)s::date))
  and month_start <= %(end)s
order by month_start
"""

TOP_ZONES = """
select zone_id, any_value(zone_name) as zone_name, any_value(city_code) as city_code,
       sum(trips) as trips, sum(collected_eur) as collected_eur
from exec_zone_daily
where date_day between %(start)s and %(end)s and (%(city)s = 'ALL' or city_code = %(city)s)
group by zone_id order by trips desc limit %(limit)s
"""

FLEET_DAILY = """
select date_day, fleet_size, deployable_vehicles, vehicles_in_maintenance, trips_per_deployable_vehicle,
       avg_utilization_pct, avg_battery_pct
from exec_fleet_daily
where city_code = %(city)s and date_day between %(start)s and %(end)s
order by date_day
"""

MAINTENANCE_BY_ISSUE = """
select issue, sum(tickets) as tickets, sum(open_tickets) as open_tickets, sum(total_cost_eur) as total_cost_eur,
       div0(sum(avg_repair_hours * tickets), sum(tickets)) as avg_repair_hours
from exec_maintenance_monthly
where month_start between date_trunc('month', %(start)s::date) and %(end)s
  and (%(city)s = 'ALL' or city_code = %(city)s)
group by issue order by total_cost_eur desc
"""

RETENTION = """
select cohort_month, months_since_first_trip, cohort_size, retention_rate
from exec_retention_monthly
where home_city_code = %(city)s and not is_left_censored_cohort
  and cohort_month >= dateadd('month', -6, date_trunc('month', %(end)s::date))
  and months_since_first_trip <= 6
order by cohort_month, months_since_first_trip
"""

FLEET_LIVE = """
select city_code, vehicles_reporting, vehicles_in_ride, vehicles_available, vehicles_low_battery,
       avg_battery_pct, last_reading_at_utc
from exec_fleet_live order by city_code
"""

WEATHER_LIVE = """
select city_code, observed_at_utc, temperature_c, precipitation_mm, wind_kmh, weather_group
from exec_weather_live order by city_code
"""

DATA_RANGE = "select min(date_day) as first_day, max(date_day) as last_day from exec_kpi_daily where city_code = 'ALL'"

# Trip demand map: hexagon counts over the period. Cells with fewer than MIN_CELL_TRIPS trips are hidden so a single
# rider's trip can't be singled out. The boundary comes back as a GeoJSON polygon.
MIN_CELL_TRIPS = 3
MAP_DEMAND = """
select h3_cell, sum(trips_started) as trips_started, sum(trips_ended) as trips_ended,
       st_asgeojson(h3_cell_to_boundary(h3_cell))::varchar as boundary
from exec_trip_hex_daily
where city_code = %(city)s and date_day between %(start)s and %(end)s
group by h3_cell
having sum(trips_started) + sum(trips_ended) >= %(min_trips)s
"""

MAP_VEHICLES = """
select vehicle_id, vehicle_type, lat, lon, status, battery_pct, reading_at_utc
from exec_fleet_positions_live
where city_code = %(city)s
"""

# ---- Live safety (1 Hz Tel Aviv stream, load sessions; dbt models/gold/hf). Views anchor on the newest minute of
# data, so between sessions they show the last session. No rider data: vehicle ids, positions and sensor values only.
SAFETY_LIVE = """
select as_of_utc, is_live, vehicles_reporting, vehicles_riding, avg_riding_speed_kmh, readings_last_minute,
       crashes_60m, thefts_60m, tayelet_speeding_60m, battery_pack_60m
from exec_hf_live
"""

SAFETY_TREND = """
select minute_utc, vehicles_reporting, vehicles_riding, readings, avg_riding_speed_kmh
from exec_hf_trend order by minute_utc
"""

SAFETY_ALERTS = """
select alert_type, severity, vehicle_id, first_seen_utc, lat, lon, peak_value
from exec_hf_alerts_recent order by severity_rank, first_seen_utc desc limit 50
"""

SAFETY_POSITIONS = """
select vehicle_id, lat, lon, status, is_locked, battery_pct, max_speed_kmh, alert_type
from exec_hf_positions
"""
