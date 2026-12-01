{{ config(**demand_config()) }}
-- Where riders found no scooter: searching and unmet sessions per H3 cell (resolution 9, ~0.1 km2) and 30 minutes.
select
    city_code,
    h3_cell,
    window_utc,
    count_if(searched)    as searching_sessions,
    count_if(unmet)       as unmet_sessions,
    count_if(rode)        as rides
from {{ ref('app_sessions') }}
where searched
group by city_code, h3_cell, window_utc
