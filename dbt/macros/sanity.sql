{#
  Sanity app (Streamlit in Snowflake) access.
  - sanity_readers(): who may SELECT the SANITY views: this env's READER. The twin env's READER is added for the
    fingerprint only (preprod <-> prod), so each env's app can prove both hold the same data. Dev has no twin.
  USAGE on the SANITY schema itself is granted by Terraform (infra/modules/snowflake_env/sanity.tf).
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
