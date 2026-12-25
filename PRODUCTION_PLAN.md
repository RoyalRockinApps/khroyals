# Production readiness plan

## Release priorities

**Hold the family rollout.** Start with the [current release priorities and open items](ROADMAP.md#release-priorities) for both schools.

**Latest local checks** · 90 new cases · 68 passed · **22 failed in strict mode across 12 findings**.
[Run the tests](agent-tests/README.md) · [Results for items 37–48](#additional-local-tests) · [Earlier 161-case run](#local-agent-test-results)

### Priorities from the first 20 items

| Priority | Finding | Potential impact |
|---|---|---|
| 🔴 **Critical** | [Move onboarding records into private storage](#onboarding-records) | Personal information belongs in a restricted school record. |
| 🟠 **High** | [Require review before backend releases](#deployment-controls) | Unreviewed changes could reach both schools. |
| 🟠 **High** | [Drill emergency pushes on real phones](#push-receipts) | Delivery is tracked now, but not yet compared with real phones. |

**Before enabling paid tickets**, buy, cancel and refund a few in Stripe's test mode ([DEVELOPING](DEVELOPING.md), Event tickets).

[Items 1–20 and verification steps](#production-readiness-review) · [Project roadmap](ROADMAP.md#phases)

This is the release checklist for the shared school app. The first 14 numbers match the
[original readiness review](ROADMAP.md#production-readiness-review). New findings start at 15.
Keep using the school's existing dismissal and emergency procedures until the critical checks pass.

## Production readiness review

Finished items leave these tables: 9 (keep active alerts visible, with the audit's A3 and A5) was built Dec 23, 2026, and its R9 baseline is now a permanent check. Items 4, 6, 7 and 16 were built Dec 23, 2026 too, and R4, R6, R7 and R16 are permanent checks now. Items 11 to 15 and 18 to 20 followed on Dec 24, 2026, with R10, R11, R12, R15, R18, R19 and R20, and item 5 the same day (the `phone-storage` suite, and the update tried on an emulator and a simulator). The rest are open. Claim an item by replacing the dash in Owner. Record the build,
school, reviewer, date and result privately. Close an item after its tests and release checks pass.
Use only synthetic accounts and data in this repository.

### Before adding more people or records

| Item | Owner | Status | Finding and work needed | How to close it |
|---|---|---|---|---|
| **1. Protect onboarding records**<a name="onboarding-records"></a> | — | Not started | The setup process relies on records in a public document. | Work with the school to restrict access and review prior exposure. Move onboarding to a private school-specific source. Test setup with synthetic fixtures and reconcile approvals before another import. |
| **2. Review releases**<a name="deployment-controls"></a> | — | In progress | The deploy now checks before it changes anything, can run against a staging project and waits for an approver, once those are set up on GitHub. Until then an unreviewed change can still reach school services. | Require independent review, passing checks and a staging rehearsal. Verify a rejected change leaves each school untouched. Limit deployment permissions to the approved operation. |

### Before using pickup or emergency features

| Item | Owner | Status | Finding and work needed | How to close it |
|---|---|---|---|---|
| **10. Drill emergency delivery**<a name="push-receipts"></a> | — | In progress | Receipts are collected and shown on the roll call since Dec 24, 2026 (R10 is a permanent check). Not yet compared with real phones. | Drill a closed app, notifications off and no signal on both platforms ([DEVELOPING](DEVELOPING.md) §10), with the school's plan for people who don't answer. |

### Wider beta and release

| Item | Owner | Status | Finding and work needed | How to close it |
|---|---|---|---|---|

### Additional findings from local agent tests

| Item | Owner | Status | Finding and work needed | How to close it |
|---|---|---|---|---|

## Additional local tests

**December 19, 2026** · [Source revision](https://github.com/RoyalRockinApps/khroyals/commit/b1abd54343463f6b42fbc5ffbadf5357af8899dc) · [Roadmap items 37–48](ROADMAP.md#additional-unit-and-integration-findings)

Run the five new suites from the repository root after `npm ci` with Node 22. They stay outside Actions.

```sh
node agent-tests/run.cjs --strict arrival-notices directory file-lifecycle role-boundaries shared-device
```

| New suite | Passed | Failed in strict mode | What the tests checked |
|---|---:|---:|---|
| [Shared device](agent-tests/shared-device.spec.cjs) | 12 | 5 | R37, R38 and R48 cover message previews, the car display and the bell across a sign-out or account change. Fixed Dec 23, 2026. |
| [Directory](agent-tests/directory.spec.cjs) | 7 | 5 | R39, R40 and R41 cover profile reads, delayed image requests and expiration. R39 and R40 were fixed Dec 23, 2026, R41 on Dec 24. |
| [File lifecycle](agent-tests/file-lifecycle.spec.cjs) | 20 | 7 | R42, R43 and R44 distinguish rejected writes, lost confirmations and failed cleanup. Fixed Dec 23, 2026. |
| [Arrival notices](agent-tests/arrival-notices.spec.cjs) | 14 | 5 | R45, R46 and R47 cover concurrent inbox changes, clearing history and delayed reminders. Fixed Dec 23, 2026. |
| [Role boundaries](agent-tests/role-boundaries.spec.cjs) | 15 | 0 | App checks passed for approval, staff duty, team chat, volunteer roles, verification prompts, quiet hours and urgent notices. |
| **Total** | **68** | **22** | **90 cases across five suites.** |

The 22 strict failures matched the same 22 recorded outcomes in the default run. A changed result outside the expected or recorded outcome fails either mode. When a fix passes, retire its recorded outcome and keep the test.

With seven existing suites (accounts, chat, delivery, edge, imports, pickup and school-day), **159 of 202 cases passed** and **43 failed in strict mode**. Both runs reproduced the same failures. The combined count includes the 90 cases above. The earlier audit and 161-case review overlap with this selection and are counted separately.

The offline runs used Node 24 and a local Babel adapter because the standard TypeScript and React packages were unavailable. They ran app logic with synthetic accounts, mock storage, simulated hook subscriptions and controlled request timing. They did not run the React renderer or PGlite suites. Verify the fixes on Node 22 and repeat affected flows with test accounts on both school builds. These results do not establish live data exposure, valid car access after sign-out or actual file loss.

## Local agent test results

**December 19, 2026** · [Application revision](https://github.com/RoyalRockinApps/khroyals/commit/e79145ec398532d5a01e446dfc4eaa5ead526b6a) · Node 22 · [Agent instructions](agent-tests/README.md)

The earlier local run included **161 cases**. **130 passed**, **31 reproduced known behavior** and **none were skipped**.
Running `node agent-tests/run.cjs --strict` produced the same 31 as failing assertions. The default run marks exact reproductions as TODO and fails on any unexpected difference.
Multiple scenarios and both schools can contribute to one numbered finding. These checks stay outside GitHub Actions.

| Failing cases | Findings reproduced | Evidence |
|---|---|---|
| 7 | 3, 4, 9, 12, 17 | [Accounts](agent-tests/accounts.spec.cjs) and [screens](agent-tests/screens.spec.cjs) cover identity changes, cached data, approval, emergency visibility and device cancellation. Item 4 was fixed Dec 23, 2026. |
| 4 | 7, 8 | [Pickup](agent-tests/pickup.spec.cjs) covers reconnects; cold and partial directories and sibling links are in [directory](agent-tests/directory.spec.cjs) now. Fixed Dec 23, 2026. |
| 11 | 6, 15, 16 | [Imports](agent-tests/imports.spec.cjs) cover roles, fees and grades. [Database tests](agent-tests/database.spec.cjs) follow the same-name case from CSV through the API into both school databases. Items 6 and 16 were fixed Dec 23, 2026. |
| 6 | 10, 11 | [Delivery](agent-tests/delivery.spec.cjs), [push worker](agent-tests/edge.spec.cjs) and [database tests](agent-tests/database.spec.cjs) cover receipt tracking, interrupted claims, temporary failures and failed completion writes. |
| 3 | 18, 19, 20 | [Edge handlers](agent-tests/edge.spec.cjs) cover simulated payment failures, school return routes and calendar formatting. |

Both schools passed local checks for private contact visibility, separate pickup lists, alert recipients, anonymous report privacy and verified authenticator resets.
All seven Edge Function entry points ran with simulated services. Use the release checks above for items 1, 2, 5, 13 and 14.
The tests used synthetic users and isolated databases. Native devices, real payment and notification providers, hosted Storage ownership and live permissions still need separate verification.
