-- The ALL rows of exec_kpi_daily must equal the sum over cities in mart_revenue_daily (trips and money).
with e as (select date_day, trips, collected_eur from {{ ref('exec_kpi_daily') }} where city_code = 'ALL'),
m as (select date_day, sum(trips) trips, sum(collected_eur) collected_eur from {{ ref('mart_revenue_daily') }} group by 1)
select coalesce(e.date_day, m.date_day) as date_day
from e full outer join m on e.date_day = m.date_day
where e.trips is distinct from m.trips or e.collected_eur is distinct from m.collected_eur
