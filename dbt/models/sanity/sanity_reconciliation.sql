-- Does every layer agree with the one before it? Each row compares two numbers that must be equal.
with bronze_events as (
    select count(distinct record:event_id::varchar) as n from {{ source('bronze', 'raw_trip_events') }}
),
silver_events as (select count(*) as n from {{ ref('trip_events') }}),
silver_valid_trips as (select count(*) as n from {{ ref('trips') }} where is_valid),
gold_trips as (select count(*) as n from {{ ref('fct_trips') }}),
bronze_payments as (
    select count(distinct record:payment_id::varchar) as n from {{ source('bronze', 'raw_billing_payments') }}
),
silver_payments as (select count(*) as n from {{ ref('payments') }}),
silver_collected as (
    select coalesce(sum(p.amount_eur), 0) as n
    from {{ ref('payments') }} p
    join {{ ref('trips') }} t on t.trip_id = p.trip_id and t.is_valid
    where p.payment_status = 'succeeded'
),
gold_trip_collected as (select coalesce(sum(collected_eur), 0) as n from {{ ref('fct_trips') }}),
gold_mart_collected as (select coalesce(sum(collected_eur), 0) as n from {{ ref('mart_revenue_daily') }}),

checks as (
    select 1 as ord, 'Trip events' as check_name, 'Bronze → Silver' as step,
           'Every ride event that arrived is kept once (duplicates removed).' as explanation,
           (select n from bronze_events) as left_value, (select n from silver_events) as right_value
    union all
    select 2, 'Trips', 'Silver → Gold', 'Every valid trip reaches the trips fact table.',
           (select n from silver_valid_trips), (select n from gold_trips)
    union all
    select 3, 'Payments', 'Bronze → Silver', 'Every payment that arrived is kept once (latest version).',
           (select n from bronze_payments), (select n from silver_payments)
    union all
    select 4, 'Collected revenue (EUR)', 'Silver → Gold', 'Money collected on valid trips equals what the trips fact table reports.',
           (select n from silver_collected), (select n from gold_trip_collected)
    union all
    select 5, 'Collected revenue (EUR)', 'Gold fact → revenue mart', 'The daily revenue mart (also read by Fabric) adds up to the trips fact table.',
           (select n from gold_trip_collected), (select n from gold_mart_collected)
)

select
    ord,
    check_name,
    step,
    explanation,
    left_value::number(20, 2)                            as left_value,
    right_value::number(20, 2)                           as right_value,
    (right_value - left_value)::number(20, 2)            as difference,
    iff(abs(right_value - left_value) <= 0.01, 'pass', 'fail') as status
from checks
