{#
  Typed columns of the BRONZE API records, shared by SILVER (incremental, nightly) and the GOLD exec_*_live views
  (read BRONZE directly, so the dashboard sees data minutes old instead of waiting for the nightly dbt build).
  `src` is a relation or CTE with columns r (the record variant), _source_file and _loaded_at.
#}
{% macro typed_vehicle_telemetry(src) -%}
    select
        r:reading_id::varchar                                  as reading_id,
        r:vehicle_id::varchar                                  as vehicle_id,
        try_to_timestamp_ntz(r:ts::varchar)                    as reading_ts_utc,
        try_to_timestamp_ntz(r:received_at::varchar)           as received_at_utc,
        datediff('second', reading_ts_utc, received_at_utc)    as delivery_delay_s,
        delivery_delay_s > 600                                 as is_late,
        r:lat::float                                           as lat,
        r:lon::float                                           as lon,
        r:battery_pct::number(3, 0)                            as battery_pct,
        r:status::varchar                                      as status,
        r:speed_kmh::number(5, 1)                              as speed_kmh,
        r:odometer_km::number(10, 1)                           as odometer_km,
        r:firmware::varchar                                    as firmware,
        _source_file                                           as bronze_source_file,
        _loaded_at                                             as bronze_loaded_at
    from {{ src }}
{%- endmacro %}

{% macro typed_weather(src) -%}
    select
        r:city::varchar(3)                                     as city_code,
        try_to_timestamp_ntz(r:observed_at::varchar)           as observed_at_utc,
        r:mode::varchar                                        as source_mode,
        r:interval_s::number                                   as interval_s,
        r:temperature_2m::number(5, 1)                         as temperature_c,
        r:precipitation::number(6, 2)                          as precipitation_mm,
        r:wind_speed_10m::number(5, 1)                         as wind_kmh,
        r:weather_code::number                                 as weather_code,
        case
            when r:weather_code::number = 0                then 'clear'
            when r:weather_code::number between 1 and 3    then 'cloudy'
            when r:weather_code::number in (45, 48)        then 'fog'
            when r:weather_code::number between 51 and 67
              or r:weather_code::number between 80 and 82  then 'rain'
            when r:weather_code::number between 71 and 77
              or r:weather_code::number in (85, 86)        then 'snow'
            when r:weather_code::number >= 95              then 'storm'
            else 'other'
        end                                                    as weather_group,
        try_to_timestamp_ntz(r:fetched_at::varchar)            as fetched_at_utc,
        _source_file                                           as bronze_source_file,
        _loaded_at                                             as bronze_loaded_at
    from {{ src }}
{%- endmacro %}
