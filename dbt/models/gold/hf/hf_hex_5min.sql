{{ config(**hf_config()) }}
-- Tel Aviv demand/flow per H3 cell (resolution 9, ~0.1 km2) and 5 minutes: where scooters are, and where they ride.
select
    h3_latlng_to_cell_string(lat, lon, 9)            as h3_cell,
    time_slice(reading_ts_utc, 5, 'minute')          as bucket_utc,
    count(distinct vehicle_id)                       as vehicles,
    count(distinct iff(status = 'riding', vehicle_id, null)) as riding_vehicles,
    count_if(status = 'riding')                      as riding_seconds,
    avg(iff(status = 'riding', speed_kmh, null))::number(5, 1) as avg_riding_speed_kmh
from {{ ref('hf_telemetry_readings') }}
group by 1, 2
