{{ config(**demand_config()) }}
-- App and fleet health per city and 30 minutes: unlock failures by reason, payment failures, app errors.
select
    city_code,
    time_slice(event_ts_utc, 30, 'minute')                                    as window_utc,
    count_if(event_type = 'app_open')                                         as sessions,
    count_if(event_type = 'unlock_attempt')                                   as unlock_attempts,
    count_if(unlock_result = 'fail' and fail_reason = 'iot_offline')          as unlock_fail_iot_offline,
    count_if(unlock_result = 'fail' and fail_reason = 'low_battery')          as unlock_fail_low_battery,
    count_if(unlock_result = 'fail' and fail_reason = 'payment_declined')     as unlock_fail_payment_declined,
    count_if(event_type = 'payment')                                          as payments,
    count_if(event_type = 'payment' and payment_status = 'failed')            as payment_failures,
    count_if(event_type = 'app_error')                                        as app_errors
from {{ ref('app_events') }}
group by city_code, time_slice(event_ts_utc, 30, 'minute')
