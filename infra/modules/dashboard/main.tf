# Executive dashboard runtime for one environment: Container Apps (Consumption, scale to zero) running the image that
# dashboard.yml builds (FastAPI serving the React build). Sign-in = Container Apps built-in auth with the env's Entra
# app (created in infra/bootstrap). Snowflake: the env's read-only BI user, key from Key Vault.
locals {
  p        = "ridenest"
  E        = upper(var.env)
  tags     = merge(var.tags, { env = var.env, domain = "dashboard" })
  app_name = "ca-${local.p}-dash-${var.env}-${var.suffix}"
}

data "azurerm_resource_group" "rg" {
  name = var.resource_group_name
}

data "azurerm_client_config" "current" {}

data "azurerm_key_vault" "env" {
  name                = "kv-${local.p}-${var.env}-${substr(var.suffix, 0, 4)}"
  resource_group_name = data.azurerm_resource_group.rg.name
}

data "azurerm_key_vault_secret" "auth" {
  name         = "dashboard-auth-client-secret" # written by infra/bootstrap
  key_vault_id = data.azurerm_key_vault.env.id
}

data "azurerm_key_vault_secret" "bi_key" {
  name         = "snowflake-bi-private-key" # written by envs/<env>/snowflake
  key_vault_id = data.azurerm_key_vault.env.id
}

data "azurerm_log_analytics_workspace" "env" {
  name                = "log-${local.p}-${var.env}"
  resource_group_name = data.azurerm_resource_group.rg.name
}

# The app's own identity: reads its two Key Vault secrets, nothing else.
resource "azurerm_user_assigned_identity" "dash" {
  name                = "id-${local.p}-dash-${var.env}"
  resource_group_name = data.azurerm_resource_group.rg.name
  location            = var.location
  tags                = local.tags
}

resource "azurerm_role_assignment" "dash_kv" {
  scope                = data.azurerm_key_vault.env.id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = azurerm_user_assigned_identity.dash.principal_id
}

# Container Apps resolves Key Vault references when it creates a revision; give the fresh role time to apply.
resource "time_sleep" "dash_kv_role" {
  create_duration = "90s"
  triggers        = { role = azurerm_role_assignment.dash_kv.id }
}

resource "azurerm_container_app_environment" "this" {
  name                       = "cae-${local.p}-${var.env}-${var.suffix}"
  resource_group_name        = data.azurerm_resource_group.rg.name
  location                   = var.location
  log_analytics_workspace_id = data.azurerm_log_analytics_workspace.env.id
  tags                       = local.tags
  # Consumption only (no workload profiles): free monthly grant, scale to zero.
}

resource "azurerm_container_app" "dash" {
  name                         = local.app_name
  resource_group_name          = data.azurerm_resource_group.rg.name
  container_app_environment_id = azurerm_container_app_environment.this.id
  revision_mode                = "Single"
  tags                         = local.tags

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.dash.id]
  }

  secret {
    name                = "snowflake-bi-private-key"
    key_vault_secret_id = data.azurerm_key_vault_secret.bi_key.versionless_id
    identity            = azurerm_user_assigned_identity.dash.id
  }

  secret {
    name                = "microsoft-provider-authentication-secret"
    key_vault_secret_id = data.azurerm_key_vault_secret.auth.versionless_id
    identity            = azurerm_user_assigned_identity.dash.id
  }

  ingress {
    external_enabled = true
    target_port      = 80 # the placeholder's port; dashboard.yml switches it to 8000 with the first real image
    transport        = "auto"
    traffic_weight {
      latest_revision = true
      percentage      = 100
    }
  }

  template {
    min_replicas = 0 # scale to zero when nobody is looking: free
    max_replicas = var.max_replicas

    container {
      name   = "dashboard"
      image  = var.placeholder_image
      cpu    = 0.25
      memory = "0.5Gi"

      env {
        name  = "RIDENEST_ENV"
        value = var.env
      }
      env {
        name  = "SNOWFLAKE_ACCOUNT"
        value = var.snowflake_account
      }
      env {
        name  = "SNOWFLAKE_USER"
        value = "SVC_RIDENEST_${local.E}_BI"
      }
      env {
        name  = "SNOWFLAKE_ROLE"
        value = "${local.E}_READER"
      }
      env {
        name  = "SNOWFLAKE_WAREHOUSE"
        value = "WH_${local.E}_BI" # own warehouse + credit monitor: the dashboard can't eat pipeline credits
      }
      env {
        name  = "SNOWFLAKE_DATABASE"
        value = "RIDENEST_${local.E}"
      }
      env {
        name        = "SNOWFLAKE_PRIVATE_KEY"
        secret_name = "snowflake-bi-private-key"
      }
    }
  }

  # CI owns the running image and port (dashboard.yml); Terraform owns everything else.
  lifecycle {
    ignore_changes = [template[0].container[0].image, ingress[0].target_port]
  }

  depends_on = [time_sleep.dash_kv_role]
}

# Sign-in: Entra ID via Container Apps built-in auth. Everything requires a signed-in, assigned user except the
# health probe (used by CI smoke tests; it returns no business data).
resource "azapi_resource" "auth" {
  type      = "Microsoft.App/containerApps/authConfigs@2024-03-01"
  name      = "current"
  parent_id = azurerm_container_app.dash.id
  body = {
    properties = {
      platform = { enabled = true }
      globalValidation = {
        unauthenticatedClientAction = "RedirectToLoginPage"
        redirectToProvider          = "azureactivedirectory"
        excludedPaths               = ["/api/health"]
      }
      identityProviders = {
        azureActiveDirectory = {
          enabled = true
          registration = {
            clientId                = var.auth_app.client_id
            clientSecretSettingName = "microsoft-provider-authentication-secret"
            openIdIssuer            = "https://login.microsoftonline.com/${data.azurerm_client_config.current.tenant_id}/v2.0"
          }
          validation = {
            allowedAudiences = ["api://${var.auth_app.client_id}", var.auth_app.client_id]
          }
        }
      }
      login = { tokenStore = { enabled = false } }
    }
  }
}

# The redirect URI can only be known once the app has a hostname. CI's deploy identity owns this app registration
# (see infra/bootstrap/dashboard.tf), so it may set it.
resource "azuread_application_redirect_uris" "dash" {
  application_id = "/applications/${var.auth_app.object_id}"
  type           = "Web"
  redirect_uris  = ["https://${azurerm_container_app.dash.ingress[0].fqdn}/.auth/login/aad/callback"]
}
