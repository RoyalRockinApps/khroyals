# Aurora PostgreSQL 17 Serverless v2: a database per school on one cluster. Encrypted with our own KMS key, so its
# backups can be copied into the backup account. Its admin password is made and rotated by RDS (Secrets Manager);
# the API's user has its own secret, which only RDS Proxy reads. Neither password is ever in Terraform's state.

data "aws_caller_identity" "me" {}
data "aws_partition" "p" {}

locals {
  db_user = "school_api"
}

resource "aws_kms_key" "data" {
  description         = "${local.name}: the database, its backups and its secrets"
  enable_key_rotation = true
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "ThisAccount"
        Effect    = "Allow"
        Principal = { AWS = "arn:${data.aws_partition.p.partition}:iam::${var.account_id}:root" }
        Action    = "kms:*"
        Resource  = "*"
      },
      {
        # AWS Backup copies snapshots into the backup account, which must be able to read them.
        Sid       = "BackupAccountCopies"
        Effect    = "Allow"
        Principal = { AWS = "arn:${data.aws_partition.p.partition}:iam::${var.backup_account_id}:root" }
        Action    = ["kms:Decrypt", "kms:DescribeKey", "kms:CreateGrant", "kms:ReEncrypt*", "kms:GenerateDataKey*"]
        Resource  = "*"
      },
    ]
  })
}

resource "aws_kms_alias" "data" {
  name          = "alias/${local.name}-data"
  target_key_id = aws_kms_key.data.key_id
}

resource "aws_db_subnet_group" "data" {
  name       = local.name
  subnet_ids = local.data_subnets
}

resource "aws_rds_cluster_parameter_group" "pg" {
  name   = "${local.name}-pg17"
  family = "aurora-postgresql17"
  # Only TLS connections, from the proxy and the migration Lambda alike.
  parameter {
    name  = "rds.force_ssl"
    value = "1"
  }
  # Slow statements (over a second) go to the logs.
  parameter {
    name  = "log_min_duration_statement"
    value = "1000"
  }
}

resource "aws_rds_cluster" "db" {
  cluster_identifier                  = local.name
  engine                              = "aurora-postgresql"
  engine_mode                         = "provisioned"
  engine_version                      = "17.9"
  master_username                     = "platform_admin"
  manage_master_user_password         = true
  master_user_secret_kms_key_id       = aws_kms_key.data.arn
  iam_database_authentication_enabled = true
  storage_encrypted                   = true
  kms_key_id                          = aws_kms_key.data.arn
  db_subnet_group_name                = aws_db_subnet_group.data.name
  vpc_security_group_ids              = [aws_security_group.db.id]
  db_cluster_parameter_group_name     = aws_rds_cluster_parameter_group.pg.name
  backup_retention_period             = 14
  preferred_backup_window             = "07:00-08:00"
  enabled_cloudwatch_logs_exports     = ["postgresql"]
  deletion_protection                 = var.deletion_protection
  skip_final_snapshot                 = false
  final_snapshot_identifier           = "${local.name}-final"
  copy_tags_to_snapshot               = true
  serverlessv2_scaling_configuration {
    min_capacity = 0.5
    max_capacity = var.db_max_acu
  }
  lifecycle { ignore_changes = [final_snapshot_identifier] }
}

resource "aws_rds_cluster_instance" "writer" {
  identifier                   = "${local.name}-writer"
  cluster_identifier           = aws_rds_cluster.db.id
  instance_class               = "db.serverless"
  engine                       = aws_rds_cluster.db.engine
  engine_version               = aws_rds_cluster.db.engine_version
  db_subnet_group_name         = aws_db_subnet_group.data.name
  performance_insights_enabled = true
  auto_minor_version_upgrade   = true
}

# The API's database user. RDS Proxy signs in to Postgres with this password; the Lambdas sign in to the proxy with
# IAM, so the password never leaves Secrets Manager. It's made by an ephemeral resource and written write-only, so it
# isn't kept in Terraform's state. Bump api_password_version to rotate it (then run the migration Lambda, which sets it).
ephemeral "random_password" "api" {
  length           = 40
  override_special = "-_.~"
}

variable "api_password_version" {
  description = "Raise by one to give the API's database user a new password."
  type        = number
  default     = 1
}

resource "aws_secretsmanager_secret" "api_user" {
  name       = "${local.name}/db/${local.db_user}"
  kms_key_id = aws_kms_key.data.arn
}

resource "aws_secretsmanager_secret_version" "api_user" {
  secret_id                = aws_secretsmanager_secret.api_user.id
  secret_string_wo         = jsonencode({ username = local.db_user, password = ephemeral.random_password.api.result })
  secret_string_wo_version = var.api_password_version
}

data "aws_iam_policy_document" "proxy_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["rds.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "proxy" {
  name               = "${local.name}-proxy"
  assume_role_policy = data.aws_iam_policy_document.proxy_assume.json
}

resource "aws_iam_role_policy" "proxy" {
  role = aws_iam_role.proxy.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["secretsmanager:GetSecretValue"], Resource = aws_secretsmanager_secret.api_user.arn },
      { Effect = "Allow", Action = ["kms:Decrypt"], Resource = aws_kms_key.data.arn },
    ]
  })
}

resource "aws_db_proxy" "db" {
  name                   = local.name
  engine_family          = "POSTGRESQL"
  role_arn               = aws_iam_role.proxy.arn
  vpc_subnet_ids         = local.data_subnets
  vpc_security_group_ids = [aws_security_group.proxy.id]
  require_tls            = true
  idle_client_timeout    = 1800
  auth {
    auth_scheme = "SECRETS"
    iam_auth    = "REQUIRED"
    secret_arn  = aws_secretsmanager_secret.api_user.arn
    username    = local.db_user
  }
}

resource "aws_db_proxy_default_target_group" "db" {
  db_proxy_name = aws_db_proxy.db.name
  connection_pool_config {
    connection_borrow_timeout    = 10
    max_connections_percent      = 90
    max_idle_connections_percent = 50
  }
}

resource "aws_db_proxy_target" "db" {
  db_proxy_name         = aws_db_proxy.db.name
  target_group_name     = aws_db_proxy_default_target_group.db.name
  db_cluster_identifier = aws_rds_cluster.db.cluster_identifier
}

locals {
  # rds-db:connect names the proxy by its resource id (prx-…), the last part of its ARN.
  proxy_resource_id = element(split(":", aws_db_proxy.db.arn), 6)
  proxy_user_arn    = "arn:${data.aws_partition.p.partition}:rds-db:${var.region}:${var.account_id}:dbuser:${local.proxy_resource_id}/${local.db_user}"
}
