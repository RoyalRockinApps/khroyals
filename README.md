# KH Royals and WCA — one codebase, a school app each

One Expo / React Native codebase that ships to **iOS, Android and web** for two schools,
each as its own app with its own data:

| School | App | Folder | Web app | Supabase project |
|---|---|---|---|---|
| **Kingdom Heights Preparatory School** (the Royals, Huntsville) | KH Royals (`com.khroyals.app`) | `schools/khroyals` | https://royalrockinapps.github.io/khroyals/ | `twmeenkvoedoryhterpf` |
| **Westminster Christian Academy** (the Wildcats, Madison and Huntsville) | WCA (`org.wcahsv.app`) | `schools/wca` | https://royalrockinapps.github.io/khroyals/wca/ | `nnbhslmvgabygvhugqfm` |

Each school's site content — every page, news post, video and the school calendar — is
imported from its real website ([khroyals.com](https://www.khroyals.com/),
[wca-hsv.org](https://wca-hsv.org/)).

## Schools

Every feature, workflow and test is shared; what makes an app a school's own lives in
`schools/<id>/`, and a build picks the school with `SCHOOL` (Kingdom Heights when unset):

```bash
npx expo start                 # Kingdom Heights
SCHOOL=wca npx expo start      # Westminster
```

```
schools/index.js        the list of schools and SCHOOL → folder (read by app.config.js and metro.config.js)
schools/<id>/
  app.json              app name, app IDs, link scheme, icons, web address, its Supabase project,
                        its Android notification icon and color (plugins: expo-notifications)
  school.ts             names (app, school, community, newsletter), website, colors and fonts
  content/site/         the website's imported content
  assets/               icon, notification icon (scripts/notification_icon.py), tiles, uniform pictures, car line map
  menu.ts uniform.ts uniformImages.ts handbook.ts handbookOutline.ts carline.ts carlineMap.ts tiles.ts fonts.ts
supabase/schools/<id>/  database changes for that school only (its names and settings)
```

- **Shared code never names a school.** Screens read `SCHOOL` from `src/school.ts` and import
  a school's files as `@school/…` (the bundler points that at the school's folder; tsconfig
  at Kingdom Heights', `tsconfig.wca.json` at Westminster's, so `npm run typecheck` checks both).
  `tests/schools.test.ts` checks each school has every file, its own app IDs and its own
  Supabase project, and that no shared file names a school.
- **Data never mixes.** Each school has its own Supabase project; the app only ever knows its
  own (`@school/app.json`). The same migrations (`supabase/migrations/`) run on every project,
  and read the school's names from `app.settings` (`app.brand('app_name')`, …); a school's own
  values and data are in `supabase/schools/<id>/`, applied once after the shared migrations.
- **One app per school in the stores.** Each school publishes its own app under its own Apple and
  Google developer accounts: Apple rejects template apps a developer sends in for its clients (App
  Review guideline 4.2.6), and its other way, one app with a school picker, would give every school
  the same name and icon. Planned for up to 20–30 schools ([ROADMAP](ROADMAP.md) → Move from Supabase to AWS).
- **Automated builds** run the demo web checks and build the Android APK for KH Royals only.
  The shared type checks and isolation tests still cover both schools. WCA remains available for
  local development. The separate Supabase workflow continues to manage each school's backend.
- **Adding a school** starts with copying `schools/wca` and `supabase/schools/wca` and updating
  the school's settings. Register its ID in `SCHOOLS` and configure its backend separately.
  Registering a school does not add it to the Android release workflow.

> **Building it or putting it on a phone?** See [DEVELOPING.md](DEVELOPING.md).
> AI coding agents: read [AGENTS.md](AGENTS.md).
> What's left to do, and who owns it: [ROADMAP.md](ROADMAP.md).

## Run it

```bash
npm install
npx expo start          # press i for iOS simulator, a for Android, w for web
npm test                # permission engine tests
npm run typecheck
```

Video playback uses native modules (`expo-video`, `react-native-webview`), so use a
development build or the APK below rather than Expo Go to see the videos.

## Site content (real, from khroyals.com)

```bash
pip install beautifulsoup4
npm run import-site     # re-scrape khroyals.com into schools/khroyals/content/site/
npm run import-site-wca # re-scrape wca-hsv.org (WordPress) into schools/wca/content/site/
```

`scripts/import_site.py` reads the sitemap, every page and the news collection
(Squarespace `?format=json`) and writes:

```
schools/<id>/content/site/
  site.json        school info, colours, the site menu, footer, social links
  home.json        the home page
  pages/*.json     all 23 menu/footer pages (admissions, academies, our story, …)
  pages.ts         generated import map of those pages
  news.json        all 55 news posts with full bodies
  calendar.json    2026–27 important dates (from the official calendar PDF)
```

Each page is a list of sections → blocks (heading, paragraph, button, image,
gallery, cards, accordion, video, …) rendered natively by `src/site/Blocks.tsx`.
Links keep the site's URLs; `src/site/links.ts` opens site pages and news in-app,
videos in the in-app player, and PDFs/portals/forms in the browser.

**Videos** are the site's own:

| Where | Source | Played with |
|---|---|---|
| Home hero background, Our Story, Admissions, academy pages, Giving, Butler campus | Squarespace-hosted (HLS) | `expo-video` |
| "What parents are saying" testimonials, "Our Story" vision film | Vimeo | WebView / iframe |
| Hillsdale curriculum, CHOOSE Act, motto section | YouTube | WebView / iframe |

The tuition calculator is an interactive widget on the website, so the app links
to it. The calendar's dates are transcribed in the importer from the official PDF.

## Layout

```
schools/         each school's own app settings, content and pictures (see Schools above)
mock-db/comms/   Royals Connect demo data (npm run regen-comms); seeds Supabase
supabase/        migrations, seed, local test stubs, Edge Functions (send-push)
scripts/         import_site.py (website), gen_comms.py (Connect demo)
plugins/         Expo config plugins (withSceneLifecycle: iOS 27 UIScene life cycle;
                 withGradleMemory: 4 GB for the Android release build)
app.config.js    build-time tweaks: iPhone test signing, no web prefix in iOS release bundles
src/api/mockApi.ts    the ONLY module screens call; swap bodies for fetch() later
src/site/             block renderer, link routing, video players
src/comms/            types, presets, permission engine, roster auto-assignment, settings UI
src/carline/          Car Line parent and duty views, automatic check-in
src/market/           Marketplace terms gate and helpers
src/volunteer/        Volunteer gate and helpers
src/attendance/       Classes: marks, a class's roll in words, school-day stepping, class cards and their tools
src/checkin/          checking students in and out: reasons, pickup-list picker, field trip lists
src/handbook/         Handbook reader: pages, paragraphs, sections, search
src/questions/        Ask the School gate and helpers
src/share/            My profile → Share the app: the pass and what it shares; QR codes drawn with plain views (qrcode-generator)
src/calendar/         past events: the school's date, "Show past events", greyed-out style
src/ScreenEdge.tsx    the thin red line around every light screen (navigators' screenLayout)
src/sports/           Activities: categories, season and sign-up rules, sample data, shared pieces
src/carplay/          what the CarPlay screen shows and does (car line check-in)
modules/carplay/      local Expo module: the CarPlay scene and templates (Swift)
app/                  expo-router screens (tabs: Planner · Connect · Home · Boards · Profile;
                      Home is the shield button, labeled along its curve, which opens
                      the Apps page: Car Line, Student, Calendar, News, …)
tests/                permission engine tests
```

## Backend (Supabase)

Royals Connect, group calendars and the admin console run on Supabase when
`app.json → expo.extra.supabaseUrl/supabaseKey` are set (otherwise the app uses
the bundled demo data). The publishable key ships in the app; **the database
enforces every rule**:

- `supabase/migrations/` — tables (profiles, rosters, groups, memberships, posts,
  replies, reactions, votes, polls, audit log, events), row-level security, and
  the API functions the app calls. `app.can()` is a port of
  `src/comms/permissions.ts` (locks, quiet hours in Central time, mutes, slow
  mode, approval queues), and roster rules keep group membership in sync
  (`app.sync_rule_memberships`, triggered by roster/guardian/profile changes).
- Writes only go through the functions (`create_post`, `add_comment`,
  `moderate_post`, `create_group`, `update_group_settings`, `set_membership`,
  `admin_update_profile`, `admin_link_guardian`, …); direct table writes are
  refused, except calendar events, which have their own policies.
- Realtime is on for posts, replies, reactions, poll votes, memberships and events.
  A private `attachments` storage bucket is ready (`<group id>/<file>`); the app
  doesn't upload yet.
- New sign-ups wait for an admin to approve them in **Connect → Admin console**.

```bash
npm test                         # includes tests/db.test.ts: migrations + seed + RLS in PGlite
python3 scripts/gen_seed.py      # rebuild supabase/seed.sql and supabase/setup_all.sql
# apply to a project (needs a personal access token for schema changes):
SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… SUPABASE_ACCESS_TOKEN=… \
  NODE_USE_ENV_PROXY=1 node scripts/supabase_setup.mjs     # add --demo (+ DEMO_PASSWORD) for demo data
SUPABASE_URL=… SUPABASE_PUBLISHABLE_KEY=… DEMO_PASSWORD=… node scripts/smoke_supabase.mjs
```

Without an access token, paste `supabase/setup_all.sql` into the dashboard's SQL editor.

**Sign-up & sign-in (no passwords).** *Log in*: enter your email, we email a
6-digit one-time code, type it in. An email with no account moves you to *Create
account* (name + email → code); an admin then approves the account. There is no
password to forget — a lost-access user just logs in again with a fresh code.
Codes last 10 minutes. The email shows the code only once the project has custom
SMTP (see DEVELOPING.md); until then Supabase's default email has a sign-in
button, which the app also accepts (`khroyals://auth`, web `/auth`).

**One device at a time.** An account is signed in on one phone or computer at a time: logging in somewhere signs
it out everywhere else (the sign-in card says so first, and the other device says why it was signed out). Each sign-in
is tied to the device that made it with a secret kept in the phone's keychain or the browser (never backed up or
copied), and every request proves it, so a token copied to another device doesn't work (`src/api/oneSession.ts`,
`supabase/migrations/…_one_session.sql`).
To use a computer too, link it to the phone for the day: on the phone, My profile → Use on a computer → Get a code;
log in on the computer and type the code. The computer stays signed in until midnight (12 hours at most) and the
phone stays signed in with its alerts; either one can sign the computer out.

**Admins.** **Directors** have every permission and manage admins and roles.
There can be several, never zero (a database trigger blocks removing the last
one), so changing personnel = add the new director, then the old one steps down.
Directors create **roles** (bundles of permissions — *Administrator* and *Office*
come built in and are editable) and assign them to staff, and can grant single
extra permissions to anyone. The portal's people list is paged and searchable
server-side (`admin_list_people`). Admin tools need a code
from an authenticator app (free TOTP, enforced in the database; switch with
`app.settings.require_admin_mfa`). The admin portal is the app's **Admin portal**
screen: same on web (`npx expo export --platform web`, host the `dist/` folder),
Android and iPhone. It opens on a dashboard: **On-Site Attendance** for today on top
(for the office: who is at school now, below), tiles for what needs attention (accounts
waiting for approval, family requests, questions to route, new feedback, absence reports
to mark seen), its sections (People & access, Students, Classes,
Activity log; each opens its own screen), recent activity, and the
admin's tools in other apps. It holds people and access only. Admin tools that belong to an app live in that app:
sending a notification on the bell page, routing questions in Ask the School, the
Alert map in Alerts, and so on. The portal lists the ones an admin holds under *Your
tools in other apps*. Those screens ask for the authenticator code right where the
tool is (`VerifyCard` in `src/comms/MfaGate.tsx`), so nobody goes to the portal and
back.

**My profile** (the Profile tab): your photo and name on top
(tap to change), then a short menu like a phone's Settings (`src/profile/SettingsList.tsx`),
each row saying what's set now and opening its own screen (`app/profile/`): *Name & photo*,
*My children*, *My vehicles*, *Notifications*, *Emergency alerts* (staff and substitutes),
*About the school*, *Send feedback*, then *Sign out*, *Delete my account* and the app's
version. The profile photo is in the private `avatars` bucket (signed URLs; staff with
*people.roles* can remove one). Notifications holds the push settings — group posts, Marketplace, Volunteering, quiet
hours, and a level per group. School-wide announcements always push. Settings only
filter pushes (`app.wants_push`); the in-app inbox still lists everything. At the bottom
(and on the Waiting for approval screen), **Delete my account**: type DELETE and the
login, profile, posts, comments, sign-ups and settings go for good; children stay with
the school. A student whose parents use the app loses only the login (their parents are
told and can give one again). Directors hand the role on first. **About** (`app/about.tsx`,
a row on the Profile tab; once the More tab) keeps the school's website menu, contact
details and social links.

**Android Auto:** the car line on the car's screen — each child's status and an
"I'm here" button (`modules/car-line`, using a per-phone car pass that can only do
that). CarPlay does the same on iPhone (see **CarPlay** below).

**Stats.** The app records who saw each post (`record_post_views`, once per person
plus repeat counts) and who opened each notification. Authors and group moderators
(admins with *groups.manage* too) get **📊 Stats** on a post (`post_stats`: % of the
group who saw it, views, reactions, replies, poll votes, followers, push opens, views
by day, who saw it) and a **Group stats** screen (`group_post_stats`); the portal's
notification history shows opens. **Following:** authors and repliers follow a post
automatically; anyone can follow/unfollow (🔔), and new replies notify followers
(`app.notify_reply`). My profile toggles: school announcements (urgent ones always
push), group posts, replies, Marketplace, Volunteering, quiet hours, per-group level.

**Children.** Children are students without a login: profiles with `managed = true`
(no auth account), linked to any approved adult through `guardians`, so the car line,
family groups and grade-based groups work for them. The office adds them (Admin portal
→ **Students**) or approves parents' requests (`request_child`, `request_child_edit` →
`admin_decide_family_request`). Parents edit photo, bio, birthday, allergies and health
notes themselves (**My children**); those details (`student_details`, child photos under
`avatars/children/<id>/`) are visible only to the child's parents and staff. Grades come
from the graduation year (`class_of`) and move up every July 1 (`app.refresh_grades`,
daily via pg_cron). K2 = -3, K3 = -2, K4 = -1, Kindergarten = 0.

**Family accounts.** A school role for grandparents and other relatives who pick
children up (`school_role = 'family'`). The office approves the account as Family and
links it to children in Admin portal → **Students**; those links go in `family_pickups`,
never `guardians`. Family accounts get the car line for those children (with their pickup
numbers, but no allergies, health notes or photos), Volunteer and its chat, Activities
(browse and follow, no sign-ups), and the news, calendar and Handbook everyone sees.
They're kept out of Royals Connect groups, the Student app, the Marketplace, Ask the School
and family requests, by the database as well as the app.

**Car line (like PikMyKid).** Every student has a pickup number (auto-assigned,
editable by the office/car line leads; siblings may share). Parents tap **I'm here**
(or Android Auto, or automatic check-in) and the app sends their location; the server
only accepts it within the radius of the pickup spot during pickup hours (or when staff
opened the line today). Only a child's linked parents, or a Family account linked to
them, can announce them. Drivers save the vehicles they use in My profile → **My
vehicles** (make, type, color; `vehicles`) and pick one above I'm here; the last one used
is the default, which automatic check-in and the car screen use too. All staff see
the live board (number, name, grade, vehicle, driver, distance), who's on the way and when, and mark pickups. Car line leads
and the office set the spot ("Use my location"), radius (feet) and hours in **Car line
settings**.

**Critical alerts** (Apps → Alerts; teachers, staff and admins only). Admins with **Send
critical alerts** (`alerts.send`: Director, Administrator and Office to start) send an alert
for severe weather, an active threat (lockdown), a dangerous situation or another urgent
message. Each kind starts with a template the sender edits. Every teacher and staff member
gets it at once (always pushed, loud: see DEVELOPING §10), and it covers their app until they
answer **I'm safe** or **I need help** (with where they are). Senders see a live roll call
(need help first, then no answer, then safe) and give the **all clear**, which everyone is
told about. Parents, students and Family accounts never see alerts.

**Where they answered from.** After signing in, teachers and staff are asked once whether
their location may go with their alert answers (`LocationConsent`; `location_consents`,
`alert_location_consent`; changeable in My profile). Yes asks the phone for location
permission. From then on, tapping I'm safe or I need help sends the answer at once and,
right behind it, a GPS fix with its accuracy and the BSSID of the Wi-Fi access point the
phone is on (`src/alerts/locate.ts`, `critical_alert_share_location`; nothing is kept from
anyone who said no). Senders tap anyone in the roll call to see their answer, the place
("Room 112 · Main building · 1st floor"), the GPS spot with **Open in Maps**, or why there's
no location. The place comes from the **Alert map** (Alerts → Alert map; `alerts.map`:
directors, administrators and IT): the school's access points and the room or area each is in,
added one at a time (on a phone, *Use this phone's access point* while standing in the room)
or pasted from IT's list (`wifi_access_points`, `wifi_ap_save` / `wifi_ap_import`). A BSSID
that's only off by its last hex digit from a mapped one (another radio of the same access
point) shows as "Probably" that place (`app.ap_place`). Locations are erased
`alert_location_days` (30) after the all clear (`app.purge_alert_locations`, daily). iPhones
need the Access Wi-Fi Information capability (`app.config.js`) to read the BSSID.

**Needs you today** (the Planner, for teachers and staff on the Staff view). One card (tap its heading to fold it; it starts open) at the
top lists what's waiting on them across the apps, each opening its screen: roll still to take
in their classes, questions waiting for their answer (and, for routers, ones to route), absence
reports to mark seen (the office), volunteer shifts they led that nobody marked, accounts and
family requests waiting for approval and new feedback (admins, in a verified session), and
heads-ups: their students reported out today, a sub with their class, lunch visitors. One call
counts it all (`staff_today`; rows in `src/info/needsYou.ts`), and the card is left out when
nothing is waiting.

**Settings live behind the gear.** An app's settings and the tools for running it sit behind
one gear in its header, shown only to people who can use them (`src/ManageButton.tsx`): Car
line settings, Lunch Visits' times and rules, Calendar's dress-up days, Volunteer analytics,
Activities' *Add an activity*, Photos' categories. Buttons that make something (+ Add event,
+ Opportunity, + New album) stay on the screen.

**Notifications.** Everything sent to a person lands on the Notifications page
(the bell in the top bar, `app/notifications.tsx`): the school's notifications
(`public.notifications` via `my_notifications()`: group posts, announcements,
Marketplace, Volunteer, Ask the School) merged with the ones the phone shows by
itself (the car line's, kept on the phone by `src/comms/localInbox.ts`). Tapping
one opens what it's about (`notificationHref()` in `src/comms/inbox.ts`). New ones
are marked; swipe one (or tap ✕) to delete it, or *Clear all* (`dismiss_notifications`,
`clear_my_notifications`; the phone's own are deleted on the phone). After
sign-in the iPhone and Android apps ask permission to show notifications; the page
says when they're off and links to Settings.

**Push** goes through Expo's free push service: new posts notify group members
(per-group preferences), and staff with *Send notifications* send announcements from the
**Announcements** app (below; the bell page's *Send an announcement* opens it).
`supabase/functions/send-push` delivers them (deployed by the setup script). Phones
register after sign-in once the build has an Expo project id (`eas init` →
`extra.eas.projectId`) and that Expo project has an APNs key (iPhone) or Firebase
credentials (Android); see DEVELOPING.md §7.

**Announcements** (the Main Page's Staff view, for staff with *Send notifications*, an admin power, so behind the
authenticator code; `app/announcements`). One place for the school's messages: a **push and bell notification**, a
**splash page**, or both. It goes to everyone, roles, grades or academies (their parents and/or students), classes (a
teacher board's families), a group or picked people, with how many people that reaches before sending; now or at a set
day and time (Central; `app.send_due_announcements` every minute). Tapping it opens a screen in the app (Calendar,
the newsletter, Volunteer…) or the announcement itself (`app/announcement/[id]`). An **urgent** one reaches phones in
quiet hours or with school notifications off; otherwise announcements follow the person's school notifications setting
and quiet hours. A **splash page** is a full-screen page people see once when they open the app (or come back to it)
between two days, then close (✕ or Continue) to carry on: an uploaded graphic (a tall picture made in Canva…, an
animated GIF, or a short .mp4 video that plays silently on a loop with a sound button; up to 25 MB) or a template
(navy, gold, red or confetti, with an optional photo, a headline and words), with an optional button to its screen. It's
remembered on every device once closed, shows one at a time, and never over a critical alert (`src/announcements/
SplashGate.tsx`). The composer shows *What they'll see* on top as you type (the notification as it looks on a phone, and
the splash page as a little phone; tap it to see it full screen), then numbered steps, with screens to open picked from a
grid of icons, and a Send bar that says what goes to how many and when (or what's still missing). The app's home counts
what's scheduled, showing and sent this month, offers quick starts (Early dismissal, Reminder, Event, Celebration: their
[blanks] must be filled before it sends), and lists what's scheduled (cancel it), the splash pages showing (stop them) and
what went out, each with a picture of it and bars for the counts: reached, opened, splash pages seen and button taps.

**Daily verse** (Announcements → *Daily verse*, the same people). The school writes a verse for each day ahead of
time: the reference, the verse and an optional thought for the day, one day at a time or a semester at once from a
spreadsheet saved as CSV (*Load verses from a file*: columns Date, Reference, Verse, Thought; the app shows every day
and any row it can't use before saving). Students see it at the top of their Planner, the
verse in italics on the school's dark color, with the thought behind *Today's thought*; on a weekend or a day without
one, the last one from the week. Quote a translation the school may use (the King James Version is free to quote).

**CarPlay** (iPhone). On the car's screen, KH Royals shows today's car line for the
parent's children with their pickup numbers: *I'm here* checks everyone in (with the
phone's location, which the server checks like the phone app's), each child's row
checks in just them or (after a confirmation) cancels, and statuses update live as
staff confirm pickups. Nothing is tappable while the line is closed. The car line notifications show on CarPlay too. It's a CarPlay *driving task*
app: Apple has to grant the entitlement before iPhone builds include it; simulator
builds have it already. Setup and Apple's approval steps: DEVELOPING.md §8.

**Share** (the second tab). A pass in the school's colors (`src/share/Pass.tsx`: the
name in the newsletter's script, the motto, a QR code with the shield in its middle, and a
ticket's tear line) that anyone can scan with a phone camera. Chips pick what it opens
(`src/share/targets.ts`): *Get the app* (the web app), the website, the school calendar PDF
and the latest Royal News issue, each only when it has a public link. *Share* opens the
phone's share sheet, *Copy link* the clipboard, and *Save image* makes a picture of the pass
for a flyer or the newsletter (`react-native-view-shot`; the share sheet's Save Image on
phones, a download on the web). The code is drawn with plain views (`src/share/QrCode.tsx`;
with the shield it uses high error correction). **News** moved from its tab to Apps → News.

**Car line** (Apps → Car Line). Parents tap *I'm in the car line* for the children
they're picking up; staff on car line duty see arrivals live and tap *Picked up*
(with Undo for mis-taps). Office staff with *Families & rosters* put staff on duty
in Admin portal → People. Duty isn't an admin permission, so it needs no
authenticator code. Check-ins are kept as the day's pickup record
(`carline_pickups`), and the line starts fresh each day (Central time). The seed puts
the demo Teacher on duty so the staff side can be tried.

Parents can also turn on **Check in automatically** (phones only): a geofence
around the car line (`src/carline/autoCheckIn.ts`) wakes the app on arrival, and
`carline_arrived()` checks the children in if it's pickup time on a school day,
followed by a "You're checked in" notification with *Cancel check-in*. Arriving up
to 45 minutes early schedules a reminder for opening time instead. The zone and
hours live in `app.settings` (`carline_latitude`, `carline_longitude`,
`carline_radius_m`, `carline_start`, `carline_end`, `carline_days`,
`carline_first_day`, `carline_last_day`); No School, Teacher In-Service and
E-Learning days on the school calendar are skipped. The zone starts at the school's
street address; move it to the car line entrance.

**I'm on my way.** Above Check In, anyone who may check a child in taps *I'm on my way*
(from an hour before the line opens until it closes) for the children chosen. The phone
works out when they'll get there: on an iPhone, Apple Maps' driving time with traffic
(`modules/drive-time`, a small native module, so iPhones need a new build); elsewhere, or
when Maps finds no route, an estimate from the distance (`src/carline/onTheWay.ts`). Only
that time goes to the school, never where they are (`carline_on_way`, `carline_on_my_way`).
While the Car Line screen is open the time is worked out again every two minutes;
nothing runs in the background. Each child's card shows who's coming and about when, and
*I'm not coming* takes it back. It never checks anyone in: checking in (by hand or
automatically) clears it, and it drops off half an hour after its time. Staff see an **On
the way** list under the waiting cars, soonest first, with the pickup number, child,
vehicle, driver and "about 3:12 · 6 min" ("Any minute" once the time has come), on the
duty board and the big screen (`carline_coming`).

**Folder** (the top of the Main Page; parents, staff with children here on Standard, and students, read-only).
A bi-fold folder in the school's colors, closed, saying what's new inside. Tap it: the page
behind blurs, the folder comes up, and its cover, with the school's shield, lifts from its
right edge and swings open to the left, as tall as the screen allows; tap anywhere outside
it (or the **×** on its bottom left corner) and it swings shut and goes back. The **+** on its
bottom right corner writes a note to one of your child's teachers or reports an absence
(Excused Absence). Inside, the papers are a stack, with the newsletter's latest issue (the
one the Planner links to) always on top first, the issue itself, scrolling inside the paper,
then notes from teachers (yellow sticky notes) and class bulletins, then the forms to sign;
a note or bulletin with a picture shows it whole, filling the paper, so a flyer reads top to
bottom without a tap. The papers behind peek out above the top one,
with a count. Swipe sideways (or tap the arrows) to go through them, tap one to read or
sign it, and swipe a paper up (or tap Remove) to take it out of your folder after
confirming. Signed, expired and removed forms leave the folder and wait under *Done &
removed* for 30 days (notes and bulletins after two weeks); a removed one still open can be
put back. Removing only hides it for you: the school still sees whether a form is signed.
**Students** get the Folder too, read-only: the newsletter, their classes' bulletins and the
forms sent for them ("For your parents to sign", and whether a parent has answered, never
the answers). They can't remove papers, sign forms or write notes (no + button), and
teachers' notes to their parents stay with the parents.

**The Folder in Staff view** (the Folder tile) is the senders' side, in three tabs: *Forms*
(+ New form; the ones families can still sign, soonest due first, with how many have signed,
and the closed and past-due ones behind *Show past forms*), *Bulletins* (bulletins and notes
sent, with how many parents read each) and *From parents*. Staff who don't lead a class see
their forms alone. Absence reports are in Classes, with the roll.

**Class bulletins and notes** (the Folder's Bulletins tab in Staff view, or *Bulletin* on a
class in Classes). A teacher posts a bulletin (a title and what to say) to the
classes they lead, or writes a note to one student's parents. Either can carry up to six pictures (a flyer, a class
photo), PDFs and links (*Attach*: Picture, Photo, PDF or file, Link). In the Folder the first picture fills the paper, whole;
on the note's screen tapping a picture opens it full screen (pinch to zoom on iPhone), and a PDF or link opens in the in-app browser. Each lands in those parents'
Folders and they're told; a bulletin also shows in its students' read-only Folders, but
students and other families never see a note. The teacher sees
how many parents have read each, and deletes it if needed. Notes parents write to them (the
Class Folder's +) arrive under *From parents* (and on the bell), marked Seen for the parent once
opened; *Reply* answers with a note into that family's Folder. Only that parent and teacher see them.

**Marketplace** (Apps → Marketplace). Parents and staff buy and sell uniforms and
school-related items after accepting the Marketplace terms (text and version in
`app.settings`: `market_terms`, `market_terms_version`; bump the version to ask
everyone again). A post has an optional photo (private `marketplace` bucket, one
folder per seller), price, quantity (the whole bundle goes to one buyer) and
condition. Buyers call **Dibs** (take it as posted) or make an **Offer**; the
seller accepts or counters once, and the buyer accepts or declines. The seller
sees everyone in line in the order they responded, selects a buyer whose price is
agreed, and confirms; then both get a deal card to hand the item off at school.
Every step notifies the other side through the inbox (`notifications.audience =
'user'`). Admins with *Manage all groups* can remove any post, and the seller is
told why. Students can't use it.

**Volunteer** (Apps → Volunteer). Volunteer Leaders (parents or staff the office
chooses in Admin portal → People) and the coaches and directors of activities post
opportunities (concession stand helpers for a game, drivers to an away meet) with a description, date,
optional times, place and an optional number of spots. Parents and staff tap
**Say Yes!** until it's full; the opportunity joins their *My sign-ups* list and
they can **Remove me** (the leader is told). A people icon shows everyone the count
and who signed up. Each opportunity has a chat for its volunteers and leader; the
leader's messages are highlighted. A leader deletes an opportunity with a reason
that every volunteer is sent. Students can't take part. The seed makes the demo
Teacher a Volunteer Leader.

**Time slots.** Help needed at several times (book fair helpers Monday 3–5 and Tuesday
3–5) is one opportunity with time slots: *+ Add another time slot* when posting, or
*Time slots → + Add a time slot* on its page later. Each slot has its own spots, sign-ups,
check-in QR code and hours, so people say yes to the times they can make. The list shows
one card with how many slots and spots are left across them; its page lists the slots to
switch between. Each slot is an opportunity row pointing at the first (`slot_of`,
`volunteer_add_slot`, `src/volunteer/slots.ts`); the photo, event and order follow all of them.

**Cover photos.** Whoever posts an opportunity or starts an event can put their own photo
on its card and across the top of its page (*Add a cover photo* when posting; later, the
opportunity's *Cover photo* section or the event's *Change event details*); without one the
card shows a drawing that matches its title. The photo is cropped to the banner's 2:1 shape
and kept in the private `volunteer` bucket, readable only by whoever can see the opportunity
or event (`volunteer_set_image`, `volunteer_event_set_image`).

**Invites.** A leader asks people in particular from an opportunity's page (*Invited* →
*Invite people*: find them by name, add a note). Each is told and finds it under
*Invitations* at the top of Volunteer, with **Say Yes!** and **Deny**. Saying yes signs
them up (it's in their *My sign-ups*) and tells the leader, who follows each invite there:
waiting, said no, said yes, then checked in or done on the day. On an opportunity everyone
sees, an invite holds its spot until it's answered. Posting with *Who can say yes → Only
people I invite* makes a draft nobody else sees; when someone denies, the leader invites
someone else or deletes the draft (no reason needed before anyone has said yes).

Opportunities can be grouped under an **event** (`volunteer_events`): Harvest Fest
is one card in the Volunteer list, and tapping it opens the event with its
opportunities inside (bringing bottled water, setting up the day of); the rest
follow under *Other opportunities*. Any Volunteer Leader starts an event (+ Event)
and adds opportunities to it from the event's page or the event picker on a new
opportunity; an opportunity's leader can move it into or out of an event. The
leader who started an event puts its opportunities in order, most important first
(**Reorder** on the event's page; everyone sees that order, and ones added later
follow by date), changes the event, or removes it, which keeps its opportunities,
on their own.

**Classes** (Apps → Classes, the `app/attendance` screens; teachers and staff). It has the look of
Announcements (`src/hub.tsx`): a navy band with today's date, their classes, the roll still to take and the
absences reported (the office: absences to see), and the next thing to do as a gold button (*Take roll* for the
first class still to take, or *All classes* for the office). The office's tools come next as tiles (*Office*:
All classes, every absence parents reported, Check in or out, On-Site Attendance). A teacher's class sections (`rosters` with kind 'section',
Admin portal → Classes) each show the day's roll at a glance: a bar of present / late / absent and
"Roll not taken yet" until it's started; tapping the card opens the roll (after dismissal, Going
home), and *Assignments* (that class's, and assigning more) and *Bulletin* run along the bottom.
Below them, as tiles under *More*, are *Messages* (the teacher side of Ask the Teacher, with the unread
count: their students' conversations and their students' parents'), their students' reported absences, *Substitutes* and, for its staff, *Extended care*. A class's roll
and All classes have the same navy band, with the day, the counts and, on the roll, *Roll* / *Going home*.
Students keep Ask the Teacher and Assignments as their own apps (with Study, below); parents have Ask the Teacher too, to
write to their children's teachers about that child (the child doesn't see those conversations), and teachers write to a
student's parents from Ask the Teacher's *Parents* side. Tapping a class opens the roll: P, L or A for each student (tap again to clear) and
*Mark the rest present*. The office's late arrivals and early check-outs (Check In &
Out) show on the student's row, a late check-in counts as Late whatever the teacher
marked, and the teacher gets a notification for each. Earlier school days are a tap
away; the last two weeks can still be changed. The office (`checkin.manage`) opens
*All classes* to see every section's roll, the ones still to take first, and can
take roll for a teacher who's out, and *Check a student in or out* to record late
arrivals and early pickups (with a reason, and only to someone on the child's pickup
list; parents and the class's teachers are notified). Field trip and Activities event
check-out lists sit below the classes (the last week's behind *Show past lists*; the daily
Extended care list is on its own screen); people with no class, list or event don't see them.

**On-Site Attendance** (the Admin portal's top card, *On-Site Attendance - Thursday,
November 5*; the office, `checkin.manage`). One bar of everyone at school right now, staff,
faculty, visitors and students, with each group's count (of how many are expected), then
where the students are: in class; after the dismissal time, at an activity, in extended
care or **not sent home yet** (amber until it's zero); gone home; absent; not checked in.
*See who* (or Classes → On-Site Attendance) lists the names: students by group with how each
went home, teachers and staff with when they came and went (the office checks someone in or
out when they can't), and the visitor desk (sign a visitor in with who they're seeing and
how many are with them, sign them out; today's booked lunch visitors are a tap). The
dismissal time is behind its gear. Teachers, staff and substitutes **check in** on their
Planner when they get to school (only at school, by location, like the car line) and check
out when they leave. Students are checked in by their teacher's roll, and sent home by the
car line, the office's check-out, a check-out list, extended care, or their teacher: the
class roll's **Going home** view (where it opens after dismissal) marks the rest Walked,
Drove, Bus or Other, and parents are told. For a child the office marked (check who takes them), only the office can. **Extended care** (Classes → Extended care): the
office sets which students stay on which days and who its staff are (the gear); its staff
open today's check-out list and release each child only to someone on their pickup list.

**Help sessions** (Ask the Teacher → *Help sessions*; Classes → *Help sessions* for teachers). A teacher offers extra
help for the classes they lead: a name ("Essay help"), the classes, the day and time, the place, how many students can
come and what to bring; the students in those classes are told. Students see the sessions for their classes with the
spots left and book a spot, or give it back, until it starts. Only the teacher sees who booked; calling one off tells
the students booked. Parents don't see them.

**Hall Pass** (Classes → *Hall Pass*, a class card's *Hall pass*, and Sub Days for a sub on duty). A teacher sends a
student who is checked in to their class (marked present or late on today's roll), or who came to them on a hall pass,
to another teacher or staff member (or a substitute on duty): where, about how long the walk takes and a note. The other
person is told at once, and both see the pass with a timer that turns amber once the walk takes longer than it should;
the person the student went to confirms they arrived, and the sender is told. The sender can call it off (the other
person is told). One pass at a time per student; a student checked out by the office or gone home can't be sent.
Needs you today counts the students on the way to you. Students, parents and Family accounts never see passes; the
office (`checkin.manage`) can read them all.

**To the school nurse.** The office marks who the school nurse is (Hall Pass → the header gear → *School nurse*), and
New hall pass offers the nurse first. Sending a student to the nurse asks why: sore throat, headache, upset stomach,
surface injury, head bump, vomiting, breathing issues or medication (choose all that fit, or write a note). The nurse's
notification leads with the reasons ("🩺 To the nurse: Ava Reyes — Headache, Head bump · from …"), and both of them see
the reasons on the pass. The reasons are health information, read like the pass itself: the sender, the nurse and the office.

**Student schedules** (Classes → *Student schedules*). Where each student should be, when and with whom: their classes'
meeting times (with the teacher and room) and times of their own the office keeps (speech, lunch, reading help). The
office loads them from a spreadsheet saved as CSV (Student, Grade, Days, Start, End, What, Where, With; a Birthday or Student ID
column tells students with the same name apart). The app reads it on the phone, and before anything changes shows which
student each row is, the times it replaces and the rows it can't use; then each student shown gets exactly the file's
rows. Or the office adds and changes them one by one. Hall Pass shows where a student should be now and next, and suggests the person their schedule
names. Staff, a substitute on duty for one of their classes, the student and their parents may read a schedule (the app
shows it to staff so far).

**Student records** (the Student app). Grades, attendance and each class's work come straight from the school's student
information system whenever a student or parent opens them, and the app keeps none of it: only which app student is
which student in that system, and which alerts it already sent. The school's class sections (who teaches what, and who's
in each class) are copied each night, since the app's permissions depend on them. Any school can connect FACTS,
Blackbaud or another system that speaks OneRoster (the standard most of them share for class rosters) with one script,
and run it again to move to another system (DEVELOPING.md → Student records). FACTS gives class rosters only, so its
families keep reading grades in the FACTS Family Portal; until a system's grades are connected, the test accounts show
made-up records and everyone else is pointed to the school's family portal.

**Missing work and grade alerts** (the Student app, and students' Planner). From the school's grade book (once the
school's system is connected): work marked missing this school year, and classes whose average is under 70% (the
`grade_alert_below` setting). They show as *Needs attention* at the top of the student's record and of their Planner,
and an hourly check tells the student and their parents once about each newly missing piece of work, and once when a
class drops under the line (again if it comes back up and drops later). What's already missing when a student is first
connected isn't announced.

**My schedule** (the Student app, and students' Planner). A class's teacher or the office sets when and where it meets
(Classes → the class → the gear → *Class times*: the days, the time and the room; a class can meet at different times on
different days). Students and their parents see the week in the Student app, one weekday at a time, and students get
*Now* and *Next* class at the top of their Planner (skipping No School, In-Service and E-Learning days). Until the times
are set, nothing shows; later they can come from the school's system.

**College & Career** (Apps → College & Career for 9th–12th graders; parents open their child's from the Student app;
the counselor from the Admin portal or the app's gear). Three tabs. *Checklist*: each grade's steps (meet your counselor,
take the PSAT, visit colleges, the FAFSA…), the student's own grade first, checked off by the student. *Dates*: the
school's test dates with registration deadlines (red within a week), scholarships with their deadlines and college
events, past ones behind *Show past*. *Transcripts*: the student asks for one to go to a college (through its portal,
by email or by mail, needed by a day), sees it waiting, sent or called off. The counselor (the *College counseling*
permission, directors to start) gets *Counseling tools*: waiting requests first, marked sent with a note (the student
and their parents are told), every 9th–12th grader's plan, and the dates and checklist to keep. A new request tells the
counselors. The checklist starts with suggested steps for each grade, to change to the school's own.

**Tell Someone** (Apps → Tell Someone, for students). It opens with what to do if someone is in danger right now: tell
a teacher, or call 911 (or 988 if someone is thinking about hurting themselves), each a tap away. Then a student tells
the school about bullying, someone who might hurt themselves or others, or something unsafe: what happened, where, when
and who, with their name or without it (their choice; without it, the people who read reports don't see who sent it).
The readers (the *Safety reports* permission, directors to start, who can give it to a counselor) are told at once,
with "Urgent" when someone may be in danger, and work from *Tell Someone reports* (the Admin portal's tools in other
apps): new ones first, mark one seen (the student is told the school has it), close it with a note only readers see.
The student sees each of their reports and where it stands.

**Assignments** (Apps → Assignments for students; a class's *Assignments* in Classes for teachers).
Students see their classes' assignments and their own, and check them off for themselves. Tapping a
class assignment opens it to **turn in work**: a PDF, Word, PowerPoint, Excel or text file from the
phone, or a photo of the work (camera or library), up to 20 MB each and 10 files an assignment; they
open them again with a tap and remove their own. Only the student and the class's teachers (whoever
assigned it and the class's lead teacher) see what was turned in, never parents or other students.
The teacher sees *3 of 25 turned in work* on each assignment, and opening it lists every student
with their files (marked *Late* after the due date) and who hasn't turned anything in yet.
*Download all* saves every file turned in as one ZIP, with a folder per student (up to 250 MB): on
the web it downloads, on a phone the Share sheet opens to save it to Files or send it on.

**Study** (Apps → Study; students only, and private to the student: not their parents, teachers or the office).
Notes: a title, the class it's for (their class sections' names, "English 10", or any other) and the text, saved a
moment after typing stops; search finds every word in the title, class or text, and chips filter by class. Flash
cards: decks of cards typed in one at a time, pasted as a list, or made from a note's "term - meaning" lines
(`src/study/parse.ts`). *A list or file* → *Choose a file* reads a text file (a card per line, a Quizlet export
too) or a spreadsheet saved as CSV (term in the first column, meaning in the second; a "Term, Definition" header is
skipped) into the box, where the student checks the cards found before adding them. The file stays on the device:
only the cards are saved. *Study* goes through the cards due now, a deck's or every deck's (*Study now* on top),
shuffled: turn the card over, then *Still learning* (it comes round again and goes back to box 1) or *Got it* (up a
box). The boxes are Leitner's (`study_card_review`): box 2 comes back tomorrow, 3 in three days, 4 in a week, 5 in two
weeks, then a month; a deck's bar shows known (box 4–5), learning and new. *Flip through* turns through a whole deck
without recording anything; the header's button shows the answer side first. *Practice* turns a deck into a
*Quiz* (pick the meaning out of four), *Match* (tap a term, then its meaning, six pairs at a time, timed) or *Type it*
(write the answer: case, accents, punctuation and a small typo don't count against you), showing the term or the
meaning; it ends with a score and the cards missed, to practice again. Practice saves nothing and doesn't change
what's due (`src/study/practice.ts`). Everything goes with the student's
login: deleting the account or taking the login away deletes it (`supabase/migrations/…_study.sql`).

**Event tickets** (Activities). An activity's coaches and directors tap *Sell tickets* on
an event: kinds of ticket with prices and optional limits (Adult $10, Student $5, Under 5
free), on sale or not, when sales close, and how many one order holds. Parents, staff and
Family accounts then see *Tickets · from $5* on the event, choose how many of each, and pay
on Stripe's page (card, Apple Pay, Google Pay); tickets are held for 30 minutes while they
pay. Paid tickets land in **My Tickets** (in Activities: the ticket button at the top, and a
card while they hold tickets) with a QR code and a short code, and can be
added to Apple Wallet or Google Wallet. At the door the leaders scan each ticket (or type
its short code); each admits once, and the screen counts who's in. *Sell tickets* also
shows what's sold, who bought and what's come in. Stripe and the Wallets switch on when the
school adds its keys (DEVELOPING.md); until then only free tickets are issued.

**Substitutes.** A Substitute account (Admin portal → People → role Substitute) is
closed by default: Apps shows only *Sub Days* and the public apps (Calendar, News,
Handbook, Feedback), and they're in no groups. A teacher schedules a sub for the
classes they lead (Classes → Substitutes → *Schedule a sub*): who, which classes,
the first and last day, the hours, and sub plans; the office (Schedule substitutes
permission) does it for any class. The sub gets a notification and sees which classes
and when. Only during those days and hours does *Sub Days* open the classes: the
roll (today's), the office's late arrivals and early check-outs with their
notifications, the sub plans, field trip check-out lists from the class's students,
the car line board, and critical alerts (they answer and appear on the roll call
like staff). Afterwards none of it is visible to them. Teachers and staff can be
scheduled to cover a class too.

**Handbook** (Apps → Handbook). The Student / Parent Handbook as its table of contents:
its parts, and each section folded until tapped, opening to that section's text (with
the PDF page it starts on). Searching opens every section the words are in, highlights
them, shows how many matches each has, dims the rest and scrolls to the first; *Fold all*
closes them again. The text is extracted from the school's PDF (`schools/<id>/handbook.ts`,
regenerated with `swift scripts/import_handbook.swift`) and rebuilt into headings and
paragraphs by `src/handbook/handbook.ts`; the sections follow the school's outline
(`schools/<id>/handbookOutline.ts`: each section's title and the line it starts at). The top
shows the edition from the PDF's cover. After a new edition is imported, `npm run handbook:check`
says which sections to fix (DEVELOPING.md → Update the handbook).

**Activities** (Apps → Activities: the basketball-and-masks tile). Sports, theater,
music, art and clubs, picked with the category pills at the top (or All). Anyone
signed in sees what's **happening now**, seasons **coming up** with dates,
eligible grades, details, an info link and sign-up dates, and each activity's
**schedule**: games, practices, tryouts and tournaments for sports; rehearsals,
auditions and performances for theater and music; meetings, competitions and exhibits
for art and clubs; home/away and cancellations. An activity's coaches and directors add
events to its schedule with *+ Add an event* (on the Activities home, or the activity's page). People with an approved account tap an
activity's ★ button to **follow** it, and parents **sign up** their children during a
season's sign-up window; its coach or director approves, and only then is the child
registered. The Activities home has a search (🔍), **Your activities** as a grid of their icons three
across (registered, followed, then ones you opened lately) and an **Upcoming events** carousel, which counts
down to each game, practice or rehearsal with its venue, address and **Directions** (Maps),
then **Full schedule** for the next two months. Parents answer **Are you going?** (Going /
Not going) for each registered child, and students for themselves (`sport_event_rsvps`);
coaches and directors see who's coming on each item (`sport_event_attendance`). Coaches,
directors and activity managers can add a **team photo** (`avatars/sports/<id>/`, seen by
approved accounts; signed-out visitors see the emoji; from the page's gear). Each **activity's page** is a navy
banner (team photo, who leads it, the ★) over tabs that stay at the top as it scrolls: **Home** (sign-ups waiting
for its leaders, new chat messages, what's next, the latest from the board, and each season with sign-up for your
children), **Schedule**, then the team's own space (`supabase/migrations/…_activity_team.sql`, `src/sports/team/`).
The team is the students registered for one of its seasons that isn't over and their parents (never Family
accounts); its leaders are its coaches or directors and the activity managers. **Board**: the leaders post news,
pin it to the top, change it or take it down (`sport_bulletins`); the team reads it and its students and parents are
told about each new post. **Roster**: who's on the team with their grade and parents (`sport_roster`), and for the
leaders, the sign-ups to approve. **Chat**: the team's parents and its leaders (never students) talk
(`sport_chat_messages`); people remove their own messages with a long press, the leaders anyone's; a red dot marks
messages since this phone last looked. **Photos**: this school year's album in the photo gallery ("Volleyball
2026–27", `gallery_albums.sport_id`), which its leaders start (`sport_album`) and everyone adds to. Managers: the *Manage
activities* permission (`sports.manage`; Director and Administrator roles to start; add
it to a role like "Athletic Director") adds activities and their coaches or directors (Edit activity, behind the page's gear),
who (staff, no authenticator code needed) run its seasons, schedule and sign-ups.
Notifications: schedule changes go to everyone involved, sign-up decisions to the
parent, new sign-ups to the coaches/directors (or the activity managers), and "sign-ups
are open" to followers on the opening day (`app.announce_sport_signups`, daily via
pg_cron). Activities live in the `sports` tables (named before theater was added;
`sports.category` says which kind) and the `app/activities` screens. Without the school
server the app shows sample activities (`src/sports/sample.ts`).

**My calendar** (teachers, staff and admins: Calendar → *My calendar*, where Calendar opens in the staff view). One
list, day by day: their own events (meetings, duties, grades due; `personal_events`, private to them,
`personal_event_save` / `personal_event_delete`), the activity items they're going to (★ Going; they follow
the schedule, so a moved or cancelled game moves or shows *Cancelled* too, `my_calendar`), and, lighter with a
dashed edge, the games, performances and meets students in the sections they lead are registered for, with
which of their students take part, as a row of their photos under the time (`student_events`; never "Are you
going?" answers). *I'll be there* stars
one and tells those students (with a login) and their parents, once; *Add without telling* doesn't
(`student_event_plan`). Filters: All, Mine, My students'. The Planner tab shows the day's items.

**Calendars outside the app.** Everyone signed in subscribes once (Calendar → *In your Google, Outlook,
Yahoo or iPhone calendar*; also at the bottom of My calendar) with a private link that keeps itself up to
date: the school calendar, their own events and the games they're going to (staff), their children's or
their own activities (families, students). It's served by the `calendar-feed` Edge Function from
`calendar_feed_events` (`calendar_feed_token` makes the link; a new one turns the old off), in the standard
calendar format (`supabase/functions/calendar-feed/ics.ts`). **Students' names never leave the app.** Each
event in Calendar and My calendar also has *Add to calendar* (Google, Outlook, Yahoo, and Apple for school
and activity events, `calendar_event`), a one-time copy (`src/calendar/addTo.ts`).

**App usage** (Admin portal → App usage; admins with the Activity log). Which apps
people actually open and how often, over the last 7, 30 or 90 days: people active
today, this week and this month; active people each day; each role's active people
out of its accounts; and every app's people, opens and days used per person (with
people by role), most used first, then the apps nobody opened. The app counts each
person once per app per day, with each time they went into it; students are counted
too, as totals. Counts only: nobody's own use is shown, and records are erased after
400 days.

**A/B tests** (Royal News → the gear, or Admin portal → *A/B tests*; staff with Send
notifications). Different groups of people see different versions of one part of the app,
and the counts show which works better. The first is the **Royal News button on the
Planner** (above Coming Up: the newsletter's name in its masthead's brush script on ruled
paper): A is the masthead alone (opens the archive); B adds the latest issue's date under
it, with New in its first week (opens that issue). Everyone with an account
except students is in a running test, about half on each version, and keeps the same
version on every device. The app counts, once per person and issue, who saw the button
(scrolled into view), opened it and read the issue to the end. The results screen shows
each version's counts and rates and says whether one is really ahead (95% sure, with at
least 30 people per version) or it could still be chance. Start, stop or start over
there; it starts switched off. Counts only, never names.

**Feedback** (Apps → Feedback, or My profile → *Send feedback*). Anyone with an approved
account reports a problem or suggests an idea: what it is, where in the app, a title and
details; the phone and app version go along (`feedback_send`). They see their own reports
with the status (New, Being reviewed, Planned, Being worked on, Done, Not planned) and the
team's reply, and are told when either changes. Triage (the *Triage feedback* permission,
`feedback.triage`: a ready-made **IT** role, directors and administrators) gets every report
with the sender, high priority and new ones first, filtered by status; sets status, priority
and the reply (`feedback_triage`); and keeps **Workshops** (`feedback_workshops`): sessions,
with a date and what students will do, that group reports for students to learn on by fixing
real bugs and building requested features. New reports notify the triage team.

**Excused Absence** (Folder → Forms to Send to Office, or the open Folder's +). A parent reports that their child is absent (one day or several),
arriving late or leaving early, with a reason (sick, appointment, family, travel, other) and a note.
The office and the child's teachers are told right away and see it, a day at a time, in Classes →
Absences reported by parents and on the class roll; the office marks each one seen, and the parents
hear back. Parents call a report off if plans change. They can attach a **doctor's note**, a photo of
the paper excuse or a PDF from the clinic, when they report it or up to 30 days afterwards, and view,
replace or remove it. Only the child's parents and the office open it; teachers see that there is one.

**Lunch visits** (Apps → Lunch Visits). Parents, and grandparents or other family the office linked,
book a time to come eat lunch with their child. Each child is a circle with their face and name (tap one
to pick whose times show; family accounts see initials, since a child's photo opens only for their parents
and staff), and the open times are blocks on a week calendar for the next three weeks: an open block shows
its start and the visitor spots left and books with a tap, your visits are green and full ones grey. The office (*Lunch visits* permission) sets the lunch
times open to visits (time, grades and how many visitors a day, guests included; each runs every
school day), closes days (No School, In-Service and E-Learning days on the calendar are closed already) and
writes the rules. Before booking, the
visitor sees the allergy notes for that lunch, their child's own and the allergies among the students
at it (never with names), and the rules, and confirms they've read them. The child's teachers are told,
and teachers and staff see who's coming each day with each child's allergies.

**Ask the School** (Apps → Ask the School). Anyone with an approved account sends
the school a question (topic, subject, message); it stays in *My questions* with the
whole conversation, so they can come back for the answer and follow up. Routers (the
*Route questions* permission, in the Director, Administrator and Office roles to
start) work from Ask the School → *All questions*: oldest waiting first, with ages that turn amber
after a day and red after three, and they assign each question to a faculty or staff
member, who sees it under *Assigned to me* and answers it. Only the asker, the
assignee and routers can see a question. Routers are told about new questions,
assignees about assignments and follow-ups, and askers about answers. Under *+ Ask a
question*, *Your questions* lists each one with the school's latest answer, and the
F.A.Q.s follow below as one list that opens question by question (`src/questions/FaqSection.tsx`;
the old F.A.Q.s screen sends people here). People who can't ask (signed out, Family accounts)
still see the F.A.Q.s under the message.

**Demo data** (accounts like `u-eng@demo.khroyals.test` with groups and posts) is
only created with `supabase_setup.mjs --demo`, for local or throwaway projects. The
app has no demo logins.

## Bulletin boards (the Boards tab)

The tab once called Connect (its route is still `/connect`, where sign-in links go) is the school's **bulletin boards**:
a main board for each academy (Kingdom Heights: Early Learning K2–K4, Formation K–5th, Presence 6th–8th, Kingdom
9th–12th; a school's academies are in `supabase/schools/<id>/`, table `academies`) and a board for every teacher. A
teacher sees their own board first; parents see their children's teachers' and academies' boards (with the child's name
on each), students their own; staff see every board. Groups have their own tab, Connect (below).

A board (`app/board/[id]`, drawn by `src/boards/Corkboard.tsx`) reads top to bottom like the classroom one: the board
itself, its title on a strip of paper (a teacher's class grade or name and their name under it, until they name it),
notes on colored paper and photos of student work pinned up at a slight tilt, and a strip of class photos from an
album (the one its editors link, else the class's grade album when the class is all one grade); then the teacher's
**announcements** (pinned ones first; a new one notifies the class's families and students); then, on teacher boards,
the **parent chat**, for the class's parents and the teacher only. Its teacher (and staff an admin with Groups puts in
charge, `board_editors`; academy boards are run this way) pins notes and student work, takes them down or moves them to
the front (tap one), announces, and decorates it from the gear: title, the name under it, background (cork, felt,
paper, a chalkboard), border trim (scallops, a rainbow, a wooden frame) and the photo album. Who's on a board is worked
out, never stored (`app.board_students`: the sections a teacher leads, or an academy's grades); Family accounts and
substitutes have no boards. Student work photos are in the private `boards` bucket, read only by whoever reads the board.

## Royals Connect — how groups work

Groups are on the **Connect** tab (`app/(tabs)/groups.tsx`, the tab where Share used to be; Share the app is in My
profile now): the groups someone is in, each with how many messages are new (from Messages), *+ New group* for staff,
*More groups* to join, and, folded at the bottom, the grade chats they moderate and the groups they hid or archived. Family and Substitute accounts get a
short note there instead. A group's new messages also show in Messages. *Mark all read* (beside Your groups, and on
Messages) or a group's long press marks them read without opening them (`src/comms/markRead.ts`).

Every group is one primitive with a **style preset** plus fully overridable settings. Every style reads like a
chat: bubbles, yours on the right, the newest at the bottom, and the + on the message box. The style only decides who
posts, replies, asks and answers. On a Discussion Board, a post with no replies yet shows *Reply*; in Q&A, a question
shows *Answer* to the people who answer, and its replies are its answers.

**Hide, archive, delete.** Any member hides a group from their own list (*Hide from my groups* on
the group; it comes back under *Hidden from my list* on the Connect tab), which matters for groups
the school put them in and they can't leave (`group_hide`, `memberships.hidden_at`). A group's owners
(and `groups.manage`) **archive** it in Group settings: it's gone for everyone else (lists, its posts,
events and members) and takes nothing new, until they restore it (`group_archive`; `app.effective_role`
and a trigger on posts, comments and events). Only an archived group can be **deleted**, by typing its
name; its posts, comments, events and members go with it, and the school's activity log keeps who
deleted it (`group_delete`).

**Grade chats.** Every grade, K2 to 12th, has a Group Chat for its parents, one per school year (*3rd Grade
Parents*, 2026–27). On June 1 the new year's chats open and every parent is in the chat for their children's new
grade (a parent of two is in two); last year's chats are archived, read-only, for a year, then deleted. Membership
follows the children all year: linking a parent or changing a child's class puts them in the right chat. Teachers
are never in a grade chat, even when their own child is in that grade (they're reached through Ask the Teacher), and
neither are Family accounts or substitutes; staff and administrators who are parents are. Nobody joins, leaves, adds
or removes anyone; parents can hide or mute their chat, and admins with Groups moderate every grade chat without being
in it (*Grade chats* at the bottom of the Connect tab). Opening the chats doesn't notify anyone (`app.roll_grade_chats`,
daily).

| Style | Feels like | Default |
|---|---|---|
| Group Chat | GroupMe | everyone in the group talks |
| Discussion Board | class discussion | members post and reply to each other |
| Announcements | blog / channel | staff post, everyone subscribes, read-only |
| Q&A | ask-the-office | members ask, staff answer, questions screened |

**The + on the message box** sends photos, videos (up to 2 minutes) and PDFs in every chat (Group Chat, class, team
and Volunteer chats, Ask the Teacher), and in a group also makes a poll, an **event** (a day, times and a place, with
Going / Maybe / Can't go and who's going) or a **sign-up list** ("Who's bringing what?": lines people take while
there's a spot, and the day it's for if it has one). What you say Going or Maybe to, and the lines you take, show on your
Planner on their day. Only the chat's own people open its files.

**Every action has its own "who can" setting** — read, post, reply, react/vote, ask,
answer, attach files, polls, pin, see members, DM members, @everyone — set to
`nobody · owners · moderators · members · subscribers`. So "Announcements but parents
can comment" or "Discussion board where only students post" are just toggles.

**Lock-down & moderation**: one-tap lock with a reason; post approval queue; question
approval; anonymous questions; slow mode; quiet hours (e.g. no student posts 9 PM–7 AM);
auto-close replies after N days; content filter; per-person mute or "can't post"; pin;
close replies per post; full audit log; retained deleted content for records requests.

**Assignment**: rules auto-add people by school role, grade, class section, team or club,
optionally adding their **guardians** too (e.g. "Volleyball Families" = parents of
players). `syncRuleMemberships()` keeps groups in step with roster changes without
touching manually-added people. Groups can nest (Volleyball → Volleyball Families).

**Roles**: school admins act as owners everywhere; only staff can create groups.

The **Boards** tab has a "Viewing as" switcher so you can test as admin, teacher,
coach, student, a muted student, or a parent and watch permissions change.

## Moving to production

1. Replace `mockApi.ts` bodies with real HTTP calls (same return shapes), or run
   `npm run import-site` on a schedule to refresh content.
2. Re-run `can()` **on the server** for every write; the client copy is for UI only.
3. Roster sync: feed `syncRuleMemberships()` from the SIS (OneRoster/Clever/ClassLink).
4. Push notifications via `expo-notifications`; builds via EAS (`eas build -p all`).
5. Student data: plan for FERPA/COPPA review, records retention, and district approval.

## Web app

The web version (school site, Royals Connect and the admin portal) isn't published automatically any more: the
GitHub Pages workflow was removed once the repo went private. Build it with
`npx expo export --platform web --output-dir dist` (`SCHOOL=wca` and `--output-dir dist/wca` for WCA) and host
`dist/` wherever the school's web app will live. It's built for `/khroyals` (`expo.experiments.baseUrl`), and deep links
need the host to send unknown paths to the app's `index.html`.

**Demo overview:** `overview/index.html` is a one-page summary of every feature (tap one for its workflow and
safeguards) with a running-cost tab (Supabase vs AWS, with a slider from 300 to 50,000 people, monthly or yearly),
deliberately not linked from the app. Host it with the web app. Update it when features change.

## Download the Android APK

**Actions → Android APK** checks types, runs tests, opens the KH Royals demo screens and
builds the KH Royals APK. Pull requests verify the build. Successful pushes to `main` and
manual runs publish **khroyals-android-apk** under *Artifacts*. A failed build leaves the
last successful download in place. Unzip it and install the `.apk` on an Android test phone.

The APK is signed with the default development key, which is fine for testing.
Before publishing to Google Play, create an upload keystore and store it as a
repository secret (or switch to EAS Build).
