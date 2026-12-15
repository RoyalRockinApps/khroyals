# Ratings and declarations: KH Royals

Apple's age rating and export questions, and Google Play's **App content** page (Policy → App content), each
answered for KH Royals. Answers marked **Decide** need the school's call before submitting.

## Apple

### Age rating

| Question | Answer |
|---|---|
| Parental controls | No |
| Age assurance | No |
| Unrestricted web access | No. Links open the school's own pages and documents in an in-app browser with no address bar |
| User-generated content | Yes. Chats, posts and photos, among approved accounts only, with moderators who can remove posts and stop someone posting |
| Messaging and chat | Yes |
| Advertising | No |
| Violence (cartoon, realistic, graphic), sexual content or nudity, profanity, horror or fear themes, alcohol, tobacco or drugs, mature or suggestive themes | None |
| Medical or treatment information | None. The app keeps a few health notes for the school (allergies, nurse visits), but gives no medical information |
| Simulated gambling, real gambling, contests, loot boxes | No |
| Made for Kids | No. Don't choose the Kids category: it bans outside links and needs a parental gate |

Apple works out the rating from these answers. The user content and messaging answers may set it above 4+.

### Other questions

| Question | Answer |
|---|---|
| Export compliance (encryption) | Standard HTTPS only, so it's exempt. `ITSAppUsesNonExemptEncryption` is already false in the build, so Apple doesn't ask each time |
| Content rights | No third-party content without rights |
| Sign in with Apple (guideline 4.8) | Only needed if Google sign-in is offered. Both are built; switch on Apple's with Google's |
| Account deletion (guideline 5.1.1(v)) | In the app: My profile → Delete my account, also on the Waiting for approval screen |
| Distribution | **Decide:** a public App Store listing, or Apple's *unlisted* distribution (a normal App Store app that opens only from a link the school shares; request it from Apple before release). See ROADMAP → Open decisions |

## Google Play: App content

| Declaration | Answer |
|---|---|
| Privacy policy | https://www.khroyals.com/app-privacy |
| Ads | No, the app has no ads |
| App access | All functionality is restricted. Instructions: see [review-notes.md](review-notes.md#google-play-app-access). **Decide** how reviewers sign in (below) |
| Content rating (IARC questionnaire) | Category: **Social / Communication** (users chat and share photos). Violence, fear, sexuality, language, controlled substances, gambling, crude humor: No. Users can interact: **Yes**. Shares the user's location with other users: **Yes** (staff's emergency-alert answers appear on the Alert map for alert senders). Digital purchases: **No** (event tickets are for real-world events). Unrestricted internet access: **No**. Expect Everyone / PEGI 3 or close to it, with "Users Interact" and "Shares Location" |
| Target audience and content | **Decide:** see below |
| News app | No |
| COVID-19 contact tracing and status | No |
| Data safety | See [privacy.md](privacy.md#google-play-data-safety) |
| Government app | No |
| Financial features | None |
| Health | No health features (the app isn't a health or medical app) |
| Advertising ID | No (Android 13+ asks whether the app uses it: it doesn't) |

### Target audience

Most people using the app are parents and staff (18+). Students get a login only from their parents or the office,
and Tell Someone and the Planner are for students of every grade, so some students under 13 may use it.

- **If students under 13 will have logins:** choose the age groups honestly (include 5 and under through 12) as a
  mixed audience. Google's Families Policy then applies: no ads (none), privacy policy (yes), data from children only
  with consent (the school and parents give it; COPPA's school consent), and Google reviews the app against it.
  Background location may get extra scrutiny for a children's audience.
- **If only high schoolers get logins:** choose 13–15, 16–17 and 18 and over, and the Families Policy doesn't apply.

Recommendation: decide with the school who gets a student login, then answer to match. A wrong answer here is
grounds for removal, so don't leave out younger groups that really use it.

### Permissions declarations

The release build asks for these, and Google asks about them:

| Permission | Why | What Google needs |
|---|---|---|
| `ACCESS_BACKGROUND_LOCATION` | Automatic car line check-in (a geofence around the car line notices arrival with the app closed) | **Location permissions declaration**: the feature's description (below), a 30-second video of turning on automatic check-in and arriving, and an in-app prominent disclosure shown before Android's permission prompt. **Blocker:** the app doesn't show one yet (see README) |
| `FOREGROUND_SERVICE_LOCATION` | Not used: geofencing needs no foreground service. It comes in with expo-location | **Remove it** (`android.blockedPermissions`) so no foreground-service declaration is needed |
| `SYSTEM_ALERT_WINDOW` | Not used by the app's features; added by a library | Remove it the same way, then check emergency alerts still take over the screen |
| `ACCESS_FINE_LOCATION`, `CAMERA`, `POST_NOTIFICATIONS`, `ACCESS_NOTIFICATION_POLICY` | Car line, photos and scanning, notifications, emergency alerts through Do Not Disturb | Nothing beyond the Data safety form |

Feature description for the location declaration:

```
KH Royals uses background location for one optional feature, automatic car line check-in. When a parent turns it on, the phone watches for arrival at the school's car line during pickup hours, even when the app is closed or not in use. On arrival, the app checks in the parent's children so staff can bring them out, and shows a notification the parent can use to cancel. The location is sent to the school only at that moment, to confirm the parent is at the car line, and is not tracked or stored as a history. Parents can turn the feature off at any time in the Car Line screen.
```
