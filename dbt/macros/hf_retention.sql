{#
  Raw high-frequency retention: delete uploads older than `keep_days` days before `run_date` from
  BRONZE.RAW_HF_TELEMETRY (deletions flow through the Dynamic Tables; the rollups survive in the *_history tables,
  which the same nightly build appended to first). The cutoff depends only on run_date, so preprod and prod, run
  together by daily.yml for the same date, keep exactly the same rows.
    dbt run-operation hf_retention --args '{run_date: 2026-11-30, keep_days: 7}'
#}
{% macro hf_retention(run_date, keep_days=7) %}
    {%- set src = source('bronze', 'raw_hf_telemetry') -%}
    {%- if adapter.get_relation(database=src.database, schema=src.schema, identifier=src.identifier) is none -%}
        {{ log("BRONZE.RAW_HF_TELEMETRY does not exist; nothing to clean", info=true) }}
        {{ return(none) }}
    {%- endif -%}
    {%- set cutoff = "dateadd('day', -" ~ (keep_days | int - 1) ~ ", '" ~ run_date ~ "'::date)" -%}
    {%- set result = run_query("delete from " ~ src ~ " where record_content:sent_at::timestamp_ntz < " ~ cutoff) -%}
    {{ log("hf_retention: deleted " ~ result.columns[0].values()[0] ~ " uploads sent before " ~ run_date ~ " - " ~ (keep_days | int - 1) ~ " days", info=true) }}
{% endmacro %}
