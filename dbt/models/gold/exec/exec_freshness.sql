{{ config(materialized='view') }}
{#
  How fresh each dashboard source is. The dashboard shows "data as of" from here and turns amber/red past its SLA.
    batch  : last trip day in GOLD + when the nightly dbt build last rebuilt it
    stream : last API reading / observation that reached BRONZE (the live views read BRONZE directly)
#}
{%- set kpi = ref('exec_kpi_daily') -%}
with api_tel as (
    select max(try_to_timestamp_ntz(record:ts::varchar)) as latest_at,
           max(convert_timezone('UTC', _loaded_at))::timestamp_ntz as loaded_at
    from {{ bronze_api_source('raw_api_vehicle_telemetry') }}
    where _loaded_at >= dateadd('day', -2, current_timestamp())
),

api_wx as (
    select max(try_to_timestamp_ntz(record:observed_at::varchar)) as latest_at,
           max(convert_timezone('UTC', _loaded_at))::timestamp_ntz as loaded_at
    from {{ bronze_api_source('raw_api_weather') }}
    where _loaded_at >= dateadd('day', -2, current_timestamp())
),

gold_built as (
    select convert_timezone('UTC', last_altered)::timestamp_ntz as built_at
    from {{ kpi.database }}.information_schema.tables
    where table_schema = '{{ kpi.schema | upper }}' and table_name = '{{ kpi.identifier | upper }}'
)

select 'trips'::varchar as source, 'batch'::varchar as kind,
       (select max(date_day) from {{ kpi }})::timestamp_ntz as latest_data_at_utc,
       (select built_at from gold_built) as refreshed_at_utc,
       (48 * 60)::number as sla_minutes  -- nightly run lands D by ~D+1 midday; 48 h = a night was missed
union all
select 'vehicle_telemetry', 'stream', latest_at, loaded_at, 30 from api_tel
union all
select 'weather', 'stream', latest_at, loaded_at, 30 from api_wx
