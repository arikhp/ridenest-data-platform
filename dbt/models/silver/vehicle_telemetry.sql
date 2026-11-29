{{
  config(
    materialized='incremental',
    unique_key='reading_id',
    incremental_strategy='merge',
    on_schema_change='append_new_columns'
  )
}}
{#
  One row per vehicle reading from the ScootTrack telemetry API, deduplicated and typed (UTC).
  Incremental on BRONZE _loaded_at; late readings simply arrive in a later file and merge in by reading_id.
#}
with src as (
    select record as r, _source_file, _loaded_at
    from {{ bronze_api_source('raw_api_vehicle_telemetry') }}
    {% if is_incremental() %}
    where _loaded_at > (select coalesce(max(bronze_loaded_at), '1900-01-01'::timestamp_ltz) from {{ this }})
    {% endif %}
),

typed as (
    {{ typed_vehicle_telemetry('src') }}
)

select *
from typed
where reading_id is not null and reading_ts_utc is not null
-- ~0.5% of readings are delivered twice; keep the most recently loaded copy
qualify row_number() over (partition by reading_id order by bronze_loaded_at desc, bronze_source_file desc) = 1
