{#
  App clickstream ("lost-rides radar") models.

  demand_config(): Dynamic Table on WH_<ENV>_DEMAND (own resource monitor), 60-minute target lag, incremental refresh,
  in the real env schemas; a plain view in PR CI schemas (DBT_SCHEMA_PREFIX set) so a pull request never leaves
  tables behind that refresh on their own. --vars '{demand_dynamic: true}' forces Dynamic Tables in a PR schema
  (local testing; drop the schemas after). Upstream tables use lag DOWNSTREAM: they refresh only when a 60-minute
  table downstream needs them, so one refresh cycle wakes the warehouse once.
  Lag history: 30 minutes cost ~1 credit/day/env (measured 2026-12-01/02, each refresh wakes the XS warehouse for
  at least a minute), so it was raised to 60 minutes (owner's choice, 2026-12-02). The data stays in 30-minute windows.

  nearest_zone(lat, lon): the operating zone whose centroid is closest (same rule as trips), as a CASE expression
  built from SILVER.ZONES at run time: no join, so it stays incremental-friendly.
#}
{% macro demand_config(lag='60 minutes') -%}
    {%- if env_var('DBT_SCHEMA_PREFIX', '') | trim and not var('demand_dynamic', false) -%}
        {{ return({'materialized': 'view'}) }}
    {%- else -%}
        {{ return({
            'materialized': 'dynamic_table',
            'snowflake_warehouse': var('demand_warehouse', 'WH_' ~ target.name | upper ~ '_DEMAND'),
            'target_lag': lag,
            'refresh_mode': 'INCREMENTAL',
            'on_configuration_change': 'apply',
        }) }}
    {%- endif -%}
{%- endmacro %}

{% macro nearest_zone(lat, lon) -%}
    {%- if execute -%}
        {%- set rows = run_query("select zone_id, city_code, centroid_lat, centroid_lon from " ~ ref('zones') ~ " order by zone_id").rows -%}
    {%- else -%}
        {%- set rows = [] -%}
    {%- endif -%}
    {%- if not rows -%}null::varchar{%- else -%}
    {%- set cities = rows | map(attribute=1) | unique | list -%}
    case
    {%- for c in cities %}
        {%- set zs = rows | selectattr(1, 'equalto', c) | list %}
        {%- set ds = [] %}
        {%- for z in zs %}{% do ds.append("(square(" ~ lat ~ " - " ~ z[2] ~ ") + square((" ~ lon ~ " - " ~ z[3] ~ ") * cos(radians(" ~ z[2] ~ "))))") %}{% endfor %}
        when {{ lat }} between {{ (zs | map(attribute=2) | min) - 1 }} and {{ (zs | map(attribute=2) | max) + 1 }}
         and {{ lon }} between {{ (zs | map(attribute=3) | min) - 1 }} and {{ (zs | map(attribute=3) | max) + 1 }} then
            case least({{ ds | join(', ') }})
            {%- for z in zs %} when {{ ds[loop.index0] }} then '{{ z[0] }}'{% endfor %} end
    {%- endfor %}
    end
    {%- endif -%}
{%- endmacro %}
