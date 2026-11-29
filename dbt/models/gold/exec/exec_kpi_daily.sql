{{ config(materialized='table') }}
-- Executive daily KPIs per city plus an 'ALL' company row. Distinct counts for ALL come from the trips
-- themselves (GROUPING SETS), not from summing cities, so a rider who rode in two cities counts once.
select
    trip_date_local::date                                          as date_day,
    coalesce(city_code, 'ALL')::varchar                            as city_code,
    count(*)::number                                               as trips,
    count(distinct rider_id)::number                               as active_riders,
    count(distinct vehicle_id)::number                             as vehicles_used,
    sum(fare_amount_eur)::number(18, 2)                            as gross_fare_eur,
    sum(collected_eur)::number(18, 2)                              as collected_eur,
    sum(refunded_eur)::number(18, 2)                               as refunded_eur,
    sum(failed_eur)::number(18, 2)                                 as failed_eur,
    div0(sum(collected_eur), sum(fare_amount_eur))::number(9, 4)   as collection_rate,
    avg(fare_amount_eur)::number(18, 2)                            as avg_fare_eur,
    avg(duration_min)::number(9, 1)                                as avg_duration_min,
    count_if(used_promo)::number                                   as promo_trips
from {{ ref('fct_trips') }}
group by grouping sets ((trip_date_local, city_code), (trip_date_local))
