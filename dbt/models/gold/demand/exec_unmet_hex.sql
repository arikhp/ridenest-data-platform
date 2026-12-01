{{ config(materialized='view') }}
-- Unmet-demand heatmap: searching and unmet sessions per H3 cell over the last hour of data.
with anchor as (select max(window_utc) as w from {{ ref('unmet_demand_hex_30min') }})
select h.city_code, h.h3_cell, sum(h.searching_sessions) as searching_sessions, sum(h.unmet_sessions) as unmet_sessions,
       div0(sum(h.unmet_sessions), sum(h.searching_sessions))::number(6, 4) as unmet_search_rate
from {{ ref('unmet_demand_hex_30min') }} h, anchor
where h.window_utc > dateadd('hour', -1, anchor.w)
group by h.city_code, h.h3_cell
