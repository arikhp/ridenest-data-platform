{{ config(materialized='view') }}
-- Where to send scooters now: zones ranked by estimated revenue lost in the last hour of data (2 windows).
with anchor as (select max(window_utc) as w from {{ ref('demand_funnel_30min') }}),
z as (
    select zone_id, any_value(city_code) as city_code, sum(unmet_sessions) u, sum(served_sessions) sv,
           sum(rides) r, sum(revenue_eur) rev
    from {{ ref('demand_funnel_30min') }}, anchor
    where window_utc > dateadd('hour', -1, anchor.w) and zone_id is not null
    group by zone_id
)
select z.zone_id, zn.zone_name, z.city_code, z.u as unmet_sessions,
       round(z.u * div0(z.r, z.sv))::number(10, 0) as est_lost_rides,
       (z.u * div0(z.r, z.sv) * div0(z.rev, z.r))::number(12, 2) as est_lost_revenue_eur,
       row_number() over (order by est_lost_revenue_eur desc nulls last, z.u desc) as rank
from z join {{ ref('zones') }} zn on zn.zone_id = z.zone_id
