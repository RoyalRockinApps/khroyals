# Instructions for AI coding agents

Read [DEVELOPING.md](DEVELOPING.md) for build/run/deploy steps and
[README.md](README.md) for the architecture. This file is the short list of
rules and traps.

## Workflow

- **Work on `main` and push to `main`.** No feature branches or PRs unless the
  owner asks. Each push builds the Android APK and puts a new version in Google Play's
  closed testing as a draft (`play.yml`; a person releases it in Play Console, never a push) (the web app is no longer deployed
  by a push; README → Web app), and the Supabase workflow applies new
  migrations to the **live** database and redeploys the Edge Functions. So a pushed
  migration is live within minutes: don't apply them by hand, and never push one that
  isn't covered by `npm test`.
- Before every push: `npm run typecheck && npm test` must pass (CI runs both and
  blocks the APK otherwise).
- For UI changes, also run `npm run test:web`: it builds each school's web app on demo data
  (`EXPO_PUBLIC_DEMO=1`) and opens every screen in a browser (CI runs it before the APKs).
- Keep commits focused; describe the user-visible change in the message.
- Open work and its owners are in [ROADMAP.md](ROADMAP.md). When a change finishes
  an item, delete its row in the same commit (and add a line to its "Already built"
  table if people will use it); add a row for work you leave unfinished.

## Stack

Expo SDK 57 / React Native 0.86 / expo-router (file routes in `app/`), TypeScript
strict. Backend is Supabase (Postgres + Auth + Realtime + Edge Functions).

- `src/api/connect.ts` — the only module screens use for Royals Connect,
  calendar, admin and auth. Falls back to `src/api/mockApi.ts` demo data when
  Supabase isn't configured.
- `src/site/` — renders the imported khroyals.com content (`content/site/`).
- `supabase/migrations/` — schema, row-level security and the RPC functions the
  app calls. **The database is the source of truth for permissions**;
  `app.can()` mirrors `src/comms/permissions.ts`. Change both together.
- `app/+native-intent.tsx` — handles email sign-in deep links (`khroyals://auth?code=…`).

## Rules and traps

- **One school's app here: Kingdom Heights** (README → Schools). Westminster's left on Jan 1, 2027 for a place of its own
  (ROADMAP → Westminster): don't bring it back. What's the school's own still stays apart. `SCHOOL` picks the school at build time
  (`schools/index.js`; Kingdom Heights when unset); its `schools/<id>/` folder holds the app name,
  IDs, Supabase project, content, pictures, colors, uniform, handbook, menu and car line map.
  **Shared code never names a school**: read `SCHOOL` from `src/school.ts`, import a school's files as
  `@school/…` (never `../../app.json` or `content/site`), and put new per-school differences in
  `src/schoolTypes.ts` + every school's folder (`tests/schools.test.ts` checks). **Data never mixes**:
  each school has its own Supabase project. Shared migrations must not name a school either (use
  `app.brand('app_name' | 'school_name' | 'school_full_name' | 'connect_name' | 'news_name' | 'web_app')`;
  `tests/db.test.ts` checks); a school's own data or settings go in `supabase/schools/<id>/<timestamp>_x.sql`.

- **Never commit secrets.** Only the Supabase URL and *publishable* key belong in
  the repo (`app.json → expo.extra`). Service-role keys, `sb_secret_…` keys and
  `sbp_…` access tokens go in environment variables. The repo is private, but write it as if it could be published. A school's
  Firebase client config (`schools/<id>/google-services.json`, for Android pushes) is in
  the repo too, since every APK carries it; its service-account key goes only into
  Expo (DEVELOPING §7; `tests/schools.test.ts` checks).
- **Never weaken proof of email** (`tests/sign-in-safety.test.ts`, `tests/db.test.ts`). Confirm email stays on
  (`setSessionLimits` sets it on every deploy): with it off, a password sign-up for any unused address answers with a
  session, and the whitelist would hand it that person's role. Real accounts never keep a password and a sign-in made
  with one is refused (`app.no_passwords`, `app.check_request`; only made-up `.test` accounts). Sign-in uses PKCE and
  the app never accepts tokens from a link. Redirect addresses are only ones the school controls: no wildcard over a
  shared host (`*.expo.app`, `exp://`).
- **Sign-in is passwordless**: email → 6-digit code (`sendEmailCode` /
  `verifyEmailCode`), or Continue with Apple / Google (`signInWithApple`, `signInWithGoogle`;
  `src/comms/SsoButtons.tsx` shows only the providers switched on in Supabase, `ssoProviders`).
  Same-email accounts are linked; new people still wait for approval (they pick a role, below), and `app.handle_new_user`
  names them from what the provider sends. Don't reintroduce passwords or demo logins in the app.
- **The stores' review account** (`app.review_accounts`, private; migration `…_review_account.sql`; `tests/review-account.test.ts`) is the
  one exception to emailed codes: a made-up parent with a fixed 8-digit code (emailed ones have 6), only until its day, ten wrong tries
  an hour. The app hands an 8-digit code to the `review-sign-in` Edge Function, which trades it for a one-time code once
  `review_sign_in` says yes; there's still no password. Someone outside the school holds it, so it sees only its own made-up children:
  restrictive policies (`app.is_reviewer`) and a line in each rule that opens something to every parent. **A new table or function that
  shows parents other people leaves it out too** (the test reads every table and every read function without arguments; one with
  arguments needs its own check). Made, renewed and ended only by `scripts/review_account.mjs` (the "Store review account" workflow runs it, started by hand, with the email and code as
  secrets; its logs are public, so it prints neither); never commit its email or code, and never
  add a second way in like it.
- **Who gets in** (ROADMAP → Clean start; migration `…_whitelist_roles_support.sql`). **Whitelist:** while the
  `whitelist_only` setting is 'on', only emails in `app.allowed_emails` (private) make an account: Supabase's before-user-created
  hook (`public.hook_before_user_created`, switched on in the dashboard) refuses the rest, and `app.handle_new_user` does too as
  the backstop; a student login (the child's profile already exists) always gets through. `people.approve` holders keep the list
  (`allowed_email_save` / `_remove` / `_import`; Admin portal → Who can sign up, `src/admin/WhitelistPanel.tsx`).
  **A pasted list is never guessed at** (`src/admin/whitelistText.ts`, `tests/clean-start.test.ts`): columns go by their headers,
  or in order without them; only an empty role takes the default; an unknown role, a line that reads two ways or an email twice
  with two roles is a problem, and nothing saves while there is one. Everyone is shown with their role, and what changes for
  people already listed, first. `allowed_emails_import` loads whole or not at all and never changes an entry with an admin role;
  `allowed_email_save` replaces an entry, so pass on its `tier` and `note`. **Being on the
  list is the school's approval** (migration `…_whitelist_is_approval.sql`): every entry carries a role (`school_role` not null;
  saved without one it's a Parent, until an administrator changes the account in People), given with its admin role
  (`admins.manage` only) the moment the account is made, and an account that signed up before its entry had one gets it as soon
  as it does (trigger `whitelist_role_to_account`), so a listed person never picks or waits; anyone else is told to contact the
  office. `whitelist_set`
  (`admins.manage`) turns it on and off. **Picking a role** (only with the whitelist off): someone without one picks Parent, Teacher, Staff, Family or Substitute on the waiting screen
  (`role_request`, `role_requests`; `src/AccountGate.tsx`); `people.approve` holders approve it, approve another, or decline it with
  a reason (`role_request_decide`; People → Needs approval). Admin roles and duties are never asked for. A declined person is
  emailed, since they can't open the app. Approving any other way answers the waiting request (trigger `close_role_request`).
  **Support mode:** people in `app.support_people` (set by the service role only, never from the app) switch on an hour of
  every director permission from My profile → Support mode (`support_mode`, `aal2`; `app.in_support()` in `app.permissions`
  and `app.is_director`). It's tied to the sign-in that switched it on, signing out ends it, `app.audit` marks everything done
  with `support: true`, and never for students or substitutes. A banner shows the minutes left (`src/support/SupportBanner.tsx`).
  **Wiping a project** (Clean start, step 6): `scripts/clean_start.mjs` runs `app.clean_start` (owner only, never granted to
  any role) and empties Storage; `app.clean_start_keeps()` / `app.clean_start_where()` say what stays. A new table is wiped
  unless it's added there, so school content that must survive a wipe goes in that list (`tests/db.test.ts` runs it, rolled
  back). It always keeps one director (`--keep-director=<email>`; `app.clean_start` refuses without one): their sign-in,
  authenticator, role, device claim and push tokens stay, and the rest of their rows go, so a school is never left
  without a director. `scripts/clean_start_setup.mjs` loads the whitelist from ROADMAP's Beta testers, turns it on and gives
  support mode.
- **One sign-in per account, held by its device** (`app.active_sessions`, private; `src/api/oneSession.ts`): signing in
  anywhere (phone or web) signs the account out everywhere else. `session()` claims each new sign-in (`session_claim`:
  ends the account's other `auth.sessions` and drops other devices' push tokens, `push_tokens.session_id`) with a secret
  made on the device (`src/api/deviceKey.ts`: keychain/keystore, this device only, after first unlock so background
  check-ins work; `deviceKey.web.ts`: a non-extractable WebCrypto key in IndexedDB). Every `/rest/v1` and
  `/functions/v1` request then carries `x-device-proof` (`src/api/deviceProof.ts`: HMAC of `<session id>.<seconds>`,
  on the server's clock), and `app.check_request` (PostgREST's `db_pre_request`, set on the `authenticator` role; the AWS
  API's `actAs` calls it too) answers PT401 `session_replaced` to a sign-in older than the claim and `device_proof` to the
  claimed sign-in without a fresh proof; the app then signs out here and says why on the sign-in card, which also warns
  before logging in. Edge Functions that call as the caller pass the header on and allow it in CORS
  (`tests/one-session.test.ts`). Settings: `one_session` 'off' turns it off; `one_session_strict` 'true' refuses sign-ins
  that never claimed (apps from before it) once they're gone. Realtime and Storage don't run the check: they stop when
  the token runs out (10 minutes, `setSessionLimits`). Never add a request path that skips the check for signed-in people.
  **A computer next to the phone** (`app.linked_sessions`, `app.link_codes`, private): the device holding the sign-in makes a
  6-digit code (My profile → Use on a computer, `app/profile/computer.tsx`; `session_link_code`: 5 minutes, 5 tries, stored
  hashed), and a computer that logs in while a phone holds the account is asked first (`deviceChoice`, gate `'device'`,
  `src/comms/DeviceChoice.tsx`): type the code (`session_link`, with its own device key; until midnight Central, 12 hours at
  most, `app.link_ends`; the phone keeps its push tokens) or sign in here instead (`session_claim`, signing the phone out).
  One computer at a time; it ends with the phone's sign-in, when it runs out, or from either side (`session_unlink`, kept as
  ended so its token answers `link_ended` at once). `session_status` says which this device is. **Signing out on a computer
  next to the phone never signs the phone out** (`leaveScope`; Supabase's default ends every device): a linked computer ends its
  link and itself, one still choosing only itself; the device that holds the account ends everything. Sign out through
  `signOut` / `signOutHere` only.
- **A phone may be shared: when an account leaves it, nothing of theirs stays** (`src/accountCleanup.ts`, the one list of what
  goes; `tests/shared-phone.test.ts`, `agent-tests/shared-phone.spec.cjs`). `become()` in `src/api/session.ts` is the only place
  the signed-in account changes. However it leaves (the sign-out buttons, another device, an authenticator reset, a sign-in that
  ran out, another account signing in), it clears the profile, directory, photo links and Main Page answers, then
  `onAccountLeft` clears Messages, the bell, the phone's own notices and pushes, the car pass and the rest, and the root layout
  starts every screen fresh on the Home tab. A sign-in that ended while the app was closed is cleaned at the next start
  (`khroyals.account` says whose things the phone holds). **Anything new kept for an account, stored or in memory, is cleared
  there**, and an answer asked for before the account left is dropped (each module's `turn`; `homeSaver` for the Main Page).
  **Losing the connection isn't signing out**: Supabase first reports nobody signed in when a sign-in can't be renewed offline,
  so believe only `SIGNED_OUT`, another account, or `storedAccount()` being null (undefined: can't tell). Automatic check-in is
  paused, not lost: it comes back when the same parent signs in on that phone again, and nobody else inherits it.
  **A phone holding a sign-in never asks as a visitor** (`src/api/renew.ts`, `tests/renew.test.ts`): Supabase would send
  requests with the public key while a sign-in that ran out can't be renewed, and the database answers a visitor with empty
  lists. `asMe` renews it as soon as the server answers, or fails the request like any dropped connection; keep it outermost
  in the client's `fetch`. A read that starts with `if (!live || !current) return []` answers "none" when a screen opened
  straight from a link asks before anyone is known: use `current ?? await session()`.
- **What a phone keeps about people is encrypted** (`src/api/vault.ts`, `vault.web.ts`; `agent-tests/phone-storage.spec.cjs`,
  `tests/shared-phone.test.ts`): the sign-in, the directory, the Main Page and Folder copy and the phone's own notices go
  through `vault` (used like AsyncStorage; AES-256-GCM by the phone, its key in the keychain or keystore, this device only,
  readable after the first unlock so background check-ins work). Plain AsyncStorage is only for switches and bare ids, listed in
  the test with why. The tests stand in for the phone's encryption, and Android's differs from its own types, so a change here
  is tried on a phone too (DEVELOPING → What a phone keeps). **A read that fails is "can't tell", never "nobody's signed in"**;
  an entry an older app wrote in the clear is encrypted where it is the first time it's read, so don't rename the entries (an
  update would sign everyone out). A browser has no such place: there it's localStorage, as before.
  **Keep little, and not for long:** the directory asks only for the columns screens show (`PROFILE` in `src/api/session.ts`,
  never `select('*')`), and once the school hasn't confirmed the account for `OFFLINE_DAYS` everyone else's row and photo link
  goes, and so does the Main Page copy. Copies made to pick or share a file go in the folders `src/tempFiles.ts` clears at every
  start and when the account leaves (`fileToShare` for anything shared).
  **Nothing goes into a phone's backup:** `plugins/withoutBackups.js` turns off Android's (cloud and phone to phone; keep it last
  in `app.json`'s plugins), and iPhones leave AsyncStorage out by themselves.
- **App Admin** (`admin_tier = 'app_admin'`; Pat, Dec 23, 2026; migration `…_app_admin.sql`): full access for the people who
  build and test the app (Ben and Pat), kept apart from the school's Directors. It holds every Director permission
  (a new permission goes to both roles; `tests/db.test.ts` compares), passes `app.is_director()`, counts for "at least one
  director", and only a director or App Admin resets an App Admin's authenticator. Whoever holds it is an Admin account
  (`app.app_admin_is_admin`), so the staff screens open; their children stay linked. Given only from the database
  (`admin_set_access` and `allowed_email_save` refuse it; a school's file in `supabase/schools/<id>/` gives it); a
  director can take it away on the person's page.
- **Demo accounts (`--demo` only) must never get admin powers.** Admin roles
  (`admin_roles`; director is built in) and permissions are only for real accounts.
  There may be several directors but never zero (trigger `app.keep_a_director`);
  `patguettler@gmail.com` is a director.
- **Sample data on live** (`scripts/presentation_data.mjs`, tested by `tests/presentation-data.test.ts`): made-up staff,
  families and high schoolers with samples for every feature (classes, forms, activities and their teams and tickets,
  volunteering with invites and chat, grade records, class times, help sessions, roll, the Folder with attachments,
  turned-in work, absences, lunch visits, boards, Study, daily verses, College & Career, My calendar, check-ins and
  check-out lists, On-Site, student schedules and the day's hall passes, the car line, Feedback, Ask the School, a Connect group, announcements, dress-up days,
  substitutes), around the real test accounts (`--parent`, `--teacher`, `--senior`, `--sub`). Rows are written directly
  with fixed ids, so nothing is sent and a rerun replaces them (a table whose trigger notifies on insert has it switched
  off while its rows go in; the test checks nobody gets a notification); the sample classes stay through a rerun so a
  tester's own place in one stays. Sample files are in `scripts/sample-files` (`SAMPLE_FILES`). `--remove` takes it all
  out before launch. Never sample Tell Someone reports or critical alerts, and leave real counts (A/B tests, App usage)
  and the school's settings alone. A new feature adds its samples here.
- **Nobody deletes someone else's account in the app** (Pat, Dec 21, 2026; migration `…_people_and_access.sql`):
  `people.delete` is gone from the permission list, every role and person, and `admin_delete_user` isn't granted to
  `authenticated` any more (it stays for the database owner). To pause someone, revoke their access in People: their data
  stays and giving it back restores it. Don't add another way to delete others' accounts.
  **Deleting your own account** (Apple requires it): My profile → Delete my account, also on the Waiting for approval
  screen (`src/comms/DeleteAccount.tsx`, `delete_my_account`, typed DELETE). It deletes the same way and logs
  `user.deleted_self` (name and role, not the email). A student whose parents are linked loses only the login, like
  `student_login_remove` (their parents are told); directors are refused until they hand the role on. Keep it in the app.
- **Car line:** parents announce with their location (`carline_announce`; the server
  checks the radius — never add a check-in path without it). **Every screen of the line reads it through
  `src/carline/useFreshLine.ts`** (rules in `freshLine.ts`, `tests/carline-fresh.test.ts`): a reply older than what's shown,
  or than something just done here (`changed`), is dropped, so a picked-up child never goes back in line; it looks again on
  resume, on reconnect and by itself after a failure, says "Not updating" and since when until then, and "Live" only while live
  updates are coming in. The server has the last word on a confirmation (`carline_confirm`: still waiting, and today's). All staff see the board
  (`carline_board`) with pickup numbers (`pickup_numbers`: staff + the child's parents
  only). **Car line leads** (`carline_duty`) and people.family set the spot, radius,
  hours and "open now" (`carline_set_config`, `carline_open_now`). The **big-screen board**
  (`app/carline-board.tsx`, "Big screen" on the staff view; order in `src/carline/board.ts`) is the
  same `carline_board` for a TV: waiting cars on top, picked-up rows greyed out below, and yellow
  ripples from the shield when a new car checks in (`newArrivals`). On a child's birthday their name gets
  a crown and their announcement a fanfare (`src/carline/Fanfare.tsx`); the board only gets `birthday`
  true/false (`app.is_birthday`), never the date. **On a TV nobody signs in on** (`app/tv.tsx`, rules in `src/carline/tv.ts`,
  `app.carline_screens`; `tests/carline-tv.test.ts`): the TV asks for a key and a 6-digit code (`carline_screen_start`, open to
  signed-out visitors), and car line leads or the office type the code (`carline_screen_pair`; Car line settings → Show it on a
  TV). Its key then reads `carline_screen_view` only: the same rows as staff's board (`app.carline_board_rows`,
  `app.carline_coming_rows`) without ids or distances. **Never add any other screen or data to that key.** It ends with the day's
  line (`app.carline_screen_until`: an hour past closing at most, while cars wait) or at Stop, and a TV that loses the
  connection takes the names down by then too. The welcome screen lifts for `/tv` alone, in a browser (`isTvPage`, `src/gate.ts`).
  Both boards are drawn by `src/carline/BigBoard.tsx`. **For students** (`app/carline-inside.tsx`, `carline_inside`, staff only, never a sub or
  the TV's key): a class or some grades on a screen where children line up, green in line, yellow on the way (only once a parent says so,
  never worked out from where their phone is: Ben, Dec 25, 2026), red not yet, always with words;
  it never says who is coming, and leaves out children who are gone, absent or staying. **Festive touches** (`src/carline/festive.ts`, drawn by
  `src/carline/SeasonScene.tsx`): piles and a character per new car (drawings in `src/carline/festiveArt.ts`, never emoji, which differ on each TV) in the last school week before each break
  (Fall, Thanksgiving, Christmas, Spring; all but Thanksgiving come from the school calendar's No School events,
  `schoolBreaks`) and on the school day before each holiday and the day itself. Car line leads and the office
  switch them off for every screen, all or one by one (`carline_set_festive`, Car line settings; birthdays too).
  The keys are in both `FESTIVE` and `app.festive_keys()` (`tests/carline-festive.test.ts` checks, and that every drawing is there). It's dark and
  full width on the web (the root layout's `skip` list and column width), so keep it out of both.
  **Check in automatically** asks for background location only after Google Play's notice (`src/carline/locationNotice.ts`,
  shown by `AutoCheckInCard` before the phone's "Allow all the time"); keep it first, and keep `FOREGROUND_SERVICE_LOCATION`
  and `SYSTEM_ALERT_WINDOW` in `app.json`'s `blockedPermissions` (`tests/report-block.test.ts`).
  **I'm on my way** (`carline_on_way`; `src/carline/OnMyWay.tsx` above Check In): the people `app.pickup_children()` lets
  check a child in say they're coming, from an hour before the line opens until it closes (`carline_on_my_way`). The phone
  works out the arrival time (Apple Maps' driving time on an iPhone, `modules/drive-time`; else `estimateMinutes` in
  `src/carline/onTheWay.ts`) and sends **only the time, never a location** (keep it that way: no coordinates in the table or
  the call), again every two minutes while the Car Line screen (or the car's: `src/carplay/controller.ts`, `OnTheWay.kt`, the same estimate as `onTheWay.ts`)
  is open, never in the background. It isn't a check-in and
  never skips `app.require_at_school`: checking in clears it (trigger `carline_on_way_arrived`), *I'm not coming* takes it
  back (`carline_on_my_way_cancel`), and it drops off 30 minutes after its time. Staff and a sub on duty read
  `carline_coming` (the duty board's and big screen's On the way); the child's pickup people read `carline_on_way_mine`.
  The early and keep minutes are in both `onTheWay.ts` and the migration (`tests/carline-on-way.test.ts`).
- **Connect groups: hide, mute, archive, delete.** Groups have their own tab, **Connect** (`app/(tabs)/groups.tsx`,
  `src/comms/GroupsList.tsx`; it took the Share tab's place, and Share the app is in My profile, `app/share.tsx`). The
  route is `/groups` because `/connect` is the Boards tab. A member's hide is only theirs (`memberships.hidden_at`, `group_hide`;
  `my_groups` leaves it out). So is a mute (the group's bell icon; `memberships.push_muted_until`, `group_mute`: an hour,
  8 hours, a week, or `'infinity'` until they unmute it, also from Profile → Notifications; `src/comms/mute.ts`): the
  group's messages and replies stay off their phone (`app.wants_push`) but still show under the bell; school announcements
  and alerts come through. It isn't `memberships.muted_until`, a moderator stopping someone posting. Archived groups (`groups.archived_at`, `group_archive`: owners or `groups.manage`, `app.owns_group`)
  exist only for their owners (`app.effective_role` returns null for anyone else, mirrored in `src/comms/permissions.ts`)
  and take no new posts, comments or events (trigger `app.refuse_archived`). Only an archived group is deleted
  (`group_delete`, its name typed to confirm), logged in the school-wide audit log.
- **Grade chats** (`groups.grade` + `school_year`; `app.roll_grade_chats`, daily cron `grade-chats`): every grade (K2–12th)
  has a parents' Group Chat per school year. On June 1 (`app.grade_chat_year`: the year flips a month before
  `app.school_year_end`'s July 1) the new year's 16 chats open, every parent is in their children's new grade's chat
  (`app.grade_chat_parents`: guardians, by `class_of`, only `school_role` parent, staff or admin, so **never teachers**,
  even ones who are parents, nor Family accounts or substitutes), last year's are archived, and the year before's are
  deleted (audited). Membership follows `guardians` and `profiles` all year (`app.sync_grade_chat`, statement triggers);
  nobody joins, leaves or is added or removed by hand (`app.grade_chat_members_only`, `set_membership`), and they take no
  assignment rules (`app.no_rules_on_grade_chats`: the rule sync runs on every roster change, so one would stop them all), but members hide
  and mute them and moderators stop someone posting. Only members and `groups.manage` see one (the discoverable groups
  policy; `my_groups` leaves them out of admins' catch-all); `groups.manage` holders moderate without being in them
  (`grade_chats()`, folded on the Connect tab). Opening the chats sends nothing.
- **Chats look one way** (`src/comms/ChatBubbles.tsx`; runs and day lines in `src/comms/chatRuns.ts`): every Connect group,
  whatever its style (`src/comms/GroupChat.tsx`; Discussion Board, Announcements and Q&A too, with no post cards or title box:
  the style only sets who posts, replies, asks and answers, and the few words that differ are in `src/comms/groupStyles.ts`),
  a Volunteer opportunity's chat, a board's and a team's parent chats, Ask the Teacher's
  conversations and Ask the School's questions draw `ChatBubbles` /
  `ChatRowView` and `ChatComposer` (yours on the right, newest at the bottom, a person's messages run together under one name and
  time), with the gold stripe (`CHAT_STRIPE`) between the messages and the typing area, so a new chat uses them too rather than its
  own bubbles (`tests/chat.test.ts`). A leader's messages stand out (`leader`: the teacher, a coach, the school's answers
  in Ask the School). A group keeps everything a post card had (reactions, polls, replies, follow, stats, moderating) behind a long press;
  more to send than text (Create a poll, `src/comms/PollSheet.tsx`) goes behind the + on the message box's left
  (`ChatComposer`'s `onMore`, a `MenuSheet`), never as links under the box.
- **Photos, videos and PDFs in chats** (`src/chat/`; the private `chat-files` bucket; migration `…_chat_extras.sql`): every
  chat's + offers them (`useChatAttach`: Photo or video, Take a photo, PDF; up to 6 a message, 50 MB, videos up to 2 minutes
  from the library only, since the camera takes photos only and the app asks for no microphone). Files go at
  `<kind>/<chat id>/<uploader>/<file>` (kinds group, board, team, volunteer, teacher, parents); only the chat's readers open
  them (`app.reads_chat_files`, mirroring each chat's own read rule) and only its writers upload, to their own folder
  (`app.writes_chat_files`; a group's `attachFiles`). Each message table has `files` (posts too: `posts.attachments` stays as it
  was, because older apps throw on a new shape), checked by `app.chat_files`; the send functions take them as a new last
  argument with no default (`board_chat_send(uuid, text, jsonb)` …), and the old ones send `'[]'`, so clients pass files only when
  there are some. A message of files alone notifies and previews as `app.chat_files_label` ("📷 Photo"; the app's
  `filesLabel`, `tests/chat-files.test.ts`). Never on an anonymous question: a file's path names who uploaded it.
  **Group Chat's events and sign-up lists** (`post_events`, `post_event_rsvps`, `signup_slots`, `signup_claims`, `signup_lists`;
  `src/comms/PostExtras.tsx`, `PostExtraSheets.tsx`): made from the + where the group's `createPolls` allows (`create_post`'s
  `p_event` / `p_slots`, and `p_list_day` for the day a list is for; the post's title names it, and its kind stays a message,
  thread or announcement so older apps show it as one). Members answer Going, Maybe or Can't go (`event_rsvp`) and take or give
  back a line while there's a spot and its day isn't over (`signup_claim`, `signup_unclaim`; the list's author and moderators
  take someone else off) where the group's `react` allows; screens read them with `post_extras`. **On the Planner**
  (`my_chat_plans`, `planDay`'s `chatPlans`): the person's own Going and Maybe events and the lines they took, on their day
  (a list with no day: on today, for 30 days after it was posted), each opening the group; never anyone else's answers.
- **Report and block** (Apple's guideline 1.2; `content_reports`, `user_blocks`; `src/api/moderation.ts`,
  `src/comms/ReportSheet.tsx`): a long press on anyone else's message in every chat offers Report (a reason, `content_report`,
  only for a message the reporter can read, `app.sees_message`; 20 a day) and Block (`block_person`). `ChatBubbles` adds both
  when given `reportAs` (every chat passes it; `tests/report-block.test.ts` checks), a group's `MessageMenu` through
  `reportItems`. Reports keep a copy of the message and go to `groups.manage` holders at once, with no sender on the
  notification (`data.contentReportId` → `app/reports.tsx`, behind `MfaGate`): remove the message or dismiss, both audited
  (`content_report_resolve`). Never show the reporter to the writer, nor an anonymous post's author to the reporter. A block
  hides that person's messages in every chat on the device (`useBlocked`, `notBlocked`; an anonymous post stays, since
  hiding it would name its author) and stops their notifications to the blocker in `app.notification_for` (never alerts or
  announcements); only the blocker reads their list (My profile → Blocked people). A new chat passes `reportAs` and gets a
  kind in `content_reports`, `app.sees_message`, `app.report_target` and `content_report_resolve`. Kinds and reasons are in
  both `src/comms/reportKinds.ts` and the database checks.
- **Chat notifications** (`chat_marks`; `src/api/chats.ts`, `src/comms/ChatMute.tsx`): a new message in a class, team or
  Volunteer chat tells the people in it (`app.chat_people`: a class's teacher, the board's staff editors and its parents; a
  team's coaches and parents; an opportunity's leader and the people who said yes; never everyone who may look in, like
  directors), from the send functions through `app.chat_notify` (`data.chat` + `data.chatId`), never a trigger, since sample
  data writes messages directly. They buzz the phone and open the chat, but stay off the bell page and its count
  (`my_notifications` leaves out `data.chatId`): Messages counts them. While someone hasn't opened the chat or that
  notification, a message within an hour of the last updates it ("3 new messages · …") instead of pushing again. Opening a
  chat marks it read and its notifications opened (`chat_read`, `useChatStatus`), and while it's on screen its pushes don't
  pop up (`src/comms/openChat.ts`; a group's new posts too, never replies, alerts or announcements); the "new" counts on the
  way in are `chat_status` / `my_chat_unread`. The bell beside a
  chat's note mutes it on their phone like a group (`chat_mute`, `app.wants_push`); Volunteer chats also follow the
  Volunteering switch. A new chat gets the same: a kind in `chat_marks`, `app.chat_people`, `app.reads_chat` and
  `app.chat_unread`, and `notificationHref`.
- **Messages** (`app/messages`, the chat icon beside every tab's bell; `my_conversations`; `src/comms/messages.ts` keeps the
  list, `src/comms/conversations.ts` its links and labels): every conversation a person is in, newest first with what's
  new: their groups (not hidden or archived), the class, team and Volunteer chats (`app.in_chat`, the yes/no of
  `app.chat_people`), Ask the Teacher (`teacher`: the student and the teacher, never the student's parents; `parents`: a
  child's parents and a teacher, never the child or Family accounts) and Ask the School (the asker and whoever it's given
  to, not every router). The last 90 days; the last 30 count as new. Groups and questions have read marks in `chat_marks`
  too (`useMarkRead` on their screens); Ask the Teacher keeps its own. Group previews come from published posts only and
  name the post's author, never through `app.anonymous_authors`. The icon's count is conversations with something new,
  leaving out muted ones. **Mark as read** without opening: Mark all read on Messages and beside the Connect tab's Your
  groups, and a conversation's or group's long press (`src/comms/markRead.ts`, `markConversationRead`: the same marks as
  opening it, `chat_read` or Ask the Teacher's own). The + in its header starts one (`newMessageChoices`: only the ways this person can, each opening
  the screen that starts it; none for Family accounts or substitutes). A new kind of conversation goes in
  `my_conversations`, `ConversationKind` and `conversationHref` (`tests/messages.test.ts` compares).
- **Bulletin boards** (the Boards tab, once Connect; `app/(tabs)/connect.tsx` keeps the `/connect` route because sign-in
  links go there; `boards`, `board_items`, `board_posts`, `board_chat_messages`, `board_editors`, `academies`): a board per
  teacher (made for every `school_role = 'teacher'`, trigger `board_for_teacher`) and per academy (a school's academies are
  its own data: `supabase/schools/<id>/…_academies.sql`, never a shared migration). Who's on one is worked out
  (`app.board_students`: the sections the teacher leads, or the academy's grades); `app.sees_board` lets in staff, its
  editors, its students and their parents (never Family accounts or substitutes); `app.board_editor` is the teacher,
  `board_editors` staff and `groups.manage`; the chat (`app.in_board_chat`, teacher boards only) is the class's parents and
  the editors, never students or other staff. Decorations and paper colors are in both `src/boards/decor.ts` and the
  database checks (`tests/boards.test.ts`). Student work photos go in the private `boards` bucket under the uploader's
  folder; keep the caption hint about leaving out students' last names.
- **Family accounts** (`school_role = 'family'`: grandparents, other relatives) are closed
  by default. They get car line pickup for the children the office links in
  `family_pickups` (never `guardians`), Volunteer, Activities (follow, no sign-ups) and the
  public screens. Groups refuse them (`app.effective_role`, the `no_family_in_groups`
  trigger, `app.rule_targets`), and so do Ask the School, the Marketplace, child details and
  family requests. Car line code reads `app.pickup_children()` / `app.can_pick_up()`, not
  `guardians` directly. A new feature stays closed to Family unless you open it on purpose.
- **Substitutes** (`school_role = 'substitute'`; `sub_assignments`, `sub_assignment_sections`) are closed by default
  like Family accounts: no groups, rosters, photo gallery, Ask the School, children, Marketplace or Volunteer, and never
  admin powers (`app.substitute_profile`). A class's teacher schedules a sub for the sections they lead, and `subs.manage`
  holders (office, administrators, directors; an admin power, so `aal2`) for any section (`sub_schedule_save`; Classes →
  Substitutes); the sub is notified. Only while a duty window runs (`app.duty_now`: between its days and hours, Central
  time; `app.on_duty_for(section)`, `app.on_duty()`) does the sub take that class's roll (today's only: `app.takes_roll`
  vs `app.keeps_roll`), get the office's check-in notifications, read the sub plans (`my_sub_days`), run today's check-out
  lists from its students, see the car line board, and get critical alerts (`app.alert_reader`, `app.alert_staff`, and the
  `alerts_reach_subs` trigger copying each alert to them). Teachers and staff can be scheduled to cover a class too. A new
  class tool stays closed to subs unless it checks `app.on_duty_for` on purpose.
- **Critical alerts** (`critical_alerts`, `critical_alert_responses`) are for teachers, staff
  and admins only (`app.is_staff()`); only `alerts.send` holders send them and give the all
  clear. Substitutes on duty get them too (below), so every screen an alert opens lets in whoever it reaches: Alerts
  (`getsAlerts`, `app/alerts/index.tsx`) and the Main Page's banner go by the watcher, not by staff, and off duty an empty
  list says "No alerts for you", never that there's none. The senders' roll call (`critical_alert_status`) keeps everyone who
  answered and the substitutes on duty when the alert went out (`app.subbing_at`; `offDuty` once their shift is over), so a
  call for help never drops off it; off duty they still can't read or answer the alert. Anything with `data.alertId` always pushes (`app.wants_push`), and `data.level` sets
  how loud the push is (`app.alert_level()`, the `critical_alerts` setting). Alert kinds are
  in both `src/alerts/kinds.ts` and the database checks. Keep the full-screen alert
  (`src/alerts/AlertTakeover.tsx`) mounted in `app/_layout.tsx`, drawn by `src/alerts/OverEverything.tsx`: iOS shows one Modal at a
  time and refuses the next, so on an iPhone it goes in the window, above any open sheet, never in a Modal. Only a push reaches a phone with the app closed, so
  never tell staff or senders an alert reaches their phone unless it's registered: the send screen shows the count
  (`alert_reach`, counts only and never the sender, whose own phone gets no push; `src/alerts/reach.ts`) and the Emergency
  alerts card checks `pushRegistered()`. **A count that couldn't be read is said to be unknown** (`toReach`), never zero or
  everyone, and never holds up sending; set up isn't received, so no wording promises that phones ring. A send the database
  didn't refuse (`wasRefused`) may be out: say so (`sendTrouble`), on the screen.
  **Registered means the school confirmed it** (`src/comms/registration.ts`, run by `src/comms/push.ts`;
  `tests/push-registration.test.ts`), for the account signed in now: a registered phone leaves an alert's ringing to the push
  (`ping.ts`), so one still asking, or that failed, isn't, and rings by itself. It tries again by itself and on every return to
  the app (`keepPushCurrent`, never asking the person anything), and notifications turned off in the phone's settings end it
  and tell the school (`push_tokens_drop`, by the sign-in, since a restart forgets the token).
  Register the phone only through `enablePush`. **Sent isn't received** (`app.push_receipts`, private; migration
  `…_push_receipts.sql`): `send-push` keeps each phone's Expo ticket and asks what Apple or Google did with it
  (`push_receipts_claim` / `push_receipts_save`: alerts within a minute, the rest after 15; erased after 30 days). The roll
  call shows it (`critical_alert_status` → `phone`, `phoneLine` in `src/alerts/rollCall.ts`) apart from the answers; no
  wording there says a push rang or was seen, and `noAnswerHelp` always says to check another way. An alert goes ahead of other
  pushes and again if it failed for a passing reason; a push key Apple or Google refuses is told to `feedback.triage` holders
  and leaves those phones out of `alert_reach` (`broken`). The web
  app gets no pushes: while it's open, an alert also shows as the browser's notification (when allowed), beeps and
  flashes the tab (`src/alerts/webAlert.ts`), and its realtime heartbeat runs in a worker so a background tab stays
  connected. `subscribeAlerts` refreshes on every reconnect, so an alert or an answer from another device missed offline
  shows at once. One answer per person and alert (`critical_alert_respond` upserts): answering on another device
  changes it, and the full-screen alert closes on every device once there's an answer.
  **Screens read alerts only through `src/alerts/liveAlerts.ts`** (`useAlerts`, `refreshAlerts`; one shared watcher, its rules in
  `src/alerts/watch.ts`; `tests/alert-watch.test.ts` checks nothing else calls `listAlerts`). It keeps every active alert however
  many newer ones have ended, reads alerts and your answers side by side so one failing never hides the other, drops replies
  older than what's shown and anything of another account, and tries again by itself (5 to 30 seconds). **"Couldn't check" is
  never "no alerts"**: show `unverified(…)` ("Unable to verify", with the time last confirmed), and let anything that waits for
  no alert (splash pages, the location question, the first app tour) go by `alertsClear(…)`.
  On Android they ring on the `emergency` channel (`src/alerts/loudness.ts`: alarm volume, so
  silent mode doesn't mute it; Do Not Disturb access lets it through DND); `send-push/delivery.ts`
  names the same channel. Channel sound settings can't change once made: change the id instead.
  **Alert locations:** staff consent once (`location_consents`); answers then send GPS + the Wi-Fi BSSID
  (`critical_alert_share_location`, after the answer so it's never held up), placed on the **Alert map**
  (Alerts → Alert map, `app/alerts/map.tsx`; `wifi_access_points`, `alerts.map`, `app.ap_place`). Only the person and `alerts.send` holders read them;
  `app.purge_alert_locations` erases them after `alert_location_days`. Never read location at any other time
  or in the background for alerts, and never keep it without consent.
- **Parents and pickup people:** a child has at most two parents, one mother and one
  father (`guardians.relation`, enforced by `app.check_parents`); links made before that
  may have no relation until the office sets it. Anyone else who picks up must have an
  account and is added by the child's parents or the office (`pickup_authorizations`,
  `add_pickup_person`, optionally for a date range); they get the car line for that child
  only, through `app.pickup_children()`, never `guardians`.
  **Pickup transfers** (`pickup_transfers`; Car Line → Transfer pickup, `app/carline-transfer.tsx`): a parent
  (`app.is_guardian_of`, never Family) asks another approved adult (`app.can_take_pickup`: never students or
  substitutes), found by name (`pickup_transfer_people`, names only), to pick up on a day (today or up to 60 days
  ahead). They accept or decline (`pickup_transfer_answer`). Until then the parents keep pickup, and a parent's
  check-in calls the ask off. Once accepted, the child is in their `app.pickup_children()` that day and nobody else
  can check the child in (trigger `pickup_transfer_check_in` skips the child), until a parent cancels or they
  can't make it (`pickup_transfer_cancel`).
- **Student logins:** a child added by the office has no login (`profiles.managed`). Their parents
  (`app.is_guardian_of`, so never Family accounts) or `people.family` give them one by email: the
  `student-login` Edge Function runs `student_login_request` as the caller, then creates the auth
  user **with the child's profile id**, so every link to the child carries over; `app.handle_new_user`
  keeps that profile and emails the child how to sign in. `student_login_remove` takes it away again
  (the child stays, `managed` again). Never give a child a new profile id.
- **No duplicate children.** Two students can never share a normalized first + last name
  and birthday (`app.require_unique_child`, enforced by triggers). Creating a student
  (`admin_create_student`, or approving a parent's request) refuses a likely duplicate
  (`app.child_match_score` ≥ 6: names with typos/nicknames/hyphens, birthday, grade;
  a different first name counts against, so twins pass) unless the office confirms it's a
  different child (`p_force`). Parents never see other families' children; matches are
  shown to the office only (`admin_family_requests().matches`).
- **Car line pickup emails:** confirming a pickup queues an email to every parent of the
  child (`app.pickup_confirmed` → `app.email_queue`, sent a minute later by the
  `send-email` Edge Function through Resend; `carline_reopen` cancels it). An email is claimed for five minutes
  (`email_claim`, `email_done`; migration `…_email_retries.sql`): a try cut short or refused for now goes again, up to ten
  times within a day, **always the same message under the queue's id** (Resend's `Idempotency-Key`, remembered for a day), so
  it's never sent twice; one that can't be sent is told to IT (`app.tell_system_trouble`). The Resend key
  is the `RESEND_API_KEY` function secret, never in the repo; the sender is
  `app.settings.email_from`.
- **Students' apps** (Ask the Teacher, Assignments) use class sections (`rosters` with kind
  'section': a lead teacher and its students; Admin portal → Classes). In Ask the Teacher only the
  student and a teacher of one of their sections write (`teacher_send`, `app.teaches`); the student's
  parents and `messages.review` holders only read (`app.reads_teacher_thread`). Checking an assignment
  off (`assignment_done`) is private to the student. Parents see their children's class assignments
  (`child_assignments`, for the Planner tab), never the student's own entries or check-offs; Family
  accounts see none. Both tiles are students' only, except that parents get Ask the Teacher too (below): teachers reach
  the teacher side from **Classes** (a class card's *Assignments*, `?section=`, and *Messages*).
  **Parents in Ask the Teacher** (`family_threads`, `family_messages`, `family_thread_reads`; `?family=1` on
  `app/teachers/[id].tsx`; the tile's `parents` rule in `src/appTiles.ts`, on the Standard view): a conversation per child and
  teacher between the child's parents (`app.is_guardian_of`, never Family accounts) and a teacher who leads one of the
  child's sections (`app.writes_family_thread`). Either side starts it (`family_send`; teachers from `family_contacts`, only
  where a parent is in the app), so it works for children without a login; everyone else in it is told. The child isn't in
  it and never reads it (`app.reads_family_thread`: the parents, the teacher and `messages.review`). Each person has their own
  read mark; a teacher's unread ones are `parentMessages` in Needs you today. This is where parents write to a teacher from the Folder too (below). Students' Main Page is the short list in
  `src/appTiles.ts` (`student: false` hides a tile from them), three across in the order of `STUDENT_ORDER`: a new
  tile students see goes in that list too (`tests/app-tiles.test.ts`).
  **Help sessions** (`help_sessions`, `help_session_sections`, `help_session_bookings`; `app/teachers/help.tsx`, from Ask
  the Teacher and Classes): a section's lead teacher offers extra help for classes they lead (`help_session_save`; the
  students in them are told), and those students (`app.help_session_students`; never parents, Family accounts or subs)
  book a spot or give it back until it starts (`help_session_book`, locked so spots hold). Only the teacher sees who
  booked (`help_sessions_mine`); calling one off tells the students booked (`help_session_cancel`).
  **Class times / My schedule** (`section_meetings`; a class's roll → gear → `app/attendance/times.tsx`): its lead teacher
  or the office (`app.edits_class_times`: people.family or checkin.manage; never a sub) sets when and where a section
  meets (`section_meeting_save`). Staff, its students and their parents read them (`app.sees_class_times`; never Family
  accounts): the week in the Student app (`class_schedule`, `src/schedule/ScheduleCard.tsx`) and Now / Next class on
  students' Planner (`my_next_classes`, skipping `app.no_school` days). The school's system could fill them later.
  **Student schedules** (`student_schedule_blocks`; Classes → Student schedules, `app/attendance/schedules.tsx` and
  `schedule.tsx`): a student's week is their sections' `section_meetings` plus blocks of their own (what, weekdays, times,
  place, and who with: a staff member's id or a name as written). The office (`app.edits_student_schedules`: people.family or
  checkin.manage, so `aal2`) adds and changes blocks (`student_schedule_block_save` / `_delete`) or loads a CSV
  (read on the device by `src/schedule/scheduleFile.ts`, `tests/schedule-file.test.ts`). **It never guesses a student**:
  `app.schedule_match` finds each row's by id, or by name with the grade and birthday; a grade it can't read, or a name two
  students share, misses the row. The office sees who each row is and what it replaces (`student_schedule_preview`), and the
  load (`student_schedule_import`) sends those ids back: each student shown gets exactly the file's rows, the rest come back
  in `missed`. Staff are matched by email or name (`app.schedule_person`). Staff, a sub on duty for one of their classes, the student and their parents read it
  (`app.sees_student_schedule`, `student_schedule`; never Family accounts). `app.student_where` says where they should be now
  and next (a block before a class it overlaps).
  **Hall Pass** (`hall_passes`; `app/attendance/hall-pass.tsx`, `new-hall-pass.tsx`): a teacher, staff member or a sub on duty
  sends a student checked in to their class today (`app.hall_pass_sections`: sections they lead or sub for now;
  `app.attendance_state` present or late) or one handed to them on an earlier pass (`app.hall_pass_holder`), never one
  checked out or gone home (`app.sends_hall_pass`), to staff or a sub on duty (`app.takes_hall_pass`; `hall_pass_send`: the
  receiver is told). One open pass per student (unique index; an earlier day's open one is closed by the next send). Only the
  receiver confirms arrival (`hall_pass_arrived`: the sender is told); the sender or `checkin.manage` calls it off
  (`hall_pass_cancel`: the receiver is told). Only the two of them and `checkin.manage` read a pass; never students, parents
  or Family accounts. Timers run from `sent_at` against the server's clock (`hall_passes_mine` → `now`); students on the way
  to someone are `hallPasses` in Needs you today. **To the school nurse**: the office (`app.manages_nurses`: people.family or
  checkin.manage) marks the nurse (`profiles.school_nurse`, `hall_pass_set_nurse`; Hall Pass's gear → `app/attendance/nurse.tsx`;
  `app.is_nurse`, staff only), offered first in `hall_pass_people`. A pass to the nurse says why (`hall_passes.reasons`, the
  six-argument `hall_pass_send`: at least one reason or a note; reasons only to the nurse; the five-argument one older apps call
  sends none), and the nurse's notification leads with them. The keys are in both `src/hallPass/nurse.ts` and the database
  check, the labels in `app.nurse_reason_label` (`tests/hall-pass.test.ts`). It's health information: never widen who reads a pass.
- **College & Career** (`college_dates`, `college_steps`, `college_steps_done`, `transcript_requests`; `app/college`, a
  `studentApp` tile with `minGrade: 9`; parents from the Student app with `?child=`; counselors from the Admin portal's
  tools in other apps): 9th–12th graders (`app.college_student`) check off each grade's steps and ask for transcripts
  (`transcript_request`: the counselors are told, `data.counsel`); the counselors (**College counseling**,
  `college.manage`: directors, and the **College counselor** role (`counselor`) directors give to one or more faculty; an
  admin power, so `aal2`; `app/college/counsel.tsx` behind `MfaGate`) keep the test dates and events (`college_date_save`)
  and the checklist (`college_step_save`; the tools' gear, `app/college/checklist.tsx`), see every plan, and mark transcripts sent (`transcript_request_sent`: the
  student and parents are told). **Progress** (`college_progress`, the tools' Students tab): each 9th–12th grader's steps
  this year, steps left from earlier grades (Behind), scholarships applied for and won, transcripts waiting.
  **Scholarships and grants** (`college_opportunities`, `college_opportunity_students`, `college_opportunity_marks`; the Aid
  tabs; they left the Dates list): each for some of 9th–12th grade or the students picked (`app.opportunity_for`), seen
  only by those students, their parents (never Family accounts) and the counselors (`app.sees_opportunity`). Saving with
  "Tell them now" (`college_opportunity_save`'s `p_tell`) notifies those students with a login and their parents once each
  (`data.collegeOpportunityId`, a parent's with `childId`); students mark one applied or won (`college_opportunity_mark`;
  winning tells the counselors). Kinds and marks are in both `src/college/lists.ts` and the database checks
  (`tests/college.test.ts`). Plans are read by the student,
  their parents (never Family accounts) and the counselors (`app.reads_college_plan`). `app.permission_holders(perm)`
  lists who holds a permission, for telling them.
- **Tell Someone** (`safety_reports`, private: only through its functions; `app/safety`, a `studentApp` tile for every
  grade): a student reports bullying, someone who might hurt themselves or others, or something unsafe (`safety_report`,
  10 a day), choosing whether to include their name. The readers (**Safety reports**, `safety.reports`, directors to
  start; an admin power, so `aal2`; `app/safety/reports.tsx` behind `MfaGate`) are told at once without the details and
  with no sender on the notification (urgent kinds, `app.safety_urgent`, say so), read them (`safety_reports_all`: the
  name only when included), mark one seen (the student is told) and close it with a note only readers see
  (`safety_report_update`). A name left off is kept in `reporter_id` only so the student can follow their reports and the
  limit holds; never return it to a reader. Kinds are in both `src/safety/kinds.ts` and the database check
  (`tests/safety.test.ts`). Keep the in-danger-now box (a teacher, 911, 988) on top of the screen.
  **Turning in work** (`assignment_files`; private `assignment-files` bucket under the student's own folder,
  `<student>/<assignment>/<file>`; `app/assignments/[id].tsx`, `src/assignments/pickWork.ts`): a student in a class
  assignment's section turns in up to 10 files (`assignment_file_add`; documents or photos, 20 MB; types in both
  `src/assignments/fileTypes.ts` and the bucket, `tests/assignment-files.test.ts`) and removes their own
  (`assignment_file_remove`). Only the student and the class's teachers (`app.grades_assignment`: whoever assigned it and
  the section's lead) read them, the table and the files; never parents, Family accounts, other students or the office.
  Teachers see every student and their files in `assignment_work`, and **Download all** (`src/assignments/downloadAll.ts`,
  names in `src/assignments/zipNames.ts`) zips them on the device (fflate, stored as is; a folder per student, up to
  `ZIP_MAX_MB`) from ten-minute signed links: the web downloads it, a phone opens the Share sheet.
- **Study** (`study_notes`, `study_decks`, `study_cards`; the Study app, `app/study`, a `studentApp` tile): a student's own
  notes and flash cards. Only students write (`app.require_student`, through the `study_*` functions) and only the
  student reads them (RLS `owner_id = auth.uid()`): never their parents, teachers or the office, so don't add a way in
  without the student data review. Practice (`app/study/practice.tsx`, `src/study/practice.ts`: quiz, match, type it) runs
  on the device and saves nothing; keep it that way. Studying moves a card through the Leitner boxes in `study_card_review` (the demo's
  copy is `sampleReview` in `src/study/sample.ts`). They go with the login: the `study_forget` trigger deletes them when
  a student's profile becomes `managed` again (`student_login_remove`, `delete_my_account`). Add cards reads a text or
  CSV file on the device into its list box (`src/study/cardFile.ts`, `src/study/pickCardFile.ts`); the file itself is
  never uploaded.
- **Student records** (the Student app, `app/student`; the `student-records` Edge Function; `sis_students`): read **live**
  from the school's student information system (FACTS, Blackbaud or any OneRoster 1.1 system) each time someone opens
  them, and **never stored**: no grades, scores or attendance in the database, and don't add a cache. The function runs
  `student_record_access` as the caller (the students they can see and the chosen one's link; only the student and their
  parents, `app.reads_student_record`: never Family accounts, substitutes or other staff), then reads the record from
  the link's provider (`supabase/functions/student-records/providers.ts`) into one shape (`record.ts`) and returns it.
  What's kept: the link (`sis_students`: profile, the system's id, source; private, service role only), made by
  `sis_link` (matches by the link made before, a profile id, or a unique name and birthday, `app.sis_match`; never
  guessed: the rest come back in `unmatched`), and the class sections a roster sync sends (`sis_roster_import`: rosters
  `'<source>:<id>'`, teachers by email and only staff, students by their links; hand-made sections are never touched; a
  section no longer sent is emptied). Only test accounts keep a record, a made-up one on their link
  (`sis_students.sample`, source `'sample'` only, the database refuses others; `scripts/presentation_data.mjs --only
  student`), served by the `sample` provider. Kingdom Heights runs **standalone** (decided Dec 18, 2026): no student system is
  connected and none is planned, so this code stays unused there (ROADMAP → Student app without a student system).
  **Which system a school uses** (`supabase/functions/student-records/systems.ts`: name, portal, keys, OneRoster
  addresses) is set, and changed, by `scripts/student_system.mjs` (run it again any time): it sets the system's keys as
  function secrets from environment variables, checks them (the function's `check`), saves the system (`sis_system_set`,
  the `student_system` setting: name and families' portal, which `student_record_access` hands the app, so a school that
  moves needs no new app; until then the app links to `SCHOOL.familyPortal`) and runs the roster sync. The **nightly roster sync** (the function's `sync`, `oneroster.ts`;
  pg_cron, `app.kick_student_records`, `sis_sync_start` once in 20 hours unless the service role forces it) links every
  student the system sends (`sis_link` with `full`, which unlinks the ones no longer sent and refuses an empty list) and
  keeps its class sections. Ids are per system (unique `(source, sis_id)`). **Moving to another system** (`--switch`):
  the new one is saved and synced (students move over by name and birthday; their alert keys go, since ids changed),
  then `sis_retire_source` empties the old system's sections and removes its leftover links, only once every student
  matched (or `--retire`). Never name a school in `systems.ts`; a school's own addresses (Blackbaud's portal) are given
  to the script. Keys are function secrets. `student_record`, `student_course` and `student_alerts` are only stand-ins
  for app versions from before live reads (no record, no alerts); drop them once nobody has one (ROADMAP). Averages, the graph's line and letters are worked out in `src/student/grades.ts` the way a
  gradebook does; the class's own average and letter come from the school's system, the overall letter from the
  `grade_scale` setting. The banner's photo is the profile photo (`set_child_photo`, `set_my_avatar`).
  **Missing work and grade alerts** (`src/student/AlertsCard.tsx`: the top of the Student app and students' Planner; the
  function's `alerts`): this school year's work marked missing, and classes under the `grade_alert_below` setting (70).
  pg_cron wakes the function's `sweep` hourly (`app.kick_student_records`; `sis_sweep_start` lets it run once in 50
  minutes, since anyone can call it), which reads every linked record and hands ids and averages to `sis_alerts_send`.
  That tells the student and their parents once per newly missing piece of work and once per drop below the line,
  keeping only keys (`sis_alerts_sent`, private; a class back up can alert again); the first sweep after a student is
  linked counts what's already there as told.
- **My calendar** (`personal_events`; Calendar → My calendar, `src/myCalendar/MyCalendarList.tsx` under the Calendar's
  School / Mine switch, where staff view opens; `/my-calendar` redirects there; one list with the students' events mixed in): staff only
  (`app.is_staff()`), and private to its owner. An entry with `sport_event_id` follows that schedule item (`my_calendar` reads its time, place and
  cancellation live), so never copy schedule details into it. **My students** (`student_events`) shows a
  teacher the activity items students in the sections they lead are registered for (`app.class_students_in`):
  names only (the cards show them as the students' photos under the time), never RSVPs. `student_event_plan` with tell notifies those students (with a login) and their
  parents once, when the item is first added.
- **Calendar subscriptions** (`calendar_feeds`, `calendar_feed_token`, `calendar_feed_events`, `calendar_event`; the
  `calendar-feed` Edge Function, no JWT: the link's key is the only way in, `calendar_feed_events` is open to anon).
  **No student names in a feed or an "Add to calendar" link**, ever (PII stays in the app; `tests/db.test.ts` checks):
  titles, times and places only. A new link (`calendar_feed_token(true)`) turns the old one off.
- **Feedback** (`feedback`, `feedback_workshops`; the Feedback app, My profile → Send feedback): any approved
  account sends (`feedback_send`, 20 a day) and sees only its own (`feedback_list`), with the status and the
  team's reply. `feedback.triage` (the **IT** role, directors, administrators; an admin power, so `aal2`) sees
  everyone's, sets status, priority, reply and workshop (`feedback_triage`; the sender is told when the status or
  reply changes) and keeps workshops. Kinds, areas and statuses are in both `src/feedback/kinds.ts` and the
  database checks (`tests/feedback.test.ts` compares them).
- **Checking children in and out** (`school_checks`, `checkout_lists`, `checkout_list_students`, `checkout_releases`):
  a child is only ever released to someone on their pickup list (`app.pickup_people`: parents, `family_pickups`,
  today's `pickup_authorizations`, and whoever accepted today's pickup transfer); the database refuses anyone else. **School:** `checkin.manage` (office,
  administrators, directors; an admin power, so `aal2`) records late arrivals and early check-outs with a reason
  (`school_check`; Classes → Check a student in or out, `app/checkin.tsx`). **Events:** check-out lists for an Activities event (its registered students; the
  activity's coaches and directors, `checkout_list_for_event`) or a teacher's own list from the sections they lead
  (`checkout_list_save`); `app.manages_checkout` decides who runs one. Parents are notified of every check-in and
  release (`app.notify_parents`). Reasons are in both `src/checkin/labels.ts` and the database check.
  **Checking who has come** (`app.release_checks`, private; migration `…_release_checks.sql`; `src/checkin/ReleaseCheck.tsx` on the
  duty board, check-out lists and the office's desk): staff releasing a child (`app.releases_child`) scan or type the adult's
  pickup code (`pickup_code`, `app/carline-code.tsx`: ten minutes at most, only for people with a child to pick up), or choose them and
  say how they know (`release_check`: photo ID, or known). The check is kept with the release it was made for. **The office's
  mark** (`app.pickup_flags`; the student's page in People & access, `pickup_flag_set`; `checkin.manage` or `people.family`) is for
  custody and the like: trigger `release_guard` refuses every release of a marked child (car line, check-out list, office) without a
  check made by the same staff member in the last ten minutes, older apps included. Only the office and the staff releasing the
  child read it (`pickup_flags`); never the family, other staff or the big screen, and the activity log leaves the note out. A new way
  of releasing a child gets the trigger too. *Going home* marks have no adult to check, so for a marked child only `checkin.manage`
  gives or takes back one (`dismissal_mark`; migration `…_custody_going_home.sql`); the teacher is told to check with the office, not why.
- **Excused Absence** (`absence_reports`; `app/forms/excused-absence.tsx`, Folder → Forms to Send to Office, listed in
  `src/schoolForms/office.ts`; Classes → Absences reported by parents; old `/absences` links redirect there): only a
  child's parents (`app.is_guardian_of`, never Family accounts) report absent (one or several days), arriving late or leaving
  early, with a reason (`absence_report`, today to 90 days ahead) or call it off (`absence_cancel`). The office
  (`checkin.manage`, `app.office_team`) and the teachers of the child's sections are told and read them
  (`app.reads_absences`, `absence_list`); the office marks one seen and the parents hear back (`absence_seen`). The class
  roll shows the day's report (`class_attendance_roll` → `reported`). Kinds and reasons are in both
  `src/absences/labels.ts` and the database checks (`tests/absences.test.ts`). **Doctor's notes**: the parents attach a
  photo or PDF of the official excuse when reporting or up to 30 days after (`absence_attach_note`; the private
  `absence-notes` bucket, under the uploader's own folder, 10 MB; `src/absences/doctorNote.ts` picks it). It's medical, so
  only the child's parents and the office open it (`app.reads_doctor_notes`; `absence_list` → `doctor_note`); teachers only
  see that there is one (`doctor_note_at`). The office is told when one arrives.
- **Lunch visits** (`lunch_windows`, `lunch_closed_days`, `lunch_visits`; `app/lunch`, Apps → Lunch Visits): open to Family
  accounts on purpose (grandparents visit). Parents and the family the office linked (`app.lunch_kids`) book a lunch time for
  their child's grade on any school day (`lunch_slots`, `lunch_visit_book`: every lunch time runs every day not
  `app.lunch_closed`, i.e. weekdays without a No School / In-Service / E-Learning event or an office closing; `weekdays` is
  always Monday to Friday and `lunch_window_save` ignores what it's sent; within the window's
  daily `capacity` counting guests) only after confirming they read the allergy notes and rules (`p_read_allergies`;
  `lunch_allergy_notes`: the child's own for parents and staff, and the allergies in those grades **without names**). The
  child's teachers are told. Staff see the day's visitors with each child's allergies (`lunch_visitors`). `lunch.manage`
  (directors, administrators, office; an admin power) sets lunch times, closed days and rules (`lunch_window_save`,
  `lunch_close_day`, `lunch_set_rules`) and cancels visits (`lunch_visit_cancel`; the visitor is told).
- **On-Site Attendance** (`campus_checks`, `campus_visitors`, `extended_care`, `dismissals`, `profiles.extended_care_duty`;
  the Admin portal's top card `src/onsite/OnSiteCard.tsx`, `app/onsite.tsx`, `app/extended-care`): who is at school now, for
  `checkin.manage` only (`on_site_today` counts, `on_site_list` names). Faculty (teachers, substitutes) and staff (staff,
  admins; `app.campus_role`) check themselves in from the Planner (`src/onsite/CheckInCard.tsx`, `campus_check`: check-in
  only within `campus_radius_m` of the car line's spot, `app.require_on_campus`) and out; the office does it for them
  (`campus_check_for`) and signs visitors in and out (`visitor_sign_in`, today's booked lunch visitors one tap). A student is
  here once marked present or late or checked in by the office, and gone home (`app.gone_home`) once picked up in the car
  line, checked out by the office, released from a check-out list, or marked by a teacher who takes the class's roll
  (`dismissal_mark`: walked, drove, bus, other; parents told). After `dismissal_time` (`app.dismissal_at`; the gear on the
  On-Site screen), a student still here is at an activity (`app.staying_for`: a registered event today still going on), in
  extended care, or **not sent home yet**. **Extended care**: the office (`people.family` or `checkin.manage`,
  `app.manages_extended_care`) sets each student's weekdays (`extended_care_set`) and its staff (`extended_care_set_staff`;
  staff only, not an admin power); they run a daily check-out list (`checkout_lists.extended_care`, `extended_care_list`,
  `app.manages_checkout`), so a child goes only to someone on their pickup list; it's on the Extended care screen only, never
  with the field trip lists (`checkout_my_lists` leaves it out). Dismissal ways are in both
  `src/onsite/labels.ts` and the database check (`tests/onsite.test.ts`). Counts on the card, names only on the office's screen.
- **Class attendance** (`class_attendance`; the Classes app, `app/attendance`, which also holds the event check-out lists): a
  section's lead teacher marks each student present, late or absent (`class_attendance_mark`, today or the last two
  weeks); `checkin.manage` holders take any section's and see every one (`attendance_overview`). `app.takes_roll`
  decides who may. Where a student stands (`app.attendance_state`) is the teacher's mark, except the office's late
  check-in counts as late; `app.left_school` once the office checks them out. Every office check-in and check-out
  notifies the teachers of the student's sections (trigger on `school_checks`). Parents and the student read their
  own marks only. Marks are in both `src/attendance/labels.ts` and the database check (`tests/attendance.test.ts`).
- **Forms** (`forms`, `form_recipients`, `form_responses`; the Forms app): teachers send to the
  class sections they lead, coaches and directors to their activity seasons' registered students
  (`app.can_manage_sport`), and `forms.send` holders to grades or the whole school (`form_send`).
  Parents sign once per child (`form_sign`, `app.signs_form`: guardians only, never Family accounts);
  either parent's signature counts. Nobody signs an expired form (past its due date, or closed), nor changes an answer on
  one, and its sender can't remind about it (`form_sign`, `form_remind`; the app's `formExpired` in `src/schoolForms/folderLists.ts`).
  A form can't be changed once sent; senders see signatures in
  `form_status` and remind or close it. Screens read `my_forms` / `sent_forms` / `form_status`.
  A form's fee (`forms.fee_cents`) is paid outside the app; senders record each child's payment
  (`form_record_payment`: amount, method, where it was handed in, date) and parents see their own.
  The methods are listed in both `src/schoolForms/payments.ts` and the database check.
  **The Folder** (`src/schoolForms/Folder.tsx`) sits closed at the top of the Main Page for parents, and for staff with
  children here on the Standard view (`src/schoolForms/MainFolder.tsx`); tapping it blurs the page (Android dims it: a
  Modal can't blur what's behind it there), brings it up and swings it open, and a tap outside closes it. The Folder tile
  is the senders' side, in Staff view only (`src/schoolForms/StaffFolder.tsx`: tabs Forms, Bulletins and From parents (the
  teacher's conversations with students' parents, then older notes),
  `?show=forms|notes|parents`; past-due and closed forms behind `PastToggle`, `sentFormLists`; the last two tabs only for
  people who lead a section). Absence reports stay in Classes, not here. On the Standard view `app/forms` keeps Done &
  removed and the Forms to Send to Office. The open
  folder fills the screen's height; a × on its pocket's bottom left closes it, and a + on the bottom right offers
  Message a teacher (Ask the Teacher's parent conversations) or an Excused Absence. Its papers
  are a stack: the newsletter's latest issue always first, then teachers' notes and class bulletins, then forms to sign.
  Papers show what they carry in full, never a thumbnail to tap: the newsletter's paper is the issue itself (`IssueSheet`
  from `src/news/IssueView.tsx`, `compact`), scrolling inside the paper, and a note or bulletin with a picture shows its
  first picture whole, as big as the paper allows, with the words in the room left under it (`PaperPicture`;
  `fitPicture` / `linesUnder` in `src/schoolForms/attachments.ts`, `tests/folder-attachments.test.ts`).
  Signed, expired (past due or closed) and removed forms leave it and stay under Done & removed for 30 days
  (`src/schoolForms/folderLists.ts`, `tests/folder.test.ts`). A parent removes a form (swipe it up, or Remove, after
  confirming) for themselves only (`form_removals`, `form_remove`; `my_forms` → `removedAt`) and can put it back; the
  school still sees whether it was signed. **Students get it read-only** (`readOnly` on `Folder`; `readOnlyFolder` in
  MainFolder): the newsletter, their classes' bulletins and the forms sent for them (`my_forms` → `readOnly`, with only
  `answeredAt`: never the answers, signature, agree/decline or payment), and no +, Remove, swipe-up or Done & removed; the
  form and bulletin screens let them in (`FormsGate students`). They never sign, remove or write notes.
- **Class bulletins and teachers' notes** (`folder_notes`, `folder_note_sections`, `folder_note_readers`; the Folder's
  Bulletins tab in Staff view, and *Bulletin* on a class card in Classes; `app/forms/write.tsx`, `app/forms/note/[id].tsx`;
  old `/forms/notes` links redirect to the tab): a section's lead teacher
  (or `forms.send`) posts a bulletin to their classes (`folder_bulletin_send`), and a teacher of a student's sections writes
  a note to that student's parents (`folder_note_send`, `app.teaches`). Only those students' parents read them
  (`app.folder_note_parents`: guardians, never Family accounts), in their Folder for two weeks (`my_folder_notes`), and a
  bulletin's students read it too, read-only (`app.reads_folder_note`); a teacher's note is never a student's. Opening one
  marks it read (`folder_note_read`); parents remove it for themselves (`folder_note_remove`, never students).
  The author sees how many parents opened each (`sent_folder_notes`; students' opens don't count) and deletes it (`folder_note_delete`).
  **Attachments** (`folder_note_attachments`; private `folder-files` bucket under the teacher's own folder;
  `src/schoolForms/attachments.ts`, `AttachmentViews.tsx`, `pickAttachment.ts`): up to 6 pictures (JPEG, PNG), PDFs and
  https links, sent with the note in one transaction (the four-argument `folder_bulletin_send` / `folder_note_send`,
  `app.folder_note_attach`). Only the author and the note's readers open the files (`app.reads_folder_files`). Pictures
  fill their paper in the Folder and open full screen from the note's screen; PDFs and links open in the in-app browser. Never raw HTML. Types and size in both the bucket and
  `attachments.ts` (`tests/folder-attachments.test.ts`).
  **Notes to teachers** are parent–teacher conversations in Ask the Teacher now: the Folder's + → Message a teacher opens
  `/teachers?show=children` (`app/forms/to-teacher.tsx` redirects there). The notes parents wrote before that (`parent_notes`;
  `parent_note_send` stays for older app versions) still show in the From parents tab for 90 days
  (`app/forms/from-parent/[id].tsx`, opening one shows the parent Seen, `parent_note_read`; only that parent and that teacher
  read it, `parent_notes_list`), and the teacher's Reply opens the conversation with the child's parents.
- **Car line vehicles** (`vehicles`, `carline_pickups.vehicle`): the types and colors are
  listed in both `src/carline/vehicles.ts` and the database checks, so change them together.
  A pickup stores a snapshot of the vehicle, so editing or deleting one never rewrites the line.
- **Car line lead** isn't an admin power (no MFA), but it changes car line settings and pickup numbers. The seed gives it to the demo Teacher for testing; it must go
  with the demo accounts (`--demo` projects only) before real families use the app. The same goes for
  **Volunteer Leader**, which the seed also gives the demo Teacher.
- **Activities** (the Activities app; sports, theater, music, art, clubs) are stored in
  the `sports` tables, with `sports.category`. Categories and schedule kinds are listed
  in both `src/sports/categories.ts` and the database checks, so change them together.
  Coaching or directing an activity (`sport_coaches`, staff only) isn't an admin power;
  it lets them run that activity's seasons, schedule and sign-ups
  (`app.can_manage_sport`; *+ Add an event* on the Activities home and on the activity's page, `app/activities/event.tsx`,
  which asks which activity when opened from home). Coaches also post in Volunteer (`app.is_coach`, below). Adding activities and their coaches needs `sports.manage`.
  Sign-ups only count once approved (`sport_registrations.status = 'registered'`).
  "Are you going?" answers (`sport_event_rsvps`, `sport_rsvp`) are only for registered
  participants, given by their parents (`app.my_students()`, so never Family accounts) or
  themselves; only the activity's leaders see attendance.
  **An activity's team** (its page's Board, Roster and Chat tabs; `src/sports/team/`): the students registered for one of
  its seasons that isn't over (`app.team_students`) and their parents (`app.team_parent`, `app.is_guardian_of`, so never
  Family accounts); its leaders are `app.can_manage_sport`. The team and leaders read the board (`sport_bulletins`, only
  leaders post: `sport_bulletin_save`, which tells the team's parents and students) and the roster (`sport_roster`);
  only the team's parents and the leaders are in the chat (`sport_chat_messages`, `app.in_team_chat`; never students).
  `teamAccess` in `src/api/policy.ts` mirrors who sees which tab. Its photo album is a gallery album per school year
  (`gallery_albums.sport_id`, `sport_album`: leaders start it), for everyone like event albums.
- **Volunteer events** (`volunteer_events`; `volunteer_opportunities.event_id`): an event (Harvest Fest) is one
  card in the Volunteer app holding its opportunities. Any Volunteer Leader or coach (`app.posts_volunteer`: Volunteer Leaders,
  and staff on an activity's `sport_coaches`; `useCanPost` in `src/volunteer/canPost.tsx`) starts one (`volunteer_event_save`),
  posts opportunities (`volunteer_post`) and leads what they post; analytics stay with Volunteer Leaders and directors. They
  post into any open event (`volunteer_post` with `p_event`); an opportunity's leader moves it (`volunteer_set_event`).
  Only the event's starter (or `groups.manage`) puts its opportunities in order (`volunteer_event_reorder`, `position`;
  unplaced ones follow by date, `inEventOrder`) or removes it (`volunteer_event_delete`), which keeps its opportunities.
  **Time slots** (`volunteer_opportunities.slot_of`; `src/volunteer/slots.ts`, `src/volunteer/TimeSlots.tsx`): help needed at
  several times is a row per slot, each extra one pointing at the first (`volunteer_add_slot`: its leaders, help only, copying
  the title, details, place, event, order, photo and privacy). Everything per opportunity (sign-ups, spots, invites, check-in
  codes, reminders, hours, chat) stays per slot; lists group a series into one card (`bySlots`), and moving it to an event,
  its event order and its photo apply to every slot. A new per-opportunity feature should decide whether it's per slot.
  **Cover photos** (`image` on both; `src/volunteer/CoverPhoto.tsx`): an opportunity's leaders (`app.runs_volunteer`) and an
  event's starter (`app.runs_volunteer_event`) put a photo they uploaded to their own folder of the private `volunteer` bucket
  on its card (`volunteer_set_image`, `volunteer_event_set_image`); only people who can see the opportunity or event read
  the file (the bucket's select policy), so an invite-only draft's photo stays private. Without one, the drawn art.
- **Volunteer invites** (`volunteer_invites`; `src/volunteer/InvitePanel.tsx`, `src/volunteer/invites.ts`): help opportunities only.
  Its leaders (`app.runs_volunteer`) invite people who can volunteer, found by name (`volunteer_invite_people`: names and
  roles only), with a note (`volunteer_invite`; open invites plus volunteers never exceed the spots, and on an opportunity
  everyone sees an open invite holds its spot in `volunteer_say_yes`). The person answers Say Yes! (signs up through
  `volunteer_say_yes`) or Deny (`volunteer_invite_answer`); whoever invited them is told either way, and a leader calls off a
  waiting invite (`volunteer_invite_cancel`). **Invite-only** opportunities (`volunteer_opportunities.invite_only`, "Only people I
  invite" when posting) are drafts nobody else sees: the RLS lets in only their leaders, people with an open or accepted invite
  (`app.invited_to`) and their volunteers, and their sign-ups stay as private. Until someone has said yes, an opportunity is
  deleted without a reason (`volunteer_delete` cancels open invites and tells those people).
- **Volunteer check-in** (`volunteer_attendance`; `src/volunteer/CheckIn.tsx`): help opportunities only, never item
  requests. Volunteers who said yes **scan a QR code** when they arrive and again when they're done
  (`volunteer_scan`, `app/volunteer/scan.tsx`; the second scan asks them to confirm, then checks them out), on each
  day it runs, from an hour before it starts until it ends (`app.volunteer_check_in_open`; the app's copy is
  `checkInWindow` in `src/volunteer/attendance.ts`, so change both). There's no check-in without a code. The code
  (`VOL-<code>`, `app.volunteer_codes`, private) belongs to an opportunity or a whole event (which checks people in to
  whichever of its opportunities they said yes to is open); only their leaders and `groups.manage` read or replace it
  (`volunteer_check_in_code`, `app/volunteer/code.tsx`: show it on a phone or print it). As it starts, everyone who
  hasn't checked in is reminded once (`app.volunteer_check_in_reminders`, every 5 minutes). Its leader, its event's leader or `groups.manage`
  (`app.runs_volunteer`) mark anyone here (today), done (its scheduled time unless they correct it) or a no-show, or
  clear the mark (`volunteer_mark`). Anyone still checked in overnight is checked out at the end time
  (`app.close_volunteer_days`). **Analytics** (`volunteer_stats`; Volunteer → Volunteer analytics) are for Volunteer
  Leaders and directors only (`app.sees_volunteer_stats`; `app.is_director` counts only in an `aal2` session, so the
  screen asks directors for their authenticator code), never the rest of the office: shifts, hours, no-shows, past
  shifts nobody marked and days led, and `busy` when someone is over `volunteer_busy_limits` (hours or shifts in the last
  30 days, leading included, or shifts signed up for in the next 30). Directors set the limits. Everyone reads their own
  `volunteer_history` (My sign-ups → My volunteer hours); leaders and directors read anyone's. Sample history for two
  school years (high, normal and low volunteers) comes with `scripts/presentation_data.mjs`.
- **Event tickets** (`ticketed_events`, `ticket_types`, `ticket_orders`, `tickets`; all inside Activities: My Tickets
  from its header, *Sell tickets* on an event): an activity's leaders (`app.runs_tickets`: coaches, directors, `sports.manage`) set kinds, prices, limits and
  sales (`ticket_event_save`) and check tickets at the door (`ticket_admit`: the QR code `KHT-<code>` or the short code, once
  each). Parents, staff and Family accounts buy (`app.can_buy_tickets`; never students or substitutes): the `tickets` Edge
  Function holds them as the buyer (`ticket_order_start`, 30 minutes) and opens Stripe Checkout; only Stripe (its signed
  webhook, or its answer when asked) marks an order paid (`ticket_order_paid`, service role only). **Seats are let go only once
  the payment page is closed** (migration `…_ticket_settling.sql`): an order with a `stripe_session` holds them
  (`app.ticket_order_holds`) until the function settles it (`settle`: closes the page, then writes the outcome down) when the
  buyer leaves (`/cancel`), starts over, or its time passes without a webhook (`app.kick_tickets`, every 5 minutes). The link
  goes out only after `ticket_order_checkout` says true, and a webhook that couldn't be saved answers 500 so Stripe sends it
  again. A payment for seats already let go takes them only if they're free, else the order is `refund`: no tickets, and the
  buyer and leaders are told. Whatever gives out seats calls `app.lock_ticket_types` first. Buyers return to `WEB_APP` /
  `APP_SCHEME`, function secrets every deploy sets from the school's `app.json`. A kind of ticket always has a typed price
  (0 is free; `readTicketRows`).
  **Refunds** (`app.ticket_refunds`, private; migration `…_ticket_refunds.sql`; `src/tickets/Refunds.tsx`): the event's leaders refund
  some of an order's tickets or all (`ticket_refund_start`; ones already used at the door start unticked), or everyone once the event is cancelled (`ticket_refund_event`), through the
  function's `/refund`. It's written down before any money moves, and the tickets stop working then (`tickets.refund_id`; every count and
  read leaves them out) while their seats stay held. Stripe's yes (`ticket_refund_sent`) frees the seats and tells the buyer; its plain no
  (`ticket_refund_refused`) makes the tickets good again; anything unclear stays 'asked' and is tried again by `settle`, which looks in
  Stripe first, so it's never paid twice. A payment refunded whole in Stripe's dashboard voids its tickets too (`charge.refunded`). An
  event with paid tickets can't be deleted until they're refunded.
  Wallet passes are made by the same function (`ticket_for_wallet` as the buyer; `ticket_pass` behind a signed
  ten-minute link). Card data never touches the app or the database. Stripe and Wallet keys are function secrets
  (DEVELOPING.md), never in the repo. Orders keep the event's title and time, so deleting an event keeps the payments.
- **Dress-up days** (Spirit Week; `dress_days`): a theme for a school day, for everyone or a grade
  range. Everyone reads them (signed out too); `calendar.school` holders add, change and remove them
  (`dress_day_save` / `dress_day_delete`; the Calendar app → Dress-up days). The Planner's "What to
  wear" card shows the day's themes for the person's grade or children above the usual uniform
  (`dressFor` in `src/info/today.ts`).
- **Royal News** (`newsletters`; the newsletter made in Smore): everyone reads the archive (signed out
  too); `push.send` holders **write or paste** an issue in the app (`app/royal-news/write.tsx`; `src/news/compose.ts`
  shapes the text into blocks; `newsletter_write`, `source_url` = `app:<id>`, changeable later) or add one by pasting its Smore link (the `import-newsletter` Edge
  Function fetches only `app.smore.com/n/…` pages, parses them with `smore.ts` and saves through
  `newsletter_save` as the caller) or delete one. The parser drops Smore's tracking links (they can
  carry the reader's email); keep it that way. An issue reads like the school's Smore newsletter (`src/news/IssueView.tsx`:
  a ruled white sheet, a brush-script masthead, red italic section headings, centered text); its page color and accent
  are each school's `theme.newsletter`.
- **A/B tests** (`experiments`, `experiment_events`; `src/experiments/registry.ts`, `app/experiments`, Royal News's gear): a
  test is a row in `experiments` and an entry in the registry (what each version looks like; `tests/experiments.test.ts`
  compares). The server picks each person's version (`app.experiment_variant`: a hash of the test and their id, so it's the
  same on every device; never students, pending accounts or children without a login) and records saw / opened / read to
  the end once per person and subject (`experiment_log`); opens and reads count only after a view. Screens ask
  `myVariant(key)` and log with `logExperiment` (version A whenever it's null). `push.send` holders start, stop and read
  the results (`experiment_results`: counts per version only, never names); `src/experiments/stats.ts` says whether a
  difference is real (95%, at least 30 views each). The first is the Planner's Royal News button (`src/news/RoyalNewsCard.tsx`: the masthead's script on ruled paper, `src/news/paper.tsx`, above Coming Up).
  **Never test safety, consent or legal wording** (alerts, pickup and check-out, forms, sign-in).
- **App usage** (`app_usage`; Admin portal → App usage, `src/admin/UsageSection.tsx`; `audit.view`): the root layout's
  `UsageTracker` reports each app someone moves into, and coming back after 5 minutes away (`usage_log`: one row per
  approved person, app and day, counting opens; students too). `usage_summary` gives counts only (active people, by role,
  per day, per app); never what one person opened. Rows are erased after 400 days (`app.purge_app_usage`). **Every new
  top-level route goes in an app** in `src/usage/apps.ts` (`tests/usage.test.ts` fails otherwise).
- **Photo gallery** (`gallery_albums`, `gallery_photos`, private `gallery` bucket): every approved
  account sees it (Family and students too; never Substitutes); any staff member starts albums
  (`gallery_album_save`). **Everyone who can see an album adds photos** (`gallery_add_photos`,
  `app.sees_album`; files go in their own `<uid>/` folder, a 1600 px JPEG plus a `_t.jpg` 400 px
  thumbnail made on the phone; 100 a day unless staff). Anyone removes their own photos; teachers,
  staff and admins (`app.is_staff()`) remove anyone's with a reason (`gallery_photo_delete`; the
  reasons are in both `src/gallery/removal.ts` and `app.photo_removal_reasons()`), and the person who
  added it is told who removed it, why and the note. Removing an album (its creator or
  `gallery.manage`) tells everyone else who added photos. Only `push.send` holders can notify
  everyone about an album. Apps → Photos,
  and Latest Photos on the Planner. Albums have a category (`gallery_categories`, kept by
  `gallery.manage`) and a visibility: `everyone` or `staff`; `app.sees_album` applies it to albums,
  photos **and** the storage files (thumbnails `_t.jpg` follow their photo). Search is by album name,
  description, category and photo captions. The Photos app goes by school year (`src/gallery/years.ts`).
  **Grade albums** (`gallery_albums.grade` + `school_year`): `app.make_grade_albums` (daily) makes K2–12th
  for a school year a week before its first day (the school calendar's "First Day of School", else Aug 1),
  once per year (`app.grade_album_years`). Only staff and the people in `gallery_album_members` see one: the
  grade's students that year (by `class_of`) and their parents, never Family accounts (`app.grant_grade_album`;
  triggers on `guardians` and `profiles` add anyone new during the year). They keep it until their account is
  deleted or it's taken off, by them (`gallery_album_leave`) or `gallery.manage` (`gallery_album_set_member`);
  a removal stays (`removed_at`). A grade album's news goes only to its people. **Event albums**
  (`volunteer_event_id` / `calendar_event_id`, one per event): made with a Volunteer event or a school
  calendar event when its maker switches it on (`gallery_event_album`), for everyone.
- **Hooks go above every early return** (`if (!data) return <Loading />`). A hook below one runs only once the data is
  in, and React crashes the app when a screen's hook count changes (a Volunteer event's screen did). `tests/hooks.test.ts`
  runs ESLint's rules-of-hooks over `app/` and `src/` (the lint script isn't clean, so it's the only lint rule tests enforce).
- **The Handbook** (`app/handbook.tsx`, `src/handbook/handbook.ts`) shows `schools/<id>/handbook.ts` (generated by
  `scripts/import_handbook.swift`; never edit it by hand) as the table of contents in `schools/<id>/handbookOutline.ts`.
  After importing a new edition, run `npm run handbook:check` and fix the outline where it says (DEVELOPING.md →
  Update the handbook); tests on the real text check only the outline, so keep parser rules tested on the made-up sample.
- **Typed dollars go through `src/money.ts`** (`readDollars`, with each feature's limits; `tests/money.test.ts`): `7,50` is
  refused, never guessed, and `amountHint` shows the amount as it will be saved under the box.
- **Edge Functions are type-checked with the app** (`npm run typecheck`, `supabase/functions/tsconfig.json`; the deploy runs
  it first). An `npm:` import names an exact version, the one in `package-lock.json`, and a new one goes in that tsconfig's
  `paths`; a new function goes in `scripts/supabase_setup.mjs` (`tests/edge-functions.test.ts`).
- **`Alert.alert` works in a browser too** (`src/WebMessages.tsx`, mounted in `app/_layout.tsx`; the queue in
  `src/webMessage.ts`, `tests/web-messages.test.ts`): React Native shows nothing there, so the app draws the message itself,
  over any sheet or critical alert; an alert that comes later opens over it. Screens just call `Alert.alert`.
- **Dates and times are picked, never typed.** Use `DateField` / `TimeField`
  (`src/forms/DateTimeField.tsx`): a calendar for dates, a time wheel for times, the
  browser's pickers on the web. Values are always `YYYY-MM-DD` and 24-hour `HH:MM`
  (`src/forms/dates.ts`). `tests/datetime.test.ts` fails on a typed date or time box.
- **Calendars hide the past.** Every list of dated events (the Calendar app, activity
  schedules, Volunteer) shows what's still to come; past events stay out of view behind
  `PastToggle` and look greyed out (`PAST_STYLE`) when shown. Track it with
  `usePastToggle()`: it starts collapsed and collapses again whenever the screen is
  left. Use `splitPast` with
  `isPastDay` / `isPastTime` from `src/calendar/past.ts`, which go by the school's date
  (Central time), not UTC.
- **Every notification must reach the bell page** (except chat messages, `data.chatId`, which go to Messages instead).
  The school's are rows in `public.notifications` (`app.notify_user()` for one person). Ones the phone shows
  by itself must use `notifyLocal()` (`src/comms/localInbox.ts`), never
  `scheduleNotificationAsync` directly (`tests/inbox.test.ts` checks). Add tap
  targets to `notificationHref()` in `src/comms/inbox.ts`. `notify_user` marks the person
  acting as the sender, and nobody is shown their own notification, so one meant for the
  person acting (a free ticket order) is inserted with no sender. The last DB test checks
  every notification the tests send (`supabase/tests/notification_log.sql`): each sender is
  exercised, reaches someone's bell (or Messages) and phone, and opens something (or is listed as tell-only).
  The bell's red count (`my_unread_count`, `src/comms/unread.ts`) is the unopened ones on the
  bell page, kept live by realtime; opening the bell page clears it.
- **Announcements** (`announcements`, `announcement_views`; the Announcements app, `app/announcements`, a Staff-view tile for
  `push.send` holders, an admin power, so `aal2`; the bell page's *Send an announcement* and old `/notifications/send` links
  open it): a push and bell notification and/or a splash page to an audience (`app.check_audience`, `app.in_audience`:
  everyone, roles, grades, academies, classes, a group, people; the kinds, templates and links are in both
  `src/announcements/kinds.ts` and the database's checks, `tests/announcements.test.ts`), now or at a time
  (`announcement_send`, `app.send_due_announcements` by cron). Links are screens in the app only, never websites. Their
  notifications carry `data.announcementId` (so `app.wants_push` treats them as school announcements: urgent ones always
  push). **Splash pages** (`my_splash`, `splash_mark`; `src/announcements/SplashGate.tsx`, mounted in `app/_layout.tsx`
  before `AlertTakeover`) show once per person until closed, one at a time, only to approved accounts, never on the car
  line's big screen or over a critical alert. Graphics (a JPEG, an animated GIF or an .mp4 video, told apart by the file's
  extension, `splashMediaOf`) are in the private `announcements` bucket, read by the people
  it went to. Results are counts only, never names. Don't use a splash page for safety or consent messages (alerts,
  pickup, forms keep their own screens). **Daily verse** (`daily_verses`; Announcements → Daily verse,
  `app/announcements/verses.tsx`): `push.send` holders write a day's reference, verse and thought ahead
  (`daily_verse_save`, `daily_verse_delete`), or many days at once from a spreadsheet read on the device (Load verses
  from a file: `src/devotion/verseFile.ts`, `tests/verse-file.test.ts`; `daily_verse_import` checks every row by
  `daily_verse_save`'s rules first, so a file loads whole or not at all; the file is never uploaded); students see it on
  top of their Planner (`src/devotion/VerseCard.tsx`, `daily_verse_today`: today's, else the last week's latest).
  Everyone signed in may read them; quote a translation the school may use (the KJV is free to quote).
- **Files saved with a record** (`src/api/uploads.ts`, `tests/uploads.test.ts`): upload and save through `saveWithFiles`
  (a single photo: `replacePhoto` / `dropUnsavedPhoto`). **After a save with no answer, never delete the file**: it may be
  saved, so only a refusal from the database (`wasRefused`) does; `saved` reads the record back. `removeFiles` says whether
  the files are gone, since Storage leaves out someone else's without an error. The server finishes the rest (migration
  `…_unused_files.sql`): in every bucket the app uses (`app.file_used`; migration `…_account_files.sql`) a file
  in use can't be deleted from the app, one a record lets go of goes on `app.unused_files` (trigger `file_dropped`), uploads
  never saved join it after a day, and the `remove-files` Edge Function deletes them. A new table that keeps paths in one of
  those buckets goes in `app.file_used` and gets the trigger **in the same migration**, or its files are deleted a day later;
  a new bucket is added only with every place that keeps its paths. That's also how a deleted account's files go: its photo,
  its listings' and its messages' files, with the rows.
- **New tables need explicit grants.** Supabase no longer auto-grants new `public`
  tables to the Data API (from Oct 30, 2026), so the migration that creates a table must
  `grant select … to authenticated` (and `anon` if signed-out visitors read it) and
  `grant all … to service_role`; writes still go through functions. `tests/db.test.ts`
  fails on a table without them (private tables are listed there).
- **Don't edit an applied migration.** Add a new timestamped file. Regenerate
  `supabase/seed.sql` + `supabase/setup_all.sql` with `python3 scripts/gen_seed.py`.
- `tests/db.test.ts` runs every migration + the seed in PGlite with stubs
  (`supabase/tests/supabase_stubs.sql`). If you use a new Supabase feature
  (schema, extension, function), add a stub there **and** to `aws/db/compat.sql`.
- **The AWS move** ([aws/README.md](aws/README.md); not deployed): `tests/aws-db.test.ts` runs every migration on
  `aws/db/compat.sql` (plain Postgres) and the AWS API against the real schema, so keep migrations free of new
  Supabase-only pieces. A migration that adds, changes or drops a `cron.schedule` job changes `aws/db/jobs.ts` too; a
  new `subscribeChanges` filter needs its column in both `realtime.routes` (compat.sql) and `ROUTES`
  (`aws/api/realtime.ts`); a table query with a filter or select the AWS API doesn't read yet (`aws/api/rest.ts`) is
  better as a function. The tests check all three. The infrastructure is Terraform (`aws/terraform`: `bootstrap/`, `foundation/`,
  `platform/` with `modules/school`; us-east-2) with its own `package.json`, outside `npm test`: after changing it or
  `aws/lambda/`, run `npm install && npm run validate` there (bundles the Lambdas, `terraform validate`, `terraform test`
  against mocked providers). A new school goes in both `platform/envs/*.tfvars` (`tests/aws-terraform.test.ts` checks).
  Never put a password, key or state file in it.
- All writes go through `SECURITY DEFINER` functions that call `app.can()` /
  `app.require_permission()`; tables are read-only to clients (except `events`).
  Keep it that way — new write paths need a function + a DB test.
- **Screens never wait on the people directory** (`src/api/session.ts`): everyone's profile (names, roles, grades, photo
  paths, the photos' signed links; never emails or anything else) is kept on the phone, encrypted, per account and forgotten
  on sign-out. **Someone's children never come from the directory alone** (`myChildren`, `myPickupChildren`): `peopleById` reads
  the ones it doesn't have yet and fails when it can't, and the screen says so and tries again (`src/CouldntLoad.tsx`), never
  "no children". `session()` answers from it and reloads the server's copy in the background a page at a time (at start, then
  every 15 minutes) and your own profile on its own; `onPeopleChange` tells screens. It waits only for your own profile on
  a phone that has none, after `refresh` (your own change) or `refresh: 'all'`. The Main Page's tiles, admin powers and
  Folder papers are kept the same way (`src/homeSnapshot.ts`): only what to draw, never what anyone may do.
- **Reads ride out a dropped connection** (`src/api/retryFetch.ts`): table reads and the
  functions in `READ_ONLY_RPCS` are sent again when no answer came back; writes never
  are. Only list `STABLE` functions there (`tests/retry-fetch.test.ts` checks). Asking
  for a sign-in code is asked again too (`askForCode`): Supabase refuses a second code for
  the same email within a minute, and that refusal counts as sent. Show failures with
  `errorText()` so a dropped connection reads as one.
- Admin powers only count in an authenticator-verified session (`aal2`).
  **Lost my authenticator** (`mfa_resets`, private; migration `…_mfa_reset.sql`): the "Verify it's you" card's *Lost your
  authenticator?* asks the school (`mfa_reset_request`: signed in by email code, so the inbox is already proven; one open at a
  time, 3 a day), and **Reset authenticators** holders (`mfa.reset`: directors, Administrator, IT; never the office) are told.
  They check it's really the person in person or by calling a number the school already has, never by email or text, then
  reset it (Admin portal → Authenticator resets, `src/admin/MfaResetsPanel.tsx`; `mfa_reset_do` with the method, in the
  activity log): every factor on the account goes and it's signed out everywhere (`app.mfa_reset_apply`), and the person is
  emailed. Nobody resets their own; only another director resets a director's. Break glass when nobody who could is able
  to sign in: `scripts/mfa_reset.mjs` (`app.mfa_reset_owner`, owner only, never granted to a role).
  Tests simulate this with `as(user, true)`.
- **The Admin portal is people and access only**, and opens on a dashboard (`app/admin/index.tsx`): On-Site Attendance
  on top (below), tiles for what needs attention (`staff_today`'s admin counts),
  its sections (People & access, Students, Classes, Activity log; each its own screen, `app/admin/[section].tsx`,
  listed in `SECTIONS` in `src/admin/sections.tsx` with the permission that opens it), recent activity, and the tools in
  other apps. An admin tool that belongs to an app goes in that app (announcements in the Announcements app,
  `app/announcements`; routing questions in Ask the School → All questions; the Alert map in Alerts)
  and in the portal's *Your tools in other apps* list (`ELSEWHERE` in `src/admin/sections.tsx`). A whole admin
  screen goes behind `MfaGate`; a tool on a screen everyone uses asks in place with `VerifyCard`
  (`needsCodeFor` / `mayHave` in `src/comms/mfa.ts`), never "go verify in the Admin portal".
  **People & access** (`src/admin/sections.tsx`'s People; it took in Admins & roles, and `/admin/admins` opens its Admin
  roles tab): a list of rows, each opening the person's page (`app/admin/person/[id].tsx`, `src/admin/PersonPage.tsx`,
  `admin_person`): account kind and grade, admin access (one role with what it allows, single permissions, director),
  duties (car line lead, Volunteer Leader, school nurse, extended care, the activities they coach), what they can do, and
  family links from either side. Each section shows only to admins who can change it. Admin roles go on Teacher, Staff,
  Admin **and Parent** accounts (Pat and Ben are parents with IT), never students, Family accounts or substitutes
  (`admin_set_access`, `allowed_email_save`).
- **React is pinned to 19.2.3** to match `react-dom` for the web build. Use
  `npx expo install <pkg>` (not `npm install`) for anything native so versions
  match the Expo SDK.
- Native modules (expo-video, react-native-webview, expo-notifications) mean
  **Expo Go isn't enough**; test with `npx expo run:android`, `npx expo run:ios`
  or the CI APK.
- **The app entry is `index.js`**, not `expo-router/entry`: background tasks (the
  car line geofence) must be defined before expo-router starts. Keep new
  `TaskManager.defineTask` calls in modules it imports.
- **iOS 27 requires the UIScene life cycle.** `plugins/withSceneLifecycle.js`
  rewrites the template AppDelegate during prebuild; `ios/` is generated, so never
  edit it by hand. If an Expo upgrade makes the plugin throw, check whether the
  new template already uses `ExpoAppSceneDelegate` and drop the plugin if so.
- **Android Auto** = the car line only, in `modules/car-line` (Android-only local
  Expo module: CarLineCarService + a car pass in SharedPreferences). The Kotlin only
  compiles in the CI APK build, so check it after changes. Car passes may only ever
  reach `car_carline_status`, `car_carline_check_in`, `car_carline_on_my_way` and `car_carline_not_coming`.
- **Approved accounts only.** `src/AccountGate.tsx` (mounted last in `app/_layout.tsx`) covers every
  screen until an approved account is signed in: the welcome screen (the Kingdom Heights shield, Log in /
  Create account) or Waiting for approval. **Without a connection** only an account this phone already knows as approved gets in,
  for `OFFLINE_DAYS` (7) after the school last confirmed it (`offlineAccount` in `src/api/session.ts`, `gateOffline` in
  `src/gate.ts`, rules in `src/api/offline.ts`, `tests/offline.test.ts`); someone waiting stays waiting, and when it can't tell,
  the cover says "Can't check your account" and keeps trying. A failed read never lifts the cover. The app stays mounted underneath, so sign-in links and
  notification taps still finish there; demo builds without the server stay open. `tests/gate.test.ts`
  checks it's mounted. Database reads open to signed-out visitors (`anon`) stay as they are, but the app
  shows nothing until approval. Signing in (or being approved) there keeps it up for a moment while its shield
  flies into the Home tab button (`src/homeShield.ts`: the button registers itself and hides until the shield lands).
- **Screen readers** (VoiceOver, TalkBack; `tests/accessibility.test.ts`): they read something you can tap as one thing, so it says it's a
  button (`accessibilityRole`, "link" when it leaves the app) and what it does, and **nothing inside it can be reached**. A pop-up sheet
  goes in `SheetBack` (`src/ui.tsx`), beside its tap-to-close area, never inside a Pressable; a small action in a row you can tap is
  offered with `rowActions` too. A box needs an `accessibilityLabel` (its placeholder goes away), and so does a button that's only an
  icon or a picture. Words in the accent color use `C.accentText`, or `readable()` on a color of their own (`src/contrast.ts`: 4.5 to 1);
  what's only a color also says it in words. The edge of a box, button or card is `C.outline` (3 to 1), and only thin lines between rows and
  empty bars are `C.line`; the app aims for WCAG 2.1 AA. Text grows with the phone's text size: headings to double (`HEADING_GROWS`), the rest all the
  way, so nothing that holds words gets a fixed width or height; only the bars' labels, counts and badges stay put. Motion that goes on
  by itself stops when the device asks for less (`AccessibilityInfo.isReduceMotionEnabled`).
- **Every screen has a way back.** `app/_layout.tsx` sets `unstable_settings.initialRouteName
  = '(tabs)'`, so a screen opened straight from a link (khroyals://…, a web address, a
  notification that starts the app) still has the tabs underneath and a back button. Keep it.
- **Store listings** (`schools/<id>/store/`: listing text, privacy answers, ratings, reviewer notes, privacy policy and
  account deletion drafts, screenshots; its README is the release checklist). The privacy answers (`privacy.md`, Apple's
  label and Google's Data safety) and the privacy policy must stay true: a feature that starts keeping a new kind of data
  (health, location, files, messages…) or a new permission updates them in the same commit. `node scripts/store_check.mjs
  <id>` checks the text against the stores' limits; `node scripts/store_frames.mjs <id>` makes the screenshots.
- **An app's settings go behind its header gear** (`ManageButton`, `src/ManageButton.tsx`): one gear, shown only to
  people who can use what's behind it; one item opens it, more open a "Manage …" sheet. Don't add settings buttons or
  links to a screen's content; buttons that make something (+ Add event, + Opportunity) stay on the screen. Mount it with
  `headerRight: manageHeader(app, items)`, never an always-set `headerRight` that may render nothing: iOS 26 draws a glass
  circle around every header item, so an empty one shows as a blank circle (`tests/manage-button.test.ts`).
- **Needs you today** (the staff Planner): `staff_today` counts what's waiting on a teacher or staff member (admin
  counts only with the permission, so in an `aal2` session) and `src/info/needsYou.ts` turns each key into a row that
  opens its screen. A new key goes in both (`tests/needs-you.test.ts` compares them). Counts only; never names.
- **The app tour** (`src/tour/`: steps and their sentences in `steps.ts`, the overlay in `TourOverlay.tsx`): it dims the
  screen around one thing at a time with a sentence about it (Back, Next, Skip). It starts by itself once per person on a
  phone (`tourSeen`, AsyncStorage; never in demo builds) and from My profile → Take the tour. What it points at registers
  itself (`TourSpot` / `registerTourTarget`); the Main Page hands it the tiles the person sees (`setTourPage`). **A new
  Main Page tile needs its sentence in `tileText`** (`tests/tour.test.ts` fails otherwise). It's a plain view mounted before
  `SplashGate` and `AlertTakeover` in `app/_layout.tsx`, never a Modal, so a splash page or critical alert always covers it.
- **Long reading screens** (Royal News issues, news articles, website pages) use `ReadingScroll`
  (`src/Reading.tsx`): a floating Top button once scrolled down and a Done button at the end, so
  nobody has to scroll back up to leave. Use it for any new screen people read top to bottom.
- **Light screens have a thin red edge line** (`src/ScreenEdge.tsx`): under the blue
  header, down the sides and along the bottom of the phone. Both navigators add it with
  `screenLayout={edgeLayout(…)}`, so new screens get it for free; on the tab screens it runs
  down to the tab bar. A screen with a dark background goes in the root layout's `skip` list
  (like `video`).
- **The tab bar** (`src/tabBar.tsx`, used by `app/(tabs)/_layout.tsx`): the school's dark color
  with a gold line on top, gold icons (`GoldIcon`, drawn with react-native-svg, never emoji), and
  a glow around the open tab (`GlowTabButton`; `HomeGlow` on the raised Home button). Colors
  come from the school's own (`SCHOOL.theme.dark`, `C.primary`) and the bar's softer antique gold
  (`TAB_GOLD`, sampled from the design; not the app's brighter `GOLD_LIGHT`), so any school gets it.
- The web build is served under `/khroyals` (`expo.experiments.baseUrl`); use
  expo-router links, not hard-coded absolute paths.
- **CarPlay** (`modules/carplay`, `src/carplay`, `plugins/withCarPlay.js`): iPhone
  builds get the `com.apple.developer.carplay-driving-task` entitlement only with
  `CARPLAY_ENTITLEMENT=1`, once Apple has granted it (signing fails otherwise);
  simulator builds always have it. Driving task apps may only use simple CarPlay
  templates; keep the car screen to the list in `src/carplay/screen.ts`.
- Supabase free plan: built-in email sends only a few messages/hour and email
  templates can't be changed. Don't spam sign-in emails while testing — use the
  demo accounts.
- Node's built-in `fetch` ignores `HTTPS_PROXY`; in sandboxed/proxied
  environments run scripts with `NODE_USE_ENV_PROXY=1`.
- A CI failure at `npm ci` with `ECONNRESET` is a runner network blip — re-run once.
