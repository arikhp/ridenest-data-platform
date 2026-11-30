{{ config(materialized='view') }}
-- LIVE vehicle map: latest position + status per vehicle in the last 2 hours, straight from BRONZE
-- (see exec_fleet_live). Vehicle ids only; no rider data.
with src as (
    select record as r, _source_file, _loaded_at
    from {{ bronze_api_source('raw_api_vehicle_telemetry') }}
    where _loaded_at >= dateadd('hour', -3, current_timestamp())
),

typed as (
    {{ typed_vehicle_telemetry('src') }}
)

select
    t.vehicle_id::varchar             as vehicle_id,
    v.city_code::varchar              as city_code,
    v.vehicle_type::varchar           as vehicle_type,
    t.lat::float                      as lat,
    t.lon::float                      as lon,
    t.status::varchar                 as status,
    t.battery_pct::number(3, 0)       as battery_pct,
    t.reading_ts_utc::timestamp_ntz   as reading_at_utc
from typed t
join {{ ref('dim_vehicle') }} v on v.vehicle_id = t.vehicle_id
where t.reading_id is not null and t.reading_ts_utc >= dateadd('hour', -2, sysdate()) and t.lat is not null
qualify row_number() over (partition by t.vehicle_id order by t.reading_ts_utc desc, t.bronze_loaded_at desc) = 1
