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
