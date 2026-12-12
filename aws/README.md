# Moving from Supabase to AWS

The app's backend is moving to AWS's own services (ROADMAP → *Move from Supabase to AWS*). This folder is that work.
Nothing here runs in production yet, and no AWS account exists for it; everything is checked by tests in PGlite, and
the infrastructure code (`terraform/`) validates and plans against mocked providers without touching AWS.

**The idea:** keep the database exactly as it is (every migration, function and RLS policy unchanged) and rebuild the
Supabase services around it on AWS, answering the app in the same shape Supabase does. Then the app changes only in
`src/api/` (sign-in, files, live updates), and the two backends can run side by side while schools move one at a time.

## The shape

```
 App (iPhone, Android, web)                 one API for every school; each school's own everything else
   │  Cognito access token                                        ┌────────────────────────────────────────┐
   ▼                                                              │ per school (kh, wca, …)                │
 API Gateway (HTTP API) ── /<school>/… ──► API Lambda ──────────► │  Aurora database (on a shared cluster) │
   │                                        │  ▲ RDS Proxy, IAM   │  Cognito user pool (email code, Apple, │
   │                                        │  │                  │    Google; step-up MFA in the API)     │
   │                                        └──┼─ after commit ─► │  S3 bucket (files)                     │
   │                                           │                  │  AppSync Events API (live updates)     │
 AppSync Events ◄── pokes ─────────────────────┘                  │  Lambdas: send-push, send-email, …     │
 (app listens)                                                    └────────────────────────────────────────┘
 EventBridge (every minute) ──► scheduler Lambda: each school's due jobs, then its outbox
 Cognito (pre token generation) ──► trigger Lambda: links the sign-in to the person's account
```

| Supabase gave us | On AWS | Here |
|---|---|---|
| Postgres + RLS + functions | Aurora PostgreSQL, a database per school, same migrations | `db/compat.sql` (what the migrations expect from Supabase, on plain Postgres) |
| Auth (email code, Apple, Google, MFA) | Cognito user pool per school; MFA step-up in the API | `api/jwt.ts`, `api/mfa.ts`, `api/totp.ts`, `api/cognito.ts`, `auth.sign_in` / `auth.caller` |
| PostgREST (`rpc()` and `from()`) | API Lambda answering PostgREST's format | `api/handler.ts`, `api/rpc.ts`, `api/rest.ts`, `api/session.ts`, `api/errors.ts` |
| Storage (10 private buckets) | One S3 bucket per school, `<bucket>/<name>`, presigned links | `api/files.ts`, `api/sigv4.ts` |
| Realtime (postgres_changes) | AppSync Events: "this changed" pokes, the app fetches again | `api/realtime.ts`, `realtime.poke` in `db/compat.sql` |
| pg_net calls to Edge Functions | The outbox: sent after the transaction commits | `aws.outbox` / `aws.drain`, `api/effects.ts` |
| pg_cron | EventBridge (every minute) → scheduler Lambda | `db/jobs.ts`, `api/scheduler.ts` |
| The Supabase project itself | Terraform: the accounts, then per environment the network, Aurora, RDS Proxy, the Lambdas, and each school's pieces | `terraform/` |
| Edge Functions (7) | Node Lambdas | not ported yet (below) |

### How a request works

1. The Lambda (`lambda/api.ts`) takes the school from the path (`/kh/rest/v1/rpc/my_groups`) and checks the Cognito
   access token against **that school's** user pool (`api/jwt.ts`): a token from one school never opens another's API.
2. One transaction (`api/handler.ts`): `auth.caller(sub, session)` finds the person's profile id and whether this
   sign-in was verified with an authenticator code; `actAs` sets the role and claims exactly as PostgREST does
   (`request.jwt.claim.sub`, `request.jwt.claims` with `aal`), so all 800+ `auth.uid()` checks and every policy work
   unchanged; then the call itself.
3. Anything the database asked for (a push, an email, a live-update poke, a deleted login or file) was written to
   `aws.outbox` in the same transaction. The API takes it before committing and sends it after (`api/effects.ts`).
   A rolled-back call sends nothing; what fails to send goes back for the scheduler.

### Decisions in the design

- **Migrations stay as they are.** `db/compat.sql` provides `auth.uid()`, `auth.jwt()`, `auth.users`, `storage.objects`,
  `net.http_post` and the `supabase_realtime` publication on plain Postgres. `tests/aws-db.test.ts` runs every migration
  and the seed on it. Shared migrations need no AWS knowledge, and the existing database tests keep testing both.
- **The API answers in PostgREST's format** for the parts the app uses (functions; table reads with `*`, columns,
  embedded tables, `eq/neq/gt/gte/lt/lte/like/ilike/in/is`, `not.`, `or=`, `order`, `limit/offset`, `single()`; the
  calendar's insert and delete). supabase-js can keep making those calls with its URL pointed at the AWS API and the
  Cognito token passed through its `accessToken` option. Anything else is refused with a 400, never guessed at.
- **Files keep their rows.** Each file still has a `storage.objects` row, inserted or read *as the caller*, so the
  migrations' 50 storage policies decide who uploads, reads and removes, as now. Uploads go straight to S3 with a
  signed form that caps the name, type and size (Lambda never carries the bytes).
- **Live updates are pokes.** A change to a published table pokes `/db/<table>` (or `/db/<table>/<column>/<value>`
  for tables the app listens to per board, group or team, and per person for notifications). No row data leaves the
  database that way; the app fetches again through the API, under RLS. That's how `subscribeChanges` already works.
- **Step-up MFA in the API.** Cognito's MFA is all-or-nothing at sign-in; the app needs Supabase's model (admin powers
  only once *this sign-in* is verified). Authenticator factors and verified sign-ins (Cognito's `origin_jti`, the same
  through token refreshes) are in `auth.mfa_factors` / `auth.sessions`; codes are checked in `api/mfa.ts` (no reuse,
  5 wrong codes lock it for 5 minutes).
- **Accounts keep their ids.** People are moved with their profile ids; on their first Cognito sign-in,
  `auth.sign_in` links them by email (as Supabase links same-email accounts). The pre-token-generation trigger does
  this for every kind of sign-in (email code, Apple, Google).
- **No passwords or keys in the API.** It signs in to the database with IAM tokens (`rdsAuthToken`), and signs AWS
  calls with its own role. Plain signed HTTPS (`api/sigv4.ts`, checked against AWS's published examples), so nothing
  needs the AWS SDK; swapping in SDK v3 later is fine.
- **Schools never mix.** Each has its own database, user pool, bucket, live-update API and Lambdas; the shared API only
  routes. One school can be restored, moved or removed alone.

## Status

| Step | State |
|---|---|
| Inventory of everything the app takes from Supabase | Done (below) |
| Database layer for plain Postgres (`db/compat.sql`) | Done; every migration and the seed run on it |
| API core: functions, table reads, errors, caller, outbox | Done, tested end to end against the real schema |
| Files, live updates, step-up MFA, Cognito linking, scheduler | Done, tested |
| Lambda entry points (`lambda/`: API, scheduler, Cognito trigger, migrations) | Written; bundled by `terraform/build.mjs`; not deployed |
| AWS account (Organization, billing alerts) | **Needs Ben** |
| Infrastructure as code (Terraform, `terraform/`) | Written for us-east-2: accounts, platform, backups; `terraform validate` and `terraform test` pass; not deployed |
| Edge Functions → Lambdas (7) | Not started |
| The app's AWS backend in `src/api/` | Not started |
| Moving the data, then a test school, WCA, KH | Not started |

Tests: `tests/aws-db.test.ts` (the database and the API end to end in PGlite) and `tests/aws-api.test.ts` (tokens,
codes, signing, parsing, sending, migrating, and a scan of the app's table queries for anything the API doesn't read),
both in `npm test`.

## Order of operations

1. **Make the app portable while still on Supabase** — the backend behind `src/api/` chosen at build time
   (`EXPO_PUBLIC_BACKEND`), so the same app can talk to either. Sign-in (`src/api/auth.ts`), files
   (`src/api/storage.ts` and the other `storage.from` calls), live updates (`src/api/realtime.ts`), the car pass
   (`src/carline/carPass.ts`) and the four `functions.invoke` calls get AWS versions; `rpc()` and `from()` don't change.
2. **Build AWS for a test school** — the accounts (`terraform/foundation`), the platform (`terraform/platform`), the database (`compat.sql`, migrations,
   `select realtime.sync()`), the seven Lambdas, a test school's pool, bucket and Events API.
3. **Prove it** — the app's web test (`npm run test:web`) and a real phone against the test school; a car line load
   test with 20–30 schools' worth of traffic in one hour.
4. **Move schools one at a time** — WCA first (no users yet), then Kingdom Heights in a short freeze: final data copy,
   files copied to S3, people imported to Cognito (they sign in with an email code as today), the app switched over
   (an over-the-air update or a new build), Supabase kept read-only for a while, then retired.

## What's left

**Needs Ben:** an AWS account (best: an Organization with separate accounts for production and testing), billing
alerts, and who owns it (the platform's account, not a school's: the agreement's subprocessor list names AWS).

**Infrastructure (`terraform/`, see [terraform/README.md](terraform/README.md)):** three steps from the management
account. `bootstrap/` makes the state bucket; `foundation/` the Organization, the prod, test and backup accounts, root
access locked down (no root passwords in member accounts), alerts on any root or break-glass sign-in, the organization's
audit trail, the budget and Identity Center admins; `platform/` (per environment, us-east-2) a VPC (two zones, one NAT
gateway, S3 through a gateway endpoint), Aurora PostgreSQL 17 Serverless v2 (0.5–16 capacity units, encrypted with its
own KMS key, IAM sign-in, TLS only, 14 days of point-in-time restore, deletion protection in prod), RDS Proxy (IAM and
TLS required; it signs in as `school_api` with a secret that is never in Terraform's state), the API, scheduler and
migration Lambdas (Node 22 on ARM, in the VPC, logs kept three months), the HTTP API (`/{proxy+}`, throttled to 1,000
requests a second, bursts of 2,000, access logs without query strings), an EventBridge rule every minute, alarms, and
daily AWS Backup copies (35 days here, 90 in a locked vault in the backup account). Per school (`modules/school`): a
Cognito user pool (Essentials, passwordless email code, the pre-token-generation trigger, one public app client with
15-minute tokens and rotating 30-day refresh tokens; kept if Terraform would delete it), an S3 bucket (private, TLS
only, versions kept 30 days, CORS for the web app; kept) and an AppSync Events API (namespace `db`: subscribe with the
school's sign-in, publish with IAM). `build.mjs` bundles the Lambdas (with node-postgres) into `dist/`, and the SQL into
the migration Lambda.

To try it: `cd aws/terraform && npm install && npm run validate` (needs the terraform CLI; no AWS account needed).

Still to add or decide before the first deploy (also in terraform/README.md → Open choices):
- How Lambdas in the VPC reach AWS's APIs: the NAT gateway now, or VPC endpoints. Price both with the AWS pricing
  calculator.
- RDS Proxy (now) vs the RDS Data API: cost against connection handling.
- SES as the sign-in code sender (`ses_from` per school), Apple and Google as identity providers on each pool, WAF on
  the API, a custom domain.
- The schools' own Lambdas (below), with their secrets in Secrets Manager.
- **How long file links last.** Links are signed with the API Lambda's role, whose credentials last a few hours, so a
  link can stop working before the `expiresIn` it was asked for. The app keeps profile photo links for 20 hours
  (`signAvatars`); on AWS either cache them for less, or serve downloads through CloudFront signed URLs.

**Setting up a school's database** is the migration Lambda's job (`lambda/migrate.ts`, run by CI after each deploy):
it creates the database if it's new, runs `db/compat.sql`, every migration not yet applied and the school's own SQL
(`supabase/schools/<id>/`), tracked in `app.applied_migrations` under the same names as on Supabase (`db/migrate.ts`),
then `select realtime.sync()`; it gives the API's login role (`school_api`) the three API roles, sets its password from
RDS Proxy's secret (the app signs in to the proxy with IAM; the proxy signs in to the database with that password, so
`school_api` must not get `rds_iam`), and sets `functions_url` to `'aws:'`. Aurora may not let `service_role` have
BYPASSRLS (`compat.sql` falls back and says so); service work then runs as the schema owner.

**Edge Functions → Lambdas** (`supabase/functions/`, Deno with supabase-js): send-push, send-email, student-records,
tickets (with Stripe's webhook and the Wallet passes on public routes), student-login (Cognito `AdminCreateUser`, then
the `auth.users` row **with the child's profile id**), import-newsletter, calendar-feed (public, key in the link). Their
supabase-js calls as the service role become the same calls through `callFunction` / `tableRequest` in-process.

**The app (`src/api/`):** Cognito sign-in (email code: `InitiateAuth` with `USER_AUTH` and `EMAIL_OTP`; Apple and
Google through the pool's hosted sign-in), token refresh, sign-out and the deep link; supabase-js created with the AWS
URL (`https://<api>/<school>`) and `accessToken`; uploads with the signed S3 form; signed links from `/storage/v1/sign`;
`subscribeChanges` on AppSync Events using `channelsFor` (`api/realtime.ts`); the MFA screens on `/auth/v1/…` (draw the
QR code from `totp.uri`).

**Not carried over as is:** Supabase's dashboard (CloudWatch instead), its sign-in email templates (Cognito's custom
message trigger), and its built-in rate limits (API Gateway throttling and WAF).

## Inventory: what the app uses from Supabase

- **Functions:** 371, all through `rpc()` in `src/api/client.ts`.
- **Table reads:** about 100 `sb().from(table)` chains over 66 tables; methods `select` (5 with embedded tables),
  `eq`, `neq`, `in`, `is`, `gte`, `lte`, `order`, `limit`, `range`, `or` (once), `single`, `maybeSingle`; writes only
  on `events` (one insert, one delete).
- **Storage:** 25 calls: `upload`, `remove`, `createSignedUrl(s)`; 10 private buckets, 50 storage policies.
- **Realtime:** `subscribeChanges` only; filters `board_id`, `group_id`, `sport_id`; about 35 published tables.
- **Auth:** email code, Apple and Google, linking, MFA (enroll, challenge-and-verify, list, unenroll, assurance level).
- **Edge Functions:** 7; called from the app through `functions.invoke` (4) and from the database through `net.http_post`
  (`send-push`, `send-email`, `student-records`).
- **Scheduled jobs:** 12 (`db/jobs.ts`, checked against the migrations).
- **In SQL:** `auth.uid()` (824 uses), `auth.jwt()` (1), `auth.users` (14), `storage.*`, `net.http_post` (4), `cron.*`.
