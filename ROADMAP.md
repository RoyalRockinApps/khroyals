# Roadmap

What's still to do on KH Royals, and who owns each item. Build and setup steps
are in [DEVELOPING.md](DEVELOPING.md).

**How to use it**

- **Claim an item:** put your name in **Owner** and commit. Leave Owner as `—` if
  nobody has it yet.
- **Status:** `Not started`, `In progress`, `Blocked: <on what>`,
  `Waiting on <who>`, `Needs a decision` or `Recurring`.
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
2. **[Full integration](#phase-2--full-integration)** — next; connects the school's systems
3. **[Beta fielding](#phase-3--beta-fielding)** — a group of families and staff use it
4. **[Full release](#phase-4--full-release)** — the app stores, for every family
5. **[Future features and bug fixes](#phase-5--future-features-and-bug-fixes)** — ongoing

## WCA setup

Westminster Christian Academy's app (`schools/wca`, built from this codebase with `SCHOOL=wca`; the old
RoyalRockinApps/wca repo is no longer used). Its Supabase project (`nnbhslmvgabygvhugqfm`, separate account)
has every migration; nobody has an account yet.

| Item | Owner | Status | Needs | Notes |
|---|---|---|---|---|
| WCA's first director | — | Not started | Who runs WCA's app | They sign in once, then `SCHOOL=wca SUPABASE_ACCESS_TOKEN=… node scripts/supabase_setup.mjs --director=<email>` (DEVELOPING §5). |
| WCA sign-in and email | — | Not started | WCA's own email (SMTP), Google/Apple sign-in, a Resend key | Same steps as Kingdom Heights (DEVELOPING §5) on WCA's project; free Supabase email sends a link, not a code, and only a few an hour. |
| School calendar | — | Not started | WCA's 2026–27 calendar | `schools/wca/content/site/calendar.json` is empty; the office can add dates in the app. |
| Dress code on the Planner | — | Not started | WCA's uniform guide | Fill `schools/wca/uniform.ts` (and pictures in `uniformImages.ts`) like Kingdom Heights'. |
| Family handbook | — | Not started | The handbook PDF | `SCHOOL=wca swift scripts/import_handbook.swift <pdf>`, then list its sections in `schools/wca/handbookOutline.ts`; the Handbook tile appears once it has pages. |
| Car line spot and traffic map | — | Not started | Which campus and where cars line up | The pickup zone starts at the Lower Campus (375 Mt. Zion Rd.); car line leads move it in the app. Add a traffic map in `schools/wca/carline.ts` / `carlineMap.ts`. |
| Newsletter | — | Not started | What WCA sends families | WCA News imports Smore newsletters; adjust if WCA uses something else. |
| App store accounts and push | — | Not started | WCA's Apple and Google accounts | Its own listings (`org.wcahsv.app`); same steps as Kingdom Heights (DEVELOPING §7, §9 with `SCHOOL=wca`). |

## Clean start (Kingdom Heights live)

The live project is wiped and rebuilt from scratch, so the real onboarding is tested end to end before families
join (decided Dec 17, 2026). Pat and Ben join first as ordinary parents, then their wives, using only the whitelist.
Work the rows top to bottom; **nothing is wiped until the owner says go** (step 7). The whitelist and support mode ship
switched off (a `whitelist_only` setting), so pushing them changes nothing on live until step 7 turns them on. The
whitelist is loaded on live at step 7 from Beta testers below.

| # | Item | Owner | Status | Notes |
|---|---|---|---|---|
| 1 | Resend domain | Pat | In progress | NET's Resend account is set up. Verify `khroyals.com` (Brenton adds the TXT and MX records in Squarespace; don't touch the school's Google mail records), with the school's written OK to send from it. |
| 2 | Email through Resend | Pat, then an agent | Not started | Each project: custom SMTP (`smtp.resend.com`, 465, user `resend`, the API key), `RESEND_API_KEY` function secret, higher email rate limit, `node scripts/supabase_setup.mjs`. Then an agent moves Kingdom Heights' `email_from` to `noreply@khroyals.com` (a `supabase/schools/khroyals/` migration). |
| 3 | Supabase Pro and a backup | Pat | Not started | Pro for the NET organization (backups, no pausing). Take a manual backup right before step 7. |
| 4 | Whitelist: only invited emails get in | Agent | Built, off | A private list of allowed emails (`app.allowed_emails`: email, name, an optional set role, who added it). Signing up with any other email is refused before an account exists (Supabase's before-user-created hook, plus a check in `app.handle_new_user`; Apple and Google sign-in too, so Hide My Email addresses need an entry). Admins with `people.approve` add, change and remove entries (Admin portal → Who can sign up), one by one or pasted from a spreadsheet; removing one blocks new sign-ins only. **Leaving:** when someone leaves the school the office removes their entry and takes their role away (or deletes the account), which signs them out; the plan for a new hire is in Rollout order below. An entry with a set role (Rachel as Director, Brenton as Administrator) skips step 4b. DB tests: unlisted refused (email code, Apple, Google), listed let in, case and spaces ignored. App Review's reviewer account needs an entry too. Built Dec 17, 2026 (`app.allowed_emails`, `public.hook_before_user_created`); step 7 switches it on. |
| 4b | Choose your role, approved by the school | Agent | Built; one part left | On first sign-in a listed person picks what they are: Parent, Teacher, Staff, Family (grandparent or relative) or Substitute (`role_requests`). Until it's approved they have the basic role: the school's public screens (calendar, news, Royal News, handbook, menu) and their profile, nothing with other people's information. My profile shows the role and its status: waiting (with the date asked), approved, or declined with the reason, and lets them ask again or ask for a different one. Approvers are told of each request and the person is told the answer. The office approves, declines (with a reason) or changes it (approves a different role than asked, e.g. Staff → Teacher): anyone with `people.approve` (Office, Administrator, Director), every kind. Each decision is in the activity log. Admin roles and duties are never chosen, only given (ROLES.md). A parent's children still go through the office's existing child requests. Replaces Waiting for approval and the pending-accounts queue. Built Dec 17, 2026: the waiting screen is the role picker and its status, and requests show in People → Needs approval. **Left:** the basic role's browsing (public screens while waiting); today the waiting screen still covers the app. |
| 5 | Support mode: an hour of full access | Agent | Built | For the people the server lists as support (`app.support_people`, set only by the service role, never from the app): My profile → Support mode, a switch that asks for the authenticator code (`aal2`) and lasts one hour (`app.support_until`; ends early when switched off or signed out). While on, `app.has_permission` and `app.is_director` answer yes, so every admin tool works; a banner shows the time left. Every switch on and off is in the audit log, and each action while on is logged as done in support mode. Never for students or substitutes (demo accounts are never listed). Off, they're ordinary parents. Built Dec 17, 2026; it changes permissions only, so screens that go by the kind of account (staff tools) still treat them as parents. |
| 6 | Wipe script | Agent | Not started | `scripts/clean_start.mjs`: a dry run by default that counts what would go; `--go` needs the project ref typed back. Deletes every account (auth users, profiles, children, groups, posts, chats, files in every bucket, forms, car line history, notifications, push tokens, sessions, audit entries) and keeps the schema, settings, admin role definitions, academies, the school calendar, Royal News issues, dress-up days and lunch times. Keep list approved by Pat (Dec 17, 2026). Needs a change to `app.keep_a_director` (the last director can't be removed today): the director after the wipe is Rachel Ballard (Beta testers below). |
| 7 | Wipe live | Pat says go | Not started | After 1–6 and the backup. Run the wipe, switch on the before-user-created hook (Supabase → Authentication → Hooks → Postgres function `public.hook_before_user_created`), switch `whitelist_only` on, then load the whitelist from Beta testers below (Rachel Ballard as Director), and add Pat and Ben as parents and to `app.support_people`. |
| 8 | Onboard from scratch | Pat, Ben | Not started | Each signs in with the emailed code, picks Parent (and sees it waiting in My profile), has it approved, adds their children (office approval in support mode), sets up the car line, and tries every parent screen; then the wives are added to the whitelist and linked as the other parent. Note every rough spot in the Feedback app. |

### Rollout order

1. **Rachel Ballard (Director) and Brenton Calvert (Administrator)** first, with their roles set on the whitelist. Pat and
   Ben join as parents the same day and test the parent side.
2. **The office manager** next, with the Office role set on the whitelist (who: still to name). Pat or Brenton walks them
   through approving, declining and changing a role request, adding someone to the whitelist, and approving a parent's
   children.
3. **Faculty and staff in small groups** (a staff meeting works): the office manager adds them to the whitelist, each signs
   in and picks Teacher or Staff, and the office manager approves them on the spot. That's the training for the next step.
4. **A new hire later:** the office adds their email to the whitelist, they sign in and pick their role, and the office
   approves, declines or changes it. Duties (nurse, car line lead) and admin roles are given after they're in.
5. **Families** once the beta is done: the same flow, picking Parent, then adding their children.

### Beta testers

Faculty and staff who agreed to beta test (list from Pat, Dec 17, 2026). They go on the whitelist at step 7 with the
role below; what each allows is in [ROLES.md](ROLES.md). Each picks Teacher or Staff on first sign-in (step 4b) and Rachel or
Brenton approves it. **Needs:** who gets a duty or admin role (school nurse, car line lead, Office) so it can be given after they
join. This repo is private; if it's ever made
public, move this list out first.

| Name | Email | Kind | Admin role or duty | Notes |
|---|---|---|---|---|
| Rachel Ballard | rballard@khroyals.com | Admin (set) | Director (set) | The school's director (the database needs at least one). |
| Brenton Calvert | bcalvert@khroyals.com | Staff (set) | Administrator (set) | Lead IT. Administrator is everything but managing admins, deleting accounts, Tell Someone reports and College & Career, and it includes IT's bug reports and the Alert map. Also adds the Resend DNS records (step 1). |
| Ashlee Rodgers | arodgers@khroyals.com | Picks at sign-in | — | |
| Bianca Hughes | bhughes@khroyals.com | Picks at sign-in | — | |
| Cathy Jones | cjones@khroyals.com | Picks at sign-in | — | |
| Daniel Jackson | djackson@khroyals.com | Picks at sign-in | — | |
| Dawn Kreusser | dkreusser@khroyals.com | Picks at sign-in | — | |
| Harriett Watson | hwatson@khroyals.com | Picks at sign-in | — | |
| Jeff Lombard | jlombard@khroyals.com | Picks at sign-in | — | |
| Jennifer Winebrener | jwinebrener@khroyals.com | Picks at sign-in | — | |
| Karla Murphy | kmurphy@khroyals.com | Picks at sign-in | — | |
| Kendrick Epps | kepps@khroyals.com | Picks at sign-in | — | |
| Massah Patrick | mpatrick@khroyals.com | Picks at sign-in | — | |
| Stella McCall | smccall@khroyals.com | Picks at sign-in | — | |
| Laura Simmons | lsimmons@khroyals.com | Picks at sign-in | — | |
| Kelly Wynn | kwynn@khroyals.com | Picks at sign-in | — | |
| Cheryl Bennett | cbennett@khroyals.com | Picks at sign-in | — | |
| Pat Guettler | patguettler@gmail.com | Parent (picks at sign-in) | Support mode | Plus his wife, added as the other parent. |
| Ben Nelson | b2mustang@gmail.com | Parent (picks at sign-in) | Support mode | Plus his wife, added as the other parent. |

## Phase 1 — RFI development

Done. The app was presented to Kingdom Heights, and the school wants it, so no proposal package was
needed. What the presentation showed is under [Already built](#already-built).

## Phase 2 — Full integration

Starts now that Kingdom Heights wants the app. Most items need the school's systems, documents or sign-off.
The first three come first: the agreement, the school's developer accounts (slow to
set up) and a private repo. Do the data review before real grades come into the app (from Blackbaud, 2027–28).

| Item | Owner | Status | What's needed from the school | Notes |
|---|---|---|---|---|
| Agreement and ownership | Ben | Not started | Agreement on who owns the code and data, a data-privacy agreement and support terms | Settle first. |
| School-owned developer accounts | — | Not started | Apple Developer enrollment as an organization (needs a D-U-N-S number, which can take a couple of weeks) and a Google Play account | Start right away: TestFlight and push notifications depend on it. Every school publishes its own app under its own accounts (Apple guideline 4.2.6; README → Schools), so each new school does this too. |
| Web app hosting | — | Not started | Where the school's web app should live (a school address like app.<school domain>) | The GitHub Pages deploy was removed when the repo went private (Pages needs a paid plan for private repos). Until it's hosted again the web app and the computer link to a phone aren't reachable. Options: a paid GitHub plan and the old workflow back, or the AWS move (S3 + CloudFront). Sign-in redirect addresses (`scripts/supabase_setup.mjs`) and share links still point at royalrockinapps.github.io. |
| Student data review (FERPA/COPPA) | — | Not started | Approval of how student data is stored and shown | Gate for the Blackbaud grades work. Grades and attendance are read live from the school's system and never stored (Dec 2, 2026); kept are each student's link to their id in it, which missing-work and grade alerts went out (ids only, no scores), and the class sections. Include Ask the Teacher: students and teachers message each other, and parents and admins with Student messages can read it; parents and teachers also message each other about a child (Dec 2, 2026), read by them and admins with Student messages, never the child. Also My students: teachers see which of their class students are signed up for each activity. And Study: students' own notes and flash cards, stored on the server and seen only by the student. And bulletin boards: photos of student work teachers pin, seen by the class's families and staff, and the class parent chats. And critical alert answers: staff's location (GPS and Wi-Fi access point), with their consent, seen by alert senders and erased 30 days after the alert. Also the new student tools (Nov 16, 2026): work students turn in for assignments (seen by the student and the class's teachers), Tell Someone reports (bullying and safety worries, read by the Safety reports holders; a name left off is still stored, never shown), College & Career plans and transcript requests (the student, their parents and the counselors; from Dec 15, 2026 also the scholarships and grants each student marks applied or won, and each student's progress for the counselors), help session bookings (the teacher), class times, and missing work and grade alerts sent to students and parents from the grade book. And photos, videos and PDFs sent in chats (Dec 5, 2026), Ask the Teacher between a student and a teacher included: stored in a private bucket and opened only by that chat's people. And student schedules (Dec 9, 2026): each student's own times the office keeps (speech, reading help, counseling: they can hint at services a child gets), read by staff, a sub on duty for their class, the student and their parents; and hall passes (which student went from whom to whom, when), read by those two staff members and the office; a pass to the school nurse also keeps why the student went (headache, head bump, breathing issues…; Dec 11, 2026), read by the same three. And each account's current sign-in and any computer linked to it for the day (Dec 12, 2026): session ids, phone or web, when they signed in and keys to check the devices, private to the server. |
| Blackbaud student records (read-only) | Ben | Waiting on the school | A SKY developer account and subscription key, the school's approval of the app in Blackbaud Education Management, a OneRoster key and secret, and how the app signs in: one school account (Grade Book Manager and Attendance Manager) connected once, or each family's own Blackbaud account | Kingdom Heights moves from FACTS to Blackbaud's school suite in 2027–28 (`scripts/student_system.mjs --system=blackbaud --switch`); WCA already uses Blackbaud. Built (Dec 2, 2026): records read live through the `student-records` Edge Function and never stored, links (`sis_link`), class sections (`sis_roster_import`), hourly missing-work and grade alerts keeping only ids, made-up records for test accounts, and the nightly OneRoster roster sync with the setup script for FACTS, Blackbaud or any OneRoster system. Left: the Blackbaud provider (grades, attendance, terms; its refresh token kept in the database under a lock), and checking the call budget (about 25,000 a day). Real grades wait for the student data review. [DEVELOPING → Student records](DEVELOPING.md#student-records-facts-blackbaud-oneroster). |
| One sign-in: strict mode | — | Not started | Every installed app on a version from Dec 12, 2026 or later | Older apps never claim their sign-in, so a newer sign-in from one still works alongside the claimed device. Once they're gone, `update app.settings set value = 'true' where key = 'one_session_strict'` (a new school migration). Check after the first deploy that the pre-request check is on: `select rolconfig from pg_roles where rolname = 'authenticator'` shows `pgrst.db_pre_request=app.check_request` (the migration warns if it couldn't set it). |
| Remove the old student record stand-ins | — | Not started | Every installed app on a version from Dec 2, 2026 or later (TestFlight and the APK testers updated) | Older versions still ask for `student_record`, `student_course` and `student_alerts`, which now answer with no record, no alerts and "Update the app" for a class. Drop them in a new migration. |
| FACTS class rosters on live | Ben | Waiting on the school | Someone at Kingdom Heights with the SIS Integrations right signs up in FACTS SIS (System → Configuration → SIS Integrations → OneRoster → API Export); FACTS's integration team sends a client ID and secret | Then run `scripts/student_system.mjs --system=facts` with them: students are linked by name and birthday and the class sections come from FACTS each night (fix the students it can't match). FACTS's published API has no grade book, so grades stay in the FACTS Family Portal; ask FACTS whether its SIS API's Gradebook access is open to the app, which a FACTS grades provider would need. Wait for the student data review before syncing real students. |
| Family onboarding | Ben | Not started | Which enrollment form new families fill in (online in FACTS or on paper; Blackbaud from 2027–28), the student system's keys, and when invitations go out | The app keeps a list of expected families (parent emails with their children); a parent's first sign-in with that email approves them and links their children, with no approval wait or family request. New families come from the nightly roster sync's newly enrolled students and their parents (OneRoster sends parents and guardians with their emails and children; the sync reads only students and teachers today; until then the office uploads an export). Trigger on enrollment, not acceptance. The office reviews and sends invitations in batches (at orientation, say), or one family's for a mid-year transfer. Invitations should come from the school's address (Email from the school's address); Apple's Hide My Email won't match. |
| Ticket payments and Wallet passes | — | Waiting on the school | The school's Stripe account (or how its billing service, likely FACTS, takes card payments), an Apple Pass Type ID certificate, and a Google Wallet issuer account | The app is built and sells free tickets now; each part switches on when its keys are added as function secrets (DEVELOPING.md → Event tickets). If the school would rather bill tickets through FACTS, the `tickets` function's checkout is the one piece to swap. |
| Westminster's academy boards | — | Not started | Westminster's divisions and their grades | Add them in a new `supabase/schools/wca/<timestamp>_academies.sql` like Kingdom Heights' (Early Learning, Formation, Presence, Kingdom); until then WCA has teacher boards only. |
| Class sections on live | — | Not started | Each class's teacher and students | Set them up in Admin portal → Classes (or from the nightly roster sync once FACTS or Blackbaud is connected, `scripts/student_system.mjs`). Until then students see no teachers in Ask the Teacher and get no class assignments. |
| Email from the school's address | — | Not started | DNS access for khroyals.com | Sign-in and app email already go through Resend's SMTP (6-digit code, up to 60 an hour), but from keytrainlearning.com; verify khroyals.com in Resend and switch the sender. |
| Push notifications for WCA (KH Royals done on iPhone and Android) | — | Started | Which Apple and Google accounts the app is published under | **iPhone works for KH Royals:** the Apple push key is in its Expo project (`@b2mustangs-team/khroyals`), TestFlight build 2026.1204.315 registers phones, and a test push reached a phone with the app closed (2026-12-03). Each staff member must open that build once so their phone registers (the alert send screen counts them). A key made under the current Apple team must be made again if the app moves to the school's own account. **Android for KH Royals:** Firebase project `kh-royals` (under the developer's Google account; add the school's as an owner later), its `google-services.json` in the build and its FCM V1 key in Expo (2026-12-03); a test push reached an Android emulator with Google Play while the app was closed (2026-12-04). The next APK from CI has it. WCA needs its own Expo project, Apple push key and Firebase project ([DEVELOPING §7](DEVELOPING.md#7-push-notifications)). |
| Alert map access points | — | Waiting on the school | IT's list of Wi-Fi access points (BSSID/MAC) and the room or area each is in | Paste it in Alerts → Alert map, or walk the building with a phone (Use this phone's access point). Until then alert answers show GPS only. Also confirm how long locations are kept (30 days after the all clear today; `alert_location_days`). |
| Review critical alert templates | — | Not started | The school's safety plan and sign-off on wording | Lockdown, severe weather and hold-in-place templates (`src/alerts/kinds.ts`). |
| Critical Alerts entitlement | Ben | Not started | A school safety use case for Apple's request | Alerts arrive as Time Sensitive now; Apple's approval lets them ring on silent ([DEVELOPING §10](DEVELOPING.md#10-critical-alerts-loud-on-staff-phones)). |
| Secure web interface for elevated users | Ben | Not started | Security requirements, e.g. whether staff sign in with school Google or Microsoft accounts | Dedicated admin and faculty portal; candidates include separate hosting, session timeouts, SSO and login monitoring. |
| Edit site pages and news from the admin portal | — | Not started | Who on staff will maintain content | Site content is re-imported from khroyals.com today ([DEVELOPING §6](DEVELOPING.md#6-refresh-the-school-website-content)). |
| Confirm Planner tab contents | Ben | Not started | Hours, lunch, key contacts and how "report an issue" is handled | Anything the school wants added to the Planner. |
| Form fees (payment provider) | — | Not started | The school's payment account (e.g. Stripe) and who reconciles payments with the office | Parents pay a form's fee (a field trip, say) in the app when they sign. Fees and payments recorded by the sender are already built (`form_payments`); this adds paying online and recording it automatically. |
| Legal check on release forms | — | Not started | The school's lawyer's OK on typed-name signatures for liability releases | Typed-name signatures with a timestamp are common for permission slips; releases may need more. |
| Production setup | Ben | In progress | — | Launch is on Supabase (decided Dec 17, 2026); AWS comes later. Done: the Supabase organization and the Resend account are NET's. Left: Pro plan on both schools' projects (the free plan pauses and has no automatic backups), custom SMTP through Resend on a verified school domain (then `supabase_setup.mjs` switches sign-in emails to the code, and each school's `email_from` moves to that domain), `RESEND_API_KEY` as a function secret, a separate test project, crash reporting (none today). |
| Load test at car line time | Ben | Not started | — | Every parent uses the app in the same 15-minute window; check the live board and check-ins against Supabase's realtime connection limits. |
| Accessibility review | — | Not started | Whether the school is held to a specific standard (often WCAG) | Screen reader support, text sizes, contrast. |
| Real data load | Ben | Not started | Family and roster data (from FACTS, or Blackbaud from 2027–28) and the car line entrance location | Assign pickup numbers; move the car line geofence from the street address to the actual entrance. |

## Phase 3 — Beta fielding

Gets test builds onto beta testers' phones and makes new builds quick to ship as
feedback comes in.

| Item | Owner | Status | Notes |
|---|---|---|---|
| Google Play release signing | — | Not started | The APK uses the development key; needs an upload keystore or EAS Build, then a Play testing track, for each school's app under its own Play account. |
| Over-the-air updates | — | Not started | Expo's EAS Update: changes to screens and text reach every school's installed app without a store build or review, loading the next time the app opens (Apple allows it while the app's purpose stays the same). Changes to native code, permissions or the Expo version still need store builds. Needs `expo-updates`, a runtime version so an update only reaches builds it fits, an update channel in each school's Expo project, and CI publishing to every school (up to 20–30) on release; the database keeps answering older app versions a while after a change. |
| Build the iPhone app in CI | — | Not started | GitHub Actions builds Android only; iPhone builds are made on a Mac, one school at a time. With an app per school (up to 20–30), CI should build and upload every school's iPhone app, each to its school's own App Store Connect. |
| Check the app on iPhone Duo | — | Not started | The inner display runs it in both orientations (iPhone Duo ignores the portrait lock), and the app resizes as it folds. Built for it but never seen: needs an iPhone Duo simulator (not in Xcode 27.0) or a device. |
| Penetration testing | — | Not started | Must pass before Full release. Run on the integrated beta build: phone apps, admin web portal, database permissions and API functions, sign-in, and the Blackbaud connection. Fix and retest any findings before Phase 4. |
| Switch on Google and Apple sign-in | Ben | Not started | Built and hidden until switched on: create the Google OAuth client and turn on the Apple and Google providers in Supabase ([DEVELOPING §5](DEVELOPING.md#google-and-apple-sign-in)). Then try both on an iPhone and Android, including an existing account (it should land in the same account) and Apple's Hide My Email. |
| Beta plan | Ben | Not started | Who's in the beta, how testers send feedback (the Feedback app is built; give someone the IT role to triage), and what has to be true to go ahead with release. |

## Phase 4 — Full release

Starts once penetration testing has passed. Cleans out everything used for testing
and publishes the app to every family.

| Item | Owner | Status | Notes |
|---|---|---|---|
| Remove test data from live | — | Not started | Ben's test family (two test children linked to his account), the sample Soccer and Volleyball seasons and schedule, the "Test Leader" account (no login) with its four Volunteer opportunities, and the test accounts for each user type (Test Admin, Teacher, Staff, Parent, Family, Sub and Senior: plus-addresses of Ben's own email) with Test Child and the placeholder "K–12th lunch" time. The presentation data comes out with `node scripts/presentation_data.mjs --parent <email> --remove`. Also decide whether Ben's account stays a director (made Admin + director on Oct 21, 2026 to test the staff view). |
| Publish to the App Store and Google Play | Ben | In progress | The release kit is in `schools/khroyals/store/` (Dec 14, 2026): listing text for both stores (`node scripts/store_check.mjs khroyals` checks the limits), Apple's privacy labels and Google's Data safety answers, age and content ratings and Google's declarations, reviewer notes, drafts of the app privacy policy and account deletion page for the website, Google's feature graphic and icon, and the screenshot frames (`scripts/store_frames.mjs`). Left: the website pages (with the school's OK), the screenshots of server screens from the live app as the test parent (the demo build can't show them) and the iPad set, the blockers below, then submitting. Its README lists every step. Public or unlisted is an open decision (below). |
| Report and block in chats and posts | — | Not started | Apple's guideline 1.2 asks every app with user content for a way to report offensive content and to block an abusive user. Moderators can remove posts and stop someone posting, but other people can't report or block. Needs a Report action (to the group's moderators or the school) and a per-person block that hides that person's messages, in every chat (`ChatBubbles`' long press). Release blocker for the App Store. |
| Android background location notice | — | Not started | Google Play needs a notice in the app before Android's "Allow all the time" prompt: that the app collects location for automatic check-in even when it's closed or not in use. The Check in automatically card (`src/carline/AutoCheckInCard.tsx`) lacks it and says the location isn't shared with the school, though arrival sends it to confirm. Also block the unused `FOREGROUND_SERVICE_LOCATION` and `SYSTEM_ALERT_WINDOW` permissions. Then the location declaration needs a short video of turning it on. Release blocker for Google Play. |
| App Review sign-in | Ben | Needs a decision | Apple's reviewer must be able to sign in, but sign-in is by emailed code and they can't read our email. Needs a review account (approved, no admin powers) with a safe way in that doesn't bring back passwords or demo logins for everyone else, plus reviewer notes on what to try. |
| Staff training and parent rollout | — | Not started | A short guide, an announcement to families and a support contact. |

## Phase 5 — Future features and bug fixes

Ongoing after release; bugs reported in beta and after release go here too.

| Item | Owner | Status | Notes |
|---|---|---|---|
| Move from Supabase to AWS | Ben | Needs a decision | The plan is for the app to run on AWS in the end. The database moves as it is (plain Postgres on RDS or Aurora, with its functions and row-level security), but its 800+ `auth.uid()` checks assume Supabase's sign-in tokens, and sign-in, the data API, realtime (car line, alerts, chats), storage (10 buckets), the 7 Edge Functions and pg_cron jobs all come from Supabase. The move rebuilds those on AWS's own services, not Supabase's open-source stack hosted on AWS (Ben, Dec 4, 2026): Aurora PostgreSQL, Cognito, API Gateway and Lambda, AppSync Events, S3, SES and EventBridge Scheduler, set up with Terraform (`aws/terraform`, us-east-2); a rewrite behind `src/api/`. Built for 20–30 schools: each school keeps its own database (several to an Aurora cluster; a big school can have its own), Cognito user pool, files and live channels, behind one shared API and set of Lambdas that pick the school from the address and accept only that school's sign-ins. Data never mixes, and one school can be restored, moved or removed without touching the others. Migrations go to every school's database in turn, a test school first. Car line time is the peak, since most schools dismiss in the same hour: load test them together. **Started Dec 4, 2026** ([aws/README.md](aws/README.md)): every migration and the seed run unchanged on plain Postgres (`aws/db/compat.sql`); the API core answers like Supabase's data API (functions, table reads, files, live-update pokes, step-up MFA, Cognito linking, the scheduler for the 12 pg_cron jobs) and is tested end to end in `npm test`; the infrastructure is written as code in Terraform (`aws/terraform`, Dec 12, 2026: the Organization and its prod, test and backup accounts, break-glass and root sign-in alerts, the platform per environment, daily backups into a locked vault; `terraform validate` and `terraform test` pass); nothing is deployed. Next: the management account and the bootstrap and foundation steps (Ben; aws/terraform/README.md), the 7 Edge Functions as Lambdas, and the app's AWS backend in `src/api/`. It comes after launch: the app launches on Supabase (decided Dec 17, 2026). |
| CarPlay | Ben | Waiting on Apple | Built; needs Apple's CarPlay entitlement and a first look at the car screen in the simulator ([DEVELOPING §8](DEVELOPING.md#8-carplay)). |
| File and photo attachments in Connect posts | — | Not started | The storage bucket and "attach files" permission exist, but the app has no upload button. |
| Better graphics for the car line's festive touches | Ben | Not started | The big screen's holiday and break scenes (`src/carline/SeasonScene.tsx`) are built from emoji piles and pop-out emoji characters, which look a little different on each TV and computer. Replace them with custom artwork: drawn piles and characters for each break and holiday, matched to the school's look. |
| Pickup display for kids lining up inside | — | Not started | A screen inside the school per child: red (no one coming), yellow (their pickup is on the way), green (in line). Yellow can come from *I'm on my way* (`carline_coming`, built), or without a tap from a second, larger geofence next to automatic check-in's (e.g. Holmes Ave); like it, that works with the app closed only with "Always" location. |
| I'm on my way from the car | — | Not started | CarPlay and Android Auto get an "I'm on my way" row (their screens are limited to `car_carline_status` / `car_carline_check_in` and `src/carplay/screen.ts`'s simple list today), so a driver can say it without picking up the phone. |
| Google traffic times for I'm on my way on Android | Ben | Needs a decision | Discuss with stakeholders whether it's worth the cost. Android has no built-in arrival time like the iPhone's Apple Maps (`modules/drive-time`), so Android phones use the distance estimate (`estimateMinutes` in `src/carline/onTheWay.ts`). Google's Routes API gives traffic-aware driving times: the phone would ask Google directly (its location goes to Google, never to the school's server; only the time goes to the school), with an API key locked to the Android app, made in the school's Google Cloud account with billing on and put into the APK at build time from a GitHub secret (never in the repo). Cost: Google's free monthly tier (5,000 requests for its Pro services; traffic-aware routes are likely Pro), then roughly $10 per 1,000 (check Google's pricing page). Refreshing every 2 minutes is about 16,000 requests a month for 100 Android families; asking Google on the tap and every 5 minutes (the distance keeping it current in between) is about 8,000, around $30. Falls back to the estimate when Google doesn't answer. |
| "Evaluate" flag for custody concerns | — | Not started | The office flags a child; staff must confirm and sign off on who they release that child to, in the car line and at check-out. |
| QR check at release | — | Not started | Staff scan a QR code from the adult's app to confirm they're on the child's pickup list; who and when is kept on the child's record. |
| Employee time tracking | — | Not started | Teachers and staff already check in and out at school on their Planner (On-Site Attendance). Left: clocking in automatically on campus (a geofence like the car line's), and hours reports; needs the school's rules for hours and who sees them. |
| Tuition calculator | — | Not started | Links to the website's widget instead of running in the app. |
| Notification switches for Activities and Ask the School | — | Needs a decision | My profile has switches for groups, replies, Marketplace, Volunteer and school announcements; these two can only be held back by quiet hours. |
| Yearly upkeep | — | Recurring | Load the new school calendar (typed in by hand from the PDF), update the handbook, check the July 1 grade rollover, upgrade Expo once a year for new iOS and Android versions. |
| Ticket refunds in the app | — | Not started | Today a refund is made in Stripe's dashboard and the ticket stays valid in the app; let leaders refund (and void) a ticket or a whole cancelled event from *Sell tickets*. |
| Service hours log (students) | — | Option for later | Students log service hours (where, what, a contact person), a parent or teacher confirms them, and the school sees totals against a requirement (National Honor Society, graduation). Builds on Volunteer's hours tracking. Stores new student data: add it to the student data review. |
| Digital student ID | — | Option for later | The student's photo, name, grade and a barcode for the library or lunch line, with Add to Apple or Google Wallet (the Wallet pass setup from event tickets carries over). Needs the school's ID number format and what scans it. |
| Student schedules for students and parents | — | Not started | The database already lets a student and their parents read the student's schedule with the office's times of their own (`student_schedule`); show it in the Student app's week (`src/schedule/ScheduleCard.tsx` shows class times only) and Now / Next on students' Planner. |
| Reading log (younger grades) | — | Option for later | Minutes and books read each night; teachers see class totals and parents sign off weekly (like a Folder form). Stores new student data: add it to the student data review. |

## Open decisions

- [ ] How do Apple's reviewers get in? The app opens only for approved accounts, so App Review (and
  Beta App Review for a new version) needs a working sign-in. They can't read an emailed code; options
  are a reviewer account the team watches and approves on request, or Sign in with Apple (once
  switched on) with the team approving the reviewer quickly. Decide before the next version's review.
- [ ] Public App Store listing, or Apple's unlisted distribution? Unlisted is a normal App Store
  app that only opens from a link the school shares (it doesn't show in search); it needs a request
  to Apple. Decide with the school before publishing (Phase 4).
- [ ] Add notification switches for Activities and Ask the School? (Phase 5)
- [ ] Should Family accounts see the F.A.Q.s? They're at the bottom of Ask the School
  (`src/questions/FaqSection.tsx`), and Family accounts don't get the Ask the School tile. Ask the School
  shows them the F.A.Q.s under its message, so a link elsewhere would do it without opening Ask the School.
- [ ] Blackbaud student records: should the app read grades through one school account connected
  once (Grade Book Manager and Attendance Manager roles; the server can read any student), or have each
  family link its own Blackbaud account (the server only reads that family's children)?
- [ ] Who at the school can approve the app in Blackbaud Education Management and make the OneRoster
  key, and does the SKY API subscription cost anything at the school's call volume?

## Already built

Working in the app and on the server today.

| Area | Feature | What it does |
|---|---|---|
| Accounts | Passwordless sign-in | Email a 6-digit code (10 min); new accounts wait for admin approval |
| Accounts | One device at a time | Logging in on a phone or computer signs the account out everywhere else (said before logging in); each sign-in works only from the device that made it. A computer can be linked to the phone for the day with a code from My profile → Use on a computer, so the phone stays signed in with its alerts |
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
| Car Line | Duty board | Live board for staff, "Picked up" with Undo, daily pickup record |
| Car Line | Big-screen board | Staff open it on a TV or monitor (Big screen): every car that checked in today, live, with pickup number, child, vehicle and minutes waiting; yellow ripples spread from the Kingdom Heights shield when a car checks in; on a child's birthday a crown hangs off their name and a fanfare (confetti, trumpets, Happy Birthday card) plays when they're announced; the week before Thanksgiving, leaf piles fill the bottom corners and a turkey pops out to gobble for each car, the week before Christmas break, snow piles, falling snow and a snowman saying Merry Christmas; the weeks before Fall Break (acorns and a squirrel) and Spring Break (sand, shells and a crab); and holiday scenes the school day before and the day of Labor Day, Veterans Day, MLK Day, Valentine's Day, Presidents' Day, St. Patrick's Day, Easter, Mother's Day and Memorial Day; car line leads and the office switch any of these (and birthdays) off for every screen in Car line settings; picked-up rows grey out and drop below the line |
| Car Line | Pickup emails | Every parent is emailed who picked the child up, which staff member released them, and when (undo within a minute cancels it) |
| Car Line | Approved pickup people | Parents (or the office) let another account holder pick a child up, for today, until a date, or until removed; at most one mother and one father per child |
| Car Line | I'm on my way | Parents and pickup people tap I'm on my way (from an hour before the line opens): the app works out when they'll arrive (Apple Maps' driving time with traffic on an iPhone, an estimate from the distance elsewhere) and sends only that time, again every two minutes while the Car Line screen is open; car line staff and the big screen see who's on the way, soonest first, with pickup number, vehicle and "about 3:12 · 6 min"; checking in clears it |
| Car Line | Pickup transfers | A parent hands a day's pickup (today or up to 60 days ahead) to another approved adult found by name; they accept or decline in their Car Line, and once accepted only they can check the child in until a parent cancels or they say they can't make it |
| Students | Check in & out | The front office checks students in when they arrive late and out when they leave early (Classes → Check a student in or out), with a reason, and only to someone on the child's pickup list; parents and the child's teachers are notified |
| Students | Class attendance | Teachers take roll for their classes (present, late, absent; mark the rest present), see the office's late arrivals and early check-outs on it and get a notification for each; the office sees every class's roll and can take it for a teacher who's out |
| Activities | Event tickets | Leaders sell tickets for an event (kinds, prices, limits, sales close); parents, staff and family pay by card, Apple Pay or Google Pay on Stripe's page; tickets in My Tickets with a QR code and Apple / Google Wallet; scanned at the door, once each |
| Students | Substitutes | Teachers (their classes) and the office (any class) schedule a Substitute or another teacher with days, hours and sub plans; only during those hours the sub takes the class's roll, sees the office's check-ins, reads the plans, runs field trip check-out, sees the car line board and gets critical alerts; otherwise a Substitute account is closed |
| Students | Event check-out | In Classes, below the classes: teachers, coaches and directors check each student out of a field trip, class event or Activities event to someone on their pickup list, and see who's still waiting before they leave; parents are notified |
| Students | Turning in work | Students turn in files or photos of their work for a class assignment; the class's teachers see who turned in what (late marked) and Download all as a ZIP |
| Students | Study practice | A deck as a quiz, matching or typing, with a score and the cards missed; nothing saved |
| Students | Daily verse | The verse and a thought for the day on students' Planner, written ahead in Announcements, one day at a time or loaded from a spreadsheet |
| Students | Help sessions | Teachers offer extra help for their classes; students book a spot; the teacher sees who's coming |
| Students | My schedule | Class times and rooms set by the teacher or office; the week in the Student app and Now / Next class on students' Planner |
| Students | Hall Pass | A teacher sends a student checked in to their class to another teacher or staff member; both see a timer until the other confirms they arrived, and the sender is told |
| Students | Hall Pass to the nurse | The office marks the school nurse; sending a student to the nurse asks why (sore throat, headache, upset stomach, surface injury, head bump, vomiting, breathing issues, medication) and the nurse's notification and pass lead with it |
| Students | Student schedules | Where each student should be, when and with whom: their classes plus times of their own (speech, lunch, reading help) the office loads from a CSV file or adds by hand; Hall Pass shows and suggests from them |
| Students | Missing work and grade alerts | Needs attention on the Student app and Planner, and a notification to the student and parents for newly missing work or a class under 70% |
| Students | College & Career | 9th–12th graders' checklist, test dates, and transcript requests the counselor sends (College counseling permission, or the College counselor role directors give to faculty). Scholarships and grants for chosen grades or students, who are told and mark them applied or won; the counselors see each student's progress (this year's steps, steps left from earlier years, applications) |
| Students | Tell Someone | Students report bullying or safety worries, with or without their name, to the Safety reports holders; an in-danger-now box with 911 and 988 |
| Accounts | Approved accounts only | The app opens on the Kingdom Heights welcome screen (Log in / Create account) and shows nothing else until an approved account signs in; new accounts wait there for the office, can add their name, and the app opens when they're approved |
| Accounts | Duplicate children | One record per child: same name and birthday is refused; likely matches (typos, nicknames, birthday, grade) are shown to the office, which links the parent to the existing child |
| Car Line | Car line settings | Spot, radius and hours set by leads and the office |
| Car Line | Android Auto | Car-screen status and "I'm here" button |
| Alerts | Location with answers | Staff agree once; answers then carry GPS and the Wi-Fi access point, placed on the Alert map (in Alerts) for senders, who tap a person to see it and open it in Maps; erased after the alert |
| Alerts | Critical alerts | Templates for weather, lockdown, hold; staff answer "I'm safe" / "I need help"; live roll call and all clear |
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
| Student | Student app | A dashboard for each child (a drop-down at the top, oldest first) or the student themselves: general information (tap the photo to take, choose or remove it), attendance this school year (tap absences, times late or left early for those days), and grades with the overall average and letter; each class opens a graph of its average through the semester or year to date and every grade. Read live from the school's student information system each time and never stored (made-up records on test accounts until Blackbaud is connected). Parents read each child's messages with teachers |
| Student | Student system setup | `scripts/student_system.mjs` connects a school to FACTS, Blackbaud or any OneRoster system (its keys, a check, its name and families' portal in the Student app) and runs again to move it to another one; each night the class sections and student links come from that system |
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
| Admin portal | People and roles | Directors, custom roles, single permissions, authenticator-app code required |
| Accounts | Delete my account | Anyone deletes their own account in My profile (or while waiting for approval) by typing DELETE: login, profile, posts and comments go; a student with parents in the app loses only the login; directors hand the role on first |
| Accounts | Student logins | Parents (or the office) give a child their own login by adding their email; the child is emailed how to sign in and keeps their classes and links |
| Photos | Photo gallery | Staff start albums by category, for everyone or staff only; everyone who can see an album adds photos to it, and browses and searches them by school year (Apps → Photos, Latest Photos on the Planner). Teachers, staff and admins remove any photo with a reason (school guidelines, not appropriate, no photo permission, wrong album, duplicate or blurry, or a note), and the person who added it is told |
| Photos | Grade and event albums | Every grade K2–12th gets an album a week before each school year starts; only that grade's students, their parents and staff see it, and families keep it until their account is deleted or they (or the office) take it off. Volunteer and school calendar events can get an album when they're made |
| Planner | Two weeks a day at a time | The date and a greeting, then each day: the uniform (folds away, remembered on the phone), assignments, a card per child, events, activities, volunteering and car line hours; then the Royal News button (the newsletter's masthead), Coming Up and Latest News |
| Planner | Needs you today | Teachers and staff see what's waiting on them across the apps (roll to take, questions, absence reports, volunteer shifts to mark, approvals, feedback) and heads-ups (students out today, a sub with their class, lunch visitors), each opening its screen |
| Everyone | Settings behind the gear | Each app's settings and running tools sit behind one gear in its header, shown only to those who can use them |
| Planner | Royal News archive | Every newsletter issue in the app (sections, pictures, links); staff add one by pasting its Smore link |
| Planner | Dress-up days | Staff add Spirit Week themes (per day, optionally by grade); the Planner shows them above the uniform |
| Admin portal | Delete accounts | Holders of Delete accounts (directors by default) remove someone's login, profile, posts and comments; never yourself or a director; admins need Manage admins too |
| Admin portal | Students | Add children, approve family requests |
| Admin portal | On-Site Attendance | The dashboard's top card: everyone at school now (staff, faculty, visitors, students), where the students are, and after dismissal who isn't sent home yet; the office's screen lists names, checks staff in and out, and runs the visitor desk |
| Staff | Checking in at school | Teachers, staff and substitutes check in on their Planner when they arrive (only at school) and out when they leave |
| Staff | Going home | The class roll's Going home view: how each student left (car line, office, check-out lists and extended care fill in by themselves; the teacher marks Walked, Drove, Bus or Other) |
| Staff | Extended care | The office sets which students stay which days and who runs it; extended care staff release each child from a daily check-out list, only to someone on the pickup list |
| Accounts | Apps by user type | Each kind of account gets its own Main Page: parents; students (their own set, three across, College & Career from 9th grade); Family accounts and substitutes (only their apps); teachers and staff (the Standard / Staff switch). The Student tile is only for students and people with children here |
| Staff | Standard / Staff view | Teachers, staff and admins switch the Main Page to Staff: Alerts, Classes, the Admin portal and the staff versions of Car Line, Calendar, Forms and Ask the School, marked in gold; coaches add Activities events and post in Volunteer. Everyone else has a thin gold bar across the screen in the switch's place |
| Staff | Classes | One app for a teacher's classes: each class's roll and assignments, messages from students (Ask the Teacher), substitutes and check-out lists; the office's every-class roll, check in and out, and reported absences at the top |
| Admin tools | In their apps | Sending a notification is on the bell page, routing questions in Ask the School (All questions), the Alert map in Alerts; each asks for the authenticator code right there, and the Admin portal (people and access) lists the ones an admin holds |
| Builds | iPhone app on TestFlight | Version 1.0 builds with date build numbers go to the Core 4 testers with a What to Test note, through Beta App Review ([DEVELOPING §9](DEVELOPING.md#9-testflight-iphone-testers)) |
| Builds | Web, Android and iPad | An Android APK built on every push (the web app builds with `expo export`; its hosting is to be chosen); on iPads and tablets pages sit in a centered column with five Main Page tiles across |
