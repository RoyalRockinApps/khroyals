# IAM Identity Center: everyday sign-in for the people who run the platform, with MFA, into each account. Turned on
# by hand once (var.identity_center); the people and their access live here.

data "aws_ssoadmin_instances" "sso" {
  count = var.identity_center ? 1 : 0
}

locals {
  sso_arn      = var.identity_center ? tolist(data.aws_ssoadmin_instances.sso[0].arns)[0] : null
  identity_id  = var.identity_center ? tolist(data.aws_ssoadmin_instances.sso[0].identity_store_ids)[0] : null
  all_accounts = { prod = aws_organizations_account.prod.id, test = aws_organizations_account.test.id, backup = aws_organizations_account.backup.id, management = data.aws_caller_identity.me.account_id }
  admins       = var.identity_center ? { for a in var.admins : a.user_name => a } : {}
  admin_access = { for pair in setproduct(keys(local.admins), keys(local.all_accounts)) : "${pair[0]}:${pair[1]}" => { user = pair[0], account = local.all_accounts[pair[1]] } }
}

resource "aws_ssoadmin_permission_set" "admin" {
  count            = var.identity_center ? 1 : 0
  name             = "Administrator"
  instance_arn     = local.sso_arn
  session_duration = "PT4H"
}

resource "aws_ssoadmin_managed_policy_attachment" "admin" {
  count              = var.identity_center ? 1 : 0
  instance_arn       = local.sso_arn
  permission_set_arn = aws_ssoadmin_permission_set.admin[0].arn
  managed_policy_arn = "arn:aws:iam::aws:policy/AdministratorAccess"
}

resource "aws_ssoadmin_permission_set" "read_only" {
  count            = var.identity_center ? 1 : 0
  name             = "ReadOnly"
  instance_arn     = local.sso_arn
  session_duration = "PT8H"
}

resource "aws_ssoadmin_managed_policy_attachment" "read_only" {
  count              = var.identity_center ? 1 : 0
  instance_arn       = local.sso_arn
  permission_set_arn = aws_ssoadmin_permission_set.read_only[0].arn
  managed_policy_arn = "arn:aws:iam::aws:policy/ReadOnlyAccess"
}

resource "aws_identitystore_user" "admin" {
  for_each          = local.admins
  identity_store_id = local.identity_id
  user_name         = each.value.user_name
  display_name      = "${each.value.given_name} ${each.value.family_name}"
  name {
    given_name  = each.value.given_name
    family_name = each.value.family_name
  }
  emails {
    value   = each.value.email
    primary = true
  }
}

resource "aws_ssoadmin_account_assignment" "admin" {
  for_each           = local.admin_access
  instance_arn       = local.sso_arn
  permission_set_arn = aws_ssoadmin_permission_set.admin[0].arn
  principal_id       = aws_identitystore_user.admin[each.value.user].user_id
  principal_type     = "USER"
  target_id          = each.value.account
  target_type        = "AWS_ACCOUNT"
}
