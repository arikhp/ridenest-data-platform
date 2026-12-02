{#
  Sanity app (Streamlit in Snowflake) access.
  - sanity_readers(): who may SELECT the SANITY views: this env's READER. The twin env's READER is added for the
    fingerprint only (preprod <-> prod), so each env's app can prove both hold the same data. Dev has no twin.
  - sanity_schema_usage(): USAGE on the SANITY schema for the same roles (dbt owns the schema).
#}
{% macro sanity_twin() -%}
    {%- set twins = {'preprod': 'prod', 'prod': 'preprod'} -%}
    {{ return(twins.get(target.name)) }}
{%- endmacro %}

{% macro sanity_readers(with_twin=false) -%}
    {%- set roles = [target.name | upper ~ '_READER'] -%}
    {%- if with_twin and sanity_twin() -%}{%- do roles.append(sanity_twin() | upper ~ '_READER') -%}{%- endif -%}
    {{ return(roles) }}
{%- endmacro %}

{# A hook runs one statement, so the grants are run here and the hook itself is a no-op. #}
{% macro sanity_schema_usage() -%}
    {%- if execute -%}
        {%- for role in sanity_readers(with_twin=true) -%}
            {%- do run_query('grant usage on schema ' ~ this.database ~ '.' ~ this.schema ~ ' to role ' ~ role) -%}
        {%- endfor -%}
    {%- endif -%}
    select 1
{%- endmacro %}
