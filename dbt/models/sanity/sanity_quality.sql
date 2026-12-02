-- Data quality: how many rows break a rule. pass = within the limit, warn = worth a look, fail = something is wrong.
with rules as (
    select 1 as ord, 'Duplicate trips' as check_name, 'Gold trips fact' as area,
           'The same trip appears more than once (would double revenue).' as explanation,
           (select count(*) - count(distinct trip_id) from {{ ref('fct_trips') }}) as failing,
           (select count(*) from {{ ref('fct_trips') }}) as total,
           0.0 as warn_at, 0.0 as fail_at
    union all
    select 2, 'Duplicate payments', 'Silver payments', 'The same payment appears more than once.',
           (select count(*) - count(distinct payment_id) from {{ ref('payments') }}),
           (select count(*) from {{ ref('payments') }}), 0.0, 0.0
    union all
    select 3, 'Trips without a payment', 'Gold trips fact', 'A valid trip has no payment record yet (billing may lag a day).',
           (select count_if(payment_status = 'missing') from {{ ref('fct_trips') }}),
           (select count(*) from {{ ref('fct_trips') }}), 0.01, 0.05
    union all
    select 4, 'Impossible trips', 'Gold trips fact', 'Negative fare, or a trip that ends before it starts.',
           (select count_if(fare_amount_eur < 0 or duration_min <= 0) from {{ ref('fct_trips') }}),
           (select count(*) from {{ ref('fct_trips') }}), 0.0, 0.001
    union all
    select 5, 'Rejected trips, last 7 days', 'Silver trips', 'Share of trips left out of reporting because their events are broken.',
           (select count_if(not is_valid) from {{ ref('trips') }} where trip_date_local >= current_date - 7),
           (select count(*) from {{ ref('trips') }} where trip_date_local >= current_date - 7), 0.03, 0.10
    union all
    select 6, 'Battery out of range, last 24 h', 'Silver vehicle telemetry', 'A battery reading below 0% or above 100%.',
           (select count_if(battery_pct < 0 or battery_pct > 100) from {{ ref('vehicle_telemetry') }}
             where reading_ts_utc >= dateadd(hour, -24, current_timestamp())),
           (select count(*) from {{ ref('vehicle_telemetry') }}
             where reading_ts_utc >= dateadd(hour, -24, current_timestamp())), 0.0, 0.001
)

select
    ord,
    check_name,
    area,
    explanation,
    failing::number                                   as failing_rows,
    total::number                                     as total_rows,
    div0(failing, total)::number(9, 4)                as failing_share,
    case
        when failing = 0 then 'pass'
        when div0(failing, total) > fail_at then 'fail'
        when div0(failing, total) > warn_at then 'warn'
        else 'pass'
    end                                               as status
from rules
