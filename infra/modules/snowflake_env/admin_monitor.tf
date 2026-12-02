# ---------------- Dashboard "Admin" screen: metadata-only visibility for READER ----------------
# The dashboard's BI user (READER) lists every pipe, table, dynamic table and view with its last refresh time.
# These grants expose structure and timestamps only, never rows:
#   REFERENCES on tables/views  -> visible in INFORMATION_SCHEMA (LAST_ALTERED, ROW_COUNT), no SELECT
#   MONITOR on pipes            -> SYSTEM$PIPE_STATUS (last file ingested, state)
#   MONITOR on dynamic tables   -> INFORMATION_SCHEMA.DYNAMIC_TABLES() (data timestamp, last refresh result)
# "all" covers objects that exist today, "future" covers new ones. READER is inherited by TRANSFORMER (harmless).
# Rolled out per env with var.admin_screen_enabled (dev first, preprod/prod after the owner approves the screen).
locals {
  monitor_schemas = ["BRONZE", "SILVER"] # GOLD already has USAGE + SELECT for READER
  monitor_objects = {
    "BRONZE-TABLES"         = { schema = "BRONZE", type = "TABLES", privs = ["REFERENCES"] }
    "SILVER-TABLES"         = { schema = "SILVER", type = "TABLES", privs = ["REFERENCES"] }
    "SILVER-VIEWS"          = { schema = "SILVER", type = "VIEWS", privs = ["REFERENCES"] }
    "BRONZE-PIPES"          = { schema = "BRONZE", type = "PIPES", privs = ["MONITOR"] }
    "SILVER-DYNAMIC-TABLES" = { schema = "SILVER", type = "DYNAMIC TABLES", privs = ["MONITOR"] }
    "GOLD-DYNAMIC-TABLES"   = { schema = "GOLD", type = "DYNAMIC TABLES", privs = ["MONITOR"] }
  }
}

resource "snowflake_grant_privileges_to_account_role" "reader_monitor_schema" {
  for_each          = var.admin_screen_enabled ? toset(local.monitor_schemas) : toset([])
  account_role_name = snowflake_account_role.r["READER"].name
  privileges        = ["USAGE"]
  on_schema {
    schema_name = "\"${local.db}\".\"${each.key}\""
  }
  depends_on = [snowflake_schema.layer]
}

resource "snowflake_grant_privileges_to_account_role" "reader_monitor_all" {
  for_each          = var.admin_screen_enabled ? local.monitor_objects : {}
  account_role_name = snowflake_account_role.r["READER"].name
  privileges        = each.value.privs
  on_schema_object {
    all {
      object_type_plural = each.value.type
      in_schema          = "\"${local.db}\".\"${each.value.schema}\""
    }
  }
  depends_on = [snowflake_schema.layer]
}

resource "snowflake_grant_privileges_to_account_role" "reader_monitor_future" {
  for_each          = var.admin_screen_enabled ? local.monitor_objects : {}
  account_role_name = snowflake_account_role.r["READER"].name
  privileges        = each.value.privs
  on_schema_object {
    future {
      object_type_plural = each.value.type
      in_schema          = "\"${local.db}\".\"${each.value.schema}\""
    }
  }
  depends_on = [snowflake_schema.layer]
}

# Spend gauge: MONITOR on this env's resource monitors lets READER see credits used vs quota (SHOW RESOURCE MONITORS).
# It cannot change quotas or warehouses, and it sees no other env's monitors.
# Names are built here (not read from the monitor resources) because var.bi_user is sensitive (it holds a password)
# and for_each can't iterate over values derived from it; only whether it is set is used, via nonsensitive().
locals {
  env_monitors = merge(
    { PIPELINES = "RM_RIDENEST_${local.E}", DEMAND = "RM_RIDENEST_${local.E}_DEMAND" },
    nonsensitive(var.bi_user != null) ? { BI = "RM_RIDENEST_${local.E}_BI" } : {},
  )
}

resource "snowflake_grant_privileges_to_account_role" "reader_monitor_spend" {
  for_each          = var.admin_screen_enabled ? local.env_monitors : {}
  account_role_name = snowflake_account_role.r["READER"].name
  privileges        = ["MONITOR"]
  on_account_object {
    object_type = "RESOURCE MONITOR"
    object_name = each.value
  }
  depends_on = [snowflake_resource_monitor.this, snowflake_resource_monitor.demand, snowflake_resource_monitor.bi]
}
