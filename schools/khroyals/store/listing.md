# Store listing: KH Royals

The text to paste into App Store Connect and the Google Play Console. Each block is ready to copy, inside the
limits each store sets (`node scripts/store_check.mjs khroyals` checks them). No emoji: both stores' reviewers
and the school's style prefer plain text.

## Both stores

**App name** (Apple 30, Google 30 characters)

```
KH Royals
```

**Description** (Apple's Description and Google's Full description; 4,000 characters each)

```
KH Royals is the official app of Kingdom Heights Preparatory School in Huntsville, Alabama. It brings parents, students, teachers and staff together in one place, from morning drop-off to afternoon pickup.

The app is for the Kingdom Heights community. Create an account with your email, and the school office approves it and links you to your children.

FOR FAMILIES
- Car line: check in when you arrive, tell the school you're on your way, or let the app check you in when you pull up. Every parent gets an email when a child is picked up.
- Pickup people: add grandparents and other adults you trust, or hand off pickup to another parent for a day.
- The Folder: the latest Royal News, class bulletins, notes from teachers and forms to sign, in one place.
- Forms: sign permission slips once per child, and report an excused absence with a doctor's note.
- Ask the Teacher: message your child's teachers.
- Student app: attendance, grades and missing work, read from the school's records when you open it.
- Activities: sports, theater, music, art and clubs, with schedules, team pages, RSVPs and event tickets.
- Volunteer: sign up to help, check in at events and keep track of your hours.
- Lunch visits: book a time to have lunch with your child.

FOR STUDENTS
- A Planner with your classes, assignments, the daily verse and what to wear
- Turn in work, study with notes and flash cards, and book help sessions with teachers
- College & Career: a checklist for each high school year and transcript requests
- Tell Someone: tell the school about bullying or a safety worry, with or without your name

FOR TEACHERS AND STAFF
- Take roll, send hall passes and write notes home
- Run the car line from the duty board and the big-screen board
- Send forms and see who has signed, with reminders
- Check students out at events, run extended care and see who is on site
- Emergency alerts that take over the screen, with answers the office can see

STAYING CONNECTED
- Royals Connect: group chats for grades, classes, teams and parent groups, with photos, polls, events and sign-up lists
- The school calendar with dress-up days, which you can add to your own calendar
- Announcements, Royal News, the photo gallery and the family handbook

YOUR PRIVACY
The app has no ads and does not track you across other apps or websites. Grades and attendance are read from the school's system each time you open them and are not stored by the app. Location is used when you check in at the car line or turn on automatic check-in, and for staff who agree, when they answer an emergency alert. You can delete your account in the app at any time.

Kingdom Heights Preparatory School is a ministry of The Rock Family Worship Center. Boldly Christian.
```

## App Store Connect (Apple)

**Subtitle** (30)

```
Kingdom Heights Prep School
```

**Promotional text** (170; can be changed any time without a new version)

```
Everything at Kingdom Heights in one place: check in at the car line, sign forms, read Royal News, message teachers and keep up with every game, concert and school day.
```

**Keywords** (100, commas with no spaces; words already in the name and subtitle are searched anyway, so they are left out)

```
car line,carpool,pickup,parent,teacher,student,forms,calendar,chat,Huntsville,Christian,private,K12
```

**What's New in This Version**: not asked for on the first version. For later versions, use the TestFlight
"What to Test" note the owner approved, reworded for families.

| Field | Value |
|---|---|
| Primary category | Education |
| Secondary category | Productivity |
| Support URL | https://www.khroyals.com/contact-us |
| Marketing URL (optional) | https://www.khroyals.com |
| Privacy Policy URL | https://www.khroyals.com/app-privacy (the page in [privacy-policy.md](privacy-policy.md), once it's on the website) |
| Copyright | 2026 Kingdom Heights Preparatory School |
| Version | 1.0 |
| Bundle ID | com.khroyals.app (Apple ID 6824325002) |
| Price | Free, no in-app purchases (event tickets are paid through Stripe on a web page, which Apple allows for physical events) |
| Content rights | Does not contain, show or access third-party content it doesn't have rights to: the website content, handbook and newsletter are the school's own |

## Google Play Console

**Short description** (80)

```
Car line, forms, school news, chats and calendars for Kingdom Heights families
```

| Field | Value |
|---|---|
| App or game | App |
| Free or paid | Free |
| Category | Education |
| Tags (up to 5) | Education, Communication, Productivity, Parenting, Calendar (pick from Google's list; these are the nearest) |
| Email address (shown publicly) | info@khroyals.com (confirm who answers it) |
| Phone (optional, shown publicly) | (256) 210-1343 |
| Website | https://www.khroyals.com |
| Privacy policy | https://www.khroyals.com/app-privacy |
| Account deletion URL | https://www.khroyals.com/app-account-deletion (the page in [account-deletion.md](account-deletion.md)) |
| Package name | com.khroyals.app |

## Graphics

Made by `node scripts/store_frames.mjs khroyals` from screen captures of the demo build (made-up people only); see
[README.md](README.md#screenshots-and-graphics).

| Store | What | Size | Files |
|---|---|---|---|
| Apple | iPhone 6.9" screenshots (also used for smaller iPhones) | 1320 × 2868 | `screenshots/iphone/` |
| Apple | iPad 13" screenshots (needed because the app runs on iPad) | 2064 × 2752 | `screenshots/ipad/` |
| Apple | App icon | 1024 × 1024 | from the build (`schools/khroyals/assets/icon.png`) |
| Google | Phone screenshots | 1080 × 1920 | `screenshots/android/` |
| Google | 10-inch tablet screenshots (optional) | 2064 × 2752 | use `screenshots/ipad/` |
| Google | App icon | 512 × 512 | `graphics/play-icon.png` |
| Google | Feature graphic | 1024 × 500 | `graphics/feature-graphic.png` |
