{{ config(materialized='view') }}
-- Maintenance tickets and cost by month, city and issue (the API groups by issue over the selected months).
select month_start, city_code, issue, tickets, open_tickets, total_cost_eur, avg_repair_hours
from {{ ref('mart_maintenance_monthly') }}
