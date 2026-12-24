# Roles: who can do what

Everyone has one **kind** of account. Staff can also hold one **admin role** (powers that need the authenticator
code, `aal2`), single extra permissions, and **duties** (no code needed). The database is the source of truth
(`app.has_permission`, `admin_roles`); this page explains it in plain words. Keep it in step when a permission or
role changes.

## Getting a role

1. **The whitelist is your approval.** Only emails the school listed can make an account, and the office lists each
   person with their kind of account: Parent, Teacher, Staff, Family, Substitute or Admin (Parent when it names none,
   until an administrator changes it in People). You have it the moment you sign up, with nothing to pick or wait for. An email that isn't listed can't make an account: call or email the
   school office. Students don't sign up; their parents or the office give them a login. A new hire goes the same way:
   the office lists them with their role, and they sign in.
2. **The office keeps the list** (Admin portal → Who can sign up): anyone with `people.approve` (Office, Administrator,
   Director); an Admin kind or an admin role on an entry needs `admins.manage`. A kind is changed later in People. A
   parent's children are approved separately, as today. A pasted list shows everyone with the role they'd get, and what changes
   for people already listed, before it's saved; one line that isn't clear (a role that isn't one, the same email with two
   roles) stops all of it, and it never changes an entry that has an admin role.
3. **Admin roles and duties are never picked,** only given by the people allowed to give them (below), mostly after the
   person has joined.
4. **With the whitelist off** (sign-up open to anyone), a new account picks what it is on first sign-in and waits: the
   app shows the role asked for and whether it's waiting or declined (with the reason), and the office approves,
   declines (with a reason) or changes it from People → Needs approval.

## Kinds of account

| Kind | Who | Gets | Never |
| --- | --- | --- | --- |
| **Parent** | A child's mother or father (`guardians`) | The Folder (sign forms, teachers' notes, Royal News), car line check-in and pickup people, the Student app for their children (read-only), Ask the Teacher with their children's teachers, Ask the School, Excused Absence with doctor's notes, Lunch Visits, Activities sign-ups and tickets, Volunteer, Connect groups and their grade's chat, Photos, Marketplace, the calendar | Other families' children; anything staff-only |
| **Student** | A child with a login | Their Student app, Assignments and turning in work, Ask the Teacher, Study (private to them), Tell Someone, College & Career (9th–12th), help sessions, a read-only Folder, groups | Signing forms; other students' data |
| **Teacher** | Faculty who lead classes | Classes: roll, assignments, bulletins and notes to parents, class times, hall passes, help sessions, check-out lists, scheduling a sub; Ask the Teacher (teacher side); their bulletin board; My calendar; critical alerts (receive and answer); the car line board; On-Site check-in; starting groups and photo albums | Admin powers unless given an admin role; grade chats (even if they're a parent) |
| **Staff** | Employees who don't lead classes | The staff tools without a class: critical alerts, the car line board, receiving hall passes, On-Site check-in, My calendar, starting groups and albums | Class tools for classes they don't lead |
| **Admin** (kind) | Staff whose account kind is Admin | Everything Staff gets, and owner of every Connect group | Admin *powers*: those come only with an admin role below |
| **Family** | Grandparents and other relatives | Car line pickup for the children the office links, Lunch Visits, Volunteer, following Activities, the public screens | Groups, child details, Ask the School, Marketplace, forms |
| **Substitute** | A sub | Only while on duty: that class's roll, the sub plans, hall passes, the car line board, critical alerts | Everything else |

## Admin roles

Each is a set of the permissions below. Directors can make new roles or give one permission to one person (Admin
portal → People & access: a person's page for their role, the Admin roles tab for the roles). Admin roles go on
Teacher, Staff, Admin and Parent accounts, never students, Family accounts or substitutes.

| Permission | What it allows | App Admin | Director | Administrator | Office | IT | College counselor |
| --- | --- | :-: | :-: | :-: | :-: | :-: | :-: |
| `admins.manage` | Give and take admin roles; make and change roles | ✓ | ✓ | | | | |
| `people.view` | See everyone's details, emails included | ✓ | ✓ | ✓ | ✓ | | |
| `people.approve` | The whitelist (each person with their role), and, with it off, approving, declining or changing the role people pick | ✓ | ✓ | ✓ | ✓ | | |
| `people.roles` | Change someone's kind of account (parent → teacher) | ✓ | ✓ | ✓ | | | |
| `people.family` | Add students, link children to parents, pickup people, student logins | ✓ | ✓ | ✓ | ✓ | | |
| `mfa.reset` | Reset a lost authenticator, after checking it's the person in person or by phone (a director's needs another director) | ✓ | ✓ | ✓ | | ✓ | |
| `checkin.manage` | Late arrivals and early check-outs, On-Site Attendance, every class's roll | ✓ | ✓ | ✓ | ✓ | | |
| `subs.manage` | Schedule substitutes for any class | ✓ | ✓ | ✓ | ✓ | | |
| `lunch.manage` | Lunch times, closed days, rules; cancel visits | ✓ | ✓ | ✓ | ✓ | | |
| `calendar.school` | The school calendar and dress-up days | ✓ | ✓ | ✓ | ✓ | | |
| `push.send` | Announcements, splash pages, Royal News, daily verse, A/B tests | ✓ | ✓ | ✓ | ✓ | | |
| `alerts.send` | Send critical alerts and give the all clear | ✓ | ✓ | ✓ | ✓ | | |
| `questions.manage` | Route Ask the School questions | ✓ | ✓ | ✓ | ✓ | | |
| `audit.view` | Activity log and App usage | ✓ | ✓ | ✓ | ✓ | | |
| `alerts.map` | The Alert map and Wi-Fi access points | ✓ | ✓ | ✓ | | ✓ | |
| `feedback.triage` | Every bug report and request, with status and replies | ✓ | ✓ | ✓ | | ✓ | |
| `groups.manage` | Run any Connect group; moderate grade chats; handle reported messages | ✓ | ✓ | ✓ | | | |
| `forms.send` | Forms to whole grades or the school | ✓ | ✓ | ✓ | | | |
| `gallery.manage` | Photo categories; remove any album | ✓ | ✓ | ✓ | | | |
| `sports.manage` | Add activities and their coaches | ✓ | ✓ | ✓ | | | |
| `messages.review` | Read Ask the Teacher conversations | ✓ | ✓ | ✓ | | | |
| `college.manage` | College & Career tools and every high schooler's plan | ✓ | ✓ | | | | ✓ |
| `safety.reports` | Read Tell Someone reports | ✓ | ✓ | | | | |

**App Admin** is for the people who build and test the app (Ben and Pat): every Director permission, and an Admin
account, so the staff screens open too. It is given only from the database, never in the app; a director can take it
away. There must always be at least one Director or App Admin (`app.keep_a_director`).

## Duties (no authenticator code)

| Duty | Allows | Set by |
| --- | --- | --- |
| Car line lead | Car line settings, radius, hours, open now, pickup numbers | `people.family` |
| Volunteer Leader | Volunteer events and opportunities, check-in codes, analytics | Directors |
| Coach or activity director | That activity's seasons, schedule, sign-ups, team board and chat, tickets, check-out lists | `sports.manage` |
| School nurse | Offered first for hall passes; passes to the nurse say why | `people.family` or `checkin.manage` |
| Extended care staff | The daily extended care check-out list | `people.family` or `checkin.manage` |
| Board editor | Helps keep a teacher's or academy's bulletin board | The board's teacher or `groups.manage` |

## Support mode (Clean start step 5)

For the people the server lists as support only (Pat and Ben). Off, they're ordinary parents. On (My profile → Support
mode, with the authenticator code), they have every Director permission for one hour, logged in the activity log.
It changes permissions (`app.permissions`, `app.is_director`) only: screens that go by the kind of account (staff-only
tools such as critical alerts, the car line board, class tools) still treat them as a parent.
