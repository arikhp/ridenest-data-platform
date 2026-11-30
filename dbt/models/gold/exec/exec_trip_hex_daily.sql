{{ config(materialized='table') }}
{#
  Trip demand map: trip starts and ends per H3 hexagon (resolution 9, ~0.1 km2) per local day, valid trips only.
  Individual trips (rider-level movements) never leave Snowflake; the dashboard only sees hexagon counts.
#}
with valid as (
    select trip_date_local, city_code, start_lat, start_lon, end_lat, end_lon
    from {{ ref('trips') }}
    where is_valid
),

starts as (
    select trip_date_local as date_day, city_code, h3_latlng_to_cell_string(start_lat, start_lon, 9) as h3_cell,
           count(*) as trips_started
    from valid
    where start_lat is not null
    group by 1, 2, 3
),

ends as (
    select trip_date_local as date_day, city_code, h3_latlng_to_cell_string(end_lat, end_lon, 9) as h3_cell,
           count(*) as trips_ended
    from valid
    where end_lat is not null
    group by 1, 2, 3
)

select
    coalesce(s.date_day, e.date_day)::date            as date_day,
    coalesce(s.city_code, e.city_code)::varchar       as city_code,
    coalesce(s.h3_cell, e.h3_cell)::varchar           as h3_cell,
    coalesce(s.trips_started, 0)::number              as trips_started,
    coalesce(e.trips_ended, 0)::number                as trips_ended
from starts s
full outer join ends e
    on e.date_day = s.date_day and e.city_code = s.city_code and e.h3_cell = s.h3_cell
