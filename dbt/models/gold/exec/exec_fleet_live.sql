{{ config(materialized='view') }}
{#
  LIVE fleet status, read straight from BRONZE so it is minutes old (SILVER/GOLD telemetry only refresh in the
  nightly dbt build). Latest reading per vehicle in the last 2 hours; the _loaded_at filter prunes BRONZE to a
  few files. The view runs with its owner's rights, so the BI user needs no access to BRONZE.
#}
with src as (
    select record as r, _source_file, _loaded_at
    from {{ bronze_api_source('raw_api_vehicle_telemetry') }}
    where _loaded_at >= dateadd('hour', -3, current_timestamp())
),

typed as (
    {{ typed_vehicle_telemetry('src') }}
),

latest as (
    select *
    from typed
    where reading_id is not null and reading_ts_utc >= dateadd('hour', -2, sysdate())
    qualify row_number() over (partition by vehicle_id order by reading_ts_utc desc, bronze_loaded_at desc) = 1
)

select
    coalesce(v.city_code, 'ALL')::varchar                  as city_code,
    count(*)::number                                       as vehicles_reporting,
    count_if(l.status = 'in_ride')::number                 as vehicles_in_ride,
    count_if(l.status = 'available')::number               as vehicles_available,
    count_if(l.battery_pct < 20)::number                   as vehicles_low_battery,
    avg(l.battery_pct)::number(5, 1)                       as avg_battery_pct,
    max(l.reading_ts_utc)::timestamp_ntz                   as last_reading_at_utc
from latest l
join {{ ref('dim_vehicle') }} v on v.vehicle_id = l.vehicle_id
group by grouping sets ((v.city_code), ())
