{{ config(materialized='view') }}
-- Live map: every Tel Aviv scooter at the newest minute of data, with its most severe alert of the last 15 minutes.
with anchor as (
    -- newest COMPLETE minute: the newest one is still filling (or was cut off when the session stopped)
    select max(minute_utc) as minute_utc from {{ ref('hf_vehicle_minute') }}
    where minute_utc < (select max(minute_utc) from {{ ref('hf_vehicle_minute') }})
),

recent_alert as (
    select vehicle_id,
           min_by(alert_type, decode(severity, 'critical', 1, 'high', 2, 'medium', 3, 4)) as alert_type
    from {{ ref('hf_alerts') }} al join anchor a on al.minute_utc > dateadd('minute', -15, a.minute_utc)
    group by vehicle_id
)

select m.vehicle_id, m.lat, m.lon, m.status, m.is_locked, m.battery_pct, m.max_speed_kmh, ra.alert_type
from {{ ref('hf_vehicle_minute') }} m
join anchor a on m.minute_utc = a.minute_utc
left join recent_alert ra on ra.vehicle_id = m.vehicle_id
