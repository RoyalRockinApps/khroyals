# Step 3, once per environment (test, then prod): the platform inside that environment's account. Everything the app
# talks to: the network, the Aurora cluster and its proxy, the Lambdas, the HTTP API, the every-minute scheduler, and
# for each school its own user pool, sign-in trigger, file bucket and live-update API; plus daily backups copied into
# the backup account. A school's database is made by the migration Lambda (run after each apply), not here.
#
#   terraform init -backend-config=envs/test.s3.tfbackend
#   terraform apply -var-file=envs/test.tfvars

terraform {
  required_version = ">= 1.11"
  required_providers {
    aws     = { source = "hashicorp/aws", version = "~> 6.75" }
    archive = { source = "hashicorp/archive", version = "~> 2.7" }
    random  = { source = "hashicorp/random", version = "~> 3.7" }
  }
  backend "s3" {
    region       = "us-east-2"
    encrypt      = true
    use_lockfile = true
  }
}

locals {
  tags = { project = "school-apps", managed-by = "terraform", environment = var.environment }
}

# Terraform runs in the management account and steps into the environment's account.
provider "aws" {
  region              = var.region
  allowed_account_ids = [var.account_id]
  assume_role { role_arn = "arn:aws:iam::${var.account_id}:role/OrganizationAccountAccessRole" }
  default_tags { tags = local.tags }
}

provider "aws" {
  alias               = "backup"
  region              = var.region
  allowed_account_ids = [var.backup_account_id]
  assume_role { role_arn = "arn:aws:iam::${var.backup_account_id}:role/OrganizationAccountAccessRole" }
  default_tags { tags = local.tags }
}
