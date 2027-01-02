# Roadmap

## Release priorities

**Hold the family rollout.** Move the onboarding records into restricted storage first.
Keep the school’s existing emergency and dismissal procedures in place. Load whitelists and student schedules from a file only with a build that has items 6 and 16 (iPhone build 2026.1224.322 or later, or an Android build from Dec 23, 2026 on), and sell paid tickets only after buying, cancelling and refunding a few in Stripe's test mode (Ticket payments and Wallet passes, below).

**December 24, 2026** · **1 critical** and **2 high** priorities · [The review items and how to close them](#production-readiness-review) (3 of 50 open) · [Roadmap phases](#phases)

**Latest tests (December 25, 2026)** · all 666 standard tests and every demo screen for both schools passed on Ben's Mac · [local agent tests](agent-tests/README.md): all 419 passed, and none reproduces an open item any more.
The [earlier audit](#december-19-audit-evidence) reproduced 11 issues and flagged 4 database risks for verification.

| Priority | Finding | Potential impact |
|---|---|---|
| 🔴 **Critical** | [Onboarding records are public](#onboarding-records) | Personal contact details and role assignments are visible outside the school. |
| 🟠 **High** | [Drill emergency alerts on real phones](#push-receipts) | The school now sees whether each push got through, but nobody has compared that with real phones: closed, notifications off, or out of signal. |
| 🟠 **High** | [Backend changes can deploy without independent review](#deployment-controls) | Unreviewed changes could reach the live school. |

Keep testing with synthetic accounts in an isolated project until the school has reviewed access and onboarding.

## How to use this roadmap

What's still to do on KH Royals, and who owns each item. Build and setup steps
are in [DEVELOPING.md](DEVELOPING.md).

- **Claim an item:** put your name in **Owner** and commit. Leave Owner as `—` if
  nobody has it yet.
- **Status:** `Not started`, `In progress`, `Blocked: <on what>`,
  `Waiting on <who>`, `Needs a decision`, `On hold: <why>` or `Recurring`.
- **Finished:** delete the row in the commit that finishes it; git history keeps
  the record. If it's something people will use, add a line to
  [Already built](#already-built).
- **New item:** add a row in the right phase. Keep Notes to a line and link to
  DEVELOPING.md for the steps.
- Everyone pushes to `main`, so pull first and only change the rows you're
  working on; that keeps merge conflicts rare.

## Phases

The work follows the program timeline: build for the school's RFI, present for
approval, integrate with the school, field a beta, then release. Phase 1 is done:
Kingdom Heights saw the app and wants it, so the work now is Phase 2, which depends
on the school's systems, documents and accounts.

1. **[RFI development](#phase-1--rfi-development)** — the app as presented (done)
2. **[Full integration](#phase-2--full-integration)** — prepare the standalone app for school use
3. **[Beta fielding](#phase-3--beta-fielding)** — a group of families and staff use it
4. **[Full release](#phase-4--full-release)** — the app stores, for every family
5. **[Future features and bug fixes](#phase-5--future-features-and-bug-fixes)** — ongoing

## Westminster

Removed from this project on Jan 1, 2027 (Pat): Apple rejects one codebase sent in as an app per school (App Review guideline
4.2.6, template apps), so Westminster Christian Academy's app goes somewhere else completely. Nothing here builds, tests or
deploys it. Its last version is commit `5733e77` (`schools/wca`, `supabase/schools/wca`, `tsconfig.wca.json`,
`scripts/import_wordpress.py`), where its new home can start from.

| Item | Owner | Status | Notes |
|---|---|---|---|
| Westminster's leftovers outside the code | Pat | Not started | Its Supabase project `nnbhslmvgabygvhugqfm` answered "Resource has been removed" on Jan 1, 2027: find out whether it's paused or deleted, and whether the new app needs it (nobody had an account). Then delete GitHub's `SUPABASE_ACCESS_TOKEN_WCA` secret and `live-wca` environment. |

## Clean start (Kingdom Heights live)

The live project is wiped and rebuilt from scratch, so the real onboarding is tested end to end before families
join (decided Dec 17, 2026). One director is kept through the wipe so the school is never without one: Ben's account
(decided Dec 18, 2026). Ben and Pat are **App Admin** (full access, not Director; decided Dec 23, 2026) for the beta; then the wives join, using only the whitelist. No sample data,
made-up classes or scripted activity go on live for the faculty beta (Dec 18, 2026): it starts from the clean database.
**Step 7 was completed December 18. Do not repeat the wipe.** The earlier setup steps are a record of
that rollout. Reconcile invites and support assignments privately with the office before step 8.
See [production readiness](#production-readiness-review).

| # | Item | Owner | Status | Notes |
|---|---|---|---|---|
| 1 | Resend domain | Pat, Brenton | Done | Verified in Resend Dec 18, 2026 (DKIM and both sending records). NET's Resend account is on Pro (50,000 a month, no daily limit; pay-as-you-go off); `khroyals.com` in us-east-1, receiving off, open and click tracking off. Note for Brenton, unrelated to Resend: the root SPF record starts with a space (`" v=spf1 include:_spf.google.com ~all"`), which mail servers may ignore. |
| 2 | Email through Resend | Pat, an agent | Done | Dec 18, 2026: Resend keys `supabase-auth` and `khroyals-functions` (Sending access); Supabase custom SMTP on (smtp.resend.com:465, sender noreply@khroyals.com), 100 emails an hour, `RESEND_API_KEY` function secret set. A sign-in code reached Gmail's inbox from noreply@khroyals.com. The app's own emails (pickups, declined roles) use the same sender (`supabase/schools/khroyals/…_email_from.sql`). Left, optional: the Supabase sender name reads "Khroyals"; "KH Royals" matches the app. |
| 3 | Supabase Pro and a backup | Pat | Done | Pro: the NET Incorporated organization is on Pro, with the spend cap on (checked Dec 18, 2026). A full backup of every table and Storage file was taken right before the wipe (Dec 18, 2026, 22:51 UTC) and checked by restoring it; it's kept off the repo with the owner. |
| 4 | Whitelist: only invited emails get in | Agent | Enabled at step 7 | A private list of allowed emails (`app.allowed_emails`: email, name, the role they'll have, who added it). Signing up with any other email is refused before an account exists (Supabase's before-user-created hook, plus a check in `app.handle_new_user`; Apple and Google sign-in too, so Hide My Email addresses need an entry). Admins with `people.approve` add, change and remove entries (Admin portal → Who can sign up), one by one or pasted from a spreadsheet; removing one prevents new registration and leaves an existing account in place. **Leaving:** when someone leaves the school the office removes their entry and takes their role away (or deletes the account), which signs them out; the plan for a new hire is in Rollout order below. **Being on the list is the school's approval** (Dec 18, 2026): every entry carries the person's role, given the moment they sign up, so nobody listed picks a role or waits. An entry without one is a Parent (Who can sign up starts on Parent, and so do a pasted list's lines without a role) until an administrator changes it in People; someone who signed up before their entry had a role gets it as soon as it does. Someone not on the list is told to call or email the school office. Admin roles are still only set for Rachel and Brenton; the rest are given after people join. DB tests: unlisted refused (email code, Apple, Google), listed let in, case and spaces ignored. App Review's reviewer account needs an entry too. Built Dec 17, 2026 (`app.allowed_emails`, `public.hook_before_user_created`). |
| 4b | Choose your role, approved by the school | Agent | Built; only with the whitelist off | Dec 18, 2026: with the whitelist on, being on the list is the approval (step 4), so this is only for when sign-up is open to anyone. On first sign-in a person without a role picks what they are: Parent, Teacher, Staff, Family (grandparent or relative) or Substitute (`role_requests`). Until it's approved they have the basic role: the school's public screens (calendar, news, Royal News, handbook, menu) and their profile, nothing with other people's information. My profile shows the role and its status: waiting (with the date asked), approved, or declined with the reason, and lets them ask again or ask for a different one. Approvers are told of each request and the person is told the answer. The office approves, declines (with a reason) or changes it (approves a different role than asked, e.g. Staff → Teacher): anyone with `people.approve` (Office, Administrator, Director), every kind. Each decision is in the activity log. Admin roles and duties are never chosen, only given (ROLES.md). A parent's children still go through the office's existing child requests. Replaces Waiting for approval and the pending-accounts queue. Built Dec 17, 2026: the waiting screen is the role picker and its status, and requests show in People → Needs approval. Dec 18: while waiting, *look around* opens the public screens (Calendar, the newsletter, News, Handbook, About; `BROWSE_WHILE_WAITING` in `src/gate.ts`) with a bar back to the waiting screen; any other screen brings it back. |
| 5 | Support mode: an hour of full access | Agent | Built | For the people the server lists as support (`app.support_people`, set only by the service role, never from the app): My profile → Support mode, a switch that asks for the authenticator code (`aal2`) and lasts one hour (`app.support_until`; ends early when switched off or signed out). While on, `app.has_permission` and `app.is_director` answer yes, so every admin tool works; a banner shows the time left. Every switch on and off is in the audit log, and each action while on is logged as done in support mode. Never for students or substitutes (demo accounts are never listed). Off, they're ordinary parents. Built Dec 17, 2026; it changes permissions only, so screens that go by the kind of account (staff tools) still treat them as parents. |
| 6 | Wipe script | Agent | Built | Built Dec 18, 2026: `scripts/clean_start.mjs` (needs `SUPABASE_ACCESS_TOKEN`) prints what would go and what stays; `--go` asks for the project ref typed back, then runs `app.clean_start` (one transaction: every account with its sign-ins but the kept director's, and every row people made) and empties every Storage bucket. Keeps the settings, admin role definitions, academies and their boards (emptied), the school calendar, Royal News issues, dress-up days and lunch times, plus what the app needs that migrations fill (the College & Career checklist, photo categories, A/B test definitions, the applied-migrations list). **Keeps a director** (Dec 18, 2026): `--keep-director=<email>` names one, and `--go` and `app.clean_start` refuse without it. Their sign-in, authenticator, director role, device claim and push tokens stay, so they stay signed in and get alerts; their photo, duties, children and everything else go. Other directors go only here (`app.keep_a_director`); the whitelist's director is made on sign-up. Run `scripts/presentation_data.mjs --remove` first. Tested on the test database, rolled back. |
| 7 | Wipe live | Pat said go | Done | Dec 18, 2026: sample data removed, then `clean_start.mjs --keep-director` wiped live (15 accounts and everything people made, every Storage file); Ben's account stayed as director with the school's content (calendar, Royal News, dress-up days, lunch time, settings, roles, academies, the college checklist). Then `clean_start_setup.mjs --hook --whitelist --on`: sign-up check on, the 19 Beta testers listed, whitelist on; `--support` gave Ben support mode. Ben and Pat became App Admin Dec 23, 2026, so support mode isn't needed for them now. Don't run the wipe again: it would delete everyone who has joined since. |
| 8 | Onboard from scratch | Pat, Ben | Not started | Ben and Pat are App Admin (full access). Pat signs in with the emailed code, using the listed email, and is App Admin at once; each sets up their authenticator, adds their children and sets up the car line, trying parent screens on the Standard view and staff screens on the Staff view; teacher, student and substitute screens use test accounts. Then the wives are added to the whitelist and linked as the other parent. Note every rough spot in the Feedback app. |

### Rollout order

1. **Rachel Ballard (Director) and Brenton Calvert (IT)** first, with their roles set on the whitelist. Ben and
   Pat are App Admin (decided Dec 23, 2026), so the school always has someone with full access until Rachel joins.
2. **The office manager** next, with the Office role set on the whitelist (who: still to name). Pat walks them
   through adding someone to the whitelist with their role, changing a role in People, and approving a parent's children.
3. **Faculty and staff in small groups** (a staff meeting works): the office manager adds them to the whitelist as Teacher or
   Staff, and each signs in straight to that role. That's the training for the next step.
4. **A new hire later:** the office adds their email to the whitelist with their role, and they sign in straight to it.
   Duties (nurse, car line lead) and admin roles are given after they're in.
5. **Families** once the beta is done: the same flow, listed as Parent, then adding their children.

### Beta testers

Faculty and staff who agreed to beta test (list from Pat, Dec 17, 2026). They go on the whitelist at step 7 with the
kind below, which they get the moment they sign up (being on the list is the approval; kinds from the beta plan's School
role column, Dec 18, 2026; a row without one is a Parent); what each allows is in [ROLES.md](ROLES.md). Only "(set)" admin
roles are given on sign-up. **Needs:** who gets a duty or admin role (school nurse, car line lead, Office) so it can be given after they
join. **Do not add personal information here.** Future onboarding belongs in the school's restricted records.

| Name | Email | Kind | Admin role or duty | Notes |
|---|---|---|---|---|
| Rachel Ballard | rballard@khroyals.com | Admin | Director (set) | The school's director (the database needs at least one). |
| Brenton Calvert | bcalvert@khroyals.com | Staff | IT (set) | Lead IT, so the IT role (decided Dec 18, 2026; Administrator before): every bug report and request sent from the app (status, priority, replies, workshops) and the Alert map with its Wi-Fi access points. Also adds the Resend DNS records (step 1). |
| Ashlee Rodgers | arodgers@khroyals.com | Staff | — | |
| Bianca Hughes | bhughes@khroyals.com | Staff | — | |
| Cathy Jones | cjones@khroyals.com | Teacher | — | |
| Daniel Jackson | djackson@khroyals.com | Teacher | — | |
| Dawn Kreusser | dkreusser@khroyals.com | Teacher | — | |
| Harriett Watson | hwatson@khroyals.com | Teacher | — | |
| Jeff Lombard | jlombard@khroyals.com | Staff | — | |
| Jennifer Winebrener | jwinebrener@khroyals.com | Teacher | — | |
| Karla Murphy | kmurphy@khroyals.com | Teacher | — | |
| Kendrick Epps | kepps@khroyals.com | Staff | — | |
| Massah Patrick | mpatrick@khroyals.com | Teacher | — | |
| Stella McCall | smccall@khroyals.com | Teacher | — | |
| Laura Simmons | lsimmons@khroyals.com | Teacher | — | |
| Kelly Wynn | kwynn@khroyals.com | Admin | — | |
| Brittany Cavin | bcalvin@khroyals.com | Teacher | — | Added Dec 18, 2026 (already in KH Faculty Beta 1 on TestFlight). |
| Pat Guettler | patguettler@gmail.com | Admin | App Admin (set) | Full access to test during beta (decided Dec 23, 2026). Plus his wife, added as the other parent. |
| Ben Nelson | b2mustang@gmail.com | Admin | App Admin (set) | Full access to test during beta (decided Dec 23, 2026). His account is the one the wipe kept. Plus his wife, added as the other parent. |
| Kristal Nelson | kristalmarienelson@gmail.com | Parent | — | Ben's wife, the other parent of his children (step 8). Added Dec 18, 2026. |
| Sonia Guettler | toastygirl7@gmail.com | Parent | — | Pat's wife, the other parent of his children (step 8). Added Dec 18, 2026. |
| Perry Kreusser | pkreusser@gmail.com | Parent | — | Parent tester. Added Dec 18, 2026. |

## Phase 1 — RFI development

Done. The app was presented to Kingdom Heights, and the school wants it, so no proposal package was
needed. What the presentation showed is under [Already built](#already-built).

## Phase 2 — Full integration

Prioritize access to school records, the agreement and the developer accounts. The review below
covers the shared app and the current Supabase release. The AWS migration remains in Phase 5.

**Standalone (decided Dec 18, 2026):** the app doesn't connect to FACTS, Blackbaud or any student system. Families, children, staff and classes are entered in the app (whitelist, role requests, child requests, Admin portal → Classes); the student-system code stays in the repo, unused. Connecting one later is on hold in Phase 5 (Blackbaud, FACTS).

### Production readiness review

**December 19, 2026 · Hold the family rollout for KH Royals.** First restrict access to
onboarding records and reconcile the approved list with the school. The current plan lists 22 people.
Step 7 records 19 at setup, so the current live list still needs confirmation. Use made-up families in a separate
test project while these items are open. Keep the school's existing dismissal and emergency procedures in
place. These are findings and proposed release conditions. No live settings or accounts changed in this review.

Finished items leave these tables: 49 (a critical alert shows above any sheet that's open on an iPhone, tried on a simulator; a real phone is on the list of checks), 5 (what a phone keeps about people is encrypted with a key that stays on that phone: the sign-in, the directory, the Main Page and Folder, and the phone's own notices; it asks for only what screens show, everyone else's goes after a week without the school, picked and shared files go at the next start, and nothing goes into an Android or iPhone backup; updating over an app from before keeps people signed in, tried on an Android emulator and an iPhone simulator with a pretend server), 11 (an email that was interrupted or refused for now goes out later under the same id, never twice, and IT hears about one that can't be sent), 14 (all eight Edge Functions are type-checked before every deploy, with fixed package versions; trying them on staging is part of item 2), 15, 30 and 31 (an amount like `7,50` is refused, what was typed shows as dollars before it's saved, and a kind of ticket without a price is never published as free), 18, 19, 32, 33 and 34 (a buyer gets a payment page only once the order is saved and comes back to their own school's app; seats are let go only when Stripe says the page is closed; a payment that comes too late never takes someone else's seat and shows as a refund to make; and a ticket lets one person in even when two people scan it at once), 20 (calendar feeds keep semicolons), 12 (signing out on a computer next to the phone, or stopping before it's linked, never signs the phone out: every sign-out on a linked computer used to), 13 (a deleted account's photo, listings and message files are deleted too), 35 (a calendar time is right on the days the clocks change), 36 (dependency warnings reviewed, none critical left: [DEVELOPING](DEVELOPING.md) → Dependency warnings), 41 (a photo link that ran out is never shown: initials until it's renewed) and 50 (messages show in a browser, over an open sheet or a critical alert) were built Dec 24, 2026. Still to try with real accounts: Cancel on a computer while a phone is signed in, then a push to that phone; and deleting a test account that has a photo and a chat file. For item 5, with the next build on a real iPhone and a real Android phone: update without signing out first, close the app and open it again (still signed in), then arrive at the car line with automatic check-in on and the phone locked. The ticket ones haven't met Stripe itself yet, only a stand-in: see Ticket payments and Wallet passes. Earlier: 9, 23 and 25 (an emergency alert can't be hidden by newer notices, failed reads or late replies), 8, 27, 28 and 29 (the car line stays current on every screen, its hours follow the clock, and only today's check-ins can be confirmed), 21 (a phone counts as ready for alerts only once the school has confirmed it, and keeps trying until then), 22 (whoever sends an alert sees how many other people's phones can get it, or that it couldn't be checked, and is told when a send failed), 24 and 26 (a substitute on duty can answer an alert from its details, and their call for help stays on the roll call after their shift ends), 42–44 (a photo or file is never deleted after a save that may have gone through, and unused ones are cleaned up), 4 (without a connection only the account already approved on that phone gets in, for up to 7 days since the school last confirmed it), 6 (a pasted whitelist is checked line by line and shown before anything is saved, and never takes an admin role away), 16 (a schedule file shows which student each row is and what it replaces, and a grade it can't read or a shared name stops the row), 7 (every linked child shows, or the screen says they couldn't be loaded and tries again; and a phone back from a dead spot renews its sign-in right away, instead of reading empty lists as a visitor for up to a minute) and 3, 17, 37–40 and 45–48 (a shared phone keeps nothing of the last account, however it left) were built Dec 23, 2026. The car line ones still need a look on two phones during a real pickup, and the shared phone ones on an iPhone and an Android phone: sign in on a second device while a Folder paper is open on the first, then sign another family in there (nothing of the first, its pushes stop, an Android car screen shows the new family's children). Items 1–20 match the [production plan](PRODUCTION_PLAN.md#production-readiness-review). Items 21–35 carry the audit IDs for alerts (A), pickup (P), tickets and prices (T) and calendars (C). Item 36 tracks the dependency review. Items 37–48 cover the [additional local tests](#additional-unit-and-integration-findings). [See the evidence and test limits](#december-19-audit-evidence).

#### Before adding more people or real records

| Item | Owner | Status | Finding and work needed | How to close it |
|---|---|---|---|---|
| **1. Protect onboarding records**<a name="onboarding-records"></a> | — | Not started | GitHub reports public visibility. **Don't just switch it to private:** the organization is on GitHub Free (checked Jan 1, 2027), where private repositories lose their environments and the secrets in them, which the Google Play uploads and the *Store review account* workflow use. Move to GitHub Team first, or move those secrets to the repository's own, and check the Actions minutes. Move personal contacts and role assignments into a restricted school record. [Setup](scripts/clean_start_setup.mjs) and [its tests](tests/clean-start.test.ts) still depend on the roadmap. The file import also needs a separate way to preserve approved support assignments. | Restrict access now. Have the school assess prior exposure, including history and copies. Use synthetic test fixtures and private, school-specific input. Reconcile current invites and duties with the office before any further import. |
| **2. Control live changes**<a name="deployment-controls"></a> | Ben or Pat (GitHub settings) | Code built Dec 24, 2026 | A push now goes through [checks, a rehearsal on staging, then live](.github/workflows/supabase.yml), one school at a time, each in its own GitHub environment; nothing from npm runs beside a school's token, and a deploy fails when a function doesn't start. Until the settings are made, `main` is still unprotected and live deploys go ahead without anyone's approval or a rehearsal. | The three settings in [DEVELOPING](DEVELOPING.md) §5, Who lets a change go live: an approver for live, a staging project, and a rule on `main`. **Decide it with item 1:** on GitHub's plans below Enterprise, an approver only works while the repository is public. Then reject one run and check that live didn't change. |

#### Before relying on pickup or emergency features

| Item | Owner | Status | Finding and work needed | How to close it |
|---|---|---|---|---|
| **10. Drill emergency delivery**<a name="push-receipts"></a> | — | In progress | Built Dec 24, 2026: every push's [receipt](supabase/functions/send-push/delivery.ts) is asked for, an alert that failed for a passing reason goes out again, phones that dropped the app stop counting, IT hears when Apple or Google refuses the school's push key, and the roll call shows how far each person's push got beside their answer, with what to do when nobody answers. | With staff told it's a drill, send one to an iPhone and an Android phone with the app closed, one with notifications off and one with no signal, and compare each with the roll call ([DEVELOPING](DEVELOPING.md) §10, Drill it). Settle with the school who checks on people who don't answer. |

#### Wider beta and release

| Item | Owner | Status | Finding and work needed | How to close it |
|---|---|---|---|---|

#### Additional findings from the production plan

| Item | Owner | Status | Finding and work needed | How to close it |
|---|---|---|---|---|

#### Emergency alert audit

| Item | Owner | Status | Finding and work needed | How to close it |
|---|---|---|---|---|

#### Dismissal audit

| Item | Owner | Status | Finding and work needed | How to close it |
|---|---|---|---|---|

#### Tickets, marketplace, calendar and dependencies

| Item | Owner | Status | Finding and work needed | How to close it |
|---|---|---|---|---|

#### Additional unit and integration findings

[Five new local suites](PRODUCTION_PLAN.md#additional-local-tests) ran 90 cases on [b1abd54](https://github.com/RoyalRockinApps/khroyals/commit/b1abd54343463f6b42fbc5ffbadf5357af8899dc). **68 passed** and **22 failed in strict mode**, covering 12 issues. The cases use synthetic records, in-memory services and simulated device callbacks. Recheck both schools with test accounts. No live access, delivery or file loss was demonstrated.

| Item | Owner | Status | Finding and work needed | How to close it |
|---|---|---|---|---|

#### December 19 audit evidence

Reviewed [da19399](https://github.com/RoyalRockinApps/khroyals/commit/da193999cd46a65d6dd6595ad0cb5c849e99ef5e) on December 19, 2026. The review covered shared app code, seven Edge Function entry points, relevant migrations, GitHub settings and build logs.

| Check | Passed | Failed | Coverage |
|---|---:|---:|---|
| [GitHub Actions](https://github.com/RoyalRockinApps/khroyals/actions/runs/50534243586) | 538 | 0 | Standard Node 22 tests. Type checks, demo screen checks and both Android builds also passed. |
| [Existing local suites](agent-tests/README.md) in strict mode | 91 | 21 | Accounts, chat, delivery, Edge Functions, imports, pickup and school day |
| Additional offline audit checks | 15 | 25 | Phone registration, alerts, approval, dismissal, prices, tickets and calendars |
| **Offline total** | **106** | **46** | **152 checks** with identical results on two runs. Several assertions cover the same finding. |

- The 40 additional checks reproduced 11 new findings (A1–A5, P1–P2, T1, T2, T5 and C1) and extended items 4 and 9. The [earlier 161-case run](PRODUCTION_PLAN.md#local-agent-test-results) is separate. The additional checks ran locally outside Actions.
- These offline runs used Node 24, a TypeScript and JSX adapter, simulated screen state, synthetic accounts and mocked services. The React renderer and PGlite suites were unavailable for this run. Run the [full strict suite](agent-tests/README.md) with Node 22 after fixes.
- Verify **A6, P3, T3 and T4** in isolated databases for both schools. Check row-level permissions, deletion with hosted files, native notifications, delivery receipts and payment reconciliation separately. The audit did not exercise live school systems, physical phones or real providers.

**Evidence at [454dd21](https://github.com/RoyalRockinApps/khroyals/commit/454dd21d276a601c32bb7e347f651bef692ba962)**

- [Android CI](https://github.com/RoyalRockinApps/khroyals/actions/runs/50520457332) passed both builds, 538 tests and demo web checks for both schools. [Backend logs](https://github.com/RoyalRockinApps/khroyals/actions/runs/50520457359) show the migration and seven functions deployed per school.
- Locally, Node 22 passed both TypeScript configurations and all 538 tests via `node --import tsx --test tests/*.test.ts`. The normal launcher could not open its local pipe here. All seven functions passed an isolated Deno check with locally installed packages and Supabase JS 2.118.0.
- Items 3, 6–9 and 11 reproduced with synthetic inputs, mocked device or network state, or PGlite. Other findings come from source, settings and dependency review. No live user data tests, device trials or penetration test were performed.
- Keep remediation evidence private. For each item, record who verified it, the build, school, date and result. Repeat shared fixes for both school configurations. [GitHub cleanup guidance](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository) and [React Native storage guidance](https://reactnative.dev/docs/security) cover items 1 and 5.

### Integration tasks

| Item | Owner | Status | What's needed from the school | Notes |
|---|---|---|---|---|
| Agreement and ownership | Ben | Not started | Agreement on who owns the code and data, a data-privacy agreement and support terms | Settle first. |
| Developer accounts | Pat | Google Play: in progress (Dec 18, 2026: an organization account owned by NET (legal name **Never Ending Technology, Inc.**), with NET's D-U-N-S and NET's dev@ address; the listing's developer is NET, and the privacy policy names NET). **Where it stands (Dec 21, 2026):** the Play Console account is made: organization account "RoyalRockinApps" (the public developer name; Google matched NET's D-U-N-S record: Never Ending Technology, Inc., 271 Raintree Rd, Brownsboro, AL 35741-9592), $25 paid, signed in as dev@ with 2-Step Verification on. **Left before it can publish** (Play Console → Finish setting up your developer account): (1) declare trader status (NET is a business, so a trader; Google shows traders' address, phone and email to people in the EU); (2) verify the organization's website, www.neverendingtechnology.com: a DNS record from Google that the domain's admins add (row below); (3) Google's check of NET and of Pat's identity: documents matching the D&B record (articles of incorporation or the IRS EIN letter) and a photo ID, then the phone numbers; (4) sign in once on an Android phone with the Play Console app. Apple: not started; open question: NET's account or the school's (Apple rejects template apps not submitted by the content's owner, guideline 4.2.6, and NET builds the same app for two schools) | Apple Developer enrollment as an organization (needs a D-U-N-S number, which can take a couple of weeks) and a Google Play account | Start right away: TestFlight and push notifications depend on it. Every school publishes its own app under its own accounts (Apple guideline 4.2.6; README → Schools), so each new school does this too. |
| Web app hosting | — | Not started | A school-approved web address or a mobile-only launch | GitHub reports Pages disabled. [Get the app](src/share/targets.ts) and sign-in redirects still use the old web address. Hide unavailable links and computer setup or configure the new host, redirects and deep links together. Test QR codes and cold starts on each platform for each school. |
| Student data review (FERPA/COPPA) | — | Not started | Approval of how student data is stored and shown | No student system is connected (standalone, Dec 18, 2026), so no grades come into the app. Include Ask the Teacher: students and teachers message each other, and parents and admins with Student messages can read it; parents and teachers also message each other about a child (Dec 2, 2026), read by them and admins with Student messages, never the child. Also My students: teachers see which of their class students are signed up for each activity. And Study: students' own notes and flash cards, stored on the server and seen only by the student. And bulletin boards: photos of student work teachers pin, seen by the class's families and staff, and the class parent chats. And critical alert answers: staff's location (GPS and Wi-Fi access point), with their consent, seen by alert senders and erased 30 days after the alert. Also the new student tools (Nov 16, 2026): work students turn in for assignments (seen by the student and the class's teachers), Tell Someone reports (bullying and safety worries, read by the Safety reports holders; a name left off is still stored, never shown), College & Career plans and transcript requests (the student, their parents and the counselors; from Dec 15, 2026 also the scholarships and grants each student marks applied or won, and each student's progress for the counselors), help session bookings (the teacher), class times, and missing work and grade alerts sent to students and parents from the grade book. And photos, videos and PDFs sent in chats (Dec 5, 2026), Ask the Teacher between a student and a teacher included: stored in a private bucket and opened only by that chat's people. And student schedules (Dec 9, 2026): each student's own times the office keeps (speech, reading help, counseling: they can hint at services a child gets), read by staff, a sub on duty for their class, the student and their parents; and hall passes (which student went from whom to whom, when), read by those two staff members and the office; a pass to the school nurse also keeps why the student went (headache, head bump, breathing issues…; Dec 11, 2026), read by the same three. And each account's current sign-in and any computer linked to it for the day (Dec 12, 2026): session ids, phone or web, when they signed in and keys to check the devices, private to the server. |
| One sign-in: strict mode | — | Not started | Every installed app on a version from Dec 12, 2026 or later | Older apps never claim their sign-in, so a newer sign-in from one still works alongside the claimed device. Once they're gone, `update app.settings set value = 'true' where key = 'one_session_strict'` (a new school migration). Check after the first deploy that the pre-request check is on: `select rolconfig from pg_roles where rolname = 'authenticator'` shows `pgrst.db_pre_request=app.check_request` (the migration warns if it couldn't set it). |
| Remove the old student record stand-ins | — | Not started | Every installed app on a version from Dec 2, 2026 or later (TestFlight and the APK testers updated) | Older versions still ask for `student_record`, `student_course` and `student_alerts`, which now answer with no record, no alerts and "Update the app" for a class. Drop them in a new migration. |
| Family onboarding | Ben | Not started | The list of families (parent emails, children's names, grades and birthdays) from the office's own records, and when invitations go out | Standalone: the office adds parents' emails to the whitelist (Admin portal → Who can sign up, pasted from a spreadsheet), each listed parent signs in with the assigned Parent role and requests their children, and the office approves the links. Later option: whitelist entries that carry the children, so the first sign-in approves the parent and links them with no wait. Invitations come from noreply@khroyals.com (Clean start 1–2); Apple's Hide My Email won't match a listed email. |
| Ticket payments and Wallet passes | — | Waiting on the school | The school's Stripe account, an Apple Pass Type ID certificate, and a Google Wallet issuer account | The app is built and sells free tickets now; each part switches on when its keys are added as function secrets (DEVELOPING.md → Event tickets). **Before selling paid tickets**, in Stripe's test mode: pay; cancel and see the seats come back; start over in a second tab; let a payment page run out; send a webhook twice; then refund one ticket, a whole order and a cancelled event from *Sell tickets* (built Dec 24, 2026; tested only against a stand-in for Stripe). The webhook also needs `charge.refunded` and `refund.failed`. |
| Class sections on live | — | Not started | Each class's teacher and students | Set them up by hand in Admin portal → Classes (standalone: no roster sync). Until then students see no teachers in Ask the Teacher and get no class assignments. |
| Student app without a student system | — | Needs a decision | What families should see in place of grades | Standalone means the Student app's grades, attendance and missing-work and grade alerts have no source (they read a student system). Options: show the app's own class roll for attendance and leave grades out, hide those parts, or build a teacher gradebook (stores grades: student data review first). The hourly alert sweep and nightly roster sync find no linked students and do nothing. |
| Push notifications after an account move (done on iPhone and Android) | — | Started | Which Apple and Google accounts the app is published under | **iPhone works for KH Royals:** the Apple push key is in its Expo project (`@b2mustangs-team/khroyals`), TestFlight build 2026.1204.315 registers phones, and a test push reached a phone with the app closed (2026-12-03). Each staff member must open that build once so their phone registers (the alert send screen counts them). A key made under the current Apple team must be made again if the app moves to the school's own account. **Android for KH Royals:** Firebase project `kh-royals` (under the developer's Google account; add the school's as an owner later), its `google-services.json` in the build and its FCM V1 key in Expo (2026-12-03); a test push reached an Android emulator with Google Play while the app was closed (2026-12-04). The next APK from CI has it. |
| Alert map access points | — | Waiting on the school | IT's list of Wi-Fi access points (BSSID/MAC) and the room or area each is in | Paste it in Alerts → Alert map, or walk the building with a phone (Use this phone's access point). Until then alert answers show GPS only. Also confirm how long locations are kept (30 days after the all clear today; `alert_location_days`). |
| Review critical alert templates | — | Not started | The school's safety plan and sign-off on wording | Lockdown, severe weather and hold-in-place templates (`src/alerts/kinds.ts`). |
| Critical Alerts entitlement | Ben | Not started | A school safety use case for Apple's request | Alerts arrive as Time Sensitive now; Apple's approval lets them ring on silent ([DEVELOPING §10](DEVELOPING.md#10-critical-alerts-loud-on-staff-phones)). |
| Secure web interface for elevated users | Ben | Not started | Security requirements, e.g. whether staff sign in with school Google or Microsoft accounts | Dedicated admin and faculty portal; candidates include separate hosting, session timeouts, SSO and login monitoring. |
| Edit site pages and news from the admin portal | — | Not started | Who on staff will maintain content | Site content is re-imported from khroyals.com today ([DEVELOPING §6](DEVELOPING.md#6-refresh-the-school-website-content)). |
| Confirm Planner tab contents | Ben | Not started | Hours, lunch, key contacts and how "report an issue" is handled | Anything the school wants added to the Planner. |
| Form fees (payment provider) | — | Not started | The school's payment account (e.g. Stripe) and who reconciles payments with the office | Parents pay a form's fee (a field trip, say) in the app when they sign. Fees and payments recorded by the sender are already built (`form_payments`); this adds paying online and recording it automatically. |
| Legal check on release forms | — | Not started | The school's lawyer's OK on typed-name signatures for liability releases | Typed-name signatures with a timestamp are common for permission slips; releases may need more. |
| Production setup | Ben | In progress | School contact for incident response | Launch on Supabase. KH Pro, backup restore and Resend were recorded in Clean start 1–3. Add staging, privacy-safe crash and delivery monitoring, an on-call contact and a rehearsed rollback or forward fix. Restore database and files into isolation and record recovery time and acceptable data loss. |
| Load test at car line time | Ben | In progress | Expected cars and staff at peak dismissal; a staging project | Built Dec 25, 2026: `scripts/carline_load.ts` replays a 15-minute peak with made-up families (two staff confirming the same car at once, a pickup handed over, a board losing the Wi-Fi), reports delays, failures and reconnect time, and fails on a lost or doubled confirmation or boards that disagree ([DEVELOPING](DEVELOPING.md#5-backend-supabase) → Load test). It passes on a throwaway database, which says nothing about speed. Left: run it on staging with the school's real numbers, and practice the paper backup with the office (`schools/khroyals/guides/car-line-team.md`). |
| Accessibility review | Ben | In progress | Whether the school is held to a standard other than WCAG 2.1 AA, which the app aims for (Ben, Dec 25, 2026) | First pass done Dec 25, 2026 (Already built → Everywhere); `tests/accessibility.test.ts` keeps it. Left: someone who uses VoiceOver and someone who uses TalkBack trying sign-in, the car line, the Folder and alerts on real phones; the largest text size on the screens that need the school server (seen so far on a simulator: the Main Page, Planner, Connect, Boards, Profile, Messages, Activities, Calendar); some small text links, whose touch area is under 24 points tall (WCAG 2.2, not 2.1). |
| Real data load | Ben | Not started | Family and roster data from the office's own records (a spreadsheet) and the car line entrance location | Assign pickup numbers; move the car line geofence from the street address to the actual entrance. |

## Phase 3 — Beta fielding

Before widening the beta, close the applicable [production readiness items](#production-readiness-review).
Use isolated test accounts for each role. Record a pass on a signed Android build and an iPhone build for
invitation, role changes, child approval, pickup, alerts, deletion and recovery. Include two households,
a substitute going off duty, an expired linked computer and a staff member leaving. Verify each person's
screens, notifications and files match [ROLES.md](ROLES.md). Keep unverified features out of school use.

| Item | Owner | Status | Notes |
|---|---|---|---|
| Google Play release signing | Pat | In progress (Dec 31, 2026): key made, first signed build done | The upload key is in the `google-play-khroyals` environment and the *Google Play build* workflow made the signed `.aab`. The workflow can also send it to closed testing, where staff beta test (decided Jan 1, 2027); `scripts/play_access.sh` has been run. Every push to `main` puts a new version on the closed testing track as a draft (Jan 1, 2027); a person releases it in Play Console. Left: take account admin away from the upload account in Play Console (it needs only *Release apps to testing tracks* on KH Royals), and [the steps to the beta](#google-play-beta-what-is-left-in-order), adding the testers included. Testers on the APK uninstall it first, since the key changes. |
| Move the apps from NET to a new LLC | Pat | Not started | NET publishes for now (decided Dec 21, 2026), so the store pages and the privacy policy name NET. Later: start the LLC (a name families will recognize, since the store shows its legal name and address), get its D-U-N-S, verify its Google Play and Apple organization accounts, then transfer each app (Play Console → app transfer; App Store Connect → Transfer App): users, reviews and the package name move with it. Use Play App Signing from the first release so the signing key moves too. Firebase, Stripe and the Expo projects move separately. Then update the privacy policy and listings to name the LLC. Apple's guideline 4.2.6 still applies to an LLC that isn't the school. |
| Verify NET's website for Google Play | Pat (the domain's admins add the record) | Waiting | Google Play needs proof NET owns www.neverendingtechnology.com before it publishes (Play Console → Verify your organization's website → View details). Google gives a DNS record (a TXT record); whoever manages the domain's DNS adds it, then Pat presses Verify. The record stays in place for good: removing it can undo the verification. |
| Car line board on a TV (carline.khroyals.com) | Pat (the school's Squarespace admin adds the DNS records); build: done | Pairing built; hosting not started | Decided Dec 22, 2026: the TV shows the board itself from the web app, on the school's own domain and **not GitHub Pages**. **Hosting:** the web app on AWS (an S3 bucket behind CloudFront, with an HTTPS certificate from AWS Certificate Manager; pennies a month, in NET's AWS account and Terraform), at `carline.khroyals.com`. khroyals.com's DNS is at Squarespace (the school's website), so its admin adds two CNAME records there: one to prove the domain for the certificate (kept for good, so it renews) and `carline` → the CloudFront address; the school's website is untouched. **Pair a TV is built** (Dec 24, 2026; Car line settings → Show it on a TV; `app/tv.tsx`): the TV shows the shield and a 6-digit code until a car line lead or the office types it; then today's board and nothing else, until the line is over (up to an hour past closing while cars still wait) or staff stop it; the next day it shows a new code. Nobody signs in on the TV. Never add any other screen or data to it. Left: the hosting above (until then the page is on today's web address, at `/tv`), sending `carline.khroyals.com` straight to `/tv`, and a try on the school's own TV: older TV browsers may not run the app, so have a streaming stick or small computer ready. |
| Over-the-air updates | — | Not started | Expo's EAS Update: changes to screens and text reach every school's installed app without a store build or review, loading the next time the app opens (Apple allows it while the app's purpose stays the same). Changes to native code, permissions or the Expo version still need store builds. Needs `expo-updates`, a runtime version so an update only reaches builds it fits, an update channel in each school's Expo project, and CI publishing to every school (up to 20–30) on release; the database keeps answering older app versions a while after a change. |
| Build the iPhone app in CI | — | Not started | GitHub Actions builds Android only; iPhone builds are made on a Mac, one school at a time. With an app per school (up to 20–30), CI should build and upload every school's iPhone app, each to its school's own App Store Connect. |
| Check the app on iPhone Duo | — | Not started | The inner display runs it in both orientations (iPhone Duo ignores the portrait lock), and the app resizes as it folds. Built for it but never seen. Xcode 27.2 has an iPhone Duo simulator, so it no longer needs a device. |
| Penetration testing | — | Not started | Must pass before Full release. Run on the integrated beta build: phone apps, admin web portal, database permissions and API functions, and sign-in. Fix and retest any findings before Phase 4. |
| Dependency security alerts | — | In progress | Reviewed Dec 24, 2026: 20 findings left, none critical, 7 high, each with its decision in [DEVELOPING](DEVELOPING.md) → Dependency warnings. One ships in the app (a broken link could freeze it on the phone that opens it); its fix comes with Expo 58. Look again before widening the beta, and retest a Wallet pass on a phone once the school has its certificate. |
| Switch on Google and Apple sign-in | Ben | Not started | Built and hidden until switched on: create the Google OAuth client and turn on the Apple and Google providers in Supabase ([DEVELOPING §5](DEVELOPING.md#google-and-apple-sign-in)). Then try both on an iPhone and Android, including an existing account (it should land in the same account) and Apple's Hide My Email. |
| Beta plan | Ben | Not started | Confirm participants privately. Assign an IT owner for Feedback, define the support hours and test the escalation path. Record each release check and its result before expanding the pilot. |

## Phase 4 — Full release

Release only after the school and engineering leads record approval for the candidate build. Require
the Phase 2 privacy review, verified fixes and retests, the Phase 3 security assessment, a dismissal
and alert drill, a tested recovery plan and a support contact. Stop rollout on a cross-account display,
incorrect pickup state or missed drill alert. Revert to school procedures and the last compatible build
until the fix is verified. Keep the evidence and tester details in restricted records.

| Item | Owner | Status | Notes |
|---|---|---|---|
| Publish to the App Store and Google Play | Ben | In progress | The release kit is in `schools/khroyals/store/` (Dec 14, 2026): listing text for both stores (`node scripts/store_check.mjs khroyals` checks the limits), Apple's privacy labels and Google's Data safety answers, age and content ratings and Google's declarations, reviewer notes, drafts of the app privacy policy and account deletion page for the website, Google's feature graphic and icon, and the screenshot frames (`scripts/store_frames.mjs`). The text, privacy answers and declarations match the standalone app since Dec 24, 2026 (no grades, every use of location, what a phone keeps); go over them once more against the signed release build. Left: the website pages (with the school's OK), screenshots of server-backed screens from an isolated test project and the iPad set, the blockers below, then submitting. Its README lists every step. Public or unlisted is an open decision (below). |
| Google Play location declaration | Pat | Not started | The app side is built (Dec 18, 2026: the notice before "Allow all the time", and the unused foreground-service and draw-over-apps permissions blocked). Left in the Play Console: the location permissions declaration, with the video of turning on Check in automatically (Car Line → Check in automatically → the notice → "Allow all the time"). Release blocker for Google Play, closed testing included. The video is made ([step 4](#google-play-beta-what-is-left-in-order)). |
| App section on the school's privacy policy page | Pat (the school approves and posts it) | Waiting on the school | https://www.khroyals.com/privacy-policy needs to have something on it for the mobile app. Checked Jan 1, 2027: it covers the website, lead forms and text messages only. Blocks closed testing on Google Play ([step 1](#google-play-beta-what-is-left-in-order)). What to post is [below](#privacy-policy-text-for-the-app); the account deletion page it links to (`schools/khroyals/store/account-deletion.md`) has to go up too. |
| Store reviewers' sign-in: a review account with a fixed code | Pat (Ben to confirm) | In progress: the account is live since Jan 1, 2027 and its code works until June 30, 2027; left: [give it to the stores](#store-review-account-how-to-use-it) | **Why it's needed:** Google and Apple must be able to sign in before they approve the app (closed testing on Google Play too), at any time and [without asking us for a code](https://support.google.com/googleplay/android-developer/answer/15748846). Ours is a new code emailed each time, which they can't read. **Why it's limited:** the reviewer is outside the school, and the account is on live, where any parent can see everyone's name and grade, shared photos, the Marketplace and volunteers. **What it is:** one made-up parent with two made-up children, a fixed 8-digit code that ends on a set day, and no powers; the database hides everyone else from it (`…_review_account.sql`, `tests/review-account.test.ts`). The *Store review account* workflow makes it, renews it and ends it. Tested against live on Jan 1, 2027: the same code signed in every time, and the account saw only itself and its two children; and it signed in to the Android app on a test server the same day. Left: save the login in the team's password manager, Play Console → Sign-in details and App Store Connect ([review-notes.md](schools/khroyals/store/review-notes.md)), a check on a phone once Pat can install from Google Play (version 10002 or later; not while a review is open), renewing it before June 30, 2027 if a review is coming, and ending it when none is. It makes an exception to the no-demo-logins rule (Pat, Jan 1, 2027): tell Ben. |
| Staff training and parent rollout | — | In progress | Drafted Dec 25, 2026 in `schools/khroyals/guides/`: a parent guide, a staff guide, a car line guide with a paper backup, and the announcement to families. Nothing was sent. Left: the support contact, the dates and the school's OK. |

### Google Play beta: what is left, in order

Pat tests the app once it installs from Google Play as a beta tester (Jan 1, 2027). Google reviews the closed test before anyone can
install it, and that review needs the privacy pages, the forms and the reviewers' sign-in, so those come first.

| Step | Owner | Status | What to do |
|---|---|---|---|
| 1. Post the two privacy pages | The school posts them; Pat asks | Waiting on the school | On khroyals.com: the [app's privacy policy text](#privacy-policy-text-for-the-app) on `/privacy-policy`, and the [account deletion page](schools/khroyals/store/account-deletion.md) at `/app-account-deletion`. First fill in the effective date, confirm NET's exact legal name, and get the school's (and its lawyer's) approval. Then open both addresses signed out, to see what Google will see |
| 2. Decide whether students under 13 get logins | Pat and the school | Needs a decision | It sets the target age groups, and under 13 brings Google's Families Policy ([app-content.md](schools/khroyals/store/app-content.md#target-audience)). The privacy policy text already mentions students under 13, so change it if the answer is no |
| 3. Fill in Play Console's forms | Pat | In progress | App content: the privacy policy address, Sign-in details ([the review account](#store-review-account-how-to-use-it)), target audience, Data safety with the account deletion address ([privacy.md](schools/khroyals/store/privacy.md#google-play-data-safety)), Health and the rest ([app-content.md](schools/khroyals/store/app-content.md)) |
| 4. Background location declaration and its video | Pat | Ready to paste | Everything to enter is in [Background location declaration: what to enter](#background-location-declaration-what-to-enter) below. **Release 10006 or later:** before it, Check in automatically couldn't be turned on on Android |
| 5. Finish the store listing | Pat | In progress | Upload the two phone screenshots (`schools/khroyals/store/screenshots/android/`; Google needs at least two) and choose a support email someone answers |
| 6. Prove NET owns its website | NET's domain admins | Waiting | The DNS record in Phase 3's *Verify NET's website for Google Play* |
| 7. Limit the upload account | Pat | Not started | Play Console → Users and permissions: turn off account admin for the upload service account. It needs only *Release apps to testing tracks* on KH Royals |
| 8. Add the testers and release | Pat | Not started | Closed testing → Testers: add an email list with Pat first. Then open the newest draft (10006 or later: 10001 refuses the reviewers' code, and automatic check-in doesn't turn on before 10006), add the United States, and send it for review |
| 9. Install and test | Pat, then staff | After Google approves | Open the testers' link on the phone, join and install. Check your own sign-in first, then the review account (Avery and Jordan, and nobody else). Then invite the staff testers |

**Apple, after that:** make a new iPhone build, since the ones from before Jan 1, 2027 refuse the reviewers' code; enter the review
account in App Store Connect; and make the iPhone and iPad screenshots ([README](schools/khroyals/store/README.md)).

**Also open:** tell Ben about the exception to the no-demo-logins rule. Delete what Westminster left in the accounts: its Supabase
project if it's still there, the `SUPABASE_ACCESS_TOKEN_WCA` secret and the `live-wca` environment on GitHub. And move the staff names,
emails and roles out of this public repository ([Protect onboarding records](#onboarding-records)).

### Background location declaration: what to enter

Google asks why the app uses location while it's closed, and wants a video of it. It's for one feature: Car Line → *Check in
automatically*.

**Where:** Play Console → KH Royals → App content → the location permissions declaration.

| What Google asks for | What to enter |
|---|---|
| The feature that uses background location | Automatic car line check-in |
| Its description, and why it needs location in the background | The text below |
| Video link | https://drive.google.com/file/d/1-cTwahtY8e86Q-qBhFMBm4uAKvNiAiS8/view |

```
KH Royals uses background location for one optional feature, automatic car line check-in. When a parent turns it on, the phone watches for arrival at the school's car line during pickup hours, even when the app is closed or not in use. On arrival, the app checks in the parent's children so staff can bring them out, and shows a notification the parent can use to cancel. The location is sent to the school only at that moment, to confirm the parent is at the car line, and is not tracked or stored as a history. Parents can turn the feature off at any time in the Car Line screen.
```

- **Keep the video in Pat's Google Drive, shared with anyone who has the link,** until Google has approved the app: deleting it or
  turning off sharing breaks the link. A copy is on Pat's PC (`Downloads/khroyals-play/KH-Royals-background-location.mp4`).
- **What it shows (30 seconds):** the app's notice, Not now, the notice again and Continue, Android's permission, the switch on, and
  "You're checked in" arriving with the app in the background. Made Jan 1, 2027 on an Android 16 emulator with a private test
  server and made-up children.
- **If Google wants a real phone,** film the same steps on a phone with version 10006 or later, and change the link here and in Play Console.
- The same description is in [app-content.md](schools/khroyals/store/app-content.md#permissions-declarations): change both together.

### Store review account: how to use it

Google and Apple must be able to sign in to review the app, and they can't read the codes we email. This is the one account
with a code that stays the same: a made-up parent with two made-up children, who can't see anyone else at the school.

**Who does this:** steps 1, 6 and 7 need someone who can run this repository's workflows. Anyone with access to Play Console or App Store
Connect can do the rest.

**Never write the real email or code here.** This repository is public, so anyone could sign in with them. Keep both in the
team's password manager, as "KH Royals store review account", and send them to each other only from there.

| What the store asks for | What to enter |
|---|---|
| Username | The review account's email (password manager) |
| Password | The 8-digit code (password manager) |
| One-time code | None. The 8-digit code is used in its place and works every time |
| Instructions | Copy them from [review-notes.md](schools/khroyals/store/review-notes.md): one text for Google, one for Apple |

1. **Make the account (once; done Jan 1, 2027, until June 30, 2027).** On GitHub, Settings → Environments → live-khroyals holds two secrets: `STORE_REVIEW_EMAIL` (a mailbox
   the team reads that nobody uses to sign in to the app) and `STORE_REVIEW_CODE` (8 digits). Then Actions → *Store review
   account* → Run workflow → `renew`. Save the email, the code and the date it ends (180 days) in the password manager: GitHub
   never shows a secret again.
2. **Test it** on a phone with Play build 10002 or later: enter the email, tap *Send me a code*, ignore the code that's emailed, and type
   the 8-digit one. You should see two children, Avery and Jordan, and nobody else. An iPhone needs a build made after Jan 1, 2027.
3. **Give it to Google:** Play Console → KH Royals → App content → Sign-in details. Fill it in from the table above.
4. **Give it to Apple:** App Store Connect → KH Royals → the version → App Review Information → Sign-in required. Same table.
5. **Leave it alone during a review.** Signing in on your phone signs the reviewer out.
6. **Renew it** before the 180 days end: run the workflow again with `renew`. The code stays the same unless you change its secret
   first; then update the password manager and both stores too.
7. **Turn it off** when no review is coming: run the workflow with `end`. The stores can't sign in after this, so renew it (step 6) before sending them another version.

### Privacy policy text for the app

For https://www.khroyals.com/privacy-policy, under the website's own policy, once the school (and its lawyer) approve it. This
is the least it must say; [privacy-policy.md](schools/khroyals/store/privacy-policy.md) is the full version, and better if the
school will post it. Fill in the date, and confirm NET's exact legal name. Keep both true when a feature changes what's kept.

> **KH Royals App**
>
> Effective date: [date]
>
> This section covers the KH Royals mobile app. Kingdom Heights Preparatory School provides the app for its families, students,
> teachers and staff. Never Ending Technology, Inc. (shown as RoyalRockinApps on Google Play) builds, runs and publishes it for
> the school, and handles the app's information only for the school.
>
> **What the app collects.** Names, email addresses, roles and profile photos; children's names, grades, birthdays, photos,
> classes and approved pickup people; messages, posts, forms, signatures, photos, videos and files people share; schoolwork
> students turn in, study notes, college planning and safety reports; attendance, absence, hall pass, check-in and pickup
> records, including custody notes the office keeps; health notes such as allergies, doctor's notes and reasons for nurse
> visits; event ticket orders and recorded fees; reported messages and blocked people; which parts of the app are opened each
> day; and device details needed for notifications and secure sign-in. Card details are entered on Stripe's payment page and
> never reach the app.
>
> **Location.** The app uses location when a parent checks in at the car line, when teachers and staff check in at school, and
> when staff who have agreed answer an emergency alert (erased after 30 days). If a parent turns on automatic check-in, the app
> also uses location in the background, **even when the app is closed or not in use**, to notice arrival at the car line. It is
> optional and can be turned off at any time. The app does not keep a history of anyone's movements.
>
> **How it is used and shared.** Information is used only to run the school's services in the app. What each person sees depends
> on their role. We do not sell it, use it for advertising or track people across other apps. These companies process it for us:
> Supabase (database, sign-in and files), Resend (email), Expo, Apple and Google (notifications and sign-in), Apple Maps (drive
> times on iPhone) and Stripe (payments).
>
> **Children.** Students under 13 use the app only with a login given by a parent or the school, for school purposes. Parents may
> ask the school office to review or delete their child's information.
>
> **Security, keeping and deleting.** Information is encrypted as it travels, and the sign-in and school information kept on a
> phone is encrypted there. We keep information while the account is open and as long as school records require. To delete an
> account, open My profile → Delete my account in the app, or see https://www.khroyals.com/app-account-deletion. Records the
> school must keep, such as attendance and pickup records, may remain.
>
> **Questions:** info@khroyals.com or (256) 210-1343.

## Phase 5 — Future features and bug fixes

Ongoing after release; bugs reported in beta and after release go here too.

| Item | Owner | Status | Notes |
|---|---|---|---|
| Move from Supabase to AWS | Ben | Needs a decision | The plan is for the app to run on AWS in the end. The database moves as it is (plain Postgres on RDS or Aurora, with its functions and row-level security), but its 800+ `auth.uid()` checks assume Supabase's sign-in tokens, and sign-in, the data API, realtime (car line, alerts, chats), storage (10 buckets), the 7 Edge Functions and pg_cron jobs all come from Supabase. The move rebuilds those on AWS's own services, not Supabase's open-source stack hosted on AWS (Ben, Dec 4, 2026): Aurora PostgreSQL, Cognito, API Gateway and Lambda, AppSync Events, S3, SES and EventBridge Scheduler, set up with Terraform (`aws/terraform`, us-east-2); a rewrite behind `src/api/`. Built for 20–30 schools: each school keeps its own database (several to an Aurora cluster; a big school can have its own), Cognito user pool, files and live channels, behind one shared API and set of Lambdas that pick the school from the address and accept only that school's sign-ins. Data never mixes, and one school can be restored, moved or removed without touching the others. Migrations go to every school's database in turn, a test school first. Car line time is the peak, since most schools dismiss in the same hour: load test them together. **Started Dec 4, 2026** ([aws/README.md](aws/README.md)): every migration and the seed run unchanged on plain Postgres (`aws/db/compat.sql`); the API core answers like Supabase's data API (functions, table reads, files, live-update pokes, step-up MFA, Cognito linking, the scheduler for the 12 pg_cron jobs) and is tested end to end in `npm test`; the infrastructure is written as code in Terraform (`aws/terraform`, Dec 12, 2026: the Organization and its prod, test and backup accounts, break-glass and root sign-in alerts, the platform per environment, daily backups into a locked vault; `terraform validate` and `terraform test` pass); nothing is deployed. Next: the management account and the bootstrap and foundation steps (Ben; aws/terraform/README.md), the 7 Edge Functions as Lambdas, and the app's AWS backend in `src/api/`. It comes after launch: the app launches on Supabase (decided Dec 17, 2026). |
| CarPlay | Ben | Waiting on Apple | Built; needs Apple's CarPlay entitlement and a first look at the car screen in the simulator ([DEVELOPING §8](DEVELOPING.md#8-carplay)). |
| Royal News added by itself from the newsletter email | — | Option for later | Today an issue reaches the app only when someone with Send notifications pastes its Smore link (or writes it) in Royal News, so live still ends at Oct 30, 2026 (checked Dec 18, 2026). Smore has no public list or feed of the school's issues, so the plan is email: a receiving address on a khroyals.com subdomain (Resend's inbound email, one DNS record) subscribed to the newsletter in Smore, and an Edge Function on Resend's signed webhook that checks the email came from Smore, follows its View in browser link to the `app.smore.com/n/…` page and saves the issue with the existing importer (`import-newsletter/smore.ts`; the same link again updates it), then tells Send notifications holders it was added. Needs from the school: the DNS record, receiving switched on in Resend (check its price), and the address subscribed in Smore. Check one real issue first: Smore's emailed links may go through a tracking redirect. Until then, someone adds each week's link by hand. |
| Google traffic times for I'm on my way on Android | Ben | Needs a decision | Discuss with stakeholders whether it's worth the cost. Android has no built-in arrival time like the iPhone's Apple Maps (`modules/drive-time`), so Android phones use the distance estimate (`estimateMinutes` in `src/carline/onTheWay.ts`). Google's Routes API gives traffic-aware driving times: the phone would ask Google directly (its location goes to Google, never to the school's server; only the time goes to the school), with an API key locked to the Android app, made in the school's Google Cloud account with billing on and put into the APK at build time from a GitHub secret (never in the repo). Cost: Google's free monthly tier (5,000 requests for its Pro services; traffic-aware routes are likely Pro), then roughly $10 per 1,000 (check Google's pricing page). Refreshing every 2 minutes is about 16,000 requests a month for 100 Android families; asking Google on the tap and every 5 minutes (the distance keeping it current in between) is about 8,000, around $30. Falls back to the estimate when Google doesn't answer. |
| Employee time tracking | — | Not started | Teachers and staff already check in and out at school on their Planner (On-Site Attendance). Left: clocking in automatically on campus (a geofence like the car line's), and hours reports; needs the school's rules for hours and who sees them. |
| Tuition calculator | — | Not started | Links to the website's widget instead of running in the app. |
| Notification switches for Activities and Ask the School | — | Needs a decision | My profile has switches for groups, replies, Marketplace, Volunteer and school announcements; these two can only be held back by quiet hours. |
| Yearly upkeep | — | Recurring | Load the new school calendar (typed in by hand from the PDF), update the handbook, check the July 1 grade rollover, upgrade Expo once a year for new iOS and Android versions. |
| Service hours log (students) | — | Option for later | Students log service hours (where, what, a contact person), a parent or teacher confirms them, and the school sees totals against a requirement (National Honor Society, graduation). Builds on Volunteer's hours tracking. Stores new student data: add it to the student data review. |
| Digital student ID | — | Option for later | The student's photo, name, grade and a barcode for the library or lunch line, with Add to Apple or Google Wallet (the Wallet pass setup from event tickets carries over). Needs the school's ID number format and what scans it. |
| Reading log (younger grades) | — | Option for later | Minutes and books read each night; teachers see class totals and parents sign off weekly (like a Folder form). Stores new student data: add it to the student data review. |
| Blackbaud student records (read-only) | Ben | On hold: standalone for now | Not now (Dec 18, 2026): the school runs the app standalone; kept for later. Needs from the school: A SKY developer account and subscription key, the school's approval of the app in Blackbaud Education Management, a OneRoster key and secret, and how the app signs in: one school account (Grade Book Manager and Attendance Manager) connected once, or each family's own Blackbaud account. Kingdom Heights moves from FACTS to Blackbaud's school suite in 2027–28 (`scripts/student_system.mjs --system=blackbaud --switch`); WCA already uses Blackbaud. Built (Dec 2, 2026): records read live through the `student-records` Edge Function and never stored, links (`sis_link`), class sections (`sis_roster_import`), hourly missing-work and grade alerts keeping only ids, made-up records for test accounts, and the nightly OneRoster roster sync with the setup script for FACTS, Blackbaud or any OneRoster system. Left: the Blackbaud provider (grades, attendance, terms; its refresh token kept in the database under a lock), and checking the call budget (about 25,000 a day). Real grades wait for the student data review. [DEVELOPING → Student records](DEVELOPING.md#student-records-facts-blackbaud-oneroster). |
| FACTS class rosters on live | Ben | On hold: standalone for now | Not now (Dec 18, 2026): the school runs the app standalone; kept for later. Needs from the school: Someone at Kingdom Heights with the SIS Integrations right signs up in FACTS SIS (System → Configuration → SIS Integrations → OneRoster → API Export); FACTS's integration team sends a client ID and secret. Then run `scripts/student_system.mjs --system=facts` with them: students are linked by name and birthday and the class sections come from FACTS each night (fix the students it can't match). FACTS's published API has no grade book, so grades stay in the FACTS Family Portal; ask FACTS whether its SIS API's Gradebook access is open to the app, which a FACTS grades provider would need. Wait for the student data review before syncing real students. |

## Open decisions

- [ ] Who should see the people directory? Today every approved account sees every name and grade, Family
  accounts and off-duty substitutes included. Suggested: staff see everyone; others see staff and the
  children they're connected to. Screens that list people need checking with the change.
- [ ] Should people change their own name? Today anyone can, students included. Suggested: only the office
  changes names.
- [ ] Public App Store listing, or Apple's unlisted distribution? Unlisted is a normal App Store
  app that only opens from a link the school shares (it doesn't show in search); it needs a request
  to Apple. Decide with the school before publishing (Phase 4).
- [ ] Add notification switches for Activities and Ask the School? (Phase 5)
- [ ] Should Family accounts see the F.A.Q.s? They're at the bottom of Ask the School
  (`src/questions/FaqSection.tsx`), and Family accounts don't get the Ask the School tile. Ask the School
  shows them the F.A.Q.s under its message, so a link elsewhere would do it without opening Ask the School.
- [ ] (On hold: standalone for now) Blackbaud student records: should the app read grades through one school account connected
  once (Grade Book Manager and Attendance Manager roles; the server can read any student), or have each
  family link its own Blackbaud account (the server only reads that family's children)?
- [ ] (On hold: standalone for now) Who at the school can approve the app in Blackbaud Education Management and make the OneRoster
  key, and does the SKY API subscription cost anything at the school's call volume?

## Already built

Working in the app and on the server today.

| Area | Feature | What it does |
|---|---|---|
| Accounts | Passwordless sign-in | Email a 6-digit code (10 min); new accounts wait for admin approval |
| Accounts | One device at a time | Logging in on a phone or computer signs the account out everywhere else (said before logging in); each sign-in works only from the device that made it. A computer can be linked to the phone for the day with a code from My profile → Use on a computer, so the phone stays signed in with its alerts |
| Accounts | Shared phones | When an account leaves a phone (signed out there, by another device or the server, or another family signs in), everything of theirs goes: Folder papers, messages, notices, photos, the car screen's pass and the open screen. Automatic check-in turns off, and back on only if the same parent signs in there again. Losing the connection never signs anyone out |
| Accounts | My profile | The Profile tab (in place of More; the top bar keeps only the bell): your photo and name, then a Settings-style menu for name and photo, children, vehicles, notifications and quiet hours, emergency alerts, About the school and feedback |
| Accounts | App tour | The first time someone opens the app, it dims the screen and points at each thing in turn (the Main Page's switch, Folder, Admin portal and every tile they have, then the tabs and the bell) with a sentence about it, with Back, Next and Skip; again any time from My profile → Take the tour |
| Accounts | My children | Parents edit photo, bio, birthday, allergies, health notes; grades move up every July 1 |
| Accounts | Family accounts | Grandparents and relatives get car line, Volunteer, Activities; kept out of groups, Marketplace, Student, Ask the School |
| School site | Website content in-app | All 23 pages, 55 news posts, home page and videos imported from khroyals.com |
| School site | News | News articles (Apps → News) |
| School site | Calendar | 2026–27 dates, "Show past events" toggle, group calendars |
| School site | Share the app | My profile → Share the app (once its own tab): a school pass with the shield in its QR code; share the app, website, calendar or latest Royal News; share, copy or save the pass as an image |
| School site | Handbook | The table of contents with each section folded until tapped; search opens and highlights every section it's in; works signed out |
| Royals Connect | Groups | The Connect tab: your groups with what's new in each, + New group for staff, more groups to join. Chat, Discussion Board, Announcements and Q&A styles, each action's "who can" set separately |
| Royals Connect | Grade chats | A parents' chat for every grade, K2 to 12th: each June parents move into their children's new grade's chat, last year's is archived for a year and then deleted. Never teachers; admins with Groups moderate them without being in them |
| Royals Connect | Moderation | Lock, approval queues, slow mode, quiet hours, mutes, pinning, audit log |
| Royals Connect | Report and block | A long press on anyone else's message in any chat (groups and replies, class, team and Volunteer chats, Ask the Teacher, Ask the School) offers Report, with a reason, and Block. Reports go to the people who run Connect at once (Reported messages: remove it or dismiss the report, in the activity log); the reporter isn't named to the writer. A blocked person's messages are hidden in every chat and their notifications stop (not alerts or announcements); My profile → Blocked people unblocks |
| Royals Connect | Chat bubbles | Every group reads like texting, whatever its style (Group Chat, Discussion Board, Announcements, Q&A): the group's card on top (its picture, name and what it's about), then bubbles with yours on the right and the newest at the bottom, each person's messages run together under their name and the time; reactions, polls, replies and moderating are a long press away. Volunteer, class and team chats look the same, and tell the people in them about new messages (close-together ones as one, with a "new" count on the way in and a bell to mute each one on your phone). Members mute a group on their phone (an hour, 8 hours, a week or until they unmute it) from its bell icon. The + on the message box sends photos, videos and PDFs in every chat, and in a group makes a poll, an event with Going / Maybe / Can't go, or a sign-up list for who's bringing what (the events you're going to and the lines you take show on your Planner). Ask the Teacher and Ask the School use the same bubbles, and a group or chat you have open doesn't pop up its own new messages |
| Forms | Permission slips, releases and acknowledgments | Teachers send to their classes, coaches to their activities' sign-ups and the office to grades or the school; parents sign once per child (either parent counts), senders see who has signed and send reminders, and record fees paid |
| Forms | Excused Absence (Forms to Send to Office) | Parents report absent, late or leaving early with a reason from the Forms app; the office and teachers are told, see it on the roll and under Sent to the office, and the office marks it seen; parents attach a doctor's note (photo or PDF) that only they and the office open |
| Families | Lunch visits | Parents and linked family pick a child by their photo and book a lunch time from a week calendar of open times after reading the allergy notes and rules; the office sets times, capacity and closed days; staff see who's coming |
| Admin portal | App usage | Which apps people open and how often (7, 30 or 90 days): active people today, this week and this month, by role and per day, and every app's people, opens and days used; counts only |
| Royal News | A/B tests | Two versions of the Planner's Royal News button, about half of people on each; counts who saw, opened and read to the end, and says when one is really ahead; started and stopped by staff with Send notifications. Built to reuse for other tests |
| Royal News | Write or paste an issue | Staff with Send notifications write an issue in the app or paste the newsletter's text, besides adding it from its Smore link |
| Royals Connect | Hide, archive, delete | Members hide a group from their own list; owners archive a group (gone for everyone else, restorable) and delete an archived one for good |
| Royals Connect | Auto-membership | Rules add people by role, grade, section, team or club, plus their guardians |
| Royals Connect | Post stats and following | Who saw each post, opens, reactions; follow a post for reply notifications |
| Car Line | Parent check-in | Check In with a location check, pickup numbers, saved vehicles (a button under Check In switches today's vehicle, even while in line), and the traffic flow map with each family’s line (blue for K2–K4, red for K–12th) |
| Car Line | Automatic check-in | Geofence checks children in on arrival; skips no-school days |
| Car Line | Duty board | Live board for staff, "Picked up" with Undo, daily pickup record; a late update never puts a picked-up child back in line, it catches up by itself after a lost connection and says "Not updating, as of 3:04 PM" until then |
| Car Line | Big-screen board | Staff open it on a TV or monitor (Big screen): every car that checked in today, live, with pickup number, child, vehicle and minutes waiting; yellow ripples spread from the Kingdom Heights shield when a car checks in; on a child's birthday a crown hangs off their name and a fanfare (confetti, trumpets, Happy Birthday card) plays when they're announced; the week before Thanksgiving, leaf piles fill the bottom corners and a turkey pops out to gobble for each car, the week before Christmas break, snow piles, falling snow and a snowman saying Merry Christmas; the weeks before Fall Break (acorns and a squirrel) and Spring Break (sand, shells and a crab); and holiday scenes the school day before and the day of Labor Day, Veterans Day, MLK Day, Valentine's Day, Presidents' Day, St. Patrick's Day, Easter, Mother's Day and Memorial Day; car line leads and the office switch any of these (and birthdays) off for every screen in Car line settings; picked-up rows grey out and drop below the line |
| Everywhere | Screen readers, contrast and text size | VoiceOver and TalkBack can reach and name every button, box and switch, pop-up sheets included; text is dark enough to read at each school's colors; boxes, buttons and cards have an outline that's easy to see; the main screens fit the phone's largest text size; the board's snow holds still when less motion is asked for |
| Car Line | Drawn holiday scenes | The big screen's break and holiday scenes use the app's own drawings in the school's colors (a squirrel, a turkey, a snowman, an eagle and more) instead of emoji, so they look the same on every TV |
| Car Line | Pickup emails | Every parent is emailed who picked the child up, which staff member released them, and when (undo within a minute cancels it) |
| Car Line | Approved pickup people | Parents (or the office) let another account holder pick a child up, for today, until a date, or until removed; at most one mother and one father per child |
| Car Line | Show it on a TV | Open the web app's `/tv` page on a TV: it shows a 6-digit code. A car line lead or the office types it in Car line settings, and the TV shows today's board with nobody signed in on it. It goes back to a code when the line is over or someone taps Stop |
| Car Line | I'm on my way | Parents and pickup people tap I'm on my way (from an hour before the line opens): the app works out when they'll arrive (Apple Maps' driving time with traffic on an iPhone, an estimate from the distance elsewhere) and sends only that time, again every two minutes while the Car Line screen is open; car line staff and the big screen see who's on the way, soonest first, with pickup number, vehicle and "about 3:12 · 6 min"; checking in clears it |
| Car Line | Pickup display for students | *For students* on the duty board: a screen where children line up, for a class or some grades. Each child is green when their car is in line, yellow once their parent taps *I'm on my way* (with the minutes) and red until then. It leaves out children who have gone home, are absent, or are staying for an activity or extended care |
| Car Line | On my way from the car | CarPlay and Android Auto have *I'm on my way* beside *I'm here*, and a way to take it back. The time is worked out in the car and only the time is sent. CarPlay waits on Apple (see CarPlay above) |
| Car Line | Pickup transfers | A parent hands a day's pickup (today or up to 60 days ahead) to another approved adult found by name; they accept or decline in their Car Line, and once accepted only they can check the child in until a parent cancels or they say they can't make it |
| Car Line | Checking who has come | Anyone picking up has *My pickup code* in Car Line, a QR code that changes every few minutes. Staff in the car line, at a field trip check-out or at the office scan it (or type it, or check a photo ID) and see the person's photo and that they're on the child's list before releasing the child |
| Car Line | Custody marks | On a student's page the office can make staff check who takes that child, with a note on what to do. No one can release the child in the car line, at check-out or at the office without that check, and only the office can mark how that child went home (walked, drove, bus or other). The page keeps the last releases: who took them, how staff checked, and who released them. Families never see the mark |
| Students | Check in & out | The front office checks students in when they arrive late and out when they leave early (Classes → Check a student in or out), with a reason, and only to someone on the child's pickup list; parents and the child's teachers are notified |
| Students | Class attendance | Teachers take roll for their classes (present, late, absent; mark the rest present), see the office's late arrivals and early check-outs on it and get a notification for each; the office sees every class's roll and can take it for a teacher who's out |
| Activities | Event tickets | Leaders sell tickets for an event (kinds, prices, limits, sales close); parents, staff and family pay by card, Apple Pay or Google Pay on Stripe's page; tickets in My Tickets with a QR code and Apple / Google Wallet; scanned at the door, once each |
| Activities | Ticket refunds | From *Sell tickets*, leaders refund some of an order's tickets, all of them, or everyone when an event is cancelled. The money goes back to the card, the tickets stop working at the door at once, and the buyer is told |
| Students | Substitutes | Teachers (their classes) and the office (any class) schedule a Substitute or another teacher with days, hours and sub plans; only during those hours the sub takes the class's roll, sees the office's check-ins, reads the plans, runs field trip check-out, sees the car line board and gets critical alerts; otherwise a Substitute account is closed |
| Students | Event check-out | In Classes, below the classes: teachers, coaches and directors check each student out of a field trip, class event or Activities event to someone on their pickup list, and see who's still waiting before they leave; parents are notified |
| Students | Turning in work | Students turn in files or photos of their work for a class assignment; the class's teachers see who turned in what (late marked) and Download all as a ZIP |
| Students | Study practice | A deck as a quiz, matching or typing, with a score and the cards missed; nothing saved |
| Students | Daily verse | The verse and a thought for the day on students' Planner, written ahead in Announcements, one day at a time or loaded from a spreadsheet |
| Students | Help sessions | Teachers offer extra help for their classes; students book a spot; the teacher sees who's coming |
| Students | My schedule | Class times and rooms set by the teacher or office, plus the blocks the office sets for a student (speech, lunch, reading help); the week in the Student app and Now / Next on students' Planner |
| Students | Hall Pass | A teacher sends a student checked in to their class to another teacher or staff member; both see a timer until the other confirms they arrived, and the sender is told |
| Students | Hall Pass to the nurse | The office marks the school nurse; sending a student to the nurse asks why (sore throat, headache, upset stomach, surface injury, head bump, vomiting, breathing issues, medication) and the nurse's notification and pass lead with it |
| Students | Student schedules | Where each student should be, when and with whom: their classes plus times of their own (speech, lunch, reading help) the office loads from a CSV file (after seeing which student each row is and what it replaces) or adds by hand; Hall Pass shows and suggests from them |
| Students | Missing work and grade alerts | Needs attention on the Student app and Planner, and a notification to the student and parents for newly missing work or a class under 70% |
| Students | College & Career | 9th–12th graders' checklist, test dates, and transcript requests the counselor sends (College counseling permission, or the College counselor role directors give to faculty). Scholarships and grants for chosen grades or students, who are told and mark them applied or won; the counselors see each student's progress (this year's steps, steps left from earlier years, applications) |
| Students | Tell Someone | Students report bullying or safety worries, with or without their name, to the Safety reports holders; an in-danger-now box with 911 and 988 |
| Accounts | Approved accounts only | The app opens on the Kingdom Heights welcome screen (Log in / Create account) and shows nothing else until an approved account signs in; new accounts wait there for the office, can add their name, and the app opens when they're approved |
| Accounts | Duplicate children | One record per child: same name and birthday is refused; likely matches (typos, nicknames, birthday, grade) are shown to the office, which links the parent to the existing child |
| Car Line | Car line settings | Spot, radius and hours set by leads and the office |
| Car Line | Android Auto | Car-screen status and "I'm here" button |
| Alerts | Location with answers | Staff agree once; answers then carry GPS and the Wi-Fi access point, placed on the Alert map (in Alerts) for senders, who tap a person to see it and open it in Maps; erased after the alert |
| Alerts | Critical alerts | Templates for weather, lockdown, hold; staff answer "I'm safe" / "I need help"; live roll call and all clear. Every active alert stays up until it's answered or cleared; if the school can't be reached, the app says **Unable to verify**, keeps the last confirmed alert with its time and keeps trying. Substitutes on duty answer them too, and a call for help stays on the roll call after their shift ends |
| Alerts | Ready for alerts | A phone counts as ready only once the school has confirmed it for whoever is signed in; until then the app rings by itself. A registration that fails is tried again by itself and whenever the app is opened, and My profile → Emergency alerts says what's wrong. Before sending, the sender sees how many of the others have a phone set up (their own never counts, nor a phone whose owner turned notifications off, once the app has been opened again), or that it couldn't be checked; an alert the server didn't confirm says it may not have gone out |
| Activities | Sports, theater, music, art, clubs | Seasons, schedules, follow, sign-ups with coach approval |
| Activities | Coaches add events and post volunteer help | Coaches and directors add events from the Activities home or their activity's page, and post opportunities and start events in Volunteer like Volunteer Leaders |
| Activities | Events and RSVPs | Countdown carousel, directions, Going / Not going, attendance for coaches, team photos |
| Activities | Team pages | Each activity's page in tabs (Home, Schedule, Board, Roster, Photos, Chat): the coaches' bulletin board with pinned posts, the team roster with parents, a chat for the team's parents and coaches, and a photo album each school year |
| Marketplace | Buy and sell | Terms gate, photos, Dibs or Offer with one counter, deal card |
| Volunteer | Activities-style look | Banner art on every opportunity, details in section cards, and a clapping celebration on Say Yes! |
| Volunteer | Time slots | An opportunity can run at several times, each with its own spots, sign-ups and check-in; one card in the list, slots to pick on its page, and leaders add more later |
| Volunteer | Cover photos | Whoever posts an opportunity or starts an event puts their own photo on its card and page (and changes or removes it later); otherwise the card keeps its drawing |
| Volunteer | Opportunities, item requests and events | Leaders post, "Say Yes!" sign-ups with spot limits, item requests people pledge toward with quantity progress, chat per opportunity, events (Harvest Fest) holding their opportunities on one card, in the leader's order |
| Volunteer | Invites | Leaders invite people by name (with a note) to help with an opportunity, or post one only for the people they invite; each answers Say Yes! or Deny, the leader is told and follows each one (waiting, said no, said yes, checked in, done), and after a no invites someone else or deletes the draft |
| Volunteer | Check-in and analytics | Volunteers scan the leader's QR code (one per opportunity, or one for a whole event) when they arrive and when they're done (reminded as it starts); leaders mark who came, no-shows and hours; Volunteer Leaders and directors see hours, show-up rate, unmarked shifts and who's doing a lot, for the last 30 days, this or last school year or all time; everyone sees their own hours |
| Ask the School | Questions | Ask and follow up; routers assign to staff; ages turn amber and red |
| Ask the School | Your questions and F.A.Q.s | Your questions with the school's latest answer right under Ask a question, then every F.A.Q. below |
| Student | Student app | A dashboard for each child (a drop-down at the top, oldest first) or the student themselves: general information (tap the photo to take, choose or remove it), attendance this school year (tap absences, times late or left early for those days), and grades with the overall average and letter; each class opens a graph of its average through the semester or year to date and every grade. Read live from the school's student information system each time and never stored (made-up records on test accounts; standalone, so no real system is connected). Parents read each child's messages with teachers |
| Student | Student system setup | `scripts/student_system.mjs` connects a school to FACTS, Blackbaud or any OneRoster system (its keys, a check, its name and families' portal in the Student app) and runs again to move it to another one; each night the class sections and student links come from that system. Not used at Kingdom Heights (standalone, Dec 18, 2026) |
| Student | Ask the Teacher | Students message the teachers of their classes; teachers reply or start a conversation; parents and admins with Student messages can read |
| Student | Ask the Teacher for parents | Parents message their children's teachers about each child (both parents and the teacher write; the child doesn't see it); teachers start one with a student's parents too |
| Student | Assignments | Teachers assign work to a class; students add their own, sorted overdue / today / coming up, and check them off privately |
| Student | Study | Students' own class notes (saved as they type, filed by class, searchable) and flash cards: decks typed in, pasted as a list or made from a note, studied with spaced repetition (missed cards come back today, known ones later) or flipped through; private to the student |
| Communication | Announcements | Staff with Send notifications send a push and bell notification and/or a full-screen splash page (an uploaded graphic or a template) to everyone, roles, grades, academies, classes, a group or people, now or scheduled; tapping opens a screen in the app; the composer shows what people will see as it's written, with quick starts (early dismissal, reminder, event, celebration); counts of who opened and saw it |
| Communication | Bulletin boards | The Boards tab (once Connect): a main board for each academy and one for every teacher, decorated like a classroom's (background, border trim), with notes and student work pinned up, a strip of class photos, the teacher's announcements and a parent chat |
| Staff | My calendar | In Calendar (School / Mine at the top; staff view opens on Mine). One list: teachers' and staff's own events, the games they're going to (moved or cancelled games follow), and their class students' games and performances to star ("I'll be there" tells the students and parents) |
| Calendar | Subscribe and Add to calendar | Everyone subscribes once in Google, Outlook, Yahoo or Apple Calendar to a private, self-updating link (school calendar, own events, children's activities); single events add with one tap. No student names leave the app |
| Everyone | Feedback | Anyone approved reports a problem or suggests an idea (where in the app, details, phone and app version) and sees the status and the team's reply; the IT role triages (status, priority, reply) and groups reports into student workshops |
| Admin portal | Classes | Class sections with their teacher and students, for Ask the Teacher and Assignments |
| Folder | Assigned documents | A bi-fold folder in the school's colors at the top of the Main Page, closed until tapped; it opens to the left over a blurred page and closes with a tap outside; the newsletter's latest issue first (the issue itself, scrolling inside its paper), then teachers' notes and class bulletins, then the forms to sign, as a stack of papers; swipe through them, tap to read and sign, swipe up or Remove to take one out; signed, expired and removed papers stay under Done & removed for 30 days |
| Folder | Class bulletins and teacher notes | Teachers post bulletins to their classes and write notes to one student's parents, from Classes; they land in those parents' Folders, and teachers see how many have read each. Up to 6 pictures, PDFs and links on each: the first picture fills its paper in the Folder, whole (a flyer reads without a tap), and opens full screen from the note, PDFs and links open in the in-app browser |
| Folder | Message a teacher | The open Class Folder's + opens Ask the Teacher's conversations with the child's teachers (or Excused Absence); teachers see those conversations under the Folder's From parents, above the notes parents wrote before |
| Notifications | Bell page | Inbox of everything sent to you, swipe to delete, clear all |
| Notifications | Messages | The chat icon beside the bell: every conversation you're in, newest first (groups, class, team and Volunteer chats, Ask the Teacher with a student or a child's parents, Ask the School), each with its last message, how many are new and whether you muted it; All / New, and a red count of conversations with something new. Mark all read (here and on the Connect tab's groups), or long press one to mark it read without opening it. Class, team and Volunteer chat messages buzz the phone but stay off the bell page: Messages counts them. A + in its header starts a conversation: a teacher, a student or a student's parents, your child's teacher, or Ask the School |
| Admin portal | People & access | One screen for people and admin access: tap someone for their page (account, admin role with what it allows, single permissions, director, duties including the activities they coach, what they can do, family links from either side); the Admin roles tab keeps the roles. Admin roles go on parents too. Authenticator-app code required |
| Admin portal | Authenticator resets | Lost your authenticator? on the code screen asks the school; Administrator, IT or a director checks it's the person in person or by phone and resets it (every authenticator removed, signed out everywhere, emailed, in the activity log). A director's needs another director; `scripts/mfa_reset.mjs` is the break glass |
| Accounts | Delete my account | Anyone deletes their own account in My profile (or while waiting for approval) by typing DELETE: login, profile, posts and comments go; a student with parents in the app loses only the login; directors hand the role on first |
| Accounts | Student logins | Parents (or the office) give a child their own login by adding their email; the child is emailed how to sign in and keeps their classes and links |
| Photos | Photo gallery | Staff start albums by category, for everyone or staff only; everyone who can see an album adds photos to it, and browses and searches them by school year (Apps → Photos, Latest Photos on the Planner). Teachers, staff and admins remove any photo with a reason (school guidelines, not appropriate, no photo permission, wrong album, duplicate or blurry, or a note), and the person who added it is told |
| Photos | Grade and event albums | Every grade K2–12th gets an album a week before each school year starts; only that grade's students, their parents and staff see it, and families keep it until their account is deleted or they (or the office) take it off. Volunteer and school calendar events can get an album when they're made |
| Planner | Two weeks a day at a time | The date and a greeting, then each day: the uniform (folds away, remembered on the phone), assignments, a card per child, events, activities, volunteering and car line hours; then the Royal News button (the newsletter's masthead), Coming Up and Latest News |
| Planner | Needs you today | Teachers and staff see what's waiting on them across the apps (roll to take, questions, absence reports, volunteer shifts to mark, approvals, feedback) and heads-ups (students out today, a sub with their class, lunch visitors), each opening its screen |
| Everyone | Settings behind the gear | Each app's settings and running tools sit behind one gear in its header, shown only to those who can use them |
| Planner | Royal News archive | Every newsletter issue in the app (sections, pictures, links); staff add one by pasting its Smore link |
| Planner | Dress-up days | Staff add Spirit Week themes (per day, optionally by grade); the Planner shows them above the uniform |
| Admin portal | Students | Add children, approve family requests |
| Admin portal | On-Site Attendance | The dashboard's top card: everyone at school now (staff, faculty, visitors, students), where the students are, and after dismissal who isn't sent home yet; the office's screen lists names, checks staff in and out, and runs the visitor desk |
| Staff | Checking in at school | Teachers, staff and substitutes check in on their Planner when they arrive (only at school) and out when they leave |
| Staff | Going home | The class roll's Going home view: how each student left (car line, office, check-out lists and extended care fill in by themselves; the teacher marks Walked, Drove, Bus or Other) |
| Staff | Extended care | The office sets which students stay which days and who runs it; extended care staff release each child from a daily check-out list, only to someone on the pickup list |
| Accounts | Apps by user type | Each kind of account gets its own Main Page: parents; students (their own set, three across, College & Career from 9th grade); Family accounts and substitutes (only their apps); teachers and staff (the Standard / Staff switch). The Student tile is only for students and people with children here |
| Staff | Standard / Staff view | Teachers, staff and admins switch the Main Page to Staff: Alerts, Classes, the Admin portal and the staff versions of Car Line, Calendar, Forms and Ask the School, marked in gold; coaches add Activities events and post in Volunteer. Everyone else has a thin gold bar across the screen in the switch's place |
| Staff | Classes | One app for a teacher's classes: each class's roll and assignments, messages from students (Ask the Teacher), substitutes and check-out lists; the office's every-class roll, check in and out, and reported absences at the top |
| Admin tools | In their apps | Sending a notification is on the bell page, routing questions in Ask the School (All questions), the Alert map in Alerts; each asks for the authenticator code right there, and the Admin portal (people and access) lists the ones an admin holds |
| Builds | iPhone app on TestFlight | Version 1.0 builds with date build numbers go to the Core 4 and KH Faculty Beta 1 testers with a What to Test note, through Beta App Review ([DEVELOPING §9](DEVELOPING.md#9-testflight-iphone-testers)). Latest: 2026.1224.322, sent to both groups Dec 23, 2026 |
| Builds | Web, Android and iPad | The KH Royals test APK builds on every push to `main`. The web app builds with `expo export` and still needs a host. On iPads and tablets, pages sit in a centered column with five Main Page tiles across |
