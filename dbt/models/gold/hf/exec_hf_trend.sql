{{ config(materialized='view') }}
-- Per-minute fleet activity over the hour before the newest minute of data.
with anchor as (
    -- newest COMPLETE minute: the newest one is still filling (or was cut off when the session stopped)
    select max(minute_utc) as minute_utc from {{ ref('hf_vehicle_minute') }}
    where minute_utc < (select max(minute_utc) from {{ ref('hf_vehicle_minute') }})
)

select
    m.minute_utc,
    count(*)                                        as vehicles_reporting,
    count_if(m.riding_seconds > 0)                  as vehicles_riding,
    sum(m.readings)                                 as readings,
    avg(m.avg_riding_speed_kmh)::number(5, 1)       as avg_riding_speed_kmh
from {{ ref('hf_vehicle_minute') }} m
join anchor a on m.minute_utc > dateadd('minute', -60, a.minute_utc)
group by m.minute_utc
