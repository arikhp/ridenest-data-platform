{{ config(**demand_config('DOWNSTREAM')) }}
-- App clickstream, one typed row per event (mock analytics export, 30-minute files; BRONZE.RAW_APP_EVENTS).
-- Event ids are unique and Snowpipe loads a file name once, so no dedupe is needed here.
select
    r:event_id::varchar                  as event_id,
    r:event_type::varchar                as event_type,
    r:event_ts::timestamp_ntz            as event_ts_utc,
    r:session_id::varchar                as session_id,
    r:rider_id::varchar                  as rider_id,
    r:city::varchar(3)                   as city_code,
    r:device_os::varchar                 as device_os,
    r:app_version::varchar               as app_version,
    r:lat::float                         as lat,
    r:lon::float                         as lon,
    r:nearest_vehicle_m::number(6, 0)    as nearest_vehicle_m,
    r:vehicles_visible::number(4, 0)     as vehicles_visible,
    r:distance_m::number(6, 0)           as distance_m,
    r:vehicle_id::varchar                as vehicle_id,
    r:trip_id::varchar                   as trip_id,
    r:unlock_result::varchar             as unlock_result,
    r:fail_reason::varchar               as fail_reason,
    r:amount::number(10, 2)              as amount,
    r:currency::varchar(3)               as currency,
    r:payment_method::varchar            as payment_method,
    r:payment_status::varchar            as payment_status,
    r:error_code::varchar                as error_code,
    _source_file                         as bronze_source_file,
    _loaded_at                           as bronze_loaded_at
from (select record as r, _source_file, _loaded_at from {{ bronze_api_source('raw_app_events') }})
