{{ config(materialized='view') }}
-- Zone x day demand for the "top zones" view (the API ranks zones over the selected date range).
select date_day, zone_id, zone_name, city_code, trips, collected_eur, avg_duration_min
from {{ ref('mart_zone_daily') }}
