# Production readiness plan

## Release priorities

**Hold the family rollout.** Start with the [current release priorities and all 48 items](ROADMAP.md#release-priorities) for both schools.

**Latest local checks** · 90 new cases · 68 passed · **22 failed in strict mode across 12 findings**.
[Run the tests](agent-tests/README.md) · [Results for items 37–48](#additional-local-tests) · [Earlier 161-case run](#local-agent-test-results)

### Priorities from the first 20 items

| Priority | Finding | Potential impact |
|---|---|---|
| 🔴 **Critical** | [Move onboarding records into private storage](#onboarding-records) | Personal information belongs in a restricted school record. |
| 🔴 **Critical** | [Newer alerts can hide an active emergency](#active-alerts) | Staff could miss an ongoing emergency. |
| 🔴 **Critical** | [The car line can show an outdated pickup status after reconnecting](#pickup-status) | Staff could act on an old dismissal list. |
| 🔴 **Critical** | [A shared phone can keep the previous account’s cached data](#shared-phones) | One family could see another family’s information. |
| 🟠 **High** | [A failed profile refresh can lift the approval screen](#offline-approval) | A pending account can see the app shell while offline. |
| 🟠 **High** | [A schedule import can replace another student’s schedule](#schedule-grades) | A spreadsheet grade of `1.0` can select a same-name student in grade 10. |
| 🟠 **High** | [The fee parser accepts ambiguous amounts](#form-fees) | Entering `12,50` can record $1,250.00. |
| 🟠 **High** | [Bulk onboarding can assign the wrong role](#import-roles) | People could receive incorrect permissions. |
| 🟠 **High** | [Linked children can disappear while the directory loads](#linked-children) | Parents may be unable to check in or report an absence. |
| 🟠 **High** | [Interrupted emails can remain unsent](#email-recovery) | Families could miss pickup or authenticator reset notices. |
| 🟠 **High** | [Require review before backend releases](#deployment-controls) | Unreviewed changes could reach both schools. |
| 🟠 **High** | [Emergency pushes lack delivery receipt monitoring](#push-receipts) | Failed notifications could go unnoticed. |

**Before enabling paid tickets**, fix [checkout persistence](#ticket-checkout) and [school-specific returns](#ticket-returns).

[Items 1–20 and verification steps](#production-readiness-review) · [Project roadmap](ROADMAP.md#phases)

This is the release checklist for the shared school app. The first 14 numbers match the
[original readiness review](ROADMAP.md#production-readiness-review). New findings start at 15.
Keep using the school's existing dismissal and emergency procedures until the critical checks pass.

## Production readiness review

All items remain open. Claim an item by replacing the dash in Owner. Record the build,
school, reviewer, date and result privately. Close an item after its tests and release checks pass.
Use only synthetic accounts and data in this repository.

### Before adding more people or records

| Item | Owner | Status | Finding and work needed | How to close it |
|---|---|---|---|---|
| **1. Protect onboarding records**<a name="onboarding-records"></a> | — | Not started | The setup process relies on records in a public document. | Work with the school to restrict access and review prior exposure. Move onboarding to a private school-specific source. Test setup with synthetic fixtures and reconcile approvals before another import. |
| **2. Review releases**<a name="deployment-controls"></a> | — | Not started | An unreviewed change can reach school services. | Require independent review, passing checks and a staging rehearsal. Verify a rejected change leaves each school untouched. Limit deployment permissions to the approved operation. |
| **3. Clear shared devices**<a name="shared-phones"></a> | — | Not started | The [Home cache](src/homeSnapshot.ts) returned the previous family's Folder after simulated sign-out and account change events. Explicit sign-out cleanup passed. | Centralize cleanup and invalidate late reads. R3a–b must pass. On a shared test phone, repeat expiry, forced sign-out, account replacement and offline restart. Check the directory, Folder, notices, car pass and automatic check-in. |
| **4. Preserve approval while offline**<a name="offline-approval"></a> | — | Not started | In [AccountGate](src/AccountGate.tsx) a failed profile lookup lifted the cover on first launch and after a pending state. The test establishes a UI error only. | Keep unknown and waiting accounts covered. Only allow approved offline use for the same account within a defined time. R4a–b must pass and later approval must still work. |
| **5. Protect device data** | — | Not started | Offline copies include identity and school information. | Minimize cached fields and use protected storage for sensitive values. Verify migration, backup behavior, expiry and cleanup on both native platforms. |
| **6. Import the right roles**<a name="import-roles"></a> | — | Not started | [Roster parsing](src/admin/whitelistText.ts) interpreted a surname as a role, silently accepted an unknown role and kept the first conflicting email entry. | Parse explicit columns, default only blank roles and flag conflicts. Require an accurate preview and no partial import on failure. Recheck R6a–c. |

### Before using pickup or emergency features

| Item | Owner | Status | Finding and work needed | How to close it |
|---|---|---|---|---|
| **7. Show linked children**<a name="linked-children"></a> | — | Not started | [Family](src/api/carline.ts) and [pickup](src/api/pickup.ts) returned empty or incomplete lists while directory entries were loading. | Resolve authorized profiles before showing a final list. Show loading and retry states. Test cold start, siblings on different pages and a new transfer in R7a–c and on a device. |
| **8. Refresh the dismissal line**<a name="pickup-status"></a> | — | Not started | A simulated reconnect triggered a refresh for alerts but none for the [car line](src/api/carline.ts). | Refresh on reconnect and resume. Flag stale results and verify current status before confirming. R8 and two devices must agree after a correction without a new arrival. |
| **9. Keep active alerts visible**<a name="active-alerts"></a> | — | Not started | Five newer closed alerts hid an unanswered emergency in [AlertTakeover](src/alerts/AlertTakeover.tsx). Four closed alerts did not. | Read active alerts independently of history. Recheck R9, overlapping emergencies, reconnect and late all-clear on the takeover, Home and announcement screens. |
| **10. Track emergency delivery**<a name="push-receipts"></a> | — | Not started | The [push worker](supabase/functions/send-push/index.ts) recorded provider acceptance without passing the receipt ID to the database. | Persist ticket IDs, check final receipts, and surface failures separately from staff replies. Extend R10 through receipt processing and rehearse a fallback for missing replies. |
| **11. Recover interrupted mail**<a name="email-recovery"></a> | — | Not started | Both databases left interrupted and temporarily failed messages unclaimed after aging them by two days. The [email worker](supabase/functions/send-email/index.ts) reported success after a failed completion write. | Recover abandoned claims, handle transient failures, check completion and prevent duplicates. Recheck R11a–c and verify a reversed pickup suppresses its reminder. |

### Wider beta and release

| Item | Owner | Status | Finding and work needed | How to close it |
|---|---|---|---|---|
| **12. Cancel computer sign-in safely** | — | Not started | [Cancel](src/comms/DeviceChoice.tsx) invoked the default sign-out scope. R12 checks the requested scope, not the state of a real phone. | Cancel only the new computer sign-in. Confirm on staging that the phone stays connected and receives alerts. Verify linking and takeover separately. |
| **13. Verify deletion with uploads** | — | Not started | The local database stub omits hosted file ownership constraints. | On staging, verify deletion with photos and chat files, interrupted cleanup, retained records and linked students. Include self-service and admin deletion. |
| **14. Check every deployed function** | — | Not started | The existing [type-check command](package.json) lists four of seven Edge Functions. Local handler examples do not check every Deno import or code path. | Discover all entry points, pin dependencies, type-check all seven and verify each on staging. Keep the agent suite local. |

### Additional findings from local agent tests

| Item | Owner | Status | Finding and work needed | How to close it |
|---|---|---|---|---|
| **15. Validate form fees and payment entries**<a name="form-fees"></a> | — | Not started | [Fee parsing](src/schoolForms/payments.ts) strips currency signs, spaces and commas anywhere. `12,50` became 125,000 cents. [Form creation](app/forms/new.tsx) and [payment recording](src/schoolForms/PaymentEditor.tsx) share it. No card charge was tested. | Before accepting fees, validate the entire amount and show the normalized value. Reject ambiguous separators, internal spaces and misplaced currency signs. Keep grouped US amounts and penny limits working. Recheck R15a–c. |
| **16. Prevent schedule replacement for the wrong student**<a name="schedule-grades"></a> | — | Not started | [Schedule import](src/schedule/scheduleFile.ts) turned `1.0` into 10 and `1-2` into 12. Grade 13 passed as blank. In both school databases, `1.0` replaced an existing grade 10 block when two synthetic students shared a name. The [preview](app/attendance/schedules.tsx) shows counts without naming every match. | Hold bulk imports. Validate every supplied grade, distinguish blank and invalid cells, and preview affected students and replacements before writing. Match by stable student ID when available. R16a–d must keep the other student's existing blocks intact. |
| **17. Merge concurrent Home updates** | — | Not started | Simultaneous [Home saves](src/homeSnapshot.ts) for linked children, admin status and the Folder left only the Folder and account ID in memory and after restart. Sequential saves passed. | Serialize writes per account. Discard pending writes on sign-out and verify all completed fields survive a restart in R17. Test alongside item 3. |
| **18. Confirm ticket checkout was saved**<a name="ticket-checkout"></a> | — | Not started | [Checkout](supabase/functions/tickets/index.ts) returned HTTP 200 and a payment URL despite a simulated error saving the provider session and reservation expiry. | Withhold the URL until the order update succeeds. Reconcile or expire an unrecorded session. Verify in R18 and provider test mode that retrying recovers one order and one reservation. |
| **19. Return ticket buyers to their own school**<a name="ticket-returns"></a> | — | Not started | [Ticket returns](supabase/functions/tickets/index.ts) used KH Royals destinations for both app and web with [WCA settings](schools/wca/app.json). The KH Royals control passed. | Use trusted per-school deployment configuration for the web base and native scheme. Verify paid and cancelled returns for both schools and preserve the order reference. Recheck R19. |
| **20. Preserve punctuation in calendar exports** | — | Not started | [Calendar text](supabase/functions/calendar-feed/ics.ts) escaped commas and newlines but left a semicolon unescaped. The existing [calendar test](tests/calendar-feed.test.ts) expects the same literal character. | Escape text consistently and assert the emitted backslash in R20. Round-trip a multiline event with punctuation and non-ASCII text through a calendar reader. |

## Additional local tests

**December 19, 2026** · [Source revision](https://github.com/RoyalRockinApps/khroyals/commit/b1abd54343463f6b42fbc5ffbadf5357af8899dc) · [Roadmap items 37–48](ROADMAP.md#additional-unit-and-integration-findings)

Run the five new suites from the repository root after `npm ci` with Node 22. They stay outside Actions.

```sh
node agent-tests/run.cjs --strict arrival-notices directory file-lifecycle role-boundaries shared-device
```

| New suite | Passed | Failed in strict mode | What the tests checked |
|---|---:|---:|---|
| [Shared device](agent-tests/shared-device.spec.cjs) | 12 | 5 | [R37](ROADMAP.md#message-switch), [R38](ROADMAP.md#car-pass-switch) and [R48](ROADMAP.md#bell-switch) cover message previews, the car display and the bell across a sign-out or account change. |
| [Directory](agent-tests/directory.spec.cjs) | 7 | 5 | [R39](ROADMAP.md#profile-request), [R40](ROADMAP.md#media-signout) and [R41](ROADMAP.md#media-expiry) cover profile reads, delayed image requests and expiration. |
| [File lifecycle](agent-tests/file-lifecycle.spec.cjs) | 20 | 7 | [R42](ROADMAP.md#gallery-cleanup), [R43](ROADMAP.md#file-acknowledgement) and [R44](ROADMAP.md#file-withdrawal) distinguish rejected writes, lost confirmations and failed cleanup. |
| [Arrival notices](agent-tests/arrival-notices.spec.cjs) | 14 | 5 | [R45](ROADMAP.md#inbox-writes), [R46](ROADMAP.md#inbox-clear) and [R47](ROADMAP.md#late-reminder) cover concurrent inbox changes, clearing history and delayed reminders. |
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
| 7 | 3, 4, 9, 12, 17 | [Accounts](agent-tests/accounts.spec.cjs) and [screens](agent-tests/screens.spec.cjs) cover identity changes, cached data, approval, emergency visibility and device cancellation. |
| 4 | 7, 8 | [Pickup](agent-tests/pickup.spec.cjs) covers cold and partial directories, sibling links and reconnects. |
| 11 | 6, 15, 16 | [Imports](agent-tests/imports.spec.cjs) cover roles, fees and grades. [Database tests](agent-tests/database.spec.cjs) follow the same-name case from CSV through the API into both school databases. |
| 6 | 10, 11 | [Delivery](agent-tests/delivery.spec.cjs), [push worker](agent-tests/edge.spec.cjs) and [database tests](agent-tests/database.spec.cjs) cover receipt tracking, interrupted claims, temporary failures and failed completion writes. |
| 3 | 18, 19, 20 | [Edge handlers](agent-tests/edge.spec.cjs) cover simulated payment failures, school return routes and calendar formatting. |

Both schools passed local checks for private contact visibility, separate pickup lists, alert recipients, anonymous report privacy and verified authenticator resets.
All seven Edge Function entry points ran with simulated services. Use the release checks above for items 1, 2, 5, 13 and 14.
The tests used synthetic users and isolated databases. Native devices, real payment and notification providers, hosted Storage ownership and live permissions still need separate verification.
