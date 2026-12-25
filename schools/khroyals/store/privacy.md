# Privacy answers: KH Royals

Answers for Apple's **App Privacy** section (the privacy "nutrition label") and Google Play's **Data safety** form.
Both ask what the app collects, why, and whether it's linked to the person. They were worked out from the database
and the app's code (December 2026); change them when a feature starts or stops keeping something.

Ground rules that hold for every answer:

- **No tracking, no ads, no data sold.** The app has no advertising or analytics SDKs, and nothing goes to data brokers.
- **Service providers aren't "sharing".** Supabase (database, sign-in, files), Resend (emails), Expo, Apple and
  Google (push notifications), and Stripe (ticket payments) handle data only on the school's behalf. Both stores say
  that isn't sharing.
- **Grades aren't collected.** The app runs on its own (decided Dec 18, 2026): it isn't connected to a student
  information system and has no grades. Class attendance is the school's own, taken by teachers in the app, so it is
  collected (Other Data, below). If a student system is connected later, change this, the listing and the policy together.
- **Card details aren't collected.** Ticket buyers type them into Stripe's own checkout page, never into the app.

## Apple: App Privacy

**Do you or your third-party partners collect data from this app?** Yes.

Every type below is **linked to the user's identity** and is **not used for tracking**. The purpose is **App
Functionality** unless the table says otherwise.

| Apple's data type | Collected | What it is in KH Royals | Purposes |
|---|---|---|---|
| Contact Info → Name | Yes | Account name; children's names | App Functionality |
| Contact Info → Email Address | Yes | Sign-in, pickup emails | App Functionality |
| Contact Info → Phone Number | No | | |
| Contact Info → Physical Address | No | | |
| Contact Info → Other User Contact Info | No | | |
| Health & Fitness → Health | Yes | Allergy notes for lunch visits, doctor's notes attached to absences, why a student went to the school nurse | App Functionality |
| Health & Fitness → Fitness | No | | |
| Financial Info → Payment Info | No | Card details go to Stripe's page, not the app | |
| Financial Info → Credit Info / Other | No | | |
| Location → Precise Location | Yes | Car line check-in and automatic check-in, staff checking in at school, staff's location when they answer an emergency alert (with their consent; erased 30 days later) | App Functionality |
| Location → Coarse Location | No | (Precise covers it) | |
| Sensitive Info | No | | |
| Contacts | No | The phone's address book is never read | |
| User Content → Emails or Text Messages | Yes | Messages in chats, Ask the Teacher and Ask the School | App Functionality |
| User Content → Photos or Videos | Yes | Profile and children's photos, chat photos and videos, photo albums, Marketplace items | App Functionality |
| User Content → Audio Data | No | The app never uses the microphone | |
| User Content → Gameplay Content | No | | |
| User Content → Customer Support | Yes | The Feedback app | App Functionality |
| User Content → Other User Content | Yes | Posts, form answers and signatures, notes, turned-in work, study notes and cards, Tell Someone reports, volunteer sign-ups | App Functionality |
| Browsing History | No | | |
| Search History | No | Searches aren't saved | |
| Identifiers → User ID | Yes | Account id | App Functionality |
| Identifiers → Device ID | Yes | Push notification token and whether each push got through (kept 30 days), and the key that ties a sign-in to its device | App Functionality |
| Purchases → Purchase History | Yes | Event ticket orders; form fees the school records | App Functionality |
| Usage Data → Product Interaction | Yes | Which parts of the app are opened each day (counted for the school, never shown per person); Royal News opens for A/B tests | Analytics |
| Usage Data → Advertising Data | No | | |
| Usage Data → Other Usage Data | No | | |
| Diagnostics (crash, performance, other) | No | No crash reporting SDK | |
| Surroundings / Body | No | | |
| Other Data → Other Data Types | Yes | Children's birthdays and grades, vehicles and pickup numbers for the car line, pickup records and the office's pickup notes, attendance marks, hall passes, schedules | App Functionality |

## Google Play: Data safety

| Question | Answer |
|---|---|
| Does your app collect or share any of the required user data types? | Yes |
| Is all of the user data collected by your app encrypted in transit? | Yes (HTTPS only) |
| Which of the following methods of account creation does your app support? | Email (sign-in code). Add "OAuth" if Apple or Google sign-in is switched on before release |
| Do you provide a way for users to request that their data is deleted? | Yes: in the app (My profile → Delete my account) and at https://www.khroyals.com/app-account-deletion |
| Data shared with third parties | None (service providers acting for the school aren't sharing) |

For each type: **Collected** yes, **Shared** no, **Processed ephemerally** no.

| Category → type | Required or optional | Purposes |
|---|---|---|
| Location → Precise location | Optional | App functionality |
| Personal info → Name | Required | App functionality, Account management |
| Personal info → Email address | Required | App functionality, Account management |
| Personal info → User IDs | Required | App functionality, Account management |
| Personal info → Other info (children's birthdays and grades, vehicles) | Optional | App functionality |
| Financial info → Purchase history | Optional | App functionality |
| Health and fitness → Health info | Optional | App functionality |
| Messages → Other in-app messages | Optional | App functionality |
| Photos and videos → Photos | Optional | App functionality |
| Photos and videos → Videos | Optional | App functionality |
| Files and docs | Optional | App functionality |
| Calendar → Calendar events (staff's My calendar entries, made in the app) | Optional | App functionality |
| App activity → App interactions | Required | Analytics |
| App activity → Other user-generated content | Optional | App functionality |
| Device or other IDs | Required | App functionality, Fraud prevention, security and compliance |

Not collected: approximate location (precise covers it), address, phone number, race and ethnicity, political or
religious beliefs, sexual orientation, payment info, credit info, emails, SMS, audio, music, contacts, web browsing,
search history, installed apps, crash logs, diagnostics.
