# Local tests for coding agents

Run these from the repository root with Node 22 and the dependencies from `npm ci`.
The suite uses synthetic school records. It needs no accounts, tokens, devices or running servers.

```sh
node agent-tests/run.cjs
node agent-tests/run.cjs --strict
node agent-tests/run.cjs screens pickup
node agent-tests/run.cjs --strict database
node agent-tests/run.cjs --strict arrival-notices directory file-lifecycle role-boundaries shared-device
node agent-tests/run.cjs --help
```

**Read the TODO count before judging readiness.** The default run executes every selected case.
An exact match to a recorded defect is labeled `Reproduced` and counted as TODO.
The spec reporter can put a check mark beside these cases. A new failure, exception or
unexpected result fails the run. Strict mode compares every case to the desired behavior
and exits nonzero for any remaining defect. Nothing is skipped to get a clean exit.

The `R` numbers match the [roadmap](../ROADMAP.md#production-readiness-review). The [test results](../PRODUCTION_PLAN.md#additional-local-tests) map the latest suites to items 37–48.
Letters distinguish scenarios. A scenario can run once for each school. A case that now passes
reports that its baseline should be retired.

## Choose a suite

| Suite | What runs |
|---|---|
| [arrival-notices](arrival-notices.spec.cjs) | Location consent, reminder timing, leaving the zone, opt-out, concurrent inbox updates and cleanup |
| [directory](directory.spec.cjs) | Profile changes, paging, account ownership, a parent's children on a cold or partial directory, image cache invalidation and renewal |
| [file-lifecycle](file-lifecycle.spec.cjs) | Absence notes, assignments and gallery uploads, refused and unanswered saves, withdrawals and files left behind |
| [role-boundaries](role-boundaries.spec.cjs) | Pending accounts, staff duties, volunteering, team chat, authenticator prompts and quiet hours |
| [alert-reach](alert-reach.spec.cjs) | What the sender of a critical alert is told: the count of phones, one that couldn't be checked, and a send that failed, on a phone and in a browser |
| [push-registration](push-registration.spec.cjs) | Whether the phone is really registered for pushes, the ring for an alert and the Emergency alerts card: slow, failed and repeated registrations, notifications turned off, the next account |
| [shared-phone](shared-phone.spec.cjs) | The app's account modules together on one phone: every way an account leaves, the next family, restarts, a lost connection and late answers |
| [phone-storage](phone-storage.spec.cjs) | What a phone keeps about people: the encrypted store with the real Supabase client, updating from an app that kept it in the clear, a phone nobody has unlocked, copied files, and what goes after a week offline |
| [shared-device](shared-device.spec.cjs) | Conversation previews, notification counts and Android Auto pass changes during account switches |
| [accounts](accounts.spec.cjs) | Home cache ownership, auth events, writes in flight, sign-out, MFA prompts, retries |
| [screens](screens.spec.cjs) | React approval gate, device choice, active alerts, responses and all-clear |
| [pickup](pickup.spec.cjs) | Family links, arrival estimates, board ordering, reconnect and cleanup |
| [database](database.spec.cjs) | Shared and school-specific migrations, family access, dismissal, schedules, alert recipients, safety reports, MFA reset and queued mail |
| [imports](imports.spec.cjs) | Role conflicts, fee amounts, spreadsheet normalization, schedules and daily readings |
| [delivery](delivery.spec.cjs) | Push batching, failure recovery, email worker, inbox history and destinations |
| [edge](edge.spec.cjs) | Student login and records, newsletters, calendar feeds, ticket checkout and redirects, push worker, file clean-up |
| [chat](chat.spec.cjs) | File paths, partial upload cleanup, failed sends and signed URL mapping |
| [school-day](school-day.spec.cjs) | Central time, dates, lunch visits, sibling forms, assignment archives, hall passes and study progress |

For a race condition, use `deferred()` to pause one operation and finish the other first.
Check intermediate updates as well as the final screen state. For uploads, test a rejected write
and a lost reply after a successful write separately. Keep both the record and file state in the fixture.

## Add a check

1. Put a `*.spec.cjs` file here or add a case to a related suite. The runner discovers files in this directory. Keep new cases outside `tests/*.test.ts`, the npm scripts and workflows.
2. Use `node:test` and `node:assert/strict`. Import the actual implementation with `require` for pure TypeScript. For native screens or Deno handlers, use [fixture](support/fixture.cjs) to supply only the dependencies needed. Assert a successful path as well as the failure condition.
3. Use [schoolDatabase](support/database.cjs) for database behavior. Each school gets an empty in-memory PGlite instance, Supabase stubs, migrations and synthetic users. Each case runs inside a rolled-back transaction. Use `ctx.as` to exercise authenticated roles, `ctx.denied` for expected SQL refusals and `ctx.reset` for fixture inspection.
4. Start with an ordinary failing assertion. Investigate it. For a verified, unresolved defect, add the evidence and expected outcome to the production plan. Use [regression](support/check.cjs) only for a precise, repeatable result. Never accept a broad class of errors or change a baseline just to silence a failure.
5. After a fix, replace the baseline with an ordinary permanent assertion. Run the affected suites, the full local suite and the repository's regular checks. Update the production plan with the result.

## Boundaries

The runner refuses to start in GitHub Actions. It passes a small environment allowlist to
child processes, sets UTC, and blocks common network entry points. These safeguards are
not a sandbox for untrusted code. Never supply live data or provider credentials.
Only the local runner starts these tests. Existing app checks keep their own commands.

The React renderer uses simulated native controls. PGlite exercises real SQL with stand-ins
for Supabase-managed services. The worker tests use local request objects and simulated
provider responses. Device storage, OS notification delivery, provider reconciliation,
deployed configuration and a complete Deno type check require separate verification.
