resource "aws_organizations_organization" "org" {
  feature_set = "ALL"
  aws_service_access_principals = [
    "iam.amazonaws.com",        # centralized root access (no root passwords in member accounts)
    "sso.amazonaws.com",        # IAM Identity Center
    "cloudtrail.amazonaws.com", # the organization trail
    "backup.amazonaws.com",     # copies into the backup account
  ]
  enabled_policy_types = ["SERVICE_CONTROL_POLICY"]
  lifecycle { prevent_destroy = true }
}

resource "aws_organizations_organizational_unit" "workloads" {
  name      = "workloads"
  parent_id = aws_organizations_organization.org.roots[0].id
}

resource "aws_organizations_organizational_unit" "backup" {
  name      = "backup"
  parent_id = aws_organizations_organization.org.roots[0].id
}

# Member accounts. Terraform reaches them through OrganizationAccountAccessRole, which the management account assumes.
resource "aws_organizations_account" "prod" {
  name              = "school-apps-prod"
  email             = var.accounts.prod
  parent_id         = aws_organizations_organizational_unit.workloads.id
  role_name         = "OrganizationAccountAccessRole"
  close_on_deletion = false
  lifecycle {
    prevent_destroy = true
    ignore_changes  = [role_name, email]
  }
}

resource "aws_organizations_account" "test" {
  name              = "school-apps-test"
  email             = var.accounts.test
  parent_id         = aws_organizations_organizational_unit.workloads.id
  role_name         = "OrganizationAccountAccessRole"
  close_on_deletion = false
  lifecycle {
    prevent_destroy = true
    ignore_changes  = [role_name, email]
  }
}

# Backups are copied here, into vaults locked against deletion, so a mistake or a break-in in prod can't erase them.
resource "aws_organizations_account" "backup" {
  name              = "school-apps-backup"
  email             = var.accounts.backup
  parent_id         = aws_organizations_organizational_unit.backup.id
  role_name         = "OrganizationAccountAccessRole"
  close_on_deletion = false
  lifecycle {
    prevent_destroy = true
    ignore_changes  = [role_name, email]
  }
}

# Member accounts have no root password or keys at all: only the management account can act as their root, for a
# few named tasks (centralized root access).
resource "aws_iam_organizations_features" "root" {
  enabled_features = ["RootCredentialsManagement", "RootSessions"]
  depends_on       = [aws_organizations_organization.org]
}

# Lets AWS Backup copy prod's backups into the backup account.
resource "aws_backup_global_settings" "org" {
  global_settings = { isCrossAccountBackupEnabled = "true" }
  depends_on      = [aws_organizations_organization.org]
}

# Guard rails on the workload and backup accounts: they can't leave the organization or turn off its audit trail,
# and the backup account's vaults can't be deleted or their recovery points removed.
resource "aws_organizations_policy" "guard_rails" {
  name        = "guard-rails"
  description = "No leaving the organization or stopping its trail."
  content = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Sid = "StayInOrg", Effect = "Deny", Action = ["organizations:LeaveOrganization"], Resource = "*" },
      {
        Sid      = "KeepTrail"
        Effect   = "Deny"
        Action   = ["cloudtrail:StopLogging", "cloudtrail:DeleteTrail", "cloudtrail:UpdateTrail", "cloudtrail:PutEventSelectors"]
        Resource = "*"
      },
    ]
  })
}

resource "aws_organizations_policy" "keep_backups" {
  name        = "keep-backups"
  description = "Backups in the backup account can't be deleted early."
  content = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid    = "KeepBackups"
      Effect = "Deny"
      Action = [
        "backup:DeleteBackupVault", "backup:DeleteRecoveryPoint", "backup:UpdateRecoveryPointLifecycle",
        "backup:DeleteBackupVaultAccessPolicy", "backup:DeleteBackupVaultLockConfiguration",
      ]
      Resource = "*"
    }]
  })
}

resource "aws_organizations_policy_attachment" "guard_workloads" {
  policy_id = aws_organizations_policy.guard_rails.id
  target_id = aws_organizations_organizational_unit.workloads.id
}

resource "aws_organizations_policy_attachment" "guard_backup" {
  policy_id = aws_organizations_policy.guard_rails.id
  target_id = aws_organizations_organizational_unit.backup.id
}

resource "aws_organizations_policy_attachment" "keep_backups" {
  policy_id = aws_organizations_policy.keep_backups.id
  target_id = aws_organizations_organizational_unit.backup.id
}
