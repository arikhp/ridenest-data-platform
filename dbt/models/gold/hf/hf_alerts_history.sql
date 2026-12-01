{{ config(materialized='incremental', unique_key=['alert_type', 'vehicle_id', 'minute_utc'], incremental_strategy='merge',
          on_schema_change='append_new_columns') }}
-- Persistent copy of hf_alerts (see hf_vehicle_minute_history): survives the 7-day raw retention.
select *
from {{ ref('hf_alerts') }}
{% if is_incremental() %}
where minute_utc >= (select coalesce(max(minute_utc), '1900-01-01'::timestamp_ntz) from {{ this }})
{% endif %}
