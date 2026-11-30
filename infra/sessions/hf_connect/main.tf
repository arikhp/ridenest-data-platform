# High-frequency telemetry LOAD SESSION, part 2: one Kafka Connect container per environment (state key
# hf-session-connect-<env>.tfstate, passed by load-session.yml). Reads the session hub with the Listen-only key and
# streams into RIDENEST_<ENV>.BRONZE.RAW_HF_TELEMETRY as SVC_RIDENEST_<ENV>_STREAMER (key from the env's Key Vault).
# Each env's connector has its own name -> its own consumer group -> every env loads every record.
# Applied with the env's own deploy identity (it can read only its own Key Vault); destroyed at the end of the session.
terraform {
  required_version = ">= 1.9"
  required_providers {
    azurerm = { source = "hashicorp/azurerm", version = "~> 4.0" }
  }
  backend "azurerm" {} # key = hf-session-connect-<env>.tfstate, rest from ../../envs/backend.hcl
}

provider "azurerm" {
  features {}
  subscription_id     = var.subscription_id
  storage_use_azuread = true
}

variable "subscription_id" { type = string }

variable "env" {
  type = string
  validation {
    condition     = contains(["dev", "preprod", "prod"], var.env)
    error_message = "env must be dev, preprod or prod."
  }
}

variable "snowflake_account" {
  type        = string
  description = "<org>-<account> (GitHub secrets SNOWFLAKE_ORGANIZATION_NAME / _ACCOUNT_NAME; never committed)."
}

variable "connect_image" {
  type    = string
  default = "ghcr.io/arikhp/ridenest-hf-connect:main"
}

locals {
  suffix = substr(sha1(var.subscription_id), 0, 6)
  E      = upper(var.env)
  tags   = { project = "ridenest", managed_by = "terraform", env = var.env, domain = "hf-stream", lifetime = "load-session" }
}

data "azurerm_resource_group" "rg" {
  name = "rg-ridenest-ilc"
}

data "azurerm_eventhub_namespace_authorization_rule" "listen" {
  name                = "connectors-listen"
  namespace_name      = "evhns-ridenest-hf-${local.suffix}"
  resource_group_name = data.azurerm_resource_group.rg.name
}

data "azurerm_key_vault" "env" {
  name                = "kv-ridenest-${var.env}-${substr(local.suffix, 0, 4)}"
  resource_group_name = data.azurerm_resource_group.rg.name
}

data "azurerm_key_vault_secret" "streamer_key" {
  name         = "snowflake-streamer-private-key" # written by infra/envs/<env>/snowflake
  key_vault_id = data.azurerm_key_vault.env.id
}

resource "azurerm_container_app" "connect" {
  name                         = "ca-ridenest-hfc-${var.env}-${local.suffix}" # Container App names: max 32 chars
  resource_group_name          = data.azurerm_resource_group.rg.name
  container_app_environment_id = "${data.azurerm_resource_group.rg.id}/providers/Microsoft.App/managedEnvironments/cae-ridenest-dashboard"
  revision_mode                = "Single"
  workload_profile_name        = "Consumption"
  tags                         = local.tags

  secret {
    name  = "eventhub-listen"
    value = data.azurerm_eventhub_namespace_authorization_rule.listen.primary_connection_string
  }
  secret {
    name  = "snowflake-streamer-key"
    value = data.azurerm_key_vault_secret.streamer_key.value
  }

  template {
    min_replicas = 1
    max_replicas = 1 # standalone worker: exactly one
    container {
      name   = "connect"
      image  = var.connect_image
      cpu    = 1.0
      memory = "2Gi"
      env {
        name        = "EVENTHUB_CONNECTION"
        secret_name = "eventhub-listen"
      }
      env {
        name        = "SF_PRIVATE_KEY"
        secret_name = "snowflake-streamer-key"
      }
      env {
        name  = "CONNECTOR_NAME"
        value = "RIDENEST_${local.E}_HF" # consumer group connect-RIDENEST_<ENV>_HF
      }
      env {
        name  = "TASKS"
        value = "2"
      }
      env {
        name  = "KAFKA_TOPIC"
        value = "tlv-telemetry"
      }
      env {
        name  = "SF_URL"
        value = "https://${var.snowflake_account}.snowflakecomputing.com"
      }
      env {
        name  = "SF_USER"
        value = "SVC_RIDENEST_${local.E}_STREAMER"
      }
      env {
        name  = "SF_ROLE"
        value = "${local.E}_STREAMER"
      }
      env {
        name  = "SF_DATABASE"
        value = "RIDENEST_${local.E}"
      }
      env {
        name  = "KAFKA_HEAP_OPTS"
        value = "-Xms512m -Xmx1g"
      }
    }
  }
}

output "connect_app" { value = azurerm_container_app.connect.name }
