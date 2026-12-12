output "api_url" {
  description = "The app's backend: https://<api>/<school>."
  value       = aws_apigatewayv2_api.http.api_endpoint
}

output "migrate_function" {
  description = "Invoke once after every apply: creates and migrates each school's database."
  value       = aws_lambda_function.fn["migrate"].function_name
}

output "schools" {
  description = "Each school's user pool, app client, bucket and live-update host, for the app's build settings."
  value       = { for id, s in module.school : id => s.app }
}
