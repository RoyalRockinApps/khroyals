/**
 * scripts/presentation_data.mjs: the sample data loads into the real schema (every
 * migration, in PGlite), shows up for the test parent, their children, the class they
 * teach and the student login, gives the volunteer analytics two school years of high,
 * normal and low volunteers and the Student app records from the school's system, sets up the
 * senior test login (high school classes, College & Career) and the class tools' samples (the Folder's with pictures,
 * a PDF and links), loads
 * again over itself (keeping a tester's own place in a class), and comes out completely. Every other app gets its
 * samples too (My calendar to substitutes) and nobody is notified.
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { buildSql, schoolDay, JOURNAL, SAMPLE_FILES } from '../scripts/presentation_data.mjs';
import { average } from '../src/student/grades';
import { alertsOf, courseDetail, dashboardRecord, sweepItems, type SisRecord } from '../supabase/functions/student-records/record';

const ROOT = join(__dirname, '..');
const db = new PGlite();
const ME = '11111111-1111-4111-8111-111111111111';
const STUDENT = '22222222-2222-4222-8222-222222222222';
const OLDER = '33333333-3333-4333-8333-333333333333';
const YOUNGER = '44444444-4444-4444-8444-444444444444';
const VB_SEASON = '55555555-5555-4555-8555-555555555555';
const CHEER_SEASON = '77777777-7777-4777-8777-777777777777';
const BASKETBALL = '88888888-8888-4888-8888-888888888888';
const SENIOR = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TEACHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OUTSIDER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const LUNCH = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const SUB = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const DAY = '2026-10-27';

async function as(who: string) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${who}', false),
    set_config('request.jwt.claims', json_build_object('sub', '${who}', 'aal', 'aal1')::text, false); set role authenticated;`);
}
const one = async (q: string) => (await db.query<any>(q)).rows[0];
const count = async (q: string) => Number((await one(`select count(*) as n from (${q}) x`)).n);
/** The school's today, pinned to a day (null: the real one again), so the last 30 days don't move. */
const pinToday = (d: string | null) => db.exec(`reset role; create or replace function app.school_today() returns date language sql stable as $$
  select ${d ? `'${d}'::date` : `(now() at time zone 'America/Chicago')::date`} $$`);
const load = (remove = false, only: string | null = null) => db.exec(buildSql({
  day: DAY, me: ME, children: [{ id: OLDER, grade: 6 }, { id: YOUNGER, grade: 2 }], student: STUDENT, volleyball: VB_SEASON,
  cheer: CHEER_SEASON, basketball: BASKETBALL, teacher: TEACHER, senior: SENIOR, lunch: LUNCH, sub: SUB, remove, only,
}));

before(async () => {
  await db.exec(readFileSync(join(ROOT, 'supabase/tests/supabase_stubs.sql'), 'utf8'));
  for (const f of readdirSync(join(ROOT, 'supabase/migrations')).filter((x) => x.endsWith('.sql')).sort()) await db.exec(readFileSync(join(ROOT, 'supabase/migrations', f), 'utf8'));
  // The test parent (a director who also has two children) and the student login, as on live.
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, 'me@example.test', '{"first_name":"Ben","last_name":"Nelson"}'),
    ($2, 'me+student@example.test', '{"first_name":"Sam","last_name":"Student"}'), ($3, 'me+senior@example.test', '{"first_name":"Test","last_name":"Senior"}'),
    ($4, 'me+teacher@example.test', '{"first_name":"Test","last_name":"Teacher"}'), ($5, 'me+sub@example.test', '{"first_name":"Test","last_name":"Sub"}')`,
    [ME, STUDENT, SENIOR, TEACHER, SUB]);
  // A teacher test login, a tester's own child (put in a sample class by hand, as on live) and a lunch time.
  await db.exec(`update profiles set school_role = 'teacher' where id = '${TEACHER}'; update profiles set school_role = 'substitute' where id = '${SUB}';
    insert into profiles (id, first_name, last_name, school_role, grade, managed) values ('${OUTSIDER}', 'Test', 'Child', 'student', 6, true);
    insert into lunch_windows (id, name, weekdays, start_time, end_time, grade_from, grade_to, capacity) values ('${LUNCH}', 'K–12th lunch', array[1,2,3,4,5], '11:30', '12:00', 0, 12, 6);`);
  await db.exec(`update profiles set school_role = 'admin' where id = '${ME}';
    insert into profiles (id, first_name, last_name, school_role, grade, managed) values
      ('${OLDER}', 'Alaythea', 'Nelson', 'student', 6, true), ('${YOUNGER}', 'Lexi Kate', 'Nelson', 'student', 2, true);
    insert into guardians (guardian_id, student_id, relation) values ('${ME}', '${OLDER}', 'father'), ('${ME}', '${YOUNGER}', 'father');
    insert into sports (id, name, icon, description, category) values ('66666666-6666-4666-8666-666666666666', 'Volleyball', '🏐', '', 'sports');
    insert into sport_seasons (id, sport_id, name, starts_on, ends_on) values ('${VB_SEASON}', '66666666-6666-4666-8666-666666666666', 'Fall 2026', '2026-08-03', '2026-10-31');
    -- The school's real activities, which the sample data joins but never removes.
    insert into sports (id, name, icon, description, category) values ('${BASKETBALL}', 'Basketball', '🏀', '', 'sports'),
      ('99999999-9999-4999-8999-999999999999', 'Royals Cheer', '📣', '', 'sports');
    insert into sport_seasons (id, sport_id, name, starts_on, ends_on, min_grade, max_grade)
      values ('${CHEER_SEASON}', '99999999-9999-4999-8999-999999999999', '2026–27', '2026-12-11', '2026-12-29', 0, 5);`);
});

test('school days skip the weekend', () => {
  assert.equal(schoolDay('2026-10-30', 1), '2026-11-02');
  assert.equal(schoolDay('2026-10-26', -1), '2026-10-23');
  assert.equal(schoolDay(DAY, 0), DAY);
  // and the school calendar's breaks (Thanksgiving week)
  const thanksgiving = ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27'];
  assert.equal(schoolDay('2026-11-20', 1, thanksgiving), '2026-11-30');
  assert.equal(schoolDay('2026-11-30', -1, thanksgiving), '2026-11-20');
});

test('loads, shows up for the parent, their class and the student, loads again, and comes out', async () => {
  await load();
  // A tester puts their own account in a sample class; a refresh keeps it there.
  await db.exec(`reset role; insert into roster_members (roster_id, profile_id) values ('demo-homeroom-a', '${OUTSIDER}')`);
  await load(); // again, over itself
  await db.exec('reset role');
  assert.equal(await count(`select 1 from roster_members where roster_id = 'demo-homeroom-a' and profile_id = '${OUTSIDER}'`), 1, "the tester's place stays");
  const people = await count(`select 1 from profiles where managed and id not in ('${OLDER}', '${YOUNGER}', '${OUTSIDER}')`);
  assert.equal(people, 30, '6 staff (one the school nurse), a substitute, 10 parents, 10 students and 3 high schoolers');
  assert.equal((await one(`select lead_id from rosters where id = 'demo-bible-a'`)).lead_id, TEACHER, 'the teacher login teaches Bible');
  assert.equal(await count(`select 1 from roster_members where roster_id = 'demo-bible-a' and profile_id = '${ME}'`), 0);
  assert.equal(await count(`select 1 from forms`), 4);
  assert.equal(await count(`select 1 from market_listings`), 11);
  assert.equal(await count(`select 1 from sports`), 6, 'Volleyball, Basketball, Royals Cheer and three made-up ones');
  assert.equal(await count(`select 1 from sport_registrations where season_id = '${CHEER_SEASON}'`), 3, 'the younger child and two classmates in Cheer');
  assert.equal(await count(`select 1 from sport_follows where sport_id = '${BASKETBALL}' and user_id = '${ME}'`), 1);
  // Volunteering: Harvest Fest (a Saturday) with five ways to help in order, and three on their own.
  const fest = await one(`select id, title, starts_on::text as on from volunteer_events`);
  assert.equal(fest.title, 'Harvest Fest');
  assert.equal(new Date(`${fest.on}T12:00:00Z`).getUTCDay(), 6, 'a Saturday');
  assert.deepEqual((await db.query<any>(`select title from volunteer_opportunities where event_id = '${fest.id}' order by position`)).rows.map((r) => r.title),
    ['Set up the day of', 'Game booth helpers', 'Bottled water', 'Bake sale treats', 'Clean-up crew']);
  assert.equal(await count(`select 1 from volunteer_opportunities where event_id is null and starts_on >= '${DAY}'`), 3, 'three coming up on their own');
  assert.equal(await count(`select 1 from volunteer_signups s join volunteer_opportunities o on o.id = s.opportunity_id
    where s.user_id = '${ME}' and o.event_id = '${fest.id}'`), 1, 'the parent helps set up');
  // Photos: Harvest Fest's album, and the school's own grade albums, each on its grade's families' accounts.
  assert.equal((await one(`select title from gallery_albums where volunteer_event_id = '${fest.id}'`)).title, 'Harvest Fest');
  const grades = async (who: string) => (await db.query<any>(`select a.grade from gallery_album_members m join gallery_albums a on a.id = m.album_id
    where m.user_id = '${who}' and m.removed_at is null and a.school_year = app.school_year_end() order by a.grade`)).rows.map((r) => r.grade);
  assert.deepEqual(await grades(ME), [2, 6], "the parent: their children's grades");
  assert.deepEqual(await grades(STUDENT), [6], 'the student login: their own grade');
  // Refreshing only the volunteering leaves the rest alone, and keeps sign-ups made from real accounts.
  const library = (await one(`select id from volunteer_opportunities where title = 'Library book shelving'`)).id;
  await db.exec(`insert into volunteer_signups (opportunity_id, user_id) values ('${library}', '${STUDENT}')`);
  await load(false, 'volunteer');
  await load(false, 'student');
  assert.equal(await count(`select 1 from sis_students where source = 'sample'`), 4, 'the two children, the student login and the senior');
  assert.equal(await count(`select 1 from volunteer_signups where opportunity_id = '${library}' and user_id = '${STUDENT}'`), 1);
  assert.equal(await count(`select 1 from volunteer_opportunities`), 28, 'and 20 past ones, 12 last school year and 8 this one');
  assert.equal(await count(`select 1 from gallery_albums where volunteer_event_id is not null`), 1, "Harvest Fest's album, still linked");
  assert.equal(await count(`select 1 from forms`), 4);
  assert.equal((await one(`select school_role, grade from profiles where id = '${STUDENT}'`)).school_role, 'student');

  // Volunteer history: as its leader on DAY, the steady helpers have the most hours each year (Bennett slipped,
  // Patel rose), the busiest in the last 30 days are flagged (leading counts), and the ones who often don't come
  // have no-shows or shifts nobody marked. The test parent has hours of their own both years.
  await pinToday(DAY);
  await as((await one(`select id from profiles where first_name = 'Maria' and last_name = 'Garcia'`)).id);
  const stats = async (from: string, to: string | null) => (await db.query<any>(`select * from volunteer_stats('${from}', ${to ? `'${to}'` : 'null'})`)).rows;
  const top = (rs: any[]) => rs.filter((r) => r.shifts > 0).sort((a, b) => b.minutes - a.minutes).slice(0, 3).map((r) => r.name).sort();
  const missed = (rs: any[], names: string[]) => names.filter((n) => !rs.some((r) => r.name === n && r.no_shows + r.unmarked > 0));
  const lastYear = await stats('2025-07-01', '2026-06-30');
  const thisYear = await stats('2026-07-01', null);
  assert.deepEqual(top(lastYear), ['Carmen Rivera', 'Laura Bennett', 'Mike Wright']);
  assert.deepEqual(top(thisYear), ['Carmen Rivera', 'Mike Wright', 'Priya Patel']);
  assert.deepEqual(thisYear.filter((r) => r.busy).map((r) => r.name).sort(), ['Carmen Rivera', 'Maria Garcia', 'Mike Wright', 'Priya Patel']);
  assert.deepEqual(missed(lastYear, ['Beth Adams', 'Tara Moore', 'Erin Thompson', 'Marcus Davis']), []);
  assert.deepEqual(missed(thisYear, ['Laura Bennett', 'Beth Adams', 'Marcus Davis']), []);
  await as(ME);
  const mineDone = (await db.query<any>(`select day::text from volunteer_history('${ME}') where status = 'done'`)).rows.map((r) => r.day);
  assert.ok(mineDone.some((d) => d < '2026-07-01') && mineDone.some((d) => d >= '2026-07-01'), 'both school years');
  await pinToday(null);

  // The parent: forms for both children (none signed yet), and the children's class assignments.
  await as(ME);
  const mine = (await one(`select my_forms() as f`)).f;
  assert.deepEqual(mine.map((f: any) => f.title).sort(),
    ['Bible class retreat permission', 'Handbook acknowledgment 2026–2027', 'Pumpkin patch field trip', 'Zoo field trip permission']);
  assert.ok(mine.every((f: any) => f.children.every((c: any) => c.response === null)), 'left for the parent to sign');
  assert.ok((await count(`select * from child_assignments('${DAY}', '${schoolDay(DAY, 9)}')`)) >= 8);
  // …the class they teach: signatures and payments from the made-up families.
  const retreat = mine.find((f: any) => f.title.startsWith('Bible'));
  const status = (await one(`select form_status('${retreat.id}') as s`)).s;
  assert.deepEqual([status.students.filter((s: any) => s.response).length, status.students.filter((s: any) => s.payment).length], [4, 3]);
  assert.equal((await one(`select sent_forms() as f`)).f.length, 1, 'their own form (all of them only with Send forms)');
  assert.ok((await count(`select * from teacher_conversations()`)) >= 1, 'a question from the student');

  // The Student app: both children, the older first and showing, each linked to a made-up record (what the
  // student-records function's sample provider serves); their classes' averages are the ones the app works out from
  // the grades; and the student login sees only their own.
  const access = (await one(`select student_record_access() as r`)).r;
  assert.deepEqual(access.students.map((x: any) => x.id), [OLDER, YOUNGER]);
  assert.deepEqual([access.studentId, access.link.source], [OLDER, 'sample']);
  await db.exec('reset role');
  const sampleOf = async (id: string) => (await one(`select sample from sis_students where student_id = '${id}'`)).sample as SisRecord;
  const older = await sampleOf(OLDER);
  const dash = dashboardRecord({ studentId: OLDER, ...access.link }, older, new Date().toISOString());
  assert.deepEqual(dash.courses.map((c) => c.name), ['Bible 6', 'English 6', 'Math 6', 'Science 6', 'History 6', 'Spanish I']);
  assert.ok(dash.attendance.length > 0 && (dash.schoolDays ?? 0) > 0);
  assert.equal(dash.courses.reduce((n, c) => n + c.missing, 0), 1, 'one missing assignment');
  const term = dash.terms[0];
  for (const c of dash.courses) {
    const detail = courseDetail(older, c.id)!;
    assert.equal(Math.round((average(detail.assignments, detail.categories, term.startsOn, term.endsOn) as number) * 100) / 100, c.average, c.name);
  }
  assert.equal((await sampleOf(YOUNGER)).courses?.length, 5);

  // The student: two teachers, assignments (one of their own), a reply waiting; and their own record.
  await as(STUDENT);
  assert.deepEqual((await one(`select student_record_access() as r`)).r.students.map((x: any) => x.id), [STUDENT]);
  assert.equal(await count(`select * from my_teachers()`), 2);
  assert.ok((await count(`select 1 from assignments`)) >= 8);
  assert.equal(await count(`select 1 from assignments where roster_id is null`), 1);

  // The class tools: class times, help sessions with bookings, a week of roll, Folder bulletins and notes, notes to a
  // teacher, absence reports, lunch visits, the homeroom teacher's board, Study decks, daily verses, College & Career.
  await db.exec('reset role');
  const n = async (t: string) => count(`select 1 from ${t}`);
  assert.deepEqual([await n('section_meetings'), await n('help_sessions'), await n('help_session_bookings'), await n('folder_notes'), await n('parent_notes'),
    await n('absence_reports'), await n('lunch_visits'), await n('study_decks'), await n('study_notes'), await n('daily_verses'), await n('college_dates'),
    await n('transcript_requests'), await n('folder_note_attachments')], [8, 4, 7, 4, 2, 2, 2, 4, 2, 12, 4, 4, 6]);
  assert.deepEqual([await n('college_opportunities'), await n('college_opportunity_students'), await n('college_opportunity_marks')], [5, 2, 5]);
  assert.ok((await n('class_attendance')) > 50, 'five days of roll');
  assert.equal(await count(`select 1 from board_items i join boards b on b.id = i.board_id join profiles p on p.id = b.teacher_id where p.last_name = 'Taylor'`), 3);
  // Folder notes drop off after 60 days of real time, so date the sample ones as if the pinned day were today.
  await db.exec(`update folder_notes set created_at = created_at + (now() - '${DAY}'::timestamptz)`);
  await as(ME);
  const notes = (await one(`select my_folder_notes() as n`)).n;
  assert.deepEqual(notes.map((x: any) => x.title || x.kind).sort(), ['Book Fair next week', 'Pumpkin patch reminders', 'note']);
  // Pictures, a PDF and links: the Book Fair's flyer and link, the note's certificate, the pumpkin patch picture.
  assert.deepEqual(notes.map((x: any) => `${x.title || x.kind}: ${x.attachments.map((a: any) => a.kind).join(' ')}`).sort(),
    ['Book Fair next week: image link', 'Pumpkin patch reminders: image', 'note: image']);
  await db.exec('reset role');
  const paths = (await db.query<any>(`select path from folder_note_attachments where path is not null order by path`)).rows.map((r) => r.path);
  assert.deepEqual(paths, SAMPLE_FILES.filter((f) => f.bucket === 'folder-files').map((f) => f.path).sort(), 'every file is uploaded, and only those');
  for (const f of SAMPLE_FILES) {
    assert.equal(statSync(join(ROOT, 'scripts/sample-files', f.file)).size, f.size, f.file);
    const owner = f.bucket === 'folder-files'
      ? (await one(`select author_id as id from folder_notes n join folder_note_attachments a on a.note_id = n.id where a.path = '${f.path}'`)).id
      : (await one(`select student_id as id from assignment_files where path = '${f.path}' and assignment_id = '${JOURNAL}'`)).id;
    assert.ok(f.path.startsWith(`${owner}/`), `${f.file} is in its owner's own folder`);
  }
  // The senior: high school classes and their times, Needs attention (already counted as told), and a plan underway.
  await as(SENIOR);
  assert.deepEqual((await db.query<any>(`select distinct class_name from class_schedule() order by 1`)).rows.map((r) => r.class_name), ['Chemistry', 'English 11', 'U.S. History']);
  await db.exec('reset role');
  const alerts = alertsOf(await sampleOf(SENIOR), 70);
  assert.deepEqual([alerts.missing.length, alerts.low.map((l) => l.course)], [1, ['Chemistry']]);
  // The first alert sweep counts it all as told: nobody is notified, then or after.
  const links = (await db.query<any>(`select student_id, sample from sis_students where source = 'sample'`)).rows;
  const sweep = async () => (await one(`select sis_alerts_send('${JSON.stringify({ students: links.map((l) => sweepItems(l.student_id, l.sample)) }).replace(/'/g, "''")}'::jsonb) as n`)).n;
  const before = await count(`select 1 from notifications`);
  assert.deepEqual([await sweep(), await sweep()], [0, 0]);
  assert.equal(await count(`select 1 from notifications`), before, 'nothing sent');
  assert.ok((await count(`select 1 from sis_alerts_sent`)) >= 4, 'but recorded as told');
  await as(SENIOR);
  const plan = (await one(`select college_plan() as p`)).p;
  assert.equal(plan.student.grade, 11);
  assert.ok(plan.steps.filter((x: any) => x.doneAt).length >= 7, 'every 9th and 10th grade step, and two of 11th');
  assert.deepEqual(plan.requests.map((r: any) => r.status).sort(), ['requested', 'sent']);
  // Scholarships and grants for 11th grade, the one picked for them and the closed one (not the 12th graders' only).
  const aid = (await one(`select college_opportunities() as l`)).l;
  assert.deepEqual(aid.map((o: any) => `${o.title}: ${o.status ?? '-'}`), ['Hometown Essay Contest: -', 'Young Engineers Award: -',
    'Rotary Club Scholarship: applied', 'State Opportunity Grant: -']);
  assert.equal(await count(`select * from help_sessions_mine() x`), 1);

  // The rest of the apps: My calendar, the office's check-ins, check-out lists, On-Site, activity teams, tickets,
  // turned-in work, Feedback, Ask the School, the car line, allergies and a birthday, a Connect group, announcements,
  // dress-up days, substitutes, and volunteer invites and chat.
  await db.exec('reset role');
  const rest = ['personal_events', 'school_checks', 'checkout_lists', 'checkout_releases', 'campus_checks', 'campus_visitors', 'dismissals', 'extended_care',
    'sport_bulletins', 'sport_chat_messages', 'sport_event_rsvps', 'ticket_orders', 'tickets', 'assignment_files', 'feedback', 'school_questions',
    'school_question_messages', 'vehicles', 'carline_pickups', 'carline_on_way', 'pickup_authorizations', 'student_details', 'posts', 'comments', 'poll_votes', 'reactions',
    'post_events', 'post_event_rsvps', 'signup_slots', 'signup_claims', 'signup_lists', 'announcements', 'announcement_views', 'sub_assignments', 'volunteer_invites', 'volunteer_messages', 'family_threads', 'family_messages'];
  const counts: Record<string, number> = {};
  for (const t of rest) counts[t] = await n(t);
  assert.deepEqual(counts, { personal_events: 8, school_checks: 3, checkout_lists: 3, checkout_releases: 2, campus_checks: 6, campus_visitors: 2, dismissals: 2,
    extended_care: 2, sport_bulletins: 3, sport_chat_messages: 5, sport_event_rsvps: 6, ticket_orders: 4, tickets: 11, assignment_files: 2, feedback: 5,
    school_questions: 3, school_question_messages: 4, vehicles: 7, carline_pickups: 5, carline_on_way: 2, pickup_authorizations: 1, student_details: 4, posts: 11, comments: 2,
    poll_votes: 6, reactions: 4, post_events: 1, post_event_rsvps: 4, signup_slots: 5, signup_claims: 4, signup_lists: 1, announcements: 2, announcement_views: 20, sub_assignments: 2, volunteer_invites: 2, volunteer_messages: 4,
    family_threads: 4, family_messages: 7 });
  // Dress-up days go only on days without the school's own: its Spirit Week has the test's days.
  assert.equal(await count(`select 1 from dress_days d join profiles p on p.id = d.created_by where p.last_name = 'Garcia'`), 0);
  assert.equal(await count(`select 1 from dress_days`), 6);
  assert.equal(await count(`select 1 from notifications`), 0, 'nobody is notified');
  assert.equal(await count(`select 1 from student_details where birthday = '${DAY}'::date - interval '8 years'`), 1, "a birthday today (the board's crown)");
  assert.equal(Number((await one(`select count(*) filter (where vehicle ? 'label') as n from carline_pickups`)).n), 5, 'each pickup has its car');
  assert.deepEqual((await db.query<any>(`select source, vehicle->>'label' as car from carline_on_way order by eta`)).rows.map((r) => [r.source, r.car]),
    [['maps', 'Red Chevrolet Tahoe SUV'], ['estimate', 'Green Toyota Camry Car']], 'two on their way, in their cars');
  // What the test logins see: the parent's own tickets, invite and group; the teacher's turned-in work; the sub's days.
  await as(ME);
  // Their paid tickets (my_tickets() hides a show more than a day past by the real clock; the sample show is Dec 11).
  assert.equal(await count(`select 1 from tickets t join ticket_orders o on o.id = t.order_id where o.buyer_id = auth.uid() and o.status = 'paid'`), 3);
  assert.deepEqual((await db.query<any>(`select status from volunteer_invites`)).rows.map((r) => r.status), ['pending']);
  assert.equal(await count(`select 1 from posts`), 11, 'the Room Parents group, and the 6th and 2nd grade chats');
  const extras = Object.values((await one(`select post_extras(array_agg(id)) as x from posts`)).x) as any[];
  const coffee = extras.find((x) => x.event).event;
  assert.deepEqual([coffee.going, coffee.maybe, coffee.no, coffee.mine ?? null], [2, 1, 1, null], 'an event they can answer');
  const treats = extras.find((x) => x.slots);
  assert.deepEqual(treats.slots.map((sl: any) => `${sl.label}: ${sl.people.length}/${sl.spots}`),
    ['Cupcakes (two dozen): 2/2', 'Juice boxes: 1/1', 'Napkins and plates: 0/1', 'Fruit tray: 0/1', 'Ornament craft kits: 1/2'], 'a list with lines left');
  assert.ok(treats.listDay > DAY, 'for a day coming up, so a line they take goes on their Planner');
  assert.deepEqual((await one(`select my_chat_plans('${DAY}', '${DAY}'::date + 13) as x`)).x, [], 'nothing of theirs until they answer or take a line');
  assert.deepEqual((await db.query<any>(`select g.name, count(*)::int as n from posts p join groups g on g.id = p.group_id where g.grade is not null
    group by g.name order by 1`)).rows.map((r) => [r.name, r.n]), [['2nd Grade Parents', 2], ['6th Grade Parents', 4]]);
  assert.deepEqual((await db.query<any>(`select unread, last_from_teacher from family_conversations()`)).rows.map((r) => [r.unread, r.last_from_teacher]),
    [[true, true]], 'a note from the homeroom teacher, unread');
  await as(TEACHER);
  assert.equal((await one(`select staff_today() as t`)).t.parentMessages, 1, "a parent's message waiting for the teacher login");
  assert.equal(await count(`select x from jsonb_array_elements(assignment_work('${JOURNAL}')) x where jsonb_array_length(x->'files') > 0`), 2);
  await pinToday(DAY);
  await as(SUB);
  assert.equal(await count(`select jsonb_array_elements(my_sub_days())`), 1);
  // Hall Pass: the day's passes the Bible teacher sent and was sent, all arrived; schedules with times of their own.
  await as(TEACHER);
  const passes = (await one(`select hall_passes_mine() as m`)).m.passes;
  assert.deepEqual(passes.map((x: any) => [x.direction, x.open, !!x.arrivedAt]).sort(), [['in', false, true], ['out', false, true]]);
  assert.equal((await one(`select count(*)::int as n from jsonb_array_elements((select student_schedules_list())) x where (x->>'blocks')::int > 0`)).n, 5);
  const collins = (await one(`select id from profiles where first_name = 'Maya' and last_name = 'Collins'`)).id;
  assert.ok((await one(`select student_schedule('${collins}') as s`)).s.items.some((x: any) => x.title === 'Counseling check-in' && x.with === 'Maria Garcia'));
  await pinToday(null);

  // Out it comes; the parent, their children, the logins and Volleyball stay.
  await db.exec('reset role');
  await load(true);
  assert.equal(await count(`select 1 from profiles where managed and id not in ('${OLDER}', '${YOUNGER}', '${OUTSIDER}')`), 0);
  assert.equal(await count(`select 1 from college_steps_done`), 0);
  for (const t of ['forms', 'market_listings', 'volunteer_opportunities', 'volunteer_events', 'assignments', 'rosters', 'teacher_threads', 'sport_events', 'sport_registrations',
    'sis_students', 'section_meetings', 'help_sessions', 'class_attendance', 'folder_notes', 'student_schedule_blocks', 'hall_passes',
    'folder_note_attachments', 'parent_notes', 'absence_reports', 'lunch_visits', 'study_decks', 'study_notes', 'daily_verses', 'college_dates', 'college_opportunities', 'college_opportunity_students', 'college_opportunity_marks', 'transcript_requests', 'sis_alerts_sent',
    'ticketed_events', 'ticket_types', 'feedback_workshops', ...rest]) {
    assert.equal(await count(`select 1 from ${t}`), 0, t);
  }
  assert.equal(await count(`select 1 from sports`), 3, 'the real activities stay');
  assert.equal(await count(`select 1 from gallery_albums where grade is null`), 0, "Harvest Fest's album is gone");
  assert.equal(await count(`select 1 from gallery_albums where grade is not null and school_year = app.school_year_end()`), 16, 'the grade albums stay');
  assert.equal(await count(`select 1 from groups where grade is null`), 0, 'the Room Parents group is gone');
  assert.equal(await count(`select 1 from groups where grade is not null and archived_at is null`), 16, 'the grade chats stay');
  assert.equal(await count(`select 1 from memberships m join groups g on g.id = m.group_id where g.grade is null or m.user_id <> '${ME}'`), 0,
    "only the test parent's place in their children's grade chats");
  assert.equal(await count(`select 1 from sport_follows`), 0);
  assert.equal(await count(`select 1 from profiles where id in ('${ME}', '${STUDENT}', '${OLDER}', '${YOUNGER}', '${SENIOR}', '${TEACHER}', '${OUTSIDER}')`), 7);
});
