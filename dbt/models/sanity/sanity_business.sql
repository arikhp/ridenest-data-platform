-- Business sanity: the latest full day per city against the same weekday a week before. A big swing is not
-- necessarily wrong (weather, holidays), but it is the first thing to check when a number looks odd.
with days as (
    select date_day, city_code, trips, collected_eur
    from {{ ref('mart_revenue_daily') }}
),
latest as (select max(date_day) as d from days),
cities as (select distinct city_code from days)

select
    c.city_code,
    l.d                                                         as date_day,
    dateadd(day, -7, l.d)                                       as compared_with,
    coalesce(t.trips, 0)::number                                as trips,
    coalesce(w.trips, 0)::number                                as trips_week_before,
    div0(coalesce(t.trips, 0) - coalesce(w.trips, 0), w.trips)::number(9, 4)                 as trips_change,
    coalesce(t.collected_eur, 0)::number(18, 2)                 as collected_eur,
    coalesce(w.collected_eur, 0)::number(18, 2)                 as collected_eur_week_before,
    div0(coalesce(t.collected_eur, 0) - coalesce(w.collected_eur, 0), w.collected_eur)::number(9, 4) as revenue_change,
    case
        when t.trips is null then 'fail'
        when w.trips is null then 'pass'
        when abs(div0(t.trips - w.trips, w.trips)) > 0.5 or abs(div0(t.collected_eur - w.collected_eur, w.collected_eur)) > 0.5 then 'fail'
        when abs(div0(t.trips - w.trips, w.trips)) > 0.3 or abs(div0(t.collected_eur - w.collected_eur, w.collected_eur)) > 0.3 then 'warn'
        else 'pass'
    end                                                         as status
from cities c
cross join latest l
left join days t on t.city_code = c.city_code and t.date_day = l.d
left join days w on w.city_code = c.city_code and w.date_day = dateadd(day, -7, l.d)
