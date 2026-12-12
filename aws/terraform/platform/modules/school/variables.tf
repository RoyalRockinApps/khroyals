variable "environment" { type = string }
variable "id" {
  description = "The school's folder in schools/ (khroyals, wca): its API path and its resources' prefix."
  type        = string
}
variable "name" {
  description = "The app's name, shown by authenticator apps and as the sign-in email's sender name."
  type        = string
}
variable "ses_from" {
  type    = string
  default = null
}
variable "region" { type = string }
variable "account_id" { type = string }
variable "web_origin" { type = string }
variable "deletion_protection" { type = bool }
variable "publisher_roles" {
  description = "The platform Lambdas' roles that may publish live updates, use the bucket and delete the school's users."
  type        = object({ api = string, scheduler = string })
}
variable "trigger" {
  description = "The sign-in trigger's bundle and how it reaches the database."
  type = object({
    zip            = string
    hash           = string
    subnet_ids     = list(string)
    security_group = string
    env            = map(string)
    proxy_user_arn = string
  })
}
