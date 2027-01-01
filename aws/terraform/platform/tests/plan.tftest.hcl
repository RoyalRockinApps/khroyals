# terraform test: plans (and mock-applies) the platform against mocked providers (no AWS account or credentials), to catch broken
# references and settings before a real plan. Run after `node ../build.mjs` (or with stub bundles in ../dist).

mock_provider "aws" {
  mock_data "aws_partition" {
    defaults = { partition = "aws" }
  }
  mock_data "aws_caller_identity" {
    defaults = { account_id = "111111111111" }
  }
  mock_data "aws_availability_zones" {
    defaults = { names = ["us-east-2a", "us-east-2b", "us-east-2c"] }
  }
  mock_data "aws_iam_policy_document" {
    defaults = { json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}" }
  }
  mock_resource "aws_cloudwatch_log_group" {
    defaults = { arn = "arn:aws:logs:us-east-2:111111111111:log-group:mock" }
  }
  mock_resource "aws_sns_topic" {
    defaults = { arn = "arn:aws:sns:us-east-2:111111111111:mock" }
  }
  mock_resource "aws_kms_key" {
    defaults = { arn = "arn:aws:kms:us-east-2:111111111111:key/mock", key_id = "mock" }
  }
  mock_resource "aws_secretsmanager_secret" {
    defaults = { arn = "arn:aws:secretsmanager:us-east-2:111111111111:secret:mock" }
  }
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::111111111111:role/mock" }
  }
  mock_resource "aws_lambda_function" {
    defaults = { arn = "arn:aws:lambda:us-east-2:111111111111:function:mock", invoke_arn = "arn:aws:apigateway:us-east-2:lambda:path/2015-03-31/functions/arn:aws:lambda:us-east-2:111111111111:function:mock/invocations" }
  }
  mock_resource "aws_cognito_user_pool" {
    defaults = { arn = "arn:aws:cognito-idp:us-east-2:111111111111:userpool/us-east-2_mock" }
  }
  mock_resource "aws_s3_bucket" {
    defaults = { arn = "arn:aws:s3:::mock" }
  }
  mock_resource "aws_backup_vault" {
    defaults = { arn = "arn:aws:backup:us-east-2:111111111111:backup-vault:mock" }
  }
  mock_resource "aws_apigatewayv2_api" {
    defaults = { execution_arn = "arn:aws:execute-api:us-east-2:111111111111:mock" }
  }
  mock_resource "aws_cloudwatch_event_rule" {
    defaults = { arn = "arn:aws:events:us-east-2:111111111111:rule/mock" }
  }
  mock_resource "aws_db_proxy_default_target_group" {
    defaults = { name = "default" }
  }
  mock_resource "aws_db_proxy" {
    defaults = { arn = "arn:aws:rds:us-east-2:111111111111:db-proxy:prx-0123456789abcdef0" }
  }
  mock_resource "aws_rds_cluster" {
    defaults = { arn = "arn:aws:rds:us-east-2:111111111111:cluster:mock", master_user_secret = [{ secret_arn = "arn:aws:secretsmanager:us-east-2:111111111111:secret:rds-admin", kms_key_id = "k", secret_status = "active" }] }
  }
  mock_resource "aws_appsync_api" {
    defaults = { api_arn = "arn:aws:appsync:us-east-2:111111111111:apis/mock", dns = { HTTP = "abc.appsync-api.us-east-2.amazonaws.com", REALTIME = "abc.appsync-realtime-api.us-east-2.amazonaws.com" } }
  }
}

mock_provider "aws" {
  alias = "backup"
  mock_resource "aws_kms_key" {
    defaults = { arn = "arn:aws:kms:us-east-2:222222222222:key/mock" }
  }
  mock_resource "aws_backup_vault" {
    defaults = { arn = "arn:aws:backup:us-east-2:222222222222:backup-vault:school-apps-test-offsite" }
  }
}

mock_provider "random" {}

variables {
  environment       = "test"
  account_id        = "111111111111"
  backup_account_id = "222222222222"
  web_origin        = "https://royalrockinapps.github.io"
  schools = [
    { id = "khroyals", name = "KH Royals" },
    { id = "example", name = "Example School", ses_from = "noreply@example.org" },
  ]
}

# Applied against the mocks (nothing real is made), so computed values such as the proxy's ARN are known.
run "plans_every_school_apart" {
  command = apply

  assert {
    condition     = length(module.school) == 2
    error_message = "a module per school"
  }
  assert {
    condition     = aws_rds_cluster.db.storage_encrypted && aws_rds_cluster.db.iam_database_authentication_enabled
    error_message = "the database is encrypted and signs in with IAM"
  }
  assert {
    condition     = aws_db_proxy.db.require_tls
    error_message = "the proxy requires TLS"
  }
  assert {
    condition     = module.school["khroyals"].config.database == "khroyals" && module.school["example"].config.database == "example"
    error_message = "each school has its own database"
  }
  assert {
    condition     = local.proxy_user_arn == "arn:aws:rds-db:us-east-2:111111111111:dbuser:prx-0123456789abcdef0/school_api"
    error_message = "the Lambdas may sign in to the proxy as school_api only"
  }
}

run "prod_cannot_drop_protection" {
  command = plan
  variables {
    environment         = "prod"
    deletion_protection = true
  }
  assert {
    condition     = aws_rds_cluster.db.deletion_protection
    error_message = "prod's database has deletion protection"
  }
}

run "rejects_an_unknown_environment" {
  command = plan
  variables {
    environment = "staging"
  }
  expect_failures = [var.environment]
}
