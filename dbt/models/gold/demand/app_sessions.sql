{{ config(**demand_config('DOWNSTREAM')) }}
-- depends_on: {{ ref('zones') }}
-- One row per app session (starting in a 30-minute window): where it started and how it ended.
-- "unmet" = the rider searched and the nearest available scooter was more than 200 m away.
with s as (
    select
        session_id,
        max(city_code)                                              as city_code,
        max(rider_id)                                               as rider_id,
        min(event_ts_utc)                                           as started_at_utc,
        max(iff(event_type = 'app_open', lat, null))                as lat,
        max(iff(event_type = 'app_open', lon, null))                as lon,
        count_if(event_type = 'search')                             as searches,
        min(nearest_vehicle_m)                                      as nearest_vehicle_m,
        count_if(event_type = 'ride_start')                         as rides,
        max(trip_id)                                                as trip_id,
        count_if(event_type = 'unlock_attempt')                     as unlock_attempts,
        count_if(unlock_result = 'fail')                            as unlock_failures,
        count_if(event_type = 'payment')                            as payments,
        count_if(event_type = 'payment' and payment_status = 'failed') as payment_failures,
        max(iff(event_type = 'payment', amount, null))              as fare_amount,
        max(currency)                                               as currency,
        count_if(event_type = 'app_error')                          as app_errors,
        count(*)                                                    as events
    from {{ ref('app_events') }}
    group by session_id
)

select
    s.*,
    time_slice(s.started_at_utc, 30, 'minute')                     as window_utc,
    {{ nearest_zone('s.lat', 's.lon') }}                            as zone_id,
    h3_latlng_to_cell_string(s.lat, s.lon, 9)                       as h3_cell,
    s.searches > 0                                                  as searched,
    s.searches > 0 and s.nearest_vehicle_m > 200                    as unmet,
    s.rides > 0                                                     as rode,
    (s.fare_amount * fx.rate_to_eur)::number(10, 2)                 as fare_eur
from s
left join {{ ref('fx_rates_to_eur') }} fx on fx.currency = s.currency
