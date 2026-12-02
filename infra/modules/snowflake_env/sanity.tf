# ---------------- Sanity app (Streamlit in Snowflake) ----------------
# Terraform owns the SANITY schema (like the layers: dbt may create schemas only in dev, for PR builds); dbt owns the
# views and the app inside it (deployed by the dbt workflow, dbt/sanity_app). Not managed access, so dbt (the views'
# owner) grants SELECT on them itself (to READER, and the fingerprint to the twin's READER).
# The app gets its own X-Small warehouse behind its own monitor, so an app left open can never eat the pipelines' credits.
resource "snowflake_schema" "sanity" {
  database     = snowflake_database.this.name
  name         = "SANITY"
  is_transient = "false" # explicit: dev's adopted schema reads "false", and "default" would force a replacement
  comment      = "Sanity app: data checks (dbt views) and the Streamlit app that shows them"
}

resource "snowflake_grant_privileges_to_account_role" "transformer_sanity_schema" {
  account_role_name = snowflake_account_role.r["TRANSFORMER"].name
  privileges        = ["USAGE", "CREATE VIEW", "CREATE STAGE", "CREATE STREAMLIT"]
  on_schema {
    schema_name = snowflake_schema.sanity.fully_qualified_name
  }
}

# READER of this env, and the twin env's READER (it only gets SELECT on the fingerprint view, from dbt).
resource "snowflake_grant_privileges_to_account_role" "reader_sanity_schema" {
  for_each          = toset(compact(["${local.E}_READER", var.sanity_twin_env == null ? "" : "${upper(var.sanity_twin_env)}_READER"]))
  account_role_name = each.key
  privileges        = ["USAGE"]
  on_schema {
    schema_name = snowflake_schema.sanity.fully_qualified_name
  }
  depends_on = [snowflake_account_role.r]
}

resource "snowflake_resource_monitor" "sanity" {
  name                      = "RM_RIDENEST_${local.E}_SANITY"
  credit_quota              = var.sanity_credit_quota
  frequency                 = "MONTHLY"
  start_timestamp           = "IMMEDIATELY"
  notify_triggers           = [75, 90]
  suspend_immediate_trigger = 100
}

resource "snowflake_warehouse" "sanity" {
  name                = "WH_${local.E}_SANITY"
  warehouse_size      = "XSMALL"
  auto_suspend        = 60
  auto_resume         = "true"
  initially_suspended = true
  resource_monitor    = snowflake_resource_monitor.sanity.name
  comment             = "RideNest ${var.env} Sanity app (Streamlit in Snowflake)"
}

resource "snowflake_grant_privileges_to_account_role" "transformer_sanity_wh" {
  account_role_name = snowflake_account_role.r["TRANSFORMER"].name
  privileges        = ["USAGE"]
  on_account_object {
    object_type = "WAREHOUSE"
    object_name = snowflake_warehouse.sanity.name
  }
}

# Twin check: this env's READER may enter the twin env's database. Inside it, the twin's dbt grants this READER only
# the SANITY schema and the fingerprint view (row counts and checksums, no rows).
resource "snowflake_grant_privileges_to_account_role" "reader_twin_db" {
  count             = var.sanity_twin_env == null ? 0 : 1
  account_role_name = snowflake_account_role.r["READER"].name
  privileges        = ["USAGE"]
  on_account_object {
    object_type = "DATABASE"
    object_name = "RIDENEST_${upper(var.sanity_twin_env)}"
  }
}

# The spend gauge on the dashboard also shows this warehouse.
resource "snowflake_grant_privileges_to_account_role" "reader_monitor_sanity" {
  count             = var.admin_screen_enabled ? 1 : 0
  account_role_name = snowflake_account_role.r["READER"].name
  privileges        = ["MONITOR"]
  on_account_object {
    object_type = "RESOURCE MONITOR"
    object_name = snowflake_resource_monitor.sanity.name
  }
}
