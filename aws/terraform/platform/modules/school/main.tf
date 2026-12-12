# One school's own pieces: its user pool and sign-in trigger, its file bucket and its live-update API. Nothing here
# is shared with another school.

terraform {
  required_providers {
    aws = { source = "hashicorp/aws" }
  }
}

data "aws_partition" "p" {}

locals {
  name     = "${var.id}-${var.environment}"
  database = replace(var.id, "/[^a-z0-9]/", "_")
}

# --- Sign-in trigger (pre token generation): links a Cognito sign-in to the person's profile ------------------------
data "aws_iam_policy_document" "lambda_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "trigger" {
  name               = "${local.name}-sign-in"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

resource "aws_iam_role_policy_attachment" "trigger_vpc" {
  role       = aws_iam_role.trigger.name
  policy_arn = "arn:${data.aws_partition.p.partition}:iam::aws:policy/service-role/AWSLambdaVPCAccessExecutionRole"
}

resource "aws_iam_role_policy" "trigger_db" {
  role = aws_iam_role.trigger.id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "rds-db:connect", Resource = var.trigger.proxy_user_arn }]
  })
}

resource "aws_cloudwatch_log_group" "trigger" {
  name              = "/aws/lambda/${local.name}-sign-in"
  retention_in_days = 90
}

resource "aws_lambda_function" "trigger" {
  function_name    = "${local.name}-sign-in"
  role             = aws_iam_role.trigger.arn
  runtime          = "nodejs22.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  filename         = var.trigger.zip
  source_code_hash = var.trigger.hash
  memory_size      = 256
  timeout          = 5
  vpc_config {
    subnet_ids         = var.trigger.subnet_ids
    security_group_ids = [var.trigger.security_group]
  }
  environment {
    variables = merge(var.trigger.env, { SCHOOL_ID = var.id, SCHOOL_DATABASE = local.database })
  }
  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.trigger.name
  }
  depends_on = [aws_iam_role_policy_attachment.trigger_vpc]
}

resource "aws_lambda_permission" "cognito" {
  statement_id  = "cognito"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.trigger.function_name
  principal     = "cognito-idp.amazonaws.com"
  source_arn    = aws_cognito_user_pool.people.arn
}

# --- People: passwordless sign-in by an emailed code ---------------------------------------------------------------
resource "aws_cognito_user_pool" "people" {
  name                     = "${local.name}-people"
  user_pool_tier           = "ESSENTIALS"
  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]
  deletion_protection      = var.deletion_protection ? "ACTIVE" : "INACTIVE"

  # Cognito needs the password factor listed; nobody is ever given one.
  sign_in_policy {
    allowed_first_auth_factors = ["PASSWORD", "EMAIL_OTP"]
  }

  admin_create_user_config {
    allow_admin_create_user_only = false
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }

  schema {
    name                = "email"
    attribute_data_type = "String"
    required            = true
    mutable             = true
    string_attribute_constraints {
      min_length = 3
      max_length = 254
    }
  }

  dynamic "email_configuration" {
    for_each = var.ses_from == null ? [] : [var.ses_from]
    content {
      email_sending_account = "DEVELOPER"
      from_email_address    = "${var.name} <${email_configuration.value}>"
      source_arn            = "arn:${data.aws_partition.p.partition}:ses:${var.region}:${var.account_id}:identity/${split("@", email_configuration.value)[1]}"
    }
  }

  lambda_config {
    pre_token_generation = aws_lambda_function.trigger.arn
  }

  lifecycle { prevent_destroy = true }
}

# One public client for the iPhone, Android and web apps. Short access tokens (the API also checks each one against
# the person's one current session, so a signed-out or replaced session stops at once); refresh tokens rotate.
resource "aws_cognito_user_pool_client" "app" {
  name                          = "app"
  user_pool_id                  = aws_cognito_user_pool.people.id
  generate_secret               = false
  explicit_auth_flows           = ["ALLOW_USER_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"]
  prevent_user_existence_errors = "ENABLED"
  enable_token_revocation       = true
  access_token_validity         = 15
  id_token_validity             = 15
  refresh_token_validity        = 30
  token_validity_units {
    access_token  = "minutes"
    id_token      = "minutes"
    refresh_token = "days"
  }
  refresh_token_rotation {
    feature                    = "ENABLED"
    retry_grace_period_seconds = 10
  }
}

# --- Files ---------------------------------------------------------------------------------------------------------
resource "aws_s3_bucket" "files" {
  bucket = "${local.name}-files-${var.account_id}"
  lifecycle { prevent_destroy = true }
}

resource "aws_s3_bucket_public_access_block" "files" {
  bucket                  = aws_s3_bucket.files.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "files" {
  bucket = aws_s3_bucket.files.id
  rule { object_ownership = "BucketOwnerEnforced" }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "files" {
  bucket = aws_s3_bucket.files.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" }
  }
}

resource "aws_s3_bucket_versioning" "files" {
  bucket = aws_s3_bucket.files.id
  versioning_configuration { status = "Enabled" }
}

resource "aws_s3_bucket_lifecycle_configuration" "files" {
  bucket = aws_s3_bucket.files.id
  rule {
    id     = "old-versions"
    status = "Enabled"
    filter {}
    noncurrent_version_expiration { noncurrent_days = 30 }
    abort_incomplete_multipart_upload { days_after_initiation = 1 }
  }
}

resource "aws_s3_bucket_cors_configuration" "files" {
  bucket = aws_s3_bucket.files.id
  cors_rule {
    allowed_methods = ["POST", "GET"]
    allowed_origins = [var.web_origin]
    allowed_headers = ["*"]
    max_age_seconds = 3000
  }
}

resource "aws_s3_bucket_policy" "files" {
  bucket = aws_s3_bucket.files.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "TlsOnly"
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = [aws_s3_bucket.files.arn, "${aws_s3_bucket.files.arn}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }]
  })
  depends_on = [aws_s3_bucket_public_access_block.files]
}

# --- Live updates: the app listens with its sign-in; only the platform's Lambdas publish ----------------------------
resource "aws_appsync_api" "live" {
  name = "${local.name}-live"
  event_config {
    auth_provider {
      auth_type = "AMAZON_COGNITO_USER_POOLS"
      cognito_config {
        user_pool_id = aws_cognito_user_pool.people.id
        aws_region   = var.region
      }
    }
    auth_provider {
      auth_type = "AWS_IAM"
    }
    connection_auth_mode { auth_type = "AMAZON_COGNITO_USER_POOLS" }
    connection_auth_mode { auth_type = "AWS_IAM" }
    default_publish_auth_mode { auth_type = "AWS_IAM" }
    default_subscribe_auth_mode { auth_type = "AMAZON_COGNITO_USER_POOLS" }
  }
}

resource "aws_appsync_channel_namespace" "db" {
  api_id = aws_appsync_api.live.api_id
  name   = "db"
  publish_auth_mode { auth_type = "AWS_IAM" }
  subscribe_auth_mode { auth_type = "AMAZON_COGNITO_USER_POOLS" }
}

# --- What the platform's Lambdas may do with this school's pieces --------------------------------------------------
resource "aws_iam_role_policy" "publisher" {
  for_each = var.publisher_roles
  name     = "school-${var.id}"
  role     = each.value
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat(
      [
        { Effect = "Allow", Action = ["appsync:EventPublish", "appsync:EventConnect"], Resource = "${aws_appsync_api.live.api_arn}/*" },
        { Effect = "Allow", Action = "s3:DeleteObject", Resource = "${aws_s3_bucket.files.arn}/*" },
        # Deleted accounts take their Cognito user with them (the outbox's login.delete); a replaced session is signed out.
        { Effect = "Allow", Action = ["cognito-idp:AdminDeleteUser", "cognito-idp:AdminUserGlobalSignOut"], Resource = aws_cognito_user_pool.people.arn },
      ],
      slice([
        { Effect = "Allow", Action = ["s3:GetObject", "s3:PutObject"], Resource = "${aws_s3_bucket.files.arn}/*" },
        { Effect = "Allow", Action = "s3:ListBucket", Resource = aws_s3_bucket.files.arn },
      ], 0, each.key == "api" ? 2 : 0),
    )
  })
}
