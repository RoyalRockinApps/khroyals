module "school" {
  source   = "./modules/school"
  for_each = { for s in var.schools : s.id => s }

  environment         = var.environment
  id                  = each.value.id
  name                = each.value.name
  ses_from            = each.value.ses_from
  region              = var.region
  account_id          = var.account_id
  web_origin          = var.web_origin
  deletion_protection = var.deletion_protection
  publisher_roles     = { api = aws_iam_role.fn["api"].id, scheduler = aws_iam_role.fn["scheduler"].id }
  trigger = {
    zip            = data.archive_file.bundle["cognito"].output_path
    hash           = data.archive_file.bundle["cognito"].output_base64sha256
    subnet_ids     = local.app_subnets
    security_group = aws_security_group.lambdas.id
    env = {
      DB_PROXY_HOST       = aws_db_proxy.db.endpoint
      DB_USER             = local.db_user
      NODE_EXTRA_CA_CERTS = "/var/runtime/ca-cert.pem"
      NODE_OPTIONS        = "--enable-source-maps"
    }
    proxy_user_arn = local.proxy_user_arn
  }
}
