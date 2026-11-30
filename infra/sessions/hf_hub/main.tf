# High-frequency telemetry LOAD SESSION, part 1: the hub. Exists only while a session runs (load-session.yml applies
# it, waits, and always destroys it): Event Hubs throughput units are billed every hour the namespace exists.
#   Event Hubs Standard namespace (Kafka endpoint) + hub `tlv-telemetry`
#   Container App `ca-ridenest-hf-gen-<sfx>`: the 1 Hz generator (stream/generator), producing with a Send-only key
# One hub feeds every env of the session (preprod + prod read the same records through their own consumer groups,
# so their data is identical). Region: France Central, next to the shared Container Apps environment.
terraform {
  required_version = ">= 1.9"
  required_providers {
    azurerm = { source = "hashicorp/azurerm", version = "~> 4.0" }
  }
  backend "azurerm" {
    key = "hf-session-hub.tfstate" # rest comes from ../../envs/backend.hcl
  }
}

provider "azurerm" {
  features {}
  subscription_id     = var.subscription_id
  storage_use_azuread = true
}

variable "subscription_id" { type = string }

variable "vehicles" {
  type        = number
  default     = 5000
  description = "Scooters simulated at 1 Hz (5000 = main tier, ~18M readings/hour; dev smoke tests use 500)."
  validation {
    condition     = var.vehicles >= 100 && var.vehicles <= 5000
    error_message = "vehicles must be 100..5000 (the budget is sized for the 5k tier)."
  }
}

variable "duration_min" {
  type        = number
  default     = 15
  description = "The generator stops producing after this many minutes (then idles until the session destroys it)."
}

variable "throughput_units" {
  type        = number
  default     = 3
  description = "Standard TUs: 1 MB/s or 1000 events/s in, 2 MB/s out each. 5k tier = ~500 records/s, ~1.05 MB/s in (uncompressed: Standard rejects compressed Kafka batches), ~2.1 MB/s out to two consumers."
}

variable "generator_image" {
  type    = string
  default = "ghcr.io/arikhp/ridenest-hf-generator:main"
}

variable "location" {
  type    = string
  default = "francecentral"
}

locals {
  suffix = substr(sha1(var.subscription_id), 0, 6)
  tags   = { project = "ridenest", managed_by = "terraform", env = "shared", domain = "hf-stream", lifetime = "load-session" }
}

data "azurerm_resource_group" "rg" {
  name = "rg-ridenest-ilc"
}

resource "azurerm_eventhub_namespace" "hf" {
  name                          = "evhns-ridenest-hf-${local.suffix}"
  resource_group_name           = data.azurerm_resource_group.rg.name
  location                      = var.location
  sku                           = "Standard" # Kafka endpoint needs Standard or above
  capacity                      = var.throughput_units
  auto_inflate_enabled          = false # cost guardrail: never scale past the TUs above
  local_authentication_enabled  = true  # Kafka clients authenticate with SAS connection strings
  public_network_access_enabled = true
  minimum_tls_version           = "1.2"
  tags                          = local.tags
}

resource "azurerm_eventhub" "telemetry" {
  name              = "tlv-telemetry"
  namespace_id      = azurerm_eventhub_namespace.hf.id
  partition_count   = 8 # key = vehicle_id; 2 connector tasks per env read 4 partitions each
  message_retention = 1 # days; the session is hours, consumers start before the generator
}

# Least privilege: the generator can only send, the connectors can only listen.
resource "azurerm_eventhub_namespace_authorization_rule" "send" {
  name                = "generator-send"
  namespace_name      = azurerm_eventhub_namespace.hf.name
  resource_group_name = data.azurerm_resource_group.rg.name
  send                = true
  listen              = false
  manage              = false
}

resource "azurerm_eventhub_namespace_authorization_rule" "listen" {
  name                = "connectors-listen"
  namespace_name      = azurerm_eventhub_namespace.hf.name
  resource_group_name = data.azurerm_resource_group.rg.name
  send                = false
  listen              = true
  manage              = false
}

resource "azurerm_container_app" "generator" {
  name                         = "ca-ridenest-hf-gen-${local.suffix}"
  resource_group_name          = data.azurerm_resource_group.rg.name
  container_app_environment_id = "${data.azurerm_resource_group.rg.id}/providers/Microsoft.App/managedEnvironments/cae-ridenest-dashboard"
  revision_mode                = "Single"
  workload_profile_name        = "Consumption"
  tags                         = local.tags

  secret {
    name  = "eventhub-send"
    value = azurerm_eventhub_namespace_authorization_rule.send.primary_connection_string
  }

  template {
    min_replicas = 1
    max_replicas = 1 # one producer keeps the stream deterministic and ordered per vehicle
    container {
      name   = "generator"
      image  = var.generator_image
      cpu    = 1.0
      memory = "2Gi"
      env {
        name        = "EVENTHUB_CONNECTION"
        secret_name = "eventhub-send"
      }
      env {
        name  = "KAFKA_TOPIC"
        value = azurerm_eventhub.telemetry.name
      }
      env {
        name  = "HF_VEHICLES"
        value = tostring(var.vehicles)
      }
      env {
        name  = "HF_DURATION_MIN"
        value = tostring(var.duration_min)
      }
    }
  }
}

output "namespace" { value = azurerm_eventhub_namespace.hf.name }
output "topic" { value = azurerm_eventhub.telemetry.name }
output "generator_app" { value = azurerm_container_app.generator.name }
