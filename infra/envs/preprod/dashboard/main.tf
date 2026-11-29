# Executive dashboard runtime for RideNest preprod (Container Apps + Entra sign-in). Separate root/state: it only needs
# the env's Key Vault (Azure root) and the BI key (snowflake root), and the app image is shipped by dashboard.yml.
terraform {
  required_version = ">= 1.9"
  required_providers {
    azurerm = { source = "hashicorp/azurerm", version = "~> 4.0" }
    azuread = { source = "hashicorp/azuread", version = "~> 3.0" }
    azapi   = { source = "Azure/azapi", version = "~> 2.0" }
    time    = { source = "hashicorp/time", version = "~> 0.12" }
  }
  backend "azurerm" {
    key = "preprod-dashboard.tfstate" # rest comes from ../../backend.hcl
  }
}

provider "azurerm" {
  features {}
  subscription_id     = var.subscription_id
  storage_use_azuread = true
}

provider "azuread" {}

provider "azapi" {}

variable "subscription_id" { type = string }

variable "dashboard_apps" {
  type        = map(object({ client_id = string, object_id = string }))
  description = "Entra app per env, from infra/bootstrap (GitHub variable DASHBOARD_APPS)."
}

locals {
  env    = "preprod"
  suffix = substr(sha1(var.subscription_id), 0, 6)
}

module "dashboard" {
  source              = "../../../modules/dashboard"
  env                 = local.env
  suffix              = local.suffix
  resource_group_name = "rg-ridenest-ilc"
  tags                = { project = "ridenest", managed_by = "terraform" }
  max_replicas        = 1
  auth_app            = var.dashboard_apps[local.env]
}

output "dashboard" {
  value = module.dashboard
}
