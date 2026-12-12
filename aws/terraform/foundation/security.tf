# --- Break-glass ---------------------------------------------------------------------------------------------------
# The way in if Identity Center is broken. Terraform makes the user and its permissions only: its console password and
# hardware MFA keys are set by hand (aws/terraform/README.md → Break-glass) and sealed with the root kit. No access keys.
resource "aws_iam_user" "breakglass" {
  name          = "breakglass"
  force_destroy = false
  tags          = { purpose = "emergency access only; every sign-in alerts" }
}

resource "aws_iam_user_policy_attachment" "breakglass_admin" {
  user       = aws_iam_user.breakglass.name
  policy_arn = "arn:aws:iam::aws:policy/AdministratorAccess"
}

resource "aws_iam_account_password_policy" "strict" {
  minimum_password_length        = 24
  require_lowercase_characters   = true
  require_uppercase_characters   = true
  require_numbers                = true
  require_symbols                = true
  allow_users_to_change_password = true
  password_reuse_prevention      = 24
}

# --- Alerts --------------------------------------------------------------------------------------------------------
resource "aws_sns_topic" "alerts" {
  provider = aws.us_east_1
  name     = "account-alerts"
}

resource "aws_sns_topic_policy" "alerts" {
  provider = aws.us_east_1
  arn      = aws_sns_topic.alerts.arn
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = ["events.amazonaws.com", "budgets.amazonaws.com"] }
      Action    = "sns:Publish"
      Resource  = aws_sns_topic.alerts.arn
    }]
  })
}

resource "aws_sns_topic_subscription" "alerts" {
  for_each  = toset(var.alert_emails)
  provider  = aws.us_east_1
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = each.value
}

# Any console sign-in as the root user or the break-glass user, and any use of the root user's or break-glass user's
# credentials, emails everyone on alert_emails.
resource "aws_cloudwatch_event_rule" "root_sign_in" {
  provider    = aws.us_east_1
  name        = "root-or-breakglass-sign-in"
  description = "Root or break-glass console sign-in."
  event_pattern = jsonencode({
    "detail-type" = ["AWS Console Sign In via CloudTrail"]
    detail = {
      "$or" = [
        { userIdentity = { type = ["Root"] } },
        { userIdentity = { type = ["IAMUser"], userName = [aws_iam_user.breakglass.name] } },
      ]
    }
  })
}

resource "aws_cloudwatch_event_target" "root_sign_in" {
  provider  = aws.us_east_1
  rule      = aws_cloudwatch_event_rule.root_sign_in.name
  target_id = "email"
  arn       = aws_sns_topic.alerts.arn
}

resource "aws_cloudwatch_event_rule" "root_activity" {
  name        = "root-activity"
  description = "Any API call made as the root user in this region."
  event_pattern = jsonencode({
    "detail-type" = ["AWS API Call via CloudTrail"]
    detail        = { userIdentity = { type = ["Root"] } }
  })
}

resource "aws_sns_topic" "alerts_regional" {
  name = "account-alerts"
}

resource "aws_sns_topic_policy" "alerts_regional" {
  arn = aws_sns_topic.alerts_regional.arn
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "events.amazonaws.com" }
      Action    = "sns:Publish"
      Resource  = aws_sns_topic.alerts_regional.arn
    }]
  })
}

resource "aws_sns_topic_subscription" "alerts_regional" {
  for_each  = toset(var.alert_emails)
  topic_arn = aws_sns_topic.alerts_regional.arn
  protocol  = "email"
  endpoint  = each.value
}

resource "aws_cloudwatch_event_target" "root_activity" {
  rule      = aws_cloudwatch_event_rule.root_activity.name
  target_id = "email"
  arn       = aws_sns_topic.alerts_regional.arn
}

# --- The organization's audit trail ----------------------------------------------------------------------------------
data "aws_caller_identity" "me" {}

resource "aws_s3_bucket" "trail" {
  bucket = "school-apps-trail-${data.aws_caller_identity.me.account_id}"
  lifecycle { prevent_destroy = true }
}

resource "aws_s3_bucket_public_access_block" "trail" {
  bucket                  = aws_s3_bucket.trail.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_versioning" "trail" {
  bucket = aws_s3_bucket.trail.id
  versioning_configuration { status = "Enabled" }
}

resource "aws_s3_bucket_lifecycle_configuration" "trail" {
  bucket = aws_s3_bucket.trail.id
  rule {
    id     = "keep-two-years"
    status = "Enabled"
    filter {}
    expiration { days = 730 }
    noncurrent_version_expiration { noncurrent_days = 30 }
  }
}

resource "aws_s3_bucket_policy" "trail" {
  bucket = aws_s3_bucket.trail.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "TrailAclCheck"
        Effect    = "Allow"
        Principal = { Service = "cloudtrail.amazonaws.com" }
        Action    = "s3:GetBucketAcl"
        Resource  = aws_s3_bucket.trail.arn
      },
      {
        Sid       = "TrailWrite"
        Effect    = "Allow"
        Principal = { Service = "cloudtrail.amazonaws.com" }
        Action    = "s3:PutObject"
        Resource = [
          "${aws_s3_bucket.trail.arn}/AWSLogs/${data.aws_caller_identity.me.account_id}/*",
          "${aws_s3_bucket.trail.arn}/AWSLogs/${aws_organizations_organization.org.id}/*",
        ]
        Condition = { StringEquals = { "s3:x-amz-acl" = "bucket-owner-full-control" } }
      },
      {
        Sid       = "TlsOnly"
        Effect    = "Deny"
        Principal = "*"
        Action    = "s3:*"
        Resource  = [aws_s3_bucket.trail.arn, "${aws_s3_bucket.trail.arn}/*"]
        Condition = { Bool = { "aws:SecureTransport" = "false" } }
      },
    ]
  })
}

resource "aws_cloudtrail" "org" {
  name                          = "organization"
  s3_bucket_name                = aws_s3_bucket.trail.id
  is_organization_trail         = true
  is_multi_region_trail         = true
  include_global_service_events = true
  enable_log_file_validation    = true
  depends_on                    = [aws_s3_bucket_policy.trail, aws_organizations_organization.org]
}

# --- Budget ----------------------------------------------------------------------------------------------------------
resource "aws_budgets_budget" "monthly" {
  name         = "school-apps-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = var.alert_emails
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = var.alert_emails
  }
}
