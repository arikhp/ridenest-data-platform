{{ config(materialized='incremental', unique_key=['vehicle_id', 'minute_utc'], incremental_strategy='merge',
          on_schema_change='append_new_columns') }}
{#
  Persistent copy of hf_vehicle_minute. The Dynamic Tables mirror BRONZE.RAW_HF_TELEMETRY, which keeps only 7 days
  (macros/hf_retention.sql): the nightly run appends here BEFORE the raw rows are deleted, so the per-minute history
  survives. Only complete minutes older than the newest one are copied.
#}
select *
from {{ ref('hf_vehicle_minute') }}
where minute_utc < (select max(minute_utc) from {{ ref('hf_vehicle_minute') }})
{% if is_incremental() %}
  and minute_utc > (select coalesce(max(minute_utc), '1900-01-01'::timestamp_ntz) from {{ this }})
{% endif %}
