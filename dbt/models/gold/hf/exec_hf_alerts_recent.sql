{{ config(materialized='view') }}
-- Alert feed: the 200 most urgent alerts of the 2 hours before the newest minute of data (most severe first, then newest).
with anchor as (
    select max(minute_utc) as minute_utc from {{ ref('hf_alerts') }}
)

select al.alert_type, al.severity, decode(al.severity, 'critical', 1, 'high', 2, 'medium', 3, 4) as severity_rank,
       al.vehicle_id, al.first_seen_utc, al.lat, al.lon, al.peak_value
from {{ ref('hf_alerts') }} al
join anchor a on al.minute_utc > dateadd('minute', -120, a.minute_utc)
order by severity_rank, al.first_seen_utc desc
limit 200
