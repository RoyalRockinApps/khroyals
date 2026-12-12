# Step 2, in the management account (NET's): the AWS Organization, the production / test / backup accounts, root
# access locked down, alerts on any root or break-glass sign-in, the organization's audit trail, the budget and the
# people who may sign in (IAM Identity Center). Run with the break-glass admin or an Identity Center admin session.

terraform {
  required_version = ">= 1.10"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.75" }
  }
  # bucket comes from -backend-config (the bootstrap's state_bucket), so no account's names live in git.
  backend "s3" {
    key          = "foundation/terraform.tfstate"
    region       = "us-east-2"
    encrypt      = true
    use_lockfile = true
  }
}

provider "aws" {
  region = var.region
  default_tags { tags = { project = "school-apps", managed-by = "terraform", part = "foundation" } }
}

# Console sign-ins by the root user are recorded in us-east-1, whichever region the console showed, so the root
# sign-in alert lives there.
provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"
  default_tags { tags = { project = "school-apps", managed-by = "terraform", part = "foundation" } }
}
