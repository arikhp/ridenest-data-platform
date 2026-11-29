{{ config(materialized='view') }}
-- Cohort retention per home city plus 'ALL'. Cohorts of different cities don't overlap, so sums are exact.
with city as (
    select cohort_month, home_city_code, months_since_first_trip, cohort_size, active_riders, is_left_censored_cohort
    from {{ ref('mart_rider_retention_monthly') }}
)

select cohort_month, home_city_code, months_since_first_trip, cohort_size, active_riders,
       div0(active_riders, cohort_size)::number(9, 4) as retention_rate, is_left_censored_cohort
from city

union all

select cohort_month, 'ALL', months_since_first_trip, sum(cohort_size), sum(active_riders),
       div0(sum(active_riders), sum(cohort_size))::number(9, 4), boolor_agg(is_left_censored_cohort)
from city
group by cohort_month, months_since_first_trip
