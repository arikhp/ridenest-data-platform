{{ config(materialized='view') }}
-- Per city and ALL, per 30-minute window, over the 24 hours before the newest window: conversion and unmet share.
with anchor as (select max(window_utc) as w from {{ ref('demand_funnel_30min') }}),
t as (
    select window_utc, city_code, sum(sessions) s, sum(searching_sessions) se, sum(unmet_sessions) u, sum(rides) r
    from {{ ref('demand_funnel_30min') }}, anchor
    where window_utc > dateadd('hour', -24, anchor.w)
    group by grouping sets ((window_utc, city_code), (window_utc))
)
select window_utc, coalesce(city_code, 'ALL') as city_code, s as sessions, r as rides, u as unmet_sessions,
       div0(r, s)::number(6, 4) as app_to_ride_rate, div0(u, se)::number(6, 4) as unmet_search_rate
from t
