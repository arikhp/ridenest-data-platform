-- Every valid trip with a start GPS point is counted in exactly one hexagon: totals per day must match.
with h as (select date_day, sum(trips_started) n from {{ ref('exec_trip_hex_daily') }} group by 1),
t as (select trip_date_local as date_day, count(*) n from {{ ref('trips') }} where is_valid and start_lat is not null group by 1)
select coalesce(h.date_day, t.date_day) as date_day
from h full outer join t on h.date_day = t.date_day
where h.n is distinct from t.n
