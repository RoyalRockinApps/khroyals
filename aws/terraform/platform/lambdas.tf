# The platform's Lambdas, from the bundles build.mjs makes (../dist/<name>/index.js): the API, the every-minute
# scheduler and the migration Lambda. Node 22 on ARM, in the VPC, logs kept three months. Each school's sign-in
# trigger is in modules/school.

data "archive_file" "bundle" {
  for_each    = toset(["api", "scheduler", "migrate", "cognito"])
  type        = "zip"
  source_dir  = "${var.dist}/${each.key}"
  output_path = "${path.module}/.terraform/bundles/${each.key}.zip"
}

data "aws_iam_policy_document" "lambda_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "fn" {
  for_each           = toset(["api", "scheduler", "migrate"])
  name               = "${local.name}-${each.key}"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

resource "aws_iam_role_policy_attachment" "fn_vpc" {
  for_each   = aws_iam_role.fn
  role       = each.value.name
  policy_arn = "arn:${data.aws_partition.p.partition}:iam::aws:policy/service-role/AWSLambdaVPCAccessExecutionRole"
}

# The API and scheduler sign in to the proxy as school_api with their roles.
resource "aws_iam_role_policy" "reach_proxy" {
  for_each = { api = aws_iam_role.fn["api"].id, scheduler = aws_iam_role.fn["scheduler"].id }
  role     = each.value
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "rds-db:connect", Resource = local.proxy_user_arn }]
  })
}

# The school's own Lambdas (send-push, send-email, …: not ported yet) are named <school>-<function>.
resource "aws_iam_role_policy" "invoke_school_functions" {
  for_each = { api = aws_iam_role.fn["api"].id, scheduler = aws_iam_role.fn["scheduler"].id }
  role     = each.value
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "lambda:InvokeFunction"
      Resource = [for s in var.schools : "arn:${data.aws_partition.p.partition}:lambda:${var.region}:${var.account_id}:function:${s.id}-*"]
    }]
  })
}

resource "aws_iam_role_policy" "migrate_secrets" {
  role = aws_iam_role.fn["migrate"].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = "secretsmanager:GetSecretValue", Resource = [aws_rds_cluster.db.master_user_secret[0].secret_arn, aws_secretsmanager_secret.api_user.arn] },
      { Effect = "Allow", Action = "kms:Decrypt", Resource = aws_kms_key.data.arn },
    ]
  })
}

resource "aws_cloudwatch_log_group" "fn" {
  for_each          = toset(["api", "scheduler", "migrate"])
  name              = "/aws/lambda/${local.name}-${each.key}"
  retention_in_days = 90
}

locals {
  fn_env = {
    DB_PROXY_HOST       = aws_db_proxy.db.endpoint
    DB_USER             = local.db_user
    NODE_EXTRA_CA_CERTS = "/var/runtime/ca-cert.pem" # Amazon's certificate authorities (RDS), which Node doesn't trust by default
    NODE_OPTIONS        = "--enable-source-maps"
    SCHOOLS             = jsonencode([for id, s in module.school : s.config])
  }
  fn_settings = {
    api       = { memory = 1024, timeout = 29, sg = aws_security_group.lambdas.id, env = {} }
    scheduler = { memory = 512, timeout = 55, sg = aws_security_group.lambdas.id, env = {} }
    migrate = {
      memory = 1024, timeout = 900, sg = aws_security_group.migrate.id
      env = {
        DB_ADMIN_SECRET_ARN = aws_rds_cluster.db.master_user_secret[0].secret_arn
        DB_API_SECRET_ARN   = aws_secretsmanager_secret.api_user.arn
        DB_WRITER_HOST      = aws_rds_cluster.db.endpoint
      }
    }
  }
}

resource "aws_lambda_function" "fn" {
  for_each         = local.fn_settings
  function_name    = "${local.name}-${each.key}"
  role             = aws_iam_role.fn[each.key].arn
  runtime          = "nodejs22.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  filename         = data.archive_file.bundle[each.key].output_path
  source_code_hash = data.archive_file.bundle[each.key].output_base64sha256
  memory_size      = each.value.memory
  timeout          = each.value.timeout
  vpc_config {
    subnet_ids         = local.app_subnets
    security_group_ids = [each.value.sg]
  }
  environment { variables = merge(local.fn_env, each.value.env) }
  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.fn[each.key].name
  }
  depends_on = [aws_iam_role_policy_attachment.fn_vpc]
}
