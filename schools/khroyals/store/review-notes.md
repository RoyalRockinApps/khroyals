# Notes for the stores' reviewers: KH Royals

Apple's **App Review Information** and Google Play's **App access** both need a way for a reviewer to sign in.
KH Royals opens only for approved accounts, and sign-in is by a code sent by email, which reviewers can't read.

## How reviewers sign in

Decided Jan 1, 2027: a review account with a fixed 8-digit code that works at any time, since Google doesn't accept a code we'd
have to send. It's a made-up parent with two made-up children and no powers, and the database hides everyone else at the school
from it, so groups, boards, photos, the Marketplace and Volunteer are empty or closed there.

Make it, or give it a new code, with `node scripts/review_account.mjs --email=<a mailbox the team reads>`; it prints the code
once. It works for 90 days (`--days=`), and `--end` stops it. Renew it before sending a new version for review. Never put the
email or code in this repository.

**One sign-in per account** applies: a reviewer signing in signs the account out everywhere else, so don't use it yourself
during a review.

## Apple: App Review Information

| Field | Value |
|---|---|
| Sign-in required | Yes |
| User name | The review account's email |
| Password | The 8-digit code |
| Contact | The person who answers App Review messages, with a phone number |

**Notes** (4,000 characters)

```
KH Royals is the private school app for Kingdom Heights Preparatory School in Huntsville, Alabama. It opens only for accounts the school office has approved, so families, students and staff see their own school's information.

SIGNING IN
People sign in with a 6-digit code sent to their email (there are no passwords). The review account has a fixed 8-digit code instead: enter its email on the Log in screen, tap Send me a code, then type the 8-digit code given as the password. Ignore the emailed code. It works at any time. The account is an approved parent with two sample children. To protect real families, it can't see other people at the school, so group chats, photos, the Marketplace and Volunteer are empty or closed for it.

Only one phone can be signed in to an account at a time; signing in on a second device signs the first one out.

WHAT TO TRY
- Main Page: the Folder at the top (newsletter) and the app tiles.
- Car Line: Check In uses the phone's location and works only at the school's car line during pickup hours, so it will tell you that you're not at the school. "Check in automatically" asks for "Always" location to notice arrival at the school; it is optional.
- Calendar, Activities (sports and clubs, with event tickets paid on Stripe's web page for real-world events) and Royal News.
- My profile: notification settings and Delete my account.

LOCATION
Location is used only when a parent checks in at the car line, turns on automatic check-in (a geofence around the car line), or, for staff who agree, when they answer an emergency alert. It is never tracked.

EMERGENCY ALERTS
Staff-only emergency alerts are sent by school administrators. The review account is a parent and won't receive them.

CONTENT MODERATION
All accounts are approved by the school. Group moderators and administrators can remove posts and stop someone posting, and anyone can hide or mute a group. A long press on any message offers Report (sent to the school's moderators) and Block (hides that person's messages).
```

Report and Block (Apple's guideline 1.2) are built: reports reach the people who run Connect at once (Reported
messages, from the notification or the Admin portal's tools in other apps), and they should answer each within a day.

## Google Play: App access

Choose **All or some functionality is restricted**, then **Add instructions**:

| Field | Value |
|---|---|
| Name | Review account |
| Username | The review account's email |
| Password | The 8-digit code |
| Any other information | The text below |

```
There are no passwords. Enter the email on the Log in screen, tap Send me a code, then type the 8-digit code above (ignore the emailed code). The same code works every time, at any hour. The account is an approved parent with two sample children. To protect real families it can't see other people at the school, so group chats, photos, the Marketplace and Volunteer are empty or closed for it. Background location: open Car Line, then Check in automatically. Only one device can be signed in to the account at a time.
```
