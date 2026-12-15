# Notes for the stores' reviewers: KH Royals

Apple's **App Review Information** and Google Play's **App access** both need a way for a reviewer to sign in.
KH Royals opens only for approved accounts, and sign-in is by a code sent by email, which reviewers can't read.

## Decide first: how reviewers sign in

This is the open decision in ROADMAP ("How do Apple's reviewers get in?"). Options, best first:

1. **A review account with a mailbox the team reads.** Make a school address (for example
   `appreview@khroyals.com`) that forwards to someone on the team, give it an approved Parent account with
   sample children and no admin powers, and tell the reviewer to sign in with it and reply to the App Review message
   when they need a code. Apple's reviewers do wait for this. Nothing in the app changes. The catch is the reviewer
   has to wait for someone.
2. **Sign in with Apple** (once it's switched on): the reviewer signs in with their own Apple ID, and someone approves
   the account when it appears in Admin portal → People. Same wait for approval.
3. **A fixed code for one review account** set on the server. It would be the only password-like way in, so keep
   it off until the review starts and turn it off after. Needs a small server change and a decision from Ben (AGENTS.md
   rules out demo logins and passwords).

Whichever you choose, **one sign-in per account** applies: the reviewer signing in signs the review account out
on any other phone, so don't use it yourself during a review.

## Apple: App Review Information

| Field | Value |
|---|---|
| Sign-in required | Yes |
| User name | The review account's email |
| Password | Leave as the note below explains (Apple's form needs something; write "Sign-in code by email, see notes") |
| Contact | The person who answers App Review messages, with a phone number |

**Notes** (4,000 characters)

```
KH Royals is the private school app for Kingdom Heights Preparatory School in Huntsville, Alabama. It opens only for accounts the school office has approved, so families, students and staff see their own school's information.

SIGNING IN
Sign-in is by a 6-digit code sent to the account's email (there are no passwords). Enter the review account's email on the Log in screen and tap Send code. Please reply to this message when you are ready and we will send you the code right away. The review account is an approved parent with two sample children and sample school data.

Only one phone can be signed in to an account at a time; signing in on a second device signs the first one out.

WHAT TO TRY
- Main Page: the Folder at the top (newsletter, class bulletins, forms to sign) and the app tiles.
- Car Line: Check In uses the phone's location and works only at the school's car line during pickup hours, so it will tell you that you're not at the school. "Check in automatically" asks for "Always" location to notice arrival at the school; it is optional.
- Connect: group chats with sample messages.
- Calendar, Activities (sports and clubs, with event tickets paid on Stripe's web page for real-world events), Volunteer, Photos and Royal News.
- My profile: notification settings and Delete my account.

LOCATION
Location is used only when a parent checks in at the car line, turns on automatic check-in (a geofence around the car line), or, for staff who agree, when they answer an emergency alert. It is never tracked.

EMERGENCY ALERTS
Staff-only emergency alerts are sent by school administrators. The review account is a parent and won't receive them.

CONTENT MODERATION
All accounts are approved by the school. Group moderators and administrators can remove posts and stop someone posting, and anyone can hide or mute a group. A long press on any message offers Report (sent to the school's moderators) and Block (hides that person's messages).
```

The last paragraph describes **Report** and **Block**, which the app doesn't have yet. Apple's guideline 1.2 asks
every app with user content for both, so they're a release blocker (README). Until they're built, don't send this
paragraph.

## Google Play: App access

Choose **All or some functionality is restricted**, then **Add instructions**:

| Field | Value |
|---|---|
| Name | Review account |
| Username | The review account's email |
| Password | "No password: a sign-in code is emailed" |
| Any other information | The text below |

```
Sign-in is by a 6-digit code sent to this email address, with no password. Enter the email on the Log in screen and tap Send code; email the address in the store listing and we will send the code right away. The account is an approved parent with sample school data. Only one device can be signed in to the account at a time.
```
