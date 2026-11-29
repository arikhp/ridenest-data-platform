{{ config(materialized='table') }}
-- Monthly revenue per city plus 'ALL'. active_riders = distinct riders in the month (not a sum of days).
select
    date_trunc('month', trip_date_local)::date                     as month_start,
    coalesce(city_code, 'ALL')::varchar                            as city_code,
    count(*)::number                                               as trips,
    count(distinct rider_id)::number                               as active_riders,
    sum(fare_amount_eur)::number(18, 2)                            as gross_fare_eur,
    sum(collected_eur)::number(18, 2)                              as collected_eur,
    div0(sum(collected_eur), sum(fare_amount_eur))::number(9, 4)   as collection_rate,
    count(distinct trip_date_local)::number                        as days_with_trips
from {{ ref('fct_trips') }}
group by grouping sets ((date_trunc('month', trip_date_local), city_code), (date_trunc('month', trip_date_local)))
