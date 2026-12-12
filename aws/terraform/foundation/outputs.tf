output "accounts" {
  description = "The member accounts' ids: put prod's and test's in platform/envs/<env>.tfvars, backup's in both."
  value = {
    prod   = aws_organizations_account.prod.id
    test   = aws_organizations_account.test.id
    backup = aws_organizations_account.backup.id
  }
}

output "breakglass_user" {
  value = aws_iam_user.breakglass.name
}
