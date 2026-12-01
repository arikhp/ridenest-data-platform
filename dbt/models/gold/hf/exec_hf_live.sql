{{ config(materialized='view') }}
-- "Live safety" header (one row). Anchored on the newest minute of data, so between load sessions it shows the last
-- session (is_live = false) instead of zeros.
with anchor as (
    -- newest COMPLETE minute: the newest one is still filling (or was cut off when the session stopped)
    select max(minute_utc) as minute_utc from {{ ref('hf_vehicle_minute') }}
    where minute_utc < (select max(minute_utc) from {{ ref('hf_vehicle_minute') }})
),

last_min as (
    select m.* from {{ ref('hf_vehicle_minute') }} m join anchor a on m.minute_utc = a.minute_utc
),

alerts as (
    select al.alert_type, count(*) as n
    from {{ ref('hf_alerts') }} al join anchor a on al.minute_utc > dateadd('minute', -60, a.minute_utc)
    group by 1
)

select
    a.minute_utc                                                        as as_of_utc,
    a.minute_utc >= dateadd('minute', -3, sysdate())                    as is_live,
    (select count(*) from last_min)                                     as vehicles_reporting,
    (select count_if(riding_seconds > 0) from last_min)                 as vehicles_riding,
    (select avg(avg_riding_speed_kmh) from last_min)::number(5, 1)      as avg_riding_speed_kmh,
    (select sum(readings) from last_min)                                as readings_last_minute,
    coalesce((select n from alerts where alert_type = 'crash'), 0)         as crashes_60m,
    coalesce((select n from alerts where alert_type = 'theft'), 0)         as thefts_60m,
    coalesce((select n from alerts where alert_type = 'tayelet_speed'), 0) as tayelet_speeding_60m,
    coalesce((select n from alerts where alert_type = 'battery_pack'), 0)  as battery_pack_60m
from anchor a
