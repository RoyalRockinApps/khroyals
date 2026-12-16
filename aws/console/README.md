# Console access: your Owner sign-in and a short-lived role for an AI

Two ways in, and nothing else for everyday work (root and `breakglass` stay sealed):

| Who | What | How long | Files |
| --- | --- | --- | --- |
| You | **Owner** permission set in IAM Identity Center: `AdministratorAccess` minus billing and closing accounts | 4-hour sign-in, MFA every time | `owner.json` |
| An AI agent | **`ai-agent`** IAM role that only an Owner session can switch into, with session names starting `ai-agent-` | Keys last 1 hour; it has no password and no user | `ai-agent-trust.json`, `ai-agent-policy.json` |

`owner.json` is one deny: payment methods, billing and tax settings, closing accounts and deleting the Organization.

`ai-agent-policy.json` adds these denies on top of `AdministratorAccess` (a deny always wins over an allow):

| Deny | Why |
| --- | --- |
| Any region but us-east-2 (and us-east-1, where root sign-in alerts and global services live) | Nothing of ours runs elsewhere |
| Closing accounts, the Organization, payment methods, billing, contact info | Owner decisions |
| Stopping or changing the `organization` trail, the root sign-in alert rules or `account-alerts` | The audit trail and break-in alerts stay on |
| Touching the `breakglass` user | Only the sealed kit opens it |
| Access keys or other long-lived credentials | The AI only ever holds keys that run out within the hour |
| Attaching `AdministratorAccess`, `IAMFullAccess`, `PowerUserAccess`, `AWSOrganizationsFullAccess` | The Lambdas' roles never need them |
| Reading school data: S3 files (except Terraform state), secret values, the database, Cognito users, restoring backups | Deploying never reads families' data |
| Changing or deleting the `ai-agent` role itself | It can't give itself more |
| Switching into any other role (`OrganizationAccountAccessRole` is full admin in every member account) | It stays inside these limits |
| Console passwords, and creating or changing Identity Center users, groups and permission sets | It can't make itself a login |

**What it can't stop:** whoever can deploy can change the Lambdas' code or roles and so reach the data. The denies
prevent mistakes and casual access; the organization's trail is what catches misuse, and every call the AI makes is
logged under the role session `ai-agent-…`.

The trust policy names this account (`119335496592`, NET DEV). The role is per account: another account needs its own
`ai-agent` with that account's number in `ai-agent-trust.json`.

## Set it up (console, us-east-2)

**Owner (you):**

1. IAM Identity Center → **Permission sets → Create permission set → Custom permission set**.
2. AWS managed policies → tick `AdministratorAccess`. Inline policy → paste `owner.json`.
3. Name `Owner`, session duration **4 hours**. Create.
4. **Users → Add user**: yourself, your real email. Finish the email invite and register an MFA device.
5. **AWS accounts** → tick the account → **Assign users or groups** → you → `Owner` → Submit.
6. **Settings → Authentication → MFA**: every sign-in, security keys or authenticator apps only, block sign-in
   without an MFA device.

**The AI's role** (signed in as Owner from your access portal):

1. IAM → **Roles → Create role → Custom trust policy** → paste `ai-agent-trust.json` → Next.
2. Tick `AdministratorAccess` → Next. Name `ai-agent` → Create role.
3. Open `ai-agent` → **Add permissions → Create inline policy → JSON** → paste `ai-agent-policy.json` → name
   `ai-limits` → Create.
4. On the role's Summary → **Edit** maximum session duration → **1 hour** → Save.

**Handing keys to an AI** (each time; they stop working after an hour): open **CloudShell** as Owner and run

```sh
aws sts assume-role --role-arn arn:aws:iam::119335496592:role/ai-agent \
  --role-session-name ai-agent-$(date +%Y%m%d-%H%M) --duration-seconds 3600
```

Give the AI the `AccessKeyId`, `SecretAccessKey` and `SessionToken` (as `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`,
`AWS_SESSION_TOKEN`, with `AWS_REGION=us-east-2`). Never paste them into the repo. To cut it off early: the role →
**Revoke active sessions**.

Changing a policy later: edit `owner.json` here and the Owner permission set's inline policy, then **Accounts →
Update** (re-provision); edit `ai-agent-policy.json` here and the role's inline policy.

## Spending limit ($83 a month; root, management account)

AWS has no hard cap: a budget emails and can act, a few hours late, and running things keep billing. The budget
`cap-83` emails at 50% and 80% spent and at 100% forecast, and at 100% spent attaches `budget-stop-ai.json` (deny
everything) to `ai-agent` through the role `budget-actions`, so the AI stops building. The AI can't change any of the
three (`LeaveTheCapAlone` in `ai-agent-policy.json`). Running services are not stopped: the school app stays up.
