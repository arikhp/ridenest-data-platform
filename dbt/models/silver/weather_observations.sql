{{
  config(
    materialized='incremental',
    unique_key=['city_code', 'observed_at_utc'],
    incremental_strategy='merge',
    on_schema_change='append_new_columns'
  )
}}
{#
  One row per city per observation time (Open-Meteo, UTC). The 10-minute pull sees each 15-minute model step
  once or twice and backfills add hourly rows: one row per (city, time) is kept, preferring `current` and the
  latest fetch.
#}
with src as (
    select record as r, _source_file, _loaded_at
    from {{ bronze_api_source('raw_api_weather') }}
    {% if is_incremental() %}
    where _loaded_at > (select coalesce(max(bronze_loaded_at), '1900-01-01'::timestamp_ltz) from {{ this }})
    {% endif %}
),

typed as (
    {{ typed_weather('src') }}
)

select *
from typed
where city_code is not null and observed_at_utc is not null
qualify row_number() over (
    partition by city_code, observed_at_utc
    order by iff(source_mode = 'current', 0, 1), fetched_at_utc desc, bronze_loaded_at desc
) = 1
