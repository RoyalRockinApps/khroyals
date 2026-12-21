# KH Royals: App Store and Google Play release kit

Everything the two stores ask for, for Kingdom Heights' app (`com.khroyals.app`). Text is ready to paste; the
decisions and fixes still needed before submitting are listed first. WCA gets the same kit in `schools/wca/store/`
once it has its own store accounts (ROADMAP).

| File | What's in it |
|---|---|
| [listing.md](listing.md) | Name, subtitle, descriptions, keywords, categories, URLs: everything on the store pages |
| [privacy.md](privacy.md) | Apple's App Privacy answers and Google's Data safety form |
| [app-content.md](app-content.md) | Apple's age rating and export questions; Google's App content declarations, content rating and permissions |
| [review-notes.md](review-notes.md) | Sign-in and notes for Apple's and Google's reviewers |
| [privacy-policy.md](privacy-policy.md) | The app's privacy policy, a draft for the website (both stores need its address) |
| [account-deletion.md](account-deletion.md) | The account deletion page Google needs, a draft for the website |
| `screenshots/`, `graphics/` | Store screenshots, Google's feature graphic and icon (made by `scripts/store_frames.mjs`) |

ROADMAP's Phase 4 says the release starts once penetration testing has passed and the test data is out of live.

## Before submitting

### Blockers in the app (code changes)

| Item | Store | Why |
|---|---|---|
| **Report and Block** for messages and posts | Apple | Guideline 1.2: an app with user content must let people report offensive content and block abusive users. Moderators can remove posts and stop someone posting, but nobody else can report or block. Apple rejects apps without both |
| **Location disclosure before "Allow all the time"** | Google | Google requires an in-app notice before Android asks for background location, saying the app collects location "even when the app is closed or not in use" and for what. The Check in automatically card doesn't say that, and it says "your location isn't shared with the school" although the arrival check sends the position to confirm it. Add a notice before `requestBackgroundPermissionsAsync` and fix the card's wording |
| **Drop unused permissions** | Google | The release APK asks for `FOREGROUND_SERVICE_LOCATION` (unused: geofencing needs no foreground service) and `SYSTEM_ALERT_WINDOW`. Block them in `app.json` (`android.blockedPermissions`) so Google doesn't ask for more declarations, then check emergency alerts still take over the screen |
| **A Play release build** | Google | Play takes an Android App Bundle (`.aab`) signed with an upload key, not the CI's APK signed with the development key (ROADMAP: Google Play release signing). The APK already targets Android 16 (API 36), which meets Play's target level |

### Decisions

| Decision | Options | Where it matters |
|---|---|---|
| How reviewers sign in | A review account with a team-read mailbox (recommended), Sign in with Apple, or a temporary fixed code | [review-notes.md](review-notes.md); both stores |
| Public listing or unlisted | Apple's unlisted distribution keeps the app out of search (link only). Apple may suggest it anyway for an app only one school's families can use | App Store; ask Apple before release |
| Who gets a student login | Decides Google's target audience (under 13 brings the Families Policy) | [app-content.md](app-content.md#target-audience) |
| Google Play account | **Decided Dec 18, 2026:** an organization account owned by Never Ending Technology, Inc. ("NET"; its D-U-N-S), which publishes the app; the listing's developer name is NET's. Google requires the privacy policy to name the developer in the listing, so the policy names NET as the publisher (confirm NET's exact legal name there) | Play Console; [privacy-policy.md](privacy-policy.md) |
| Support email | `info@khroyals.com` is in the listing as a placeholder. Google shows it publicly, so use whoever answers app questions | [listing.md](listing.md) |

### On the school's website

1. **Privacy policy** at `https://www.khroyals.com/app-privacy`, from [privacy-policy.md](privacy-policy.md), after the
   school's (and its lawyer's) OK.
2. **Account deletion** page at `https://www.khroyals.com/app-account-deletion`, from
   [account-deletion.md](account-deletion.md).

Both addresses are already in the listing and forms. If the website uses other addresses, change them in these files.

## Screenshots and graphics

| Store | Needed | Made |
|---|---|---|
| Apple: iPhone 6.9" | 1–10, 1320 × 2868 | 1 of 8 (`screenshots/iphone/`) |
| Apple: iPad 13" | 1–10, 2064 × 2752, because the app runs on iPad | 0 of 8 |
| Google: phone | 2–8, 1080 × 1920 | 1 of 8 (`screenshots/android/`) |
| Google: feature graphic | 1024 × 500 | Done (`graphics/feature-graphic.png`) |
| Google: icon | 512 × 512 | Done (`graphics/play-icon.png`) |
| Apple: icon | 1024 × 1024 | Comes with the build |

The captions are in [screenshots.json](screenshots.json). The **demo build** can only show screens that don't need
the server (the Main Page and website content), so the rest come from the live app signed in as the **test parent**
(sample families and staff, all made up; ROADMAP: sample data on live):

1. On the simulator, sign in as the test parent and open each screen in `screenshots.json`.
2. Save each with `xcrun simctl io booted screenshot --type=jpeg captures/iphone/<capture>.jpg`. Do the same on the
   iPad Pro 13-inch simulator into `captures/ipad/`. Set the status bar first: `xcrun simctl status_bar booted
   override --time 9:41 --batteryState charged --batteryLevel 100`.
3. Check every capture for real names before using it: only the sample people may appear.
4. Run `node scripts/store_frames.mjs khroyals` (add `--chrome` on a Mac without Playwright's browser).

Android screenshots use the iPhone captures with the status bar cut off, unless captures from an Android phone are
put in `captures/android/`.

## In App Store Connect

The app record exists (TestFlight uses it). For version 1.0:

1. **App Information**: subtitle, categories, content rights, age rating ([app-content.md](app-content.md)).
2. **Pricing and Availability**: free, United States.
3. **App Privacy**: privacy policy URL, then the answers in [privacy.md](privacy.md#apple-app-privacy). Publish them.
4. **Version 1.0**: screenshots, promotional text, description, keywords, support and marketing URLs, copyright.
5. **Build**: choose the release build (the TestFlight builds are the same app).
6. **App Review Information**: sign-in and notes ([review-notes.md](review-notes.md)).
7. **Release**: choose manual release, so it goes live when the school is ready to tell families.
8. **Submit for review.**

## In the Google Play Console

1. **Create app**: KH Royals, English (United States), app, free.
2. **Store presence → Main store listing**: text from [listing.md](listing.md), graphics and screenshots.
3. **Store settings**: category and contact details.
4. **Policy → App content**: every item in [app-content.md](app-content.md#google-play-app-content) and the Data
   safety form ([privacy.md](privacy.md#google-play-data-safety)), with the location declaration and its video.
5. **Testing → Internal testing**: upload the `.aab` and try it, then closed testing if the account needs it.
6. **Production**: countries (United States), the release, then send for review.
