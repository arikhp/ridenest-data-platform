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

# ---- Demand & conversion (app clickstream, 30-minute Dynamic Tables; dbt models/gold/demand). The views anchor on
# the newest window, so between refreshes they still show the latest numbers. No rider data: aggregates only.
DEMAND_SUMMARY = """
select as_of_utc, period, city_code, sessions, searching_sessions, unmet_sessions, rides, revenue_eur,
       app_to_ride_rate, unmet_search_rate, est_lost_rides, est_lost_revenue_eur, unlock_failure_rate,
       payment_failure_rate, app_errors_per_1k_sessions
from exec_demand_summary
where city_code = %(city)s
"""

DEMAND_TREND = """
select window_utc, sessions, rides, unmet_sessions, app_to_ride_rate, unmet_search_rate
from exec_demand_trend
where city_code = %(city)s
order by window_utc
"""

DEMAND_ZONES = """
select zone_id, zone_name, city_code, unmet_sessions, est_lost_rides, est_lost_revenue_eur
from exec_rebalance_zones
where (%(city)s = 'ALL' or city_code = %(city)s) and est_lost_rides > 0
order by est_lost_revenue_eur desc nulls last, unmet_sessions desc
limit 5
"""

DEMAND_HEX = """
select h3_cell, searching_sessions, unmet_sessions, unmet_search_rate,
       st_asgeojson(h3_cell_to_boundary(h3_cell))::varchar as boundary
from exec_unmet_hex
where city_code = %(city)s and searching_sessions > 0
"""

# ---- Admin screen: Snowflake object metadata (no business data). The BI role sees BRONZE/SILVER objects and pipes
# through metadata-only grants (REFERENCES / MONITOR), so these return structure and timestamps, never rows.
ADMIN_TABLES = """
select table_schema, table_name, table_type, is_dynamic, last_altered, row_count, comment
from information_schema.tables
where table_schema in ('BRONZE', 'SILVER', 'GOLD')
"""

ADMIN_PIPES = """
select pipe_catalog, pipe_schema, pipe_name, comment
from information_schema.pipes
"""

# SYSTEM$PIPE_STATUS only takes a constant, so it is asked once per pipe.
ADMIN_PIPE_STATUS = """
select system$pipe_status(%(pipe)s) as status
"""

ADMIN_DYNAMIC_TABLES = """
select schema_name, name, target_lag_sec, latest_data_timestamp, last_completed_refresh_state,
       scheduling_state:state::string as scheduling_state
from table(information_schema.dynamic_tables())
"""

ADMIN_VIEW_REFS = """
select referenced_schema_name, referenced_object_name
from table(information_schema.get_object_references(
    database_name => %(database)s, schema_name => %(schema)s, object_name => %(name)s))
"""

# Admin screen history (last 24 h): every file loaded into a BRONZE table (Snowpipe or COPY INTO), and every
# dynamic-table refresh. Metadata only; needs the same MONITOR / REFERENCES grants as the object list.
# 14 days: the last 24 h feed the load strips, all 14 days the volume check (one cached query serves both).
ADMIN_COPY_HISTORY = """
select pipe_name, last_load_time, row_count, status
from table(information_schema.copy_history(table_name => %(table)s, start_time => dateadd(day, -14, current_timestamp())))
"""

# Spend gauge: only the monitors this role was granted MONITOR on (its own env's).
ADMIN_RESOURCE_MONITORS = "show resource monitors"

ADMIN_DT_HISTORY = """
select schema_name, name, state, refresh_end_time, statistics:numInsertedRows::number as rows_inserted
from table(information_schema.dynamic_table_refresh_history(
    data_timestamp_start => dateadd(hour, -24, current_timestamp()), result_limit => 10000))
where refresh_end_time is not null and schema_name in ('SILVER', 'GOLD')
"""
