{{ config(materialized='view') }}
-- Fleet efficiency per city plus 'ALL'. ALL ratios are recomputed from sums / weighted by fleet, never averaged.
with city as (
    select date_day, city_code, fleet_size, deployable_vehicles, vehicles_in_maintenance, trips,
           avg_utilization_pct, avg_battery_pct, collected_eur_per_deployable_vehicle
    from {{ ref('mart_fleet_utilization_daily') }}
)

select
    date_day, city_code, fleet_size, deployable_vehicles, vehicles_in_maintenance, trips,
    div0(trips, deployable_vehicles)::number(9, 2)                         as trips_per_deployable_vehicle,
    avg_utilization_pct::number(9, 4)                                      as avg_utilization_pct,
    avg_battery_pct::number(9, 1)                                          as avg_battery_pct,
    collected_eur_per_deployable_vehicle::number(18, 2)                    as collected_eur_per_deployable_vehicle
from city

union all

select
    date_day,
    'ALL',
    sum(fleet_size),
    sum(deployable_vehicles),
    sum(vehicles_in_maintenance),
    sum(trips),
    div0(sum(trips), sum(deployable_vehicles))::number(9, 2),
    div0(sum(avg_utilization_pct * deployable_vehicles), sum(deployable_vehicles))::number(9, 4),
    div0(sum(avg_battery_pct * fleet_size), sum(fleet_size))::number(9, 1),
    div0(sum(collected_eur_per_deployable_vehicle * deployable_vehicles), sum(deployable_vehicles))::number(18, 2)
from city
group by date_day
