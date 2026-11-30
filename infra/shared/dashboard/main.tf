# ONE Container Apps environment shared by the dashboard apps of dev, preprod and prod (separated by app name,
# identity, sign-in app and Key Vault, like everything else in the single resource group).
# Why shared and why France Central (2026-11-30):
#   - new environments default to "Express" mode, which supports neither built-in auth (Entra sign-in) nor Key Vault
#     references; the classic "WorkloadProfiles" mode supports both;
#   - this subscription may create only ONE classic environment in total, and germanywestcentral only offers Express;
#     francecentral accepts it (Paris, ~10 ms from the Snowflake account in Frankfurt).
# azurerm can't set environmentMode yet, hence azapi. Applied by each env's infra job before its dashboard root
# (idempotent: the first env creates it, the others see no changes).
terraform {
  required_version = ">= 1.9"
  required_providers {
    azurerm = { source = "hashicorp/azurerm", version = "~> 4.0" }
    azapi   = { source = "Azure/azapi", version = "~> 2.0" }
  }
  backend "azurerm" {
    key = "shared-dashboard.tfstate" # rest comes from ../../envs/backend.hcl
  }
}

provider "azurerm" {
  features {}
  subscription_id     = var.subscription_id
  storage_use_azuread = true
}

provider "azapi" {}

variable "subscription_id" { type = string }

variable "location" {
  type    = string
  default = "francecentral"
}

locals {
  name = "cae-ridenest-dashboard"
  tags = { project = "ridenest", managed_by = "terraform", env = "shared", domain = "dashboard" }
}

data "azurerm_resource_group" "rg" {
  name = "rg-ridenest-ilc"
}

# Small workspace for the dashboard apps' console/system logs (all three stages; each log line carries the app name).
resource "azurerm_log_analytics_workspace" "dashboard" {
  name                = "log-ridenest-dashboard"
  resource_group_name = data.azurerm_resource_group.rg.name
  location            = var.location
  sku                 = "PerGB2018"
  retention_in_days   = 30
  daily_quota_gb      = 0.5 # cost guardrail
  tags                = local.tags
}

resource "azapi_resource" "environment" {
  type      = "Microsoft.App/managedEnvironments@2025-10-02-preview"
  name      = local.name
  parent_id = data.azurerm_resource_group.rg.id
  location  = var.location
  tags      = local.tags
  body = {
    properties = {
      environmentMode  = "WorkloadProfiles"
      workloadProfiles = [{ name = "Consumption", workloadProfileType = "Consumption" }] # free monthly grant
      appLogsConfiguration = {
        destination = "log-analytics"
        logAnalyticsConfiguration = {
          customerId = azurerm_log_analytics_workspace.dashboard.workspace_id
          sharedKey  = azurerm_log_analytics_workspace.dashboard.primary_shared_key
        }
      }
    }
  }
  # environmentMode is newer than azapi's embedded schema; the API itself accepts it (verified 2026-11-30).
  schema_validation_enabled = false
  response_export_values    = ["properties.defaultDomain", "properties.environmentMode"]
  # The shared key is write-only in the API: don't flag a diff because the response omits it.
  lifecycle {
    ignore_changes = [body.properties.appLogsConfiguration.logAnalyticsConfiguration.sharedKey]
  }
}

output "environment_id" { value = azapi_resource.environment.id }
output "environment_mode" { value = azapi_resource.environment.output.properties.environmentMode }
