output "app_name" { value = azurerm_container_app.dash.name }
output "url" { value = "https://${azurerm_container_app.dash.ingress[0].fqdn}" }
output "identity_client_id" { value = azurerm_user_assigned_identity.dash.client_id }
