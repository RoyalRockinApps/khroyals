# Console access for deploying (Platform permission set)

`platform-deployer.json` is the inline policy for the **Platform** permission set in IAM Identity Center: everyday,
MFA-protected sign-in that can build and change everything in `aws/terraform` (bootstrap, foundation, platform) in
every account, on top of `AdministratorAccess`. Its denies, which win over any allow:

| Deny | Why |
| --- | --- |
| Any region but us-east-2 (and us-east-1, where root sign-in alerts and global services live) | Nothing of ours runs elsewhere; a resource there would be unwatched cost or a hiding place |
| Closing accounts, deleting or leaving the Organization, payment methods, billing settings, contact info, regions | Owner decisions, done as root |
| Stopping or changing the `organization` trail; deleting or disabling the root sign-in alert rules or `account-alerts` | The audit trail and break-in alerts stay on (SCPs already do this in member accounts, but SCPs don't apply to the management account) |
| Resetting, deleting or taking the MFA off the `breakglass` user | Only the sealed kit opens it |
| Creating access keys or other long-lived credentials | Sign-in is through Identity Center; keys leak |
| Attaching `AdministratorAccess`, `IAMFullAccess`, `PowerUserAccess`, `AWSOrganizationsFullAccess` to a role, group or user (but `breakglass`) | The Lambdas' roles never need them |
| Reading school data: files in S3 (all buckets but the Terraform state), secret values, connecting to the database, the RDS Data API, reading or changing Cognito users, restoring backups or snapshots | Deploying never reads families' data |

**What it can't stop:** whoever can deploy can also change the Lambdas' code or their roles, or Identity Center
itself, and so get to the data or more access. These denies prevent mistakes and casual access; the alerts and the
organization's trail are what catch misuse. Restoring a backup, closing an account or changing a denied alert is done
with the `breakglass` user or root.

## Set it up (console, management account, us-east-2)

1. **IAM Identity Center → Permission sets → Create permission set → Custom permission set.**
2. Policies: **AWS managed policies** → tick `AdministratorAccess`. **Inline policy** → paste `platform-deployer.json`.
3. Name `Platform`, session duration **4 hours**. Create.
4. **AWS accounts** → tick the management account and `school-apps-prod`, `-test`, `-backup` → **Assign users or
   groups** → yourself → `Platform` → Submit.
5. **Settings → Authentication → MFA**: every sign-in, security keys or authenticator apps only, and "Block sign-in"
   when a user has no MFA device.
6. Sign out, sign in at your Identity Center portal (`https://<your-id>.awsapps.com/start`), choose an account →
   `Platform`. For Terraform: `aws configure sso`, then `aws sso login --profile <name>`.
7. Once this works, stop using root and any other admin user. Remove access keys any of them have.

Changing the policy later: edit the permission set's inline policy, then **Accounts → Update** (re-provision) so every
account gets the new copy.
