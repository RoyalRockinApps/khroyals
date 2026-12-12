output "config" {
  description = "The school as the platform's Lambdas read it (aws/lambda/config.ts → School)."
  value = {
    id         = var.id
    name       = var.name
    database   = local.database
    userPoolId = aws_cognito_user_pool.people.id
    clientIds  = [aws_cognito_user_pool_client.app.id]
    bucket     = aws_s3_bucket.files.bucket
    eventsHost = aws_appsync_api.live.dns["HTTP"]
    origins    = [var.web_origin]
  }
}

output "app" {
  value = {
    userPoolId     = aws_cognito_user_pool.people.id
    appClientId    = aws_cognito_user_pool_client.app.id
    bucket         = aws_s3_bucket.files.bucket
    eventsHttp     = aws_appsync_api.live.dns["HTTP"]
    eventsRealtime = aws_appsync_api.live.dns["REALTIME"]
  }
}

output "bucket_arn" {
  value = aws_s3_bucket.files.arn
}
