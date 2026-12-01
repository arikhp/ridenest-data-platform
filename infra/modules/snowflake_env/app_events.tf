# ---------------- App clickstream (30-minute micro-batches) ----------------
# The ingest Function writes one gzip NDJSON file per city per 30-minute window to bronze/raw/app_events/...
# (functions/ingest/ridenest_ingest/app_events.py). Event Grid -> the lake queue -> this pipe, like the API sources.
# Snowpipe never loads a file name twice; a regenerated window has identical content (deterministic generator).

resource "snowflake_table" "raw_app_events" {
  database = snowflake_database.this.name
  schema   = snowflake_schema.layer["BRONZE"].name
  name     = "RAW_APP_EVENTS"
  comment  = "RideNest app clickstream (mock analytics export): one VARIANT per event, gzip NDJSON per city per 30-minute window."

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
