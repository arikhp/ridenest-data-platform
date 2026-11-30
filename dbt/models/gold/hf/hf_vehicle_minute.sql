{{ config(**hf_config()) }}
-- One row per vehicle and minute: movement, battery and motion summary (the grain the live map and the trend charts use).
select
    vehicle_id,
    time_slice(reading_ts_utc, 1, 'minute')          as minute_utc,
    max(home_zone_id)                                as home_zone_id, -- constant per vehicle; any_value is not allowed in incremental Dynamic Tables
    count(*)                                         as readings,
    count_if(status = 'riding')                      as riding_seconds,
    max_by(lat, reading_ts_utc)                      as lat,
    max_by(lon, reading_ts_utc)                      as lon,
    max_by(status, reading_ts_utc)                   as status,
    max_by(is_locked, reading_ts_utc)                as is_locked,
    avg(iff(status = 'riding', speed_kmh, null))::number(5, 1) as avg_riding_speed_kmh,
    max(speed_kmh)                                   as max_speed_kmh,
    max(accel_g)                                     as max_accel_g,
    min(battery_pct)                                 as battery_pct,
    max(cell_spread_v)                               as max_cell_spread_v
from {{ ref('hf_telemetry_readings') }}
group by vehicle_id, time_slice(reading_ts_utc, 1, 'minute')
