# Daily backups of the database and every school's files: kept 35 days here, and copied into a locked vault in the
# backup account for 90 days, so they survive a mistake or a break-in in this account. Aurora's own 14 days of
# point-in-time restore come on top.

resource "aws_kms_key" "vault" {
  provider            = aws.backup
  description         = "${local.name}: the backup vault"
  enable_key_rotation = true
}

resource "aws_backup_vault" "offsite" {
  provider    = aws.backup
  name        = "${local.name}-offsite"
  kms_key_arn = aws_kms_key.vault.arn
}

resource "aws_backup_vault_policy" "offsite" {
  provider          = aws.backup
  backup_vault_name = aws_backup_vault.offsite.name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "CopiesFromTheEnvironment"
      Effect    = "Allow"
      Principal = { AWS = "arn:${data.aws_partition.p.partition}:iam::${var.account_id}:root" }
      Action    = "backup:CopyIntoBackupVault"
      Resource  = "*"
    }]
  })
}

# Locked: after three days the lock can't be changed or removed, and no recovery point can be deleted before 7 days.
resource "aws_backup_vault_lock_configuration" "offsite" {
  provider            = aws.backup
  backup_vault_name   = aws_backup_vault.offsite.name
  min_retention_days  = 7
  max_retention_days  = 400
  changeable_for_days = 3
}

resource "aws_backup_vault" "local" {
  name        = local.name
  kms_key_arn = aws_kms_key.data.arn
}

resource "aws_backup_plan" "daily" {
  name = "${local.name}-daily"
  rule {
    rule_name         = "daily"
    target_vault_name = aws_backup_vault.local.name
    schedule          = "cron(0 9 * * ? *)" # 3–4 AM in Huntsville
    start_window      = 60
    completion_window = 360
    lifecycle { delete_after = 35 }
    copy_action {
      destination_vault_arn = aws_backup_vault.offsite.arn
      lifecycle { delete_after = 90 }
    }
  }
}

data "aws_iam_policy_document" "backup_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["backup.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "backup" {
  name               = "${local.name}-backup"
  assume_role_policy = data.aws_iam_policy_document.backup_assume.json
}

resource "aws_iam_role_policy_attachment" "backup" {
  for_each = toset([
    "service-role/AWSBackupServiceRolePolicyForBackup",
    "service-role/AWSBackupServiceRolePolicyForRestores",
    "AWSBackupServiceRolePolicyForS3Backup",
    "AWSBackupServiceRolePolicyForS3Restore",
  ])
  role       = aws_iam_role.backup.name
  policy_arn = "arn:${data.aws_partition.p.partition}:iam::aws:policy/${each.key}"
}

resource "aws_backup_selection" "all" {
  name         = "${local.name}-all"
  plan_id      = aws_backup_plan.daily.id
  iam_role_arn = aws_iam_role.backup.arn
  resources    = concat([aws_rds_cluster.db.arn], [for id, s in module.school : s.bucket_arn])
}
