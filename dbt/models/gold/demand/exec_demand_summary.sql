{{ config(materialized='view') }}
-- Headline per city and ALL, for the last 24 hours and the last hour of data (anchored on the newest window, so the
-- numbers don't go blank between refreshes). Lost rides: unmet sessions x the share of served searches that rode;
-- lost revenue: lost rides x the average fare of rides in the same scope.
with anchor as (select max(window_utc) as w from {{ ref('demand_funnel_30min') }}),
f as (
    select d.*, d.window_utc > dateadd('hour', -1, a.w) as last_hour
    from {{ ref('demand_funnel_30min') }} d, anchor a
    where d.window_utc > dateadd('hour', -24, a.w)
),
scoped as (
    select city_code, 'last_24h' as period, * exclude (city_code, last_hour) from f
    union all select city_code, 'last_hour', * exclude (city_code, last_hour) from f where last_hour
),
totals as (
    select period, city_code, sum(sessions) s, sum(searching_sessions) se, sum(unmet_sessions) u,
           sum(served_sessions) sv, sum(rides) r, sum(revenue_eur) rev, sum(unlock_attempts) ua,
           sum(unlock_failures) uf, sum(payments) p, sum(payment_failures) pf, sum(app_errors) ae
    from scoped group by grouping sets ((period, city_code), (period))
)
select
    (select w from anchor) + interval '30 minutes'           as as_of_utc,
    period,
    coalesce(city_code, 'ALL')                                as city_code,
    s as sessions, se as searching_sessions, u as unmet_sessions, r as rides,
    rev::number(12, 2)                                        as revenue_eur,
    div0(r, s)::number(6, 4)                                  as app_to_ride_rate,
    div0(u, se)::number(6, 4)                                 as unmet_search_rate,
    round(u * div0(r, sv))::number(10, 0)                     as est_lost_rides,
    (u * div0(r, sv) * div0(rev, r))::number(12, 2)           as est_lost_revenue_eur,
    div0(uf, ua)::number(6, 4)                                as unlock_failure_rate,
    div0(pf, p)::number(6, 4)                                 as payment_failure_rate,
    (div0(ae, s) * 1000)::number(8, 2)                        as app_errors_per_1k_sessions
from totals
