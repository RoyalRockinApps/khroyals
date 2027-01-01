# Developing KH Royals and WCA

How to build the apps, put them on a phone, and ship changes. One codebase builds an app
for each school (README → Schools); `SCHOOL=wca` in front of any command builds
Westminster's, otherwise it's Kingdom Heights'. For the project overview see
[README.md](README.md); for AI coding agents see [AGENTS.md](AGENTS.md).

| What | Where |
|---|---|
| Web app (site + Royals Connect + admin portal) | Run locally with `npx expo start --web`. Confirm hosting and sign-in redirects before distributing web links. |
| Android APK | In GitHub, open **Actions → Android APK**, select the latest successful main run and download **khroyals-android-apk** under **Artifacts**. |
| iPhone (TestFlight) | App Store Connect → **KH Royals → TestFlight**; uploads come from a Mac with `scripts/testflight.sh` (§9) |
| Backend | Kingdom Heights: Supabase project `twmeenkvoedoryhterpf`; WCA: `nnbhslmvgabygvhugqfm`, in a separate account (dashboard: supabase.com/dashboard) |
| Branch | Push to `main` for KH Royals web smoke checks and an Android test APK. Web hosting is separate. |

---

## 1. Fastest way to try it (no setup)

- **Phone (Android):** download the APK artifact above, unzip it, open the `.apk`
  on the phone and allow "Install unknown apps" for your browser or Files app.
  Installing a newer APK over the old one keeps you signed in.
- **Any device:** open the web app link above.
- **Sign up / log in:** on the **Connect** tab — **Log in**: email → we email a
  6-digit code → enter it. No account yet? It switches to **Create account** (name +
  email → code); an admin approves new accounts in Admin portal → People. No
  passwords, so nothing to reset. Free Supabase email sends only ~2 emails/hour.

## 2. Set up a dev machine

Requirements: **Node 22**, npm, Git, Python 3 (only for the import scripts).

```bash
git clone https://github.com/RoyalRockinApps/khroyals.git
cd khroyals
npm ci              # use ci, not install, so the lockfile is respected
npm run typecheck
npm test            # app permission tests + database tests (Postgres in PGlite, no server needed)
npm run test:web    # every screen of each school's web app, opened in a browser on demo data
                    # (the first time: npx playwright install chromium)
```

No secrets are needed to run the app: each school's Supabase URL and publishable key are
in `schools/<id>/app.json → expo.extra` (safe to ship; the database enforces permissions).
`npm run typecheck` checks the code for both schools and every Edge Function.

## 3. Run it on a phone while developing

The app uses native modules (video, WebView, notifications), so **Expo Go won't
work fully** — use a development build.

### Android, USB cable (free)

1. Install **Android Studio** (it brings the Android SDK) and **JDK 17**.
   Set `ANDROID_HOME` (e.g. `~/Library/Android/sdk` on macOS, `%LOCALAPPDATA%\Android\Sdk` on Windows).
2. On the phone: Settings → About phone → tap *Build number* 7 times → Developer
   options → turn on **USB debugging**. Plug in and accept the prompt. `adb devices` should list it.
3. Run:
   ```bash
   npx expo run:android          # builds, installs and launches on the phone
   ```
   The first build takes 5–15 minutes; after that, JS changes reload instantly
   (shake the phone or press `r` in the terminal). Rebuild only after adding a
   native package or changing `app.json` plugins.

### Android, no cable

Push to `main` and install the APK from the Actions artifact (≈25 min build), or
build a release APK yourself:
```bash
npx expo prebuild --platform android
cd android && ./gradlew assembleRelease
# → android/app/build/outputs/apk/release/app-release.apk
```

### iPhone

Needs a **Mac with Xcode** and CocoaPods (run with `LANG=en_US.UTF-8`).
`npx expo run:ios` builds and opens the iOS Simulator (`--device <name>` picks one,
or plug in an iPhone). To install on a real iPhone beyond 7-day test builds you need
an **Apple Developer account ($99/yr)**. The cloud alternative is EAS Build
(`npm i -g eas-cli && eas build -p ios`), which also needs an Expo account. There is
no iOS pipeline yet.

Apps built with Xcode 27 (iOS 27 SDK) quit at launch unless they use the UIScene
life cycle, and Expo SDK 57's template doesn't. `plugins/withSceneLifecycle.js`
switches it over during prebuild. `ios/` is generated and gitignored, so don't edit
it by hand. After changing `app.json` plugins, regenerate it with
`npx expo prebuild --platform ios --clean`.

**Install on your own iPhone (release build).** Sign into Xcode with your Apple
Developer account, plug in the phone and turn on *Settings → Privacy & Security →
Developer Mode*. Build under a test app ID so the real `com.khroyals.app` stays free
for whoever publishes the app (`app.config.js` reads the two variables; your Team ID
is in Xcode → Settings → Accounts):

```bash
APPLE_TEAM_ID=YOURTEAMID IOS_BUNDLE_ID=com.khroyals.app.dev npx expo prebuild --platform ios --clean
cd ios && xcodebuild -workspace KHRoyals.xcworkspace -scheme KHRoyals -configuration Release \
  -destination id=YOUR_DEVICE_UDID -derivedDataPath build -allowProvisioningUpdates -allowProvisioningDeviceRegistration build
xcrun devicectl device install app --device YOUR_DEVICE_UDID build/Build/Products/Release-iphoneos/KHRoyals.app
```

`xcrun devicectl list devices` shows the UDID. Use `xcodebuild` rather than
`npx expo run:ios --device` for this: only `-allowProvisioningUpdates` lets Xcode
create the signing profile and register the phone. Release builds run without the
Mac, and the web app's `/khroyals` prefix is kept out of them (see `app.config.js`).

### Web

```bash
npx expo start --web        # dev server at http://localhost:8081
npx expo export --platform web --output-dir dist   # production build (served under /khroyals)
```

## 4. Ship a change

1. Make the change, then `npm run typecheck && npm test`.
2. Commit and push to **`main`**.
3. GitHub Actions runs:
   - **Android APK** runs the shared checks, then builds a KH Royals test APK after `SCHOOL=khroyals npm run test:web` passes. WCA is available locally with `SCHOOL=wca`.
4. If a run fails at `npm ci` with `ECONNRESET`, it's a network blip on the
   runner: use **Re-run failed jobs**. Anything else is a real failure — read the log.

The web app isn't deployed by a push any more (README → Web app).

### Dependency warnings

`npm audit` lists what's flagged; most of it only builds the app. Reviewed Dec 24, 2026: 20 left, none critical.

| Flagged (high) | Where it runs | Decision |
|---|---|---|
| `decode-uri-component` (with `query-string`, `expo-router`) | In the app, reading a link's address | A deliberately broken link could freeze the app on the phone that opens it, until it's closed. The fix comes with Expo 58: take it at that upgrade. |
| `css-select`, `domutils` (with `react-native-svg`) | Nowhere: they read CSS in pictures, which the app doesn't use, and they aren't in the web build | Leave. |
| `@expo/cli`, `zod` | Only the computer that builds the app | Leave until Expo 57's own update. |

Fixed that day: `cross-spawn` (the critical one, Windows build computers only), `ws`, `node-forge` (Wallet passes) and `fflate`
(Download all and Wallet passes). **Don't run `npm audit fix`**, with or without `--force`: it mixes parts of Expo 58 into this
Expo 57 app. Update one package by name (`npm update <package>`), look at what changed in `package-lock.json`, and match the
version in `supabase/functions` (`npm test` checks). Look again before each wider release.

## 5. Backend (Supabase)

The schema lives in `supabase/migrations/` and is tested locally by `tests/db.test.ts`.
Every school's project gets the same migrations; they never name a school (they read
`app.brand('app_name')` and the other names from `app.settings`). A change for one school
only (its names, settings or data) is a new file in `supabase/schools/<id>/`, applied once
after the shared migrations to that school's project only.

**Change the database:**
1. Add a new file `supabase/migrations/<timestamp>_<name>.sql` (never edit one that's been applied).
2. If seed data changes: `python3 scripts/gen_seed.py` (rewrites `supabase/seed.sql` and `supabase/setup_all.sql`).
3. `npm test` until green.
4. Push to `main`. The **Supabase** GitHub Action (`.github/workflows/supabase.yml`) runs the
   tests and the rehearsal (below), then applies the new migrations to each school's live project and redeploys the Edge
   Functions (`SCHOOL=<id> node scripts/supabase_setup.mjs --deploy`). It needs a repository
   secret per school (Settings → Secrets and variables → Actions), a personal access token
   from the Supabase account that owns that school's project: `SUPABASE_ACCESS_TOKEN` for
   Kingdom Heights, `SUPABASE_ACCESS_TOKEN_WCA` for Westminster (until it's added, WCA's
   deploy is skipped with a warning). A failed migration rolls back and turns the run red;
   fix it with a new migration and push again.

   To apply by hand instead (also needs a Supabase **personal access token**, created at
   supabase.com/dashboard/account/tokens — keep it in an env var, never in git or chat):
   ```bash
   export SUPABASE_URL=https://twmeenkvoedoryhterpf.supabase.co
   export SUPABASE_SERVICE_ROLE_KEY=...   # Project Settings → API keys (secret)
   export SUPABASE_ACCESS_TOKEN=sbp_...   # personal access token
   node scripts/supabase_setup.mjs        # applies only new migrations, redeploys send-push
   # Westminster's project: SCHOOL=wca with a token from its Supabase account (no SUPABASE_URL needed)
   # (a throwaway project can get demo accounts + groups with --demo and DEMO_PASSWORD=…)
   ```
   (Behind a corporate/agent proxy, prefix with `NODE_USE_ENV_PROXY=1`.)
5. On a `--demo` project, check it end to end:
   ```bash
   SUPABASE_URL=... SUPABASE_PUBLISHABLE_KEY=... DEMO_PASSWORD=... node scripts/smoke_supabase.mjs
   ```
   The smoke test posts a few rows marked `[smoke test]`; delete them afterwards.

**Who lets a change go live.** A push that touches the database, the Edge Functions or a school's `app.json` runs three steps,
each only after the one before passed: **checks** (type checks and every test, and a list of what it changes, on the run's
summary page), a **rehearsal** of the same deploy on a staging project, then **live**, one school at a time. Every deploy ends
by checking that each function is on and starts. Two of the steps wait for settings only an owner of the GitHub repository can make:

1. *Someone's approval before live* (Settings → Environments; the run makes `staging`, `live-khroyals` and `live-wca` the first
   time). In `live-khroyals`: Required reviewers → the person who approves, Prevent self-review if it must be someone else,
   Deployment branches → `main` only, and under Environment secrets add `SUPABASE_ACCESS_TOKEN`; then delete the repository's
   secret of that name, so only an approved live job can read it. The same for `live-wca` with its token. From then on a push waits
   under Actions → the run → Review deployments, and a rejected one changes nothing.
   **This works only while the repository is public:** GitHub gives required reviewers to private repositories on its Enterprise
   plan only. In a private repository on Team, take `push:` out of `supabase.yml` instead, so a person starts each live deploy
   by hand (Actions → Supabase → Run workflow).
2. *A staging project* (its own Supabase project, with made-up people only): `STAGING_SUPABASE_URL` under Variables and
   `SUPABASE_ACCESS_TOKEN_STAGING` under Secrets, in the `staging` environment. Until then the rehearsal says it was skipped.
   The script refuses a school's own project as staging.
3. *Protect `main`* (Settings → Rules → Rulesets): block force pushes and deletion, which costs nothing. Requiring the checks too
   means every change comes through a pull request instead of a push to `main`.

Then prove it once: reject a run, and check that live didn't change (`select max(name) from app.applied_migrations`).

### Load test (car line)

`scripts/carline_load.ts` replays a busy dismissal on the **staging** project with made-up families, then takes them out again. It
refuses a school's own project. Ask the school how many cars and staff its busiest day has:

```bash
SUPABASE_URL=… SUPABASE_PUBLISHABLE_KEY=… SUPABASE_SERVICE_ROLE_KEY=… npx tsx scripts/carline_load.ts --cars=150 --staff=8
```

It takes 15 minutes plus the setup (Supabase limits sign-ins, so 150 families take a while). It ends with the times and either
*It held up* or what went wrong: a child in line twice or never picked up, two confirmations counted, boards that disagree, or
changes taking over 5 seconds to reach them. If it's cut off, `--remove` takes the made-up people out. The boards run the app's own
code, not phones: still do a real drill, with the paper backup in `schools/khroyals/guides/car-line-team.md`.

**Admins:** `patguettler@gmail.com` is a director. Directors manage everything in
Admin portal → **People & access**: tap a person to add/remove a director (several allowed, never
zero — add the replacement before stepping down) or give them a role or single permissions
(staff and parents); the Admin roles tab creates roles with chosen permissions. For a fresh project
(or if every director left), run `node scripts/supabase_setup.mjs --director=email`
after that person has logged in once. Demo accounts never get admin powers.

**Accounts & email:** sign-in is an emailed 6-digit code (`signInWithOtp` →
`verifyOtp`, code length 6, valid 10 minutes). On Supabase's built-in email
(free plan) the template can't be changed, so the email shows a *sign-in button*
instead of the code, and only **2 emails/hour** go out for the whole project.
**Fix:** Dashboard → Authentication → Emails → **SMTP Settings** → enable custom
SMTP (e.g. Gmail: `smtp.gmail.com`, port 465, your address, a Google *App
Password*), then re-run `node scripts/supabase_setup.mjs` — it switches the
templates to show `{{ .Token }}`. Raise the email rate limit under Authentication →
Rate Limits. Emailed links still work as a fallback (`app/+native-intent.tsx`,
`app/auth.tsx`).

### Android Auto (car line)

Parents see the car line on the car's screen: each child's status (not checked
in, waiting with their place in line, picked up), an **I'm here** button and an
**On my way** one (then **Not coming**).
It's an Android-only local module, `modules/car-line` (car app library, IOT
category); the phone app gives it a car pass at sign-in (`src/carline/carPass.ts`)
that can only show and check in that parent's children, and say when they'll arrive.

- **Sideloaded APKs:** Android Auto hides apps that didn't come from the Play
  Store. On the phone: Android Auto settings → scroll down → tap **Version** 10
  times → ⋮ → **Developer settings** → turn on **Unknown sources**.
- **Try it without a car:** Android SDK Manager → SDK Tools → *Android Auto Desktop
  Head Unit Emulator*; in Android Auto's developer settings choose **Start head unit
  server**, then `adb forward tcp:5277 tcp:5277` and run `desktop-head-unit`.
- **CarPlay** is its own part ([§8](#8-carplay)); it doesn't use the car pass.

### Sign-in safety

Every deploy turns **Confirm email** on (Supabase → Authentication → Providers → Email) and fails if it can't: never
turn it off, or anyone can register an unused address with a password and be signed in without reading its mail. A new
account's code arrives in the "Confirm signup" email, so check one new sign-up after changing templates or SMTP.
Sign-in links may return only to the addresses in `REDIRECTS` (`scripts/supabase_setup.mjs`), which every deploy writes
back over the dashboard's list. For local web testing against a project with no real accounts, run the setup with
`DEV_REDIRECT_URL=http://localhost:8081`.

### One sign-in per account

Logging in signs the account out on every other phone and computer, and each sign-in works only from its device
(README → One device at a time; AGENTS.md has the parts). The migration points PostgREST at the check
(`alter role authenticator set pgrst.db_pre_request = 'app.check_request'`); if it warns that it couldn't, run that line
and `notify pgrst, 'reload config';` in the SQL editor. `scripts/supabase_setup.mjs` keeps access tokens to 10 minutes
on every deploy (`setSessionLimits`), since Realtime and Storage only notice a signed-out device when its token runs out.

A computer next to the phone links with a code from the phone (My profile → Use on a computer) for the rest of the day,
without signing the phone out. End every link for someone: `update app.linked_sessions set expires_at = now() where user_id = '<id>';`

- Turn it off at once (something's wrong): `update app.settings set value = 'off' where key = 'one_session';`
- Refuse apps that never claim (after everyone has updated): set `one_session_strict` to `'true'`.
- Sign someone out everywhere: `delete from app.active_sessions where user_id = '<id>'; delete from auth.sessions where user_id = '<id>';`

### What a phone keeps

The sign-in and what the app keeps for when there's no signal are encrypted on the phone (`src/api/vault.ts`; the rules are in
AGENTS.md). The tests stand in for the phone's own encryption, so **try it on a phone or emulator** after changing `vault.ts` or
updating `expo-crypto`, `expo-secure-store` or AsyncStorage: install the new build over the last one without signing out, open it,
close it completely and open it again. It must still be signed in, with a connection and in airplane mode. The first start proves
little, since what was just encrypted is still in memory; the second one reads it back.

### Emails from the app (car line pickups)

When staff mark a child picked up, each parent gets an email a minute later (an undo
cancels it). They're sent by the `send-email` Edge Function through **Resend**:

1. Supabase → Edge Functions → **Secrets**: add `RESEND_API_KEY` (a Resend key for a
   verified domain). Never put it in the repo.
2. The sender is `app.settings.email_from` (default
   `Kingdom Heights Car Line <noreply@keytrainlearning.com>`; change it to an address on
   the verified domain).
3. `node scripts/supabase_setup.mjs` deploys the function; pg_cron (`send-email` job)
   runs it every minute.
4. A try that was cut short, or that Resend refused for now, goes again by itself: ten times at most, over about 16 hours,
   under the same message id, so nobody gets it twice. When one can't be sent, IT, administrators and directors get a notice
   (at most one a day) with what Resend said. Look at the queue: `select status, attempts, error, count(*) from
   app.email_queue where status <> 'sent' group by 1, 2, 3;`. Once the cause is fixed, one from the last few hours can go
   again: `update app.email_queue set status = 'queued', attempts = 0, first_try = null, send_after = now() where id = '…';`

### Files nobody uses

The `remove-files` Edge Function deletes stored files no record uses any more (a replaced doctor's note, work from a
deleted assignment, photos whose upload was cut off). pg_cron wakes it every 10 minutes when something is due
(`remove-files` job) and looks for uploads that were never saved once a day (`find-unused-files`). Ones it can't delete
stay on the list with the reason: `select bucket, tries, last_error, queued_at from app.unused_files where tries > 3;`

Every bucket the app uses is covered, so deleting an account takes its photo, listings' photos and messages' files with it.

### Google and Apple sign-in

The sign-in screen shows **Continue with Apple** (iPhones) and **Continue with Google**
(iPhone, Android, web) above the email code, but only for providers switched on in
Supabase: the app asks `/auth/v1/settings` each time. Switching one on or off needs no new
build. Someone whose Google or Apple email matches their account lands in that account;
anyone new waits for the office to approve them, as with the email code.

**Apple** (Sign in with Apple, on the iPhone's own sheet):

1. Apple Developer → Identifiers → `com.khroyals.app`: **Sign In with Apple** is ticked.
   The TestFlight script's automatic signing turns it on; check it's there.
2. Supabase → Authentication → Sign In / Providers → **Apple**: enable it and put
   `com.khroyals.app` in **Client IDs**. The secret key is only for Apple sign-in on the
   web or Android, which the app doesn't offer.

**Google** (in the phone's browser, then back to the app):

1. Google Cloud console → APIs & Services → **OAuth consent screen**: app name KH Royals,
   a support email, and add the Supabase project's domain (`<project>.supabase.co`, from
   `supabaseUrl` in app.json) as an authorized domain. Publish it.
2. **Credentials** → Create OAuth client ID → **Web application**, with the authorized
   redirect URI `https://<project>.supabase.co/auth/v1/callback`.
3. Supabase → Authentication → Sign In / Providers → **Google**: enable it and paste the
   client ID and secret. Never put the secret in the repo.

Authentication → URL Configuration already allows `khroyals://**` and
`https://royalrockinapps.github.io/khroyals/**`, where the app comes back after signing in.

### Event tickets: card payments and Wallet passes

Activity leaders sell tickets for an event (Activities → the event → *Sell tickets*); parents,
staff and Family accounts buy them and keep them in **My Tickets**. One Edge Function,
`tickets` (deployed without JWT verification; each route checks for itself), handles Stripe
Checkout, Stripe's webhook and the Wallet passes. Each part switches on when its secrets are
set (Supabase → Edge Functions → **Secrets**, or `supabase secrets set NAME="$(cat file)"`);
the app asks `/functions/v1/tickets/setup`, so no new build is needed. Never put any of these
in the repo. Until Stripe is set up, only free tickets can be issued.

**Stripe** (card, Apple Pay and Google Pay on Stripe's own page), with the school's account:

1. Developers → API keys: the secret key → `STRIPE_SECRET_KEY`. Start with the test-mode key
   (`sk_test_…`) and pay with card `4242 4242 4242 4242`.
2. Developers → Webhooks → Add endpoint
   `https://<project>.supabase.co/functions/v1/tickets/stripe` for the events
   `checkout.session.completed`, `checkout.session.expired`,
   `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `charge.refunded` and `refund.failed`;
   its signing secret → `STRIPE_WEBHOOK_SECRET`.
3. Settings → Payment methods: cards, Apple Pay and Google Pay on. Going live means swapping
   both secrets for the live-mode ones (and a live webhook).
4. Refunds are made in the app: Sell tickets → an order → *Refund* (some tickets or all), or *Refund everyone* once the event is
   cancelled. The tickets stop working at once and the money goes back to the card through Stripe; if Stripe can't be reached,
   the function tries again every few minutes. Refunding a whole payment in Stripe's dashboard voids its tickets too, but part of
   one doesn't, so use the app for that. When a payment comes through after its seats were sold to someone else, no ticket is
   given: the buyer is told, and the activity's leaders get *Refund needed* in the same list.
5. Before selling, try it in test mode: pay; cancel, and see the seats come back; start over in a second tab; let a payment
   page run out (31 minutes); send a webhook again from Stripe (Webhooks → the event → Resend); then refund one ticket, a whole
   order, and one in Stripe's dashboard, and see each stop working at the door. Seats come back only once
   Stripe says the payment page is closed; if a webhook is missed, the function asks Stripe itself every few minutes.

**Apple Wallet** (Add to Apple Wallet in My Tickets):

1. Apple Developer → Identifiers → + → **Pass Type IDs**: `pass.com.khroyals.tickets`.
2. Make its certificate (a CSR from Keychain Access), download it, open it in Keychain Access
   and export it with its key as `pass.p12`. Then
   `openssl pkcs12 -legacy -in pass.p12 -clcerts -nokeys -out pass-cert.pem` and
   `openssl pkcs12 -legacy -in pass.p12 -nocerts -nodes -out pass-key.pem`.
3. Apple's WWDR G4 intermediate (apple.com/certificateauthority, `AppleWWDRCAG4.cer`):
   `openssl x509 -inform der -in AppleWWDRCAG4.cer -out wwdr.pem`.
4. Secrets: `APPLE_PASS_TYPE_ID` (`pass.com.khroyals.tickets`), `APPLE_TEAM_ID`,
   `APPLE_PASS_CERT` (pass-cert.pem), `APPLE_PASS_KEY` (pass-key.pem), `APPLE_WWDR_CERT`
   (wwdr.pem), and `APPLE_PASS_KEY_PASSWORD` only if the key has one. Delete the .pem files
   afterwards.

**Google Wallet** (Save to Google Wallet in My Tickets):

1. pay.google.com/business/console → Google Wallet API: the issuer account's **Issuer ID** →
   `GOOGLE_WALLET_ISSUER_ID`.
2. Google Cloud: enable the Google Wallet API, make a service account and a JSON key for it,
   and add the service account's email as a user in the Wallet console. The whole JSON key →
   `GOOGLE_WALLET_SERVICE_ACCOUNT`.
3. Until Google grants publishing access (request it in the Wallet console), only the
   issuer's test accounts can save passes.

### Student records (FACTS, Blackbaud, OneRoster)

The Student app reads each record live through the `student-records` Edge Function and never keeps it (README →
Student records). Only test accounts' made-up records are served today (the `sample` provider). After the migration
that switched to live reads (`20261202000097_student_records_live.sql`) reaches a project, load the test accounts'
records again, since the old copies are gone:

```bash
SUPABASE_ACCESS_TOKEN=… node scripts/presentation_data.mjs --parent <email> --student <email> --senior <email> --only student
```

**Connecting a school's system** (each school's own project; `SCHOOL=wca` for WCA). `scripts/student_system.mjs` sets
the system's keys as Edge Function secrets from environment variables of the same names, signs in and counts what the
system has, saves the system (the name and families' portal the Student app shows) and runs the roster sync, printing
the students it couldn't match (fix their name or birthday in Admin portal → Students and run it again) and the
teachers with no staff account under that email. It's safe to run again: with no options it shows where things stand.
The systems it knows, their keys and addresses are in `supabase/functions/student-records/systems.ts`. The
`student-records` function must be deployed first (every push to main does it).

```bash
# FACTS (keys from FACTS SIS → System → Configuration → SIS Integrations → OneRoster → API Export)
FACTS_CLIENT_ID=… FACTS_CLIENT_SECRET=… SUPABASE_ACCESS_TOKEN=… SUPABASE_SERVICE_ROLE_KEY=… node scripts/student_system.mjs --system=facts
# Blackbaud (its portal is the school's own address)
BLACKBAUD_CLIENT_ID=… BLACKBAUD_CLIENT_SECRET=… BLACKBAUD_SUBSCRIPTION_KEY=… … node scripts/student_system.mjs --system=blackbaud --portal-url=https://<school>.myschoolapp.com/app#login
# Any other OneRoster 1.1 system (PowerSchool, Infinite Campus, …)
ONEROSTER_TOKEN_URL=… ONEROSTER_URL=…/ims/oneroster/v1p1 ONEROSTER_CLIENT_ID=… ONEROSTER_CLIENT_SECRET=… … node scripts/student_system.mjs --system=oneroster --name="PowerSchool" --portal-url=https://…
# Where things stand; sign in and count only; sync now
… node scripts/student_system.mjs
… node scripts/student_system.mjs --check
… node scripts/student_system.mjs --sync
```

After that the sync runs each night (pg_cron, 2:40 a.m. Central in winter). FACTS's published API (its OneRoster API) has
class rosters only, no grade book, so FACTS families keep reading grades in the FACTS Family Portal; reading FACTS grades
would need FACTS's SIS API with Gradebook access, which FACTS gives through its integration team.

**Moving to another system** (Kingdom Heights from FACTS to Blackbaud in 2027–28): run it with the new system and
`--switch` (without it, it only says what would happen). It checks the new keys before anything else: if they don't
work, the system, links and class sections stay as they were (the keys it was given stay set, so run it again with the
right ones; the same goes for refreshing a system's keys). Then it saves the new system, syncs it (each student moves to their new id by name and birthday; their missing-work
and grade alerts start over, so nothing old is announced), and once every student matched, empties the old system's
class sections (their history stays; delete them in Admin portal → Classes when nobody needs them), removes its leftover
links and deletes its keys. If some students didn't match, fix them and run it again with `--switch` (or add `--retire`
to finish anyway; those students lose their link). The app needs no new version: the system's name and portal come from
the server (until a system is set up there, the Student app links to the school's own `familyPortal` in
`schools/<id>/school.ts`). `--system=none --switch` disconnects (links and sections stay).

Connecting Blackbaud's school suite needs, from Blackbaud and the school:

- A SKY developer account with the app registered (its application ID and secret) and a SKY API subscription key
  (sent as `Bb-Api-Subscription-Key`).
- The school's approval of the app in Blackbaud Education Management, and a decision on how it signs in: a school
  account with the Grade Book Manager and Attendance Manager roles connected once (the server reads any student), or each
  family linking its own Blackbaud account (the server only reads that family's children; Blackbaud's graded
  assignments for a student need the Student or Parent role).
- For the nightly class sections: a OneRoster key and secret from Education Management's OneRoster settings
  (client credentials, `https://oauth2.sky.blackbaud.com/token`, scopes `roster.readonly` for classes, teachers and
  enrollments and `roster-demographics.readonly` for birthdays, which `sis_link` matches on;
  `https://api.sky.blackbaud.com/afe-rostr/ims/oneroster/v1p1`), handed to `sis_link` and `sis_roster_import`. Confirm
  with Blackbaud that OneRoster calls take the subscription key header and the scopes on the token request
  (`systems.ts` sends both); `--check` shows whether they work.

What the provider would read: a class's grades with *Assignment grade list* (Academics API,
`/afe-edaca/v1/assignments/grades?section_id=…`, Grade Book Manager, in preview), or per student with *Academics graded
assignments for student* (`/school/v1/academics/{student_id}/{section_id}/gradedassignments?marking_period_id=…`,
which also gives the class's own average); attendance from *Schedules – meetings for a student*
(`/school/v1/schedules/{student_id}/meetings?start_date=…&end_date=…`); grading periods from the terms. Access tokens
last an hour. Per Blackbaud's community forum (confirm with Blackbaud): the refresh token changes each time it's used and
the old one stops working, so keep the latest in the database under a lock, never in function secrets; and the standard
plan allows about 25,000 calls a day. A dashboard costs one call per class plus attendance, and the hourly alert sweep should use the grade list's
`missing=True` and `last_modified` filters rather than reading every student. Keys and tokens never go in the repo.

## 6. Refresh the school website content

```bash
pip install beautifulsoup4
npm run import-site        # re-scrapes khroyals.com into schools/khroyals/content/site/
npm run import-site-wca    # re-scrapes wca-hsv.org into schools/wca/content/site/
npm run typecheck && npm test
```

### Update the handbook

When the school publishes a new edition of the Student / Parent Handbook (a new PDF, usually each summer):

```bash
swift scripts/import_handbook.swift "<the new PDF's link>"     # Mac only; SCHOOL=wca for WCA
npm run handbook:check                                       # SCHOOL=wca for WCA
```

The import rewrites `schools/<school>/handbook.ts` (don't edit it by hand). The Handbook app shows it as the
table of contents in `schools/<school>/handbookOutline.ts`: each section's title and the line it starts at.
`handbook:check` lists every section with its page and says what to change there:

- **Not found**: the section's starting line isn't in the new text (renamed or reworded). Set its `starts` to
  the line it begins with now; the check suggests the closest lines. If it's gone from the handbook, delete it.
- **In the PDF's contents but in no section**: probably a new section. Add it in its place (order matters:
  sections are found one after another), or, if it has no heading of its own, list it in the `includes` of the
  section that holds it.

Then `npm test` (tests/handbook.test.ts fails the same way while a section is missing) and commit both files.
Until the outline is fixed the app still works: a section that isn't found just stays inside the one before it.
The web app has the new edition as soon as it's pushed; phones get it with the next app build (TestFlight and the
APK), since the handbook is built into the app.

## 7. Push notifications

The app asks permission to show notifications after sign-in, and the school's
notifications always reach the bell page. Making them buzz the phone needs an Expo
project per school holding Apple and Google push credentials. One-time setup, by whoever
owns the team's (free) Expo account:

```bash
npx eas-cli@latest login
SCHOOL=<id> npx eas-cli@latest init --account <owner>   # creates @<owner>/<slug>
SCHOOL=<id> npx eas-cli@latest credentials -p ios       # Push Notifications → set up a push key (signs in to Apple)
SCHOOL=<id> npx eas-cli@latest credentials -p android   # upload the Firebase (FCM V1) service account key
```

`credentials` needs the repo's `eas.json` (its one `production` profile is only for these
commands; the apps are built locally and in GitHub Actions, never on EAS). To see what Expo
holds without changing anything, run `credentials -p ios` and answer No to the Apple sign-in:
it lists the bundle ID's credentials, including the push key, before its menu (then Exit).

`init` writes the project id and owner into the shared `app.json`: move them to
`schools/<id>/app.json` (`extra.eas.projectId` and `owner`; `tests/schools.test.ts`
fails otherwise) and commit them (not secrets). KH Royals is `@b2mustangs-team/khroyals`
(created 2026-12-03, with its Apple push key and its Firebase project `kh-royals`); WCA has
none yet.

**Order matters on iPhone:** a build with the project id registers phones for pushes
whether or not Expo has the Apple push key, and the alert send screen and Emergency
alerts card then count those phones as set up. So put the push key in Expo before the
next iPhone build goes out. Android counts as set up only once the build has the
school's `google-services.json` (`pushConfigured`).

- **iPhone:** the iOS project already has the Push Notifications entitlement
  (`aps-environment`, from the expo-notifications plugin), and Xcode's automatic
  signing turns the capability on for the app ID. Expo stores push credentials per
  bundle ID, so a developer test build (`IOS_BUNDLE_ID=com.khroyals.app.dev`) needs
  `credentials -p ios` run with that variable set too; it can reuse the same key.
- **Android:** a Firebase project per school (console.firebase.google.com; Analytics and
  Gemini can stay off) with an Android app for the school's package. Its
  `google-services.json` goes in `schools/<id>/`, named by `android.googleServicesFile` in
  the school's `app.json`; it's client config that every APK carries, so it's committed
  (`tests/schools.test.ts` checks it's the school's own). The **service-account key**
  (Project settings → Service accounts → Generate new private key) is a secret: it goes
  only into Expo (`credentials -p android` → Google Service Account → *Manage your Google
  Service Account Key for Push Notifications (FCM V1)* → *Set up…* → its path), then into
  your keys folder, never the repo. An Android emulator gets real pushes if its system
  image has Google Play (`google_apis_playstore`), so `push.ts` registers it like a phone
  (an iPhone simulator never does). Build a local APK (`SCHOOL=<id> CI=1 npx expo prebuild
  --platform android --no-install`, then `./gradlew assembleRelease` in `android/`) and
  `adb install` it. Set `hw.keyboard=yes` in the emulator's `config.ini` before it starts,
  so your keyboard types into it.
  A notification's small icon is drawn from the shape alone, so each school has a white
  silhouette of its logo (`schools/<id>/assets/notification-icon.png`, made from its adaptive
  icon by `python3 scripts/notification_icon.py schools/<id>`, needs Pillow) and the logo's
  color, both set for `expo-notifications` in the school's `app.json` (`tests/schools.test.ts`).

Then rebuild the app, sign in and allow notifications. Test by sending an announcement
(Announcements, or the bell page → *Send an announcement*), or with another account (Dibs on a Marketplace post). Until
this is done, notifications are queued, shown under *Sent recently* and on the bell
page, but not delivered to phones. On the simulator, see a push with
`xcrun simctl push booted com.khroyals.app payload.apns` (data goes under `"body"`).

## 8. CarPlay

The iPhone app is a CarPlay **driving task** app: on the car's screen, a parent
sees today's car line for their children, with pickup numbers, and taps *I'm here*
(or checks in one child, or cancels a check-in), or *I'm on my way* before that. The car line notifications ("You're checked
in", "The car line is open") show on CarPlay too. Parts:

- `modules/carplay/`: a local Expo module (Swift). It owns the CarPlay scene and
  draws a list (CPListTemplate) with alerts to confirm or report something.
- `src/carplay/screen.ts` decides what the list shows, and `src/carplay/controller.ts`
  loads it and handles taps with the same sign-in and car line functions as the phone
  (`carline_announce` with the phone's location, so the server's radius check applies).
  Sign-in happens on the phone; CarPlay only shows "Sign in on your iPhone". Unlike
  Android Auto (`modules/car-line`), CarPlay runs in the app's own process, so it uses
  the signed-in session rather than a car pass.
- `plugins/withCarPlay.js` adds the CarPlay scene to Info.plist and a
  `CarPlaySceneDelegate` to AppDelegate.swift. That delegate starts React Native
  when CarPlay launches the app without its phone window.

**Try it in the simulator** (works now, before Apple's approval: simulator builds
use `plugins/carplay/Simulator.entitlements`):

```bash
npx expo run:ios
```

In the Simulator: *I/O → External Displays → CarPlay*, then open KH Royals on the
CarPlay screen. Sign in on the simulated iPhone first.

**Getting Apple's approval.** CarPlay apps need an entitlement Apple grants per team:

1. The team's Account Holder or an Admin requests it at
   https://developer.apple.com/carplay (*Request a CarPlay entitlement*), choosing
   the **Driving Task** category. Describe the feature plainly: during school pickup
   the parent, sitting in the car line, taps one button on the car's screen so the
   staff on duty know they've arrived; it shows only their children's pickup status.
   No video, no typing, no browsing.
2. When Apple approves, enable **CarPlay Driving Task** for the app ID
   (`com.khroyals.app`, and any test ID such as `com.khroyals.app.dev`) under
   *Certificates, Identifiers & Profiles → Identifiers → (app ID) → Capabilities*
   (it may be under *Additional Capabilities*). Then let Xcode refresh the
   provisioning profiles.
3. Build for iPhone with the entitlement turned on:

   ```bash
   CARPLAY_ENTITLEMENT=1 npx expo prebuild --platform ios --clean
   ```

   (add `APPLE_TEAM_ID` / `IOS_BUNDLE_ID` as in section 3 for a test build). Without
   `CARPLAY_ENTITLEMENT=1` the iPhone app builds as before, with no CarPlay. Signing
   fails if it's set before Apple approves, because the profile can't include the
   entitlement.
4. Test in a car, or with Apple's CarPlay Simulator for Mac (*Additional Tools for
   Xcode*) and an iPhone connected by cable.
5. In App Store Connect, tell App Review the app supports CarPlay, how to reach it,
   and give them a demo parent account with linked children.

Driving task apps may only use a few simple templates with shallow navigation, and
nothing that needs reading at length; Apple's *CarPlay Developer Guide* lists the
current limits. This app uses one list plus alerts. Check the guide before adding
screens to `src/carplay/screen.ts`.

## 9. TestFlight (iPhone testers)

The app is `com.khroyals.app` in App Store Connect, on the Apple team **Never Ending
Technology, Inc.** (`NH4U6X4G8C`). iPhone builds are uploaded from a Mac (CI only
builds Android):

```bash
APPLE_TEAM_ID=NH4U6X4G8C scripts/testflight.sh "What to test in this build"
```

- **Handing builds to testers:** with an App Store Connect API key in the
  environment (`ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_PATH` = the `.p8` file, kept
  outside the repo), the script then waits for Apple to process the build, sets the
  optional "What to Test" note, adds it to every external tester group and submits
  it for Beta App Review when Apple asks. Make the key under **Users and Access →
  Integrations → App Store Connect API** (App Manager access is enough). For a build
  already uploaded: `node scripts/testflight_distribute.mjs <build number> [--note
  "…"] [--groups "Core 4"] [--notify]` (or `TESTFLIGHT_GROUPS="Core 4"` for the script). Without a
  key, add the build to the groups in App Store Connect yourself. Apple won't take
  emoji in the note, so the script leaves them out.
- **Testers get a build only with `--notify`:** so frequent builds don't flood testers'
  inboxes, the script turns off Apple's "new build available" email and push for each build
  (`autoNotifyEnabled`). Apple ties that to handing it out: for external groups such as Core 4,
  a build nobody is notified about waits at **Ready to Test** after approval and testers don't
  get it. Send a build testers should have with `--notify` (or `TESTFLIGHT_NOTIFY=1` for the
  script); running `testflight_distribute.mjs <build> --groups "Core 4" --notify` later sends
  a waiting build (like **Notify Testers** in App Store Connect). Testers who want no emails at
  all can turn off Email Notifications on the app's page in the TestFlight app. Apple's own
  emails to the App Store Connect account ("has completed processing") can't be turned off.
- **Signing and uploading:** with the key set, Xcode signs and uploads with it (an
  Admin key also lets it make the distribution certificate and profile). Without
  one, Xcode must be signed in (**Settings → Accounts**) to an account on that team
  with the Admin or App Manager role; when that sign-in lapses, the upload fails with
  "Failed to Use Accounts".
- The script runs a clean prebuild with the real app ID, archives, and uploads. Each
  upload gets a new build number from the date and time (`2026.1019.1432`); set
  `IOS_BUILD_NUMBER` to choose one. Android's version is `1.<build>` from the pipeline's run number (`APP_BUILD_NUMBER`, `app.config.js`); the iPhone app stays version 1.0 (`ios.version`), so Apple reviews it once and passes later builds at once. Keep the date-and-time build numbers for it: they must keep going up within 1.0.
- It replaces your test-phone setup in `ios/`; prebuild again with
  `IOS_BUNDLE_ID=com.khroyals.app.dev` (§3) before the next test-phone build.
- `app.json` declares that the app only uses standard encryption (HTTPS), so
  builds skip the export compliance question.
- Apple takes 10–30 minutes to process a build. Then, in **TestFlight**:
  - **Internal testing:** add people who are users on the App Store Connect team
    (up to 100). No review; they get each build right away.
  - **External testing:** a group with email invites or a public link (up to
    10,000). The first build of each version goes through Beta App Review
    (about a day), which needs "What to Test" notes and a way for the reviewer to
    sign in. Sign-in is by emailed code, so either point them at the signed-out
    screens or give them a review account with no admin powers.
  - Testers install the **TestFlight** app and accept the invite. Builds expire
    after 90 days.
- Testers sign in with an emailed code, and Supabase's built-in email only sends a
  few an hour, so invite testers a few at a time until custom email (SMTP) is set
  up. New accounts wait until an admin approves them in the admin portal.
- Push notifications reach TestFlight installs only after the Expo push setup in §7.
  CarPlay stays off until Apple grants the entitlement (§8).

### Google Play (Android)

Play takes an App Bundle (`.aab`) signed with an **upload key**; the APKs from CI carry React Native's development key, which
anyone has, so they're for testers only. **Once per school**, on the computer of whoever keeps its Play account:

```bash
keytool -genkeypair -keystore khroyals-upload.jks -alias upload -keyalg RSA -keysize 4096 -validity 10000
```

Keep the file and its password with the school's other keys (a password manager and one offline copy), never in the repo (git
ignores `*.jks`). In the Play Console choose **Play App Signing** with a key Google makes: Google then signs what people install,
a lost upload key can be replaced, and the app can move to another account later.

Make the `google-play-khroyals` environment (Settings → Environments; deployment branches: `main` only) and give it the key
as three secrets: `ANDROID_UPLOAD_STORE_BASE64` (`base64 -w0 khroyals-upload.jks`; on a Mac `base64 -i`),
`ANDROID_UPLOAD_STORE_PASSWORD` and `ANDROID_UPLOAD_KEY_ALIAS` (`upload`).

**The first release of a new app goes in by hand:** Actions → **Google Play build** → Run workflow with *Send to internal
testing* unticked, download the `.aab` from the run, and upload it under Testing → Internal testing.

**After that the workflow uploads it.** Once per school:

1. In [Google Cloud Shell](https://shell.cloud.google.com), signed in as the Play account's owner, run
   `scripts/play_access.sh` (`SCHOOL=wca` for the other school; `PROJECT=…` if the project name is taken). It makes a service
   account that only this repository's `google-play-<school>` environment on `main` can act as (Workload Identity Federation),
   so **there's no key to store or leak**.
2. Run the two `gh variable set` commands it prints.
3. Play Console → Users and permissions → Invite new users: the service account's email, on that app only, with **Release apps
   to testing tracks** and nothing else. Production releases stay a person's click.

Then Actions → **Google Play build** → Run workflow builds and puts it on internal testing (`scripts/play_upload.mjs`). While
the app has never been published, Google only takes a **draft** release: the run says so, and you roll it out in Play Console.

To build on a Mac instead, set the environment variables at the top of `scripts/play_build.sh`, with an `APP_BUILD_NUMBER`
higher than any Play has. It checks the finished file isn't signed with the development key.

**Android testers uninstall the APK first:** Android refuses an update signed with a different key. They sign in again after.
Push notifications need nothing new (Firebase goes by the package name).

## 10. Critical alerts (loud on staff phones)

Critical alerts go to every teacher and staff member and always push, whatever their
settings or quiet hours. How loud they are on an iPhone depends on Apple:

- **Now (no approval needed):** they arrive as **Time Sensitive** notifications, which
  break through Focus modes but not the silent switch. The app has the Time Sensitive
  entitlement already; Xcode turns the capability on when it signs.
- **After Apple approves:** they ring even on silent and Do Not Disturb.
  1. Request the **Critical Alerts** entitlement for `com.khroyals.app`
     (https://developer.apple.com/contact/request/notifications-critical-alerts-entitlement/). Explain that it's for school
     emergencies (lockdowns, severe weather) sent only to staff by the administration.
  2. Once granted, build with `CRITICAL_ALERTS_ENTITLEMENT=1` (prebuild, test phone and
     `scripts/testflight.sh`; signing fails before Apple grants it).
  3. When that build is out, turn the loud level on for pushes:
     `update app.settings set value = 'on' where key = 'critical_alerts';`
     Staff are then asked once to allow critical alerts.
- **Android:** alerts use the "Emergency alerts" channel (`src/alerts/loudness.ts`): max
  importance, shown on the lock screen, and the sound plays at **alarm volume**, so silent and
  vibrate mode don't mute it. Ringing through Do Not Disturb needs Do Not Disturb access for the
  app (`ACCESS_NOTIFICATION_POLICY`): staff are asked once after sign-in, and Profile →
  Emergency alerts shows what's on and opens the setting.
- The send screen shows how many of the staff an alert goes to have a phone set up for pushes (`alert_reach`), and
  Profile → Emergency alerts tells each person whether theirs is. With none set up, an alert reaches only people with
  the app open.
- **Did it get there?** `send-push` keeps every push's Expo ticket (`app.push_receipts`) and asks what Apple or Google did
  with it: within a minute or so for an alert, after 15 minutes for the rest. The roll call shows it beside everyone who
  hasn't answered: *Push sent* (Apple or Google took it for the phone, not that it rang or that anyone saw it), *Push on its
  way*, *Push not confirmed*, *Push didn't get through*, or *No phone set up for alerts*. An alert that failed for a passing
  reason goes out again by itself for its first 15 minutes. A phone that dropped the app stops counting, and when Apple or
  Google refuses the school's push key (revoked, or replaced in Expo), IT, administrators and directors get a notice once a
  day and the send screen stops counting those phones: replace the key in Expo (§7).
- **No answer?** The app is never the only way to check on someone. The roll call says to go by radio, by phone or in person,
  as the school's emergency plan says; settle with the school who does that, and from which list, before relying on alerts.
- **Drill it** on real phones before relying on it, telling staff first that it's a drill (an alert goes to every teacher and
  staff member): one iPhone and one Android with the app closed (*Push sent*, and it rings), one with notifications turned
  off for the app (*No phone set up*), one in airplane mode (*Push sent*, no answer, and it shows once back online), and one
  that answers. Compare what each phone did with what the roll call said, then practice the no-answer steps.
- **Web:** no pushes. While the app is open in a tab, an alert covers the page, beeps, flashes the tab's title and shows
  as the browser's notification once allowed (Profile → Emergency alerts). A closed tab gets nothing.
- Phones only get any of this after the push setup in §7; until then alerts still fill
  the screen when the app is open and land on the bell page.

## 11. Not set up yet

Open work, and who owns each item, is tracked in [ROADMAP.md](ROADMAP.md).
