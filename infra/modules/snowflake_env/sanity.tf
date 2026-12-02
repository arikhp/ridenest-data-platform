# ---------------- Sanity app (Streamlit in Snowflake) ----------------
# dbt owns the SANITY schema, its views and the app (deployed by the dbt workflow, dbt/sanity_app). Terraform gives
# the app its own X-Small warehouse behind its own monitor, so an app left open can never eat the pipelines' credits.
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
