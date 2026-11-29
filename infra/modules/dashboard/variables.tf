variable "env" { type = string }
variable "suffix" { type = string }
variable "resource_group_name" { type = string }
variable "tags" { type = map(string) }

variable "location" {
  type        = string
  default     = "germanywestcentral"
  description = "Container Apps isn't offered in israelcentral; Frankfurt is also where the Snowflake account (AWS eu-central-2) runs."
}

variable "max_replicas" {
  type    = number
  default = 1
}

variable "snowflake_account" {
  type    = string
  default = "QKVPWRB-GB28666"
}

variable "auth_app" {
  type        = object({ client_id = string, object_id = string })
  description = "The env's Entra app registration (from infra/bootstrap, via the DASHBOARD_APPS GitHub variable)."
}

variable "placeholder_image" {
  type        = string
  default     = "mcr.microsoft.com/k8se/quickstart:latest"
  description = "Only used when the app is first created; dashboard.yml deploys the real image (Terraform ignores it after that)."
}
