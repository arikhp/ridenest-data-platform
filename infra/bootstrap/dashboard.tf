# ---------- Executive dashboard sign-in (Entra ID), one app registration per environment ----------
# Lives in bootstrap because creating app registrations needs directory rights that the CI identities don't have.
# Everything else about the dashboard (Container Apps, identity, Key Vault access, auth config) is in
# infra/envs/<env>/dashboard and ships through CI.
#   - "assignment required": only users listed in dashboard_viewer_object_ids (plus you) can sign in.
#   - The client secret goes straight into the env's Key Vault (secret `dashboard-auth-client-secret`).
#   - Each env's CI deploy identity OWNS its app and holds Graph `Application.ReadWrite.OwnedBy`, so CI can set the
#     sign-in redirect URI once the Container App's hostname exists (it can't touch any other app).
# After apply: `terraform output -json dashboard_apps` -> GitHub repo variable DASHBOARD_APPS (client/object ids are
# not secret, but they stay out of this public repo).

variable "dashboard_viewer_object_ids" {
  type        = list(string)
  default     = []
  description = "Extra Entra users allowed to open the dashboard (you are always allowed). Set in local.auto.tfvars."
}

data "azuread_client_config" "current" {}

data "azuread_application_published_app_ids" "well_known" {}

data "azuread_service_principal" "msgraph" {
  client_id = data.azuread_application_published_app_ids.well_known.result["MicrosoftGraph"]
}

locals {
  dashboard_viewers = toset(concat([data.azuread_client_config.current.object_id], var.dashboard_viewer_object_ids))
  dashboard_viewer_assignments = {
    for pair in setproduct(var.environments, local.dashboard_viewers) : "${pair[0]}/${pair[1]}" => { env = pair[0], user = pair[1] }
  }
  graph_owned_by_role_id = data.azuread_service_principal.msgraph.app_role_ids["Application.ReadWrite.OwnedBy"]
}

# The deploy identities as Entra service principals (user-assigned identities have one).
data "azuread_service_principal" "deploy" {
  for_each  = toset(var.environments)
  object_id = azurerm_user_assigned_identity.deploy[each.key].principal_id
}

resource "azuread_application" "dashboard" {
  for_each         = toset(var.environments)
  display_name     = "RideNest Executive Dashboard (${each.key})"
  sign_in_audience = "AzureADMyOrg"
  owners           = [data.azuread_client_config.current.object_id, data.azuread_service_principal.deploy[each.key].object_id]

  web {
    # Container Apps built-in auth signs in with the hybrid flow and needs ID tokens.
    implicit_grant {
      id_token_issuance_enabled = true
    }
  }

  # Redirect URIs are managed by CI (azuread_application_redirect_uris in envs/<env>/dashboard).
  lifecycle {
    ignore_changes = [web[0].redirect_uris]
  }
}

resource "azuread_service_principal" "dashboard" {
  for_each                     = toset(var.environments)
  client_id                    = azuread_application.dashboard[each.key].client_id
  app_role_assignment_required = true
  owners                       = [data.azuread_client_config.current.object_id]
}

resource "azuread_app_role_assignment" "dashboard_viewers" {
  for_each            = local.dashboard_viewer_assignments
  app_role_id         = "00000000-0000-0000-0000-000000000000" # default access
  principal_object_id = each.value.user
  resource_object_id  = azuread_service_principal.dashboard[each.value.env].object_id
}

resource "azuread_application_password" "dashboard" {
  for_each       = toset(var.environments)
  application_id = azuread_application.dashboard[each.key].id
  display_name   = "container-apps-auth"
  end_date       = timeadd("2026-11-29T00:00:00Z", "17520h") # 2 years; re-apply bootstrap to rotate
}

data "azurerm_key_vault" "env" {
  for_each            = toset(var.environments)
  name                = "kv-${local.project}-${each.key}-${substr(local.suffix, 0, 4)}"
  resource_group_name = azurerm_resource_group.main.name
}

resource "azurerm_key_vault_secret" "dashboard_auth" {
  for_each     = toset(var.environments)
  name         = "dashboard-auth-client-secret"
  value        = azuread_application_password.dashboard[each.key].value
  key_vault_id = data.azurerm_key_vault.env[each.key].id
}

# Least privilege for CI: update only the applications it owns (its env's dashboard app).
resource "azuread_app_role_assignment" "deploy_graph_owned_by" {
  for_each            = toset(var.environments)
  app_role_id         = local.graph_owned_by_role_id
  principal_object_id = data.azuread_service_principal.deploy[each.key].object_id
  resource_object_id  = data.azuread_service_principal.msgraph.object_id
}

output "dashboard_apps" {
  description = "Value for the GitHub repo variable DASHBOARD_APPS."
  value = { for e in var.environments : e => {
    client_id = azuread_application.dashboard[e].client_id
    object_id = azuread_application.dashboard[e].object_id
  } }
}

# Container Apps needs its resource provider registered on the subscription (a subscription-level action the
# RG-scoped CI identities can't take). Registered by the owner on 2026-11-30; imported here so a fresh setup does it.
resource "azurerm_resource_provider_registration" "container_apps" {
  name = "Microsoft.App"
}

import {
  to = azurerm_resource_provider_registration.container_apps
  id = "/subscriptions/${var.subscription_id}/providers/Microsoft.App"
}
