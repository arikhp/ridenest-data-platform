{#
  High-frequency telemetry (1 Hz Tel Aviv load sessions; stream/ + infra/sessions/).

  hf_config(): Dynamic Table on WH_<ENV>_STREAM (own resource monitor) in the real env schemas; a plain view in PR CI
  schemas (DBT_SCHEMA_PREFIX set), so a pull request never leaves tables behind that refresh on their own.
  All HF tables share one target lag: the chain refreshes together, waking the stream warehouse once per lag.
  Between load sessions no new rows arrive, so scheduled refreshes are skipped without using the warehouse.

  hf_source(): BRONZE.RAW_HF_TELEMETRY (created by Terraform, filled by the Kafka connector) or, where it does not
  exist yet, an empty relation with the same columns.
#}
{% macro hf_config(lag='10 minutes') -%}
    {#- --vars '{hf_dynamic: true}' forces Dynamic Tables in a PR schema (local testing; drop the schemas after) -#}
    {%- if env_var('DBT_SCHEMA_PREFIX', '') | trim and not var('hf_dynamic', false) -%}
        {{ return({'materialized': 'view'}) }}
    {%- else -%}
        {{ return({
            'materialized': 'dynamic_table',
            'snowflake_warehouse': 'WH_' ~ target.name | upper ~ '_STREAM',
            'target_lag': lag,
            'refresh_mode': 'INCREMENTAL',
            'on_configuration_change': 'apply',
        }) }}
    {%- endif -%}
{%- endmacro %}

{% macro hf_source() -%}
    {%- set src = source('bronze', 'raw_hf_telemetry') -%}
    {%- set rel = adapter.get_relation(database=src.database, schema=src.schema, identifier=src.identifier) if execute else none -%}
    {%- if rel is not none or not execute -%}
        {{ src }}
    {%- else -%}
        {{ log("BRONZE.RAW_HF_TELEMETRY does not exist yet; building from an empty set", info=true) }}
        (select null::variant as record_metadata, null::variant as record_content limit 0)
    {%- endif -%}
{%- endmacro %}

{#- Tayelet (beach promenade, Jaffa port -> old Tel Aviv port), 15 km/h zone: within ~130 m of the line
    (32.0540, 34.7510) -> (32.0970, 34.7730). Same line as stream/generator/hf_gen.py TAYELET. -#}
{% macro on_tayelet(lat, lon) -%}
    ({{ lat }} between 32.0540 and 32.0970
     and abs({{ lon }} - (34.7510 + ({{ lat }} - 32.0540) * (0.0220 / 0.0430))) < 0.0014)
{%- endmacro %}
