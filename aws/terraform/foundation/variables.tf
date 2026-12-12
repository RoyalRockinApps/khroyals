variable "region" {
  description = "Where the platform runs."
  type        = string
  default     = "us-east-2"
}

variable "accounts" {
  description = <<-EOT
    The member accounts and their root email addresses (group addresses on the company's domain, never one person's
    mailbox): prod, test and backup. Changing an email here doesn't change the account's; do that in the console.
  EOT
  type        = object({ prod = string, test = string, backup = string })
}

variable "alert_emails" {
  description = "Who is emailed on any root or break-glass sign-in and when the budget is passed (each confirms the subscription once)."
  type        = list(string)
}

variable "monthly_budget_usd" {
  description = "The month's expected AWS bill in dollars; alerts at 80% spent and 100% forecast."
  type        = number
  default     = 400
}

variable "identity_center" {
  description = <<-EOT
    IAM Identity Center can't be switched on by Terraform: turn it on once in the console (us-east-2), then set this to
    true. Until then no permission sets or people are made.
  EOT
  type        = bool
  default     = false
}

variable "admins" {
  description = "The people with administrator access to every account through Identity Center (each signs in with MFA)."
  type = list(object({
    user_name   = string
    given_name  = string
    family_name = string
    email       = string
  }))
  default = []
}
