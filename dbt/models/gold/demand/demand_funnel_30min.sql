{{ config(**demand_config()) }}
-- The funnel per city, zone and 30-minute window: sessions -> searches -> rides, plus what blocked the rest.
-- Ratios are NOT stored: the exec views divide sums, so any roll-up (zones, hours, cities) stays correct.
select
    city_code,
    zone_id,
    window_utc,
    count(*)                                  as sessions,
    count_if(searched)                        as searching_sessions,
    count_if(unmet)                           as unmet_sessions,
    count_if(searched and not unmet)          as served_sessions,
    count_if(rode)                            as rides,
    sum(fare_eur)                             as revenue_eur,
    sum(unlock_attempts)                      as unlock_attempts,
    sum(unlock_failures)                      as unlock_failures,
    sum(payments)                             as payments,
    sum(payment_failures)                     as payment_failures,
    sum(app_errors)                           as app_errors
from {{ ref('app_sessions') }}
group by city_code, zone_id, window_utc
