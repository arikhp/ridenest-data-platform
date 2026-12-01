# ---------------- High-frequency telemetry (Tel Aviv, 1 Hz) ----------------
# Load sessions stream ScootTrack readings at 1 Hz: generator -> Event Hubs (Kafka) -> Snowflake Kafka connector
# (Snowpipe Streaming) -> BRONZE.RAW_HF_TELEMETRY -> Dynamic Tables (SILVER/GOLD) refreshed on WH_<ENV>_STREAM.
# Everything streaming-related has its own warehouse and resource monitor, so a session can never eat the credits of
# the nightly batch or the dashboard: when the monitor's quota is used up, the warehouse is suspended at once.
# Snowpipe Streaming itself is serverless (no warehouse); its credits show as SNOWPIPE_STREAMING in METERING_HISTORY.

locals {
  hf = var.hf_stream.enabled ? { on = true } : {}
}

resource "snowflake_resource_monitor" "stream" {
  for_each                  = local.hf
  name                      = "RM_RIDENEST_${local.E}_STREAM"
  credit_quota              = var.hf_stream.credit_quota
  frequency                 = "MONTHLY"
  start_timestamp           = "IMMEDIATELY"
  notify_triggers           = [50, 75, 90]
  suspend_immediate_trigger = 100
}

resource "snowflake_warehouse" "stream" {
  for_each            = local.hf
  name                = "WH_${local.E}_STREAM"
  warehouse_size      = "XSMALL"
  auto_suspend        = 60
  auto_resume         = "true"
  initially_suspended = true
  resource_monitor    = snowflake_resource_monitor.stream["on"].name
  comment             = "RideNest ${var.env} high-frequency telemetry: Dynamic Table refreshes only"
}

# dbt (TRANSFORMER) creates the Dynamic Tables and names this warehouse in their config.
resource "snowflake_grant_privileges_to_account_role" "transformer_stream_wh" {
  for_each          = local.hf
  account_role_name = snowflake_account_role.r["TRANSFORMER"].name
  privileges        = ["USAGE", "OPERATE"]
  on_account_object {
    object_type = "WAREHOUSE"
    object_name = snowflake_warehouse.stream["on"].name
  }
}

resource "snowflake_grant_privileges_to_account_role" "transformer_dynamic_tables" {
  for_each          = var.hf_stream.enabled ? toset(["SILVER", "GOLD"]) : toset([])
  account_role_name = snowflake_account_role.r["TRANSFORMER"].name
  privileges        = ["CREATE DYNAMIC TABLE"]
  on_schema {
    schema_name = "\"${local.db}\".\"${each.key}\""
  }
  depends_on = [snowflake_schema.layer]
}

resource "snowflake_grant_privileges_to_account_role" "reader_gold_dynamic_tables" {
  for_each          = local.hf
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

# Kafka connector landing table: the connector's standard two VARIANT columns (schematization off). One row per
# Kafka record = one vehicle's 10-second upload (10 readings at 1 Hz); SILVER flattens it.
resource "snowflake_table" "raw_hf_telemetry" {
  for_each = local.hf
  database = snowflake_database.this.name
  schema   = snowflake_schema.layer["BRONZE"].name
  name     = "RAW_HF_TELEMETRY"
  comment  = "ScootTrack 1 Hz telemetry, Tel Aviv. Kafka connector (Snowpipe Streaming) from Event Hubs; one row per 10-second device upload."
  # Incremental Dynamic Tables (dbt, owned by TRANSFORMER) read this table; they need change tracking, which only
  # the owner can switch on, and the owner is the connector role.
  change_tracking = true

  column {
    name = "RECORD_METADATA"
    type = "VARIANT"
  }
  column {
    name = "RECORD_CONTENT"
    type = "VARIANT"
  }
}

# Connector identity: owns this one table (and its streaming pipe), nothing else.
resource "snowflake_account_role" "streamer" {
  for_each = local.hf
  name     = "${local.E}_STREAMER"
  comment  = "Kafka connector (Snowpipe Streaming) for BRONZE.RAW_HF_TELEMETRY"
}

resource "snowflake_grant_account_role" "streamer_to_sysadmin" {
  for_each         = local.hf
  role_name        = snowflake_account_role.streamer["on"].name
  parent_role_name = "SYSADMIN"
}

resource "snowflake_grant_privileges_to_account_role" "streamer_db" {
  for_each          = local.hf
  account_role_name = snowflake_account_role.streamer["on"].name
  privileges        = ["USAGE"]
  on_account_object {
    object_type = "DATABASE"
    object_name = snowflake_database.this.name
  }
}

resource "snowflake_grant_privileges_to_account_role" "streamer_schema" {
  for_each          = local.hf
  account_role_name = snowflake_account_role.streamer["on"].name
  privileges        = ["USAGE"]
  on_schema {
    schema_name = "\"${local.db}\".\"BRONZE\""
  }
  depends_on = [snowflake_schema.layer]
}

# Connector v4 (high-performance Snowpipe Streaming) needs OWNERSHIP of a pre-created target table, and creates its
# default pipe "<TABLE>-STREAMING" itself (CREATE PIPE on the schema). STREAMER sits under SYSADMIN, so Terraform and
# dbt (via SELECT on future BRONZE tables, granted before the transfer) keep their access.
resource "snowflake_grant_ownership" "streamer_table" {
  for_each            = local.hf
  account_role_name   = snowflake_account_role.streamer["on"].name
  outbound_privileges = "COPY"
  on {
    object_type = "TABLE"
    object_name = snowflake_table.raw_hf_telemetry["on"].fully_qualified_name
  }
  depends_on = [snowflake_grant_account_role.streamer_to_sysadmin]
}

# Retention: the nightly dbt run (TRANSFORMER) deletes raw uploads older than 7 days (macros/hf_retention.sql), after
# appending the per-minute and alert rollups to persistent history tables.
resource "snowflake_grant_privileges_to_account_role" "transformer_hf_retention" {
  for_each          = local.hf
  account_role_name = snowflake_account_role.r["TRANSFORMER"].name
  privileges        = ["SELECT", "DELETE"]
  on_schema_object {
    object_type = "TABLE"
    object_name = snowflake_table.raw_hf_telemetry["on"].fully_qualified_name
  }
  depends_on = [snowflake_grant_ownership.streamer_table]
}

resource "snowflake_grant_privileges_to_account_role" "streamer_create_pipe" {
  for_each          = local.hf
  account_role_name = snowflake_account_role.streamer["on"].name
  privileges        = ["CREATE PIPE"]
  on_schema {
    schema_name = "\"${local.db}\".\"BRONZE\""
  }
  depends_on = [snowflake_schema.layer]
}

resource "snowflake_service_user" "streamer" {
  for_each          = var.hf_stream.enabled && contains(keys(var.service_user_public_keys), "streamer") ? { on = true } : {}
  name              = "SVC_RIDENEST_${local.E}_STREAMER"
  default_role      = snowflake_account_role.streamer["on"].name
  default_namespace = "${local.db}.BRONZE"
  rsa_public_key    = var.service_user_public_keys["streamer"]
  comment           = "RideNest ${var.env} Kafka connector (Snowpipe Streaming)"
}

resource "snowflake_grant_account_role" "streamer_user" {
  for_each  = snowflake_service_user.streamer
  role_name = snowflake_account_role.streamer["on"].name
  user_name = each.value.name
}
