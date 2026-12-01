# ---------------- App clickstream (30-minute micro-batches) ----------------
# The ingest Function writes one gzip NDJSON file per city per 30-minute window to bronze/raw/app_events/...
# (functions/ingest/ridenest_ingest/app_events.py). Event Grid -> the lake queue -> this pipe, like the API sources.
# Snowpipe never loads a file name twice; a regenerated window has identical content (deterministic generator).

resource "snowflake_table" "raw_app_events" {
  database = snowflake_database.this.name
  schema   = snowflake_schema.layer["BRONZE"].name
  name     = "RAW_APP_EVENTS"
  comment  = "RideNest app clickstream (mock analytics export): one VARIANT per event, gzip NDJSON per city per 30-minute window."
  # Incremental Dynamic Tables (dbt, TRANSFORMER) read this table and need change tracking; only the owner can set it.
  change_tracking = true

  column {
    name = "RECORD"
    type = "VARIANT"
  }
  column {
    name = "_SOURCE_FILE"
    type = "VARCHAR"
  }
  column {
    name = "_FILE_ROW"
    type = "NUMBER(38,0)"
  }
  column {
    name = "_FILE_LAST_MODIFIED"
    type = "TIMESTAMP_NTZ(9)"
  }
  column {
    name = "_LOADED_AT"
    type = "TIMESTAMP_LTZ(9)"
    default {
      expression = "CURRENT_TIMESTAMP()"
    }
  }
}

resource "snowflake_pipe" "app_events" {
  count       = var.auto_ingest_enabled ? 1 : 0
  database    = snowflake_database.this.name
  schema      = snowflake_schema.layer["BRONZE"].name
  name        = "PIPE_APP_EVENTS"
  auto_ingest = true
  integration = snowflake_notification_integration.lake_events.name
  comment     = "Auto-ingest bronze/raw/app_events/ (gzip NDJSON) into RAW_APP_EVENTS"
  copy_statement = join(" ", [
    "COPY INTO ${snowflake_table.raw_app_events.fully_qualified_name} (RECORD, _SOURCE_FILE, _FILE_ROW, _FILE_LAST_MODIFIED)",
    "FROM (SELECT $1, METADATA$FILENAME, METADATA$FILE_ROW_NUMBER, METADATA$FILE_LAST_MODIFIED",
    "FROM @${snowflake_stage_external_azure.bronze.fully_qualified_name}/raw/app_events/)",
    "FILE_FORMAT = (TYPE = JSON COMPRESSION = GZIP) PATTERN = '.*[.]json[.]gz'",
  ])

  depends_on = [terraform_data.auto_ingest_gate]
}

resource "snowflake_grant_privileges_to_account_role" "loader_app_events_pipe" {
  count             = var.auto_ingest_enabled ? 1 : 0
  account_role_name = snowflake_account_role.r["LOADER"].name
  privileges        = ["MONITOR", "OPERATE"]
  on_schema_object {
    object_type = "PIPE"
    object_name = snowflake_pipe.app_events[0].fully_qualified_name
  }
}

resource "snowflake_grant_privileges_to_account_role" "loader_app_events_table" {
  account_role_name = snowflake_account_role.r["LOADER"].name
  privileges        = ["SELECT", "INSERT"]
  on_schema_object {
    object_type = "TABLE"
    object_name = snowflake_table.raw_app_events.fully_qualified_name
  }
}

# ---------------- Demand models: Dynamic Tables refreshed every 30 minutes ----------------
# dbt (TRANSFORMER) builds SILVER app_events and the GOLD demand / unmet / health tables as Dynamic Tables on their own
# X-Small warehouse behind their own monitor, so their cost is visible and capped separately (hard suspend at 100%).
resource "snowflake_resource_monitor" "demand" {
  name                      = "RM_RIDENEST_${local.E}_DEMAND"
  credit_quota              = var.demand_credit_quota
  frequency                 = "MONTHLY"
  start_timestamp           = "IMMEDIATELY"
  notify_triggers           = [50, 75, 90]
  suspend_immediate_trigger = 100
}

resource "snowflake_warehouse" "demand" {
  name                = "WH_${local.E}_DEMAND"
  warehouse_size      = "XSMALL"
  auto_suspend        = 60
  auto_resume         = "true"
  initially_suspended = true
  resource_monitor    = snowflake_resource_monitor.demand.name
  comment             = "RideNest ${var.env} app clickstream: Dynamic Table refreshes (30-minute lag)"
}

resource "snowflake_grant_privileges_to_account_role" "transformer_demand_wh" {
  account_role_name = snowflake_account_role.r["TRANSFORMER"].name
  privileges        = ["USAGE", "OPERATE"]
  on_account_object {
    object_type = "WAREHOUSE"
    object_name = snowflake_warehouse.demand.name
  }
}

resource "snowflake_grant_privileges_to_account_role" "transformer_dynamic_tables" {
  for_each          = toset(["SILVER", "GOLD"])
  account_role_name = snowflake_account_role.r["TRANSFORMER"].name
  privileges        = ["CREATE DYNAMIC TABLE"]
  on_schema {
    schema_name = "\"${local.db}\".\"${each.key}\""
  }
  depends_on = [snowflake_schema.layer]
}

resource "snowflake_grant_privileges_to_account_role" "reader_gold_dynamic_tables" {
  account_role_name = snowflake_account_role.r["READER"].name
  privileges        = ["SELECT"]
  on_schema_object {
    future {
      object_type_plural = "DYNAMIC TABLES"
      in_schema          = "\"${local.db}\".\"GOLD\""
    }
  }
  depends_on = [snowflake_schema.layer]
}
