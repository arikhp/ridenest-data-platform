{{ config(**hf_config()) }}
{#
  ScootTrack Live (1 Hz, Tel Aviv): one row per reading, flattened from the 10-second uploads in
  BRONZE.RAW_HF_TELEMETRY. The connector delivers each Kafka record once (exactly-once offsets), and the generator is
  deterministic per (vehicle, second), so reading_id = vehicle + second is unique within a session.
#}
select
    u.record_content:vehicle_id::varchar || '-' || to_varchar(r.value:ts::timestamp_ntz, 'YYYYMMDDHH24MISS') as reading_id,
    u.record_content:vehicle_id::varchar         as vehicle_id,
    u.record_content:home_zone_id::varchar       as home_zone_id,
    u.record_content:firmware::varchar           as firmware,
    r.value:ts::timestamp_ntz                    as reading_ts_utc,
    u.record_content:sent_at::timestamp_ntz      as sent_at_utc,
    r.value:lat::float                           as lat,
    r.value:lon::float                           as lon,
    r.value:speed_kmh::number(5, 1)              as speed_kmh,
    r.value:heading_deg::number(3, 0)            as heading_deg,
    r.value:battery_pct::number(4, 1)            as battery_pct,
    r.value:cell_min_v::number(5, 3)             as cell_min_v,
    r.value:cell_max_v::number(5, 3)             as cell_max_v,
    (r.value:cell_max_v - r.value:cell_min_v)::number(5, 3) as cell_spread_v,
    r.value:accel_g::number(4, 2)                as accel_g,
    r.value:locked::boolean                      as is_locked,
    r.value:status::varchar                      as status,
    u.record_metadata:partition::number          as kafka_partition,
    u.record_metadata:offset::number             as kafka_offset
from {{ hf_source() }} u,
    lateral flatten(input => u.record_content:readings) r
