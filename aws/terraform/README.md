# The AWS platform in Terraform

Everything the app needs on AWS, as code, in three steps run from the **management account** (NET's). Nothing here is
deployed yet. Region: **us-east-2 (Ohio)**. See [../README.md](../README.md) for how the backend itself works.

```
bootstrap/   once:            the S3 bucket that holds every other step's state (its own state stays local)
foundation/  once:            the Organization, the prod / test / backup accounts, root access locked down,
                              root and break-glass sign-in alerts, the organization's audit trail, the budget,
                              IAM Identity Center admins, and the break-glass user
platform/    per environment: the app's backend in that account (test first, then prod), plus daily backups copied
                              into a locked vault in the backup account
  modules/school/             one school's user pool, sign-in trigger, file bucket and live-update API
  envs/                       test.tfvars, prod.tfvars (no secrets) and their state keys
  tests/plan.tftest.hcl       `terraform test`: plans and mock-applies with no AWS account
build.mjs                     bundles the Lambdas (aws/lambda) into dist/, which platform/ zips
```

What lives where:

| Account | Holds | Who signs in |
|---|---|---|
| Management (NET) | The Organization, Terraform state, the audit trail, budget, alerts, Identity Center, break-glass | Identity Center admins; break-glass and root only in an emergency |
| school-apps-prod | Everything families use | Identity Center admins; no root password exists |
| school-apps-test | The same, for trying changes first | Identity Center admins |
| school-apps-backup | Locked copies of prod's and test's backups (90 days; can't be deleted early) | Identity Center admins |

## First time

You need the Terraform CLI (1.11 or later), Node 22, and the management account's root sign-in for the first steps.

1. **Create the management account** with the group address (e.g. `aws-root@net-incorporated.com`), and set up its
   root user as in [Break-glass](#break-glass) below before anything else.
2. **Bootstrap** (signed in with temporary admin credentials):
   ```sh
   cd bootstrap
   terraform init
   terraform apply -var state_bucket=net-school-apps-tfstate
   ```
   Keep `bootstrap/terraform.tfstate` in the shared password manager vault; it isn't in git.
3. **Foundation:** copy `foundation.tfvars.example` to `foundation.tfvars` (kept out of git) and fill in the account
   emails and alert addresses, then:
   ```sh
   cd foundation
   terraform init -backend-config="bucket=net-school-apps-tfstate"
   terraform apply -var-file=foundation.tfvars
   ```
   Confirm the alert emails' SNS subscriptions. Then turn on **IAM Identity Center** in the console (us-east-2), set
   `identity_center = true` and your `admins` in `foundation.tfvars`, and apply again. From then on, sign in through
   Identity Center (`aws sso login`), never as root.
4. **Platform, test first:** put the account ids from foundation's `accounts` output into `platform/envs/test.tfvars`,
   then:
   ```sh
   npm install && npm run build      # bundles the Lambdas into dist/
   cd platform
   terraform init -backend-config=envs/test.s3.tfbackend -backend-config="bucket=net-school-apps-tfstate"
   terraform apply -var-file=envs/test.tfvars
   aws lambda invoke --function-name "$(terraform output -raw migrate_function)" /dev/stdout
   ```
   The last command creates and migrates each school's database. Run it after every apply that changes migrations.
   Then the same for prod with `envs/prod.*`; use `terraform init -reconfigure` when switching environments.

To check changes without an account: `npm run validate` here (bundles, `terraform validate`, `terraform test`).
`npm test` at the repo root also checks that each environment lists every school (`tests/aws-terraform.test.ts`).

## Break-glass

AWS has no recovery codes. What gets you back in is extra MFA keys, a sealed copy, and the account's email and phone.

**Set up once (management account):**
1. **Root email:** a group address on the company's domain that reaches both owners, never one person's mailbox.
   Whoever controls that mailbox (and the domain's email) can reset the root password, so keep auto-renew, a
   registrar lock and MFA on the domain and its email admin.
2. **Root password:** 30+ random characters, in the shared password manager, plus a paper copy in a sealed envelope.
3. **Root MFA:** register 3–4 hardware security keys (root allows up to 8): one each for the owners, one sealed in a
   fireproof safe or safe-deposit box. Optionally an authenticator app too, with its QR code printed into the envelope.
4. **Contact phone number** on the account: one both owners can always answer. AWS calls it when an MFA key is lost.
5. **Alternate contacts** (billing, operations, security): the group addresses.
6. **The `breakglass` IAM user** (made by foundation, no access keys): in the console give it a 30+ character password
   and two hardware keys of its own; seal them with the root kit. It's the way in if Identity Center breaks.
7. Member accounts have **no root password at all** (centralized root access); only the management account acts as
   their root, for a few named tasks.

**Every root or break-glass sign-in, and any API call made as root, emails everyone in `alert_emails`.** If you get one
you didn't expect, treat it as a break-in.

**If you're locked out, in order:** another registered key → the sealed key or printed code → AWS's sign-in page:
*Troubleshoot MFA*, which checks the root email and calls the account's phone → AWS Support (identity documents; slow,
no promised time).

**Test it twice a year:** open the kit, sign in as root and as `breakglass` with each sealed key, check the alerts
arrived, reseal.

If AWS were lost altogether, the platform is code (this folder) and the backups are in the backup account.

## Open choices

- **NAT gateway** (now: one, about $33 a month plus data) vs VPC endpoints for Secrets Manager, Lambda, Cognito and
  AppSync. S3 already goes through a free gateway endpoint.
- **RDS Proxy** (now) vs the RDS Data API: cost against connection handling.
- **SES for sign-in emails:** set `ses_from` on a school in the tfvars once its domain is verified in SES (DNS records
  from the school's IT); until then Cognito's own sender, which sends only a few a day.
- Apple and Google sign-in on each user pool, WAF on the API, a custom domain.
