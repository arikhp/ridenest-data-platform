{{ config(**hf_config()) }}
{#
  Safety and asset alerts from the 1 Hz stream, at most one per vehicle, type and minute (battery_pack: per hour):
    crash           accelerometer >= 3 g (the scooter then reports "fallen")
    theft           moving (>= 3 km/h) while the lock reports locked
    tayelet_speed   riding faster than 15 km/h on the beach promenade
    battery_pack    cell voltage spread >= 0.15 V (failing pack: swap before it strands a rider)
#}
with r as (
    select *, time_slice(reading_ts_utc, 1, 'minute') as minute_utc
    from {{ ref('hf_telemetry_readings') }}
),

hits as (
    select 'crash' as alert_type, 'critical' as severity, vehicle_id, minute_utc, reading_ts_utc, lat, lon, accel_g as value
    from r where accel_g >= 3
    union all
    select 'theft', 'high', vehicle_id, minute_utc, reading_ts_utc, lat, lon, speed_kmh
    from r where is_locked and speed_kmh >= 3
    union all
    select 'tayelet_speed', 'medium', vehicle_id, minute_utc, reading_ts_utc, lat, lon, speed_kmh
    from r where status = 'riding' and speed_kmh > 15 and {{ on_tayelet('lat', 'lon') }}
    union all
    select 'battery_pack', 'low', vehicle_id, time_slice(reading_ts_utc, 1, 'hour'), reading_ts_utc, lat, lon, cell_spread_v
    from r where cell_spread_v >= 0.15 -- a failing pack is a slow problem: one alert per hour, not per minute
)

select
    alert_type,
    max(severity)                        as severity, -- constant per alert type (any_value: not allowed in Dynamic Tables)
    vehicle_id,
    minute_utc,
    min(reading_ts_utc)                  as first_seen_utc,
    min_by(lat, reading_ts_utc)          as lat,
    min_by(lon, reading_ts_utc)          as lon,
    max(value)                           as peak_value,
    count(*)                             as readings
from hits
group by alert_type, vehicle_id, minute_utc
