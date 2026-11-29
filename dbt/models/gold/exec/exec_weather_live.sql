{{ config(materialized='view') }}
-- LIVE weather per city: the latest observation of the last 6 hours, straight from BRONZE (see exec_fleet_live).
with src as (
    select record as r, _source_file, _loaded_at
    from {{ bronze_api_source('raw_api_weather') }}
    where _loaded_at >= dateadd('hour', -6, current_timestamp())
),

typed as (
    {{ typed_weather('src') }}
)

select
    city_code::varchar                 as city_code,
    observed_at_utc::timestamp_ntz     as observed_at_utc,
    temperature_c::number(5, 1)        as temperature_c,
    precipitation_mm::number(6, 2)     as precipitation_mm,
    wind_kmh::number(5, 1)             as wind_kmh,
    weather_group::varchar             as weather_group
from typed
where city_code is not null and observed_at_utc is not null
qualify row_number() over (partition by city_code order by observed_at_utc desc, fetched_at_utc desc, bronze_loaded_at desc) = 1
