variable "environment" {
  description = "test or prod: names every resource, so both can live side by side in the organization."
  type        = string
  validation {
    condition     = contains(["test", "prod"], var.environment)
    error_message = "environment is test or prod."
  }
}

variable "account_id" {
  description = "The environment's account (foundation's output accounts.<environment>)."
  type        = string
}

variable "backup_account_id" {
  description = "The backup account (foundation's output accounts.backup)."
  type        = string
}

variable "region" {
  type    = string
  default = "us-east-2"
}

variable "schools" {
  description = "Every school in schools/index.js, with its app's name (tests/aws-terraform.test.ts checks). ses_from: sends sign-in codes from that address through SES once its domain is verified; Cognito's own sender until then."
  type = list(object({
    id       = string
    name     = string
    ses_from = optional(string)
  }))
}

variable "web_origin" {
  description = "The web app's origin: uploads go straight from it to S3, so the buckets allow it."
  type        = string
}

variable "db_max_acu" {
  description = "Aurora Serverless v2's most capacity units (car line time is the peak)."
  type        = number
  default     = 16
}

variable "deletion_protection" {
  description = "Keeps the database and user pools from being deleted (true for prod; test may be torn down)."
  type        = bool
  default     = true
}

variable "dist" {
  description = "Where build.mjs put the bundled Lambdas."
  type        = string
  default     = "../dist"
}

variable "alert_emails" {
  description = "Who is emailed when the API's errors or the database's load go over their alarms."
  type        = list(string)
  default     = []
}
