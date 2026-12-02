-- Business sanity: the latest full day per city against that city's own last 28 days. Day-to-day swings of ±50% are
-- normal here (rainy days lose about 45% of rides, weekends gain 20%), so a day is only flagged when it falls outside
-- the range the city has actually shown: below its quietest day or above its busiest (check), far beyond it (fail),
-- or no trips at all (fail).
with days as (
    select date_day, city_code, trips, collected_eur
    from {{ ref('mart_revenue_daily') }}
),
latest as (select max(date_day) as d from days),
history as (
    select
        h.city_code,
        count(*)                       as days_seen,
        min(h.trips)                   as trips_min,
        median(h.trips)                as trips_usual,
        max(h.trips)                   as trips_max,
        min(h.collected_eur)           as eur_min,
        median(h.collected_eur)        as eur_usual,
        max(h.collected_eur)           as eur_max
    from days h, latest l
    where h.date_day >= dateadd(day, -28, l.d) and h.date_day < l.d
    group by 1
),
cities as (select distinct city_code from days)

select
    c.city_code,
    l.d                                                  as date_day,
    coalesce(t.trips, 0)::number                         as trips,
    h.trips_usual::number                                as trips_usual,
    h.trips_min::number                                  as trips_min,
    h.trips_max::number                                  as trips_max,
    coalesce(t.collected_eur, 0)::number(18, 2)          as collected_eur,
    h.eur_usual::number(18, 2)                           as collected_eur_usual,
    h.eur_min::number(18, 2)                             as collected_eur_min,
    h.eur_max::number(18, 2)                             as collected_eur_max,
    coalesce(h.days_seen, 0)::number                     as days_compared,
    case
        when coalesce(t.trips, 0) = 0 then 'fail'
        when coalesce(h.days_seen, 0) < 7 then 'pass'  -- too little history to judge
        when t.trips < 0.7 * h.trips_min or t.trips > 1.3 * h.trips_max
          or t.collected_eur < 0.7 * h.eur_min or t.collected_eur > 1.3 * h.eur_max then 'fail'
        when t.trips < h.trips_min or t.trips > h.trips_max
          or t.collected_eur < h.eur_min or t.collected_eur > h.eur_max then 'warn'
        else 'pass'
    end                                                  as status
from cities c
cross join latest l
left join days t on t.city_code = c.city_code and t.date_day = l.d
left join history h on h.city_code = c.city_code
