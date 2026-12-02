/**
 * The Student app's records, read live and never kept: what the student-records Edge Function makes of a record in the
 * one shape every provider reads into (supabase/functions/student-records/record.ts), which systems are connected, and
 * the nightly roster sync's OneRoster reading (oneroster.ts) for every system in systems.ts.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { alertsOf, courseDetail, dashboardRecord, sweepItems, type SisRecord } from '../supabase/functions/student-records/record';
import { NotConnected, providerFor, readsRecords } from '../supabase/functions/student-records/providers';
import { readRoster, rosterPayload, type Roster } from '../supabase/functions/student-records/oneroster';
import { SYSTEMS } from '../supabase/functions/student-records/systems';

const record: SisRecord = {
  schoolYear: 2027,
  terms: [{ name: 'Semester 2', startsOn: '2027-01-06', endsOn: '2027-05-21' }, { name: 'Semester 1', startsOn: '2026-08-05', endsOn: '2026-12-18' }],
  homeroom: 'Mrs. Taylor', advisor: '', details: [{ label: 'Locker', value: '214' }, { label: 'Empty', value: '' }],
  attendance: [
    { day: '2026-09-15', kind: 'absent', excused: true, note: 'Sick' },
    { day: '2026-10-02', kind: 'tardy' },
    { day: '2026-05-20', kind: 'absent' },   // last school year
  ],
  courses: [
    { sisId: 'M6', name: 'Math 6', average: 88.5, letter: 'B', categories: [{ name: 'Tests', weight: 60 }], grades: [
      { sisId: 'q2', title: 'Quiz 2', dueOn: '2026-09-20', score: 18, maxScore: 20 },
      { sisId: 'h3', title: 'Homework 3', dueOn: '2026-09-10', status: 'missing', maxScore: 10 },
      { sisId: 'p1', title: 'Project', dueOn: '2026-12-15', status: 'pending', maxScore: 50 },
    ] },
    { sisId: 'S6', name: 'Science 6', average: 66, letter: 'D', grades: [{ sisId: 'l1', title: 'Lab 1', dueOn: '2026-10-01', status: 'missing', maxScore: 10 }] },
    { sisId: 'B6', name: 'Bible 6', average: null },
  ],
};
const link = { studentId: 'kid', sisId: '1001', source: 'sample' };

test('the dashboard: this school year only, newest first, empty fields left out', () => {
  const d = dashboardRecord(link, record, '2026-12-02T15:00:00Z');
  assert.deepEqual([d.sisId, d.source, d.homeroom, d.advisor, d.readAt], ['1001', 'sample', 'Mrs. Taylor', null, '2026-12-02T15:00:00Z']);
  assert.deepEqual(d.details, [{ label: 'Locker', value: '214' }]);
  assert.deepEqual(d.terms.map((t) => t.name), ['Semester 1', 'Semester 2']);
  assert.deepEqual(d.attendance.map((a) => [a.day, a.kind, a.excused]), [['2026-10-02', 'tardy', false], ['2026-09-15', 'absent', true]]);
  assert.deepEqual(d.courses.map((c) => [c.id, c.average, c.missing]), [['M6', 88.5, 1], ['S6', 66, 1], ['B6', null, 0]]);
});

test('a class: every piece of work, oldest first; a class not on the record is null', () => {
  const c = courseDetail(record, 'M6')!;
  assert.deepEqual(c.assignments.map((a) => [a.id, a.status]), [['h3', 'missing'], ['q2', 'graded'], ['p1', 'pending']]);
  assert.deepEqual(c.categories, [{ name: 'Tests', weight: 60 }]);
  assert.equal(courseDetail(record, 'nope'), null);
});

test('alerts: missing work most recent first, classes under the line lowest first', () => {
  const a = alertsOf(record, 70);
  assert.deepEqual(a.missing.map((m) => m.title), ['Lab 1', 'Homework 3']);
  assert.deepEqual(a.low.map((l) => [l.course, l.average]), [['Science 6', 66]]);
  assert.deepEqual(alertsOf(record, 60).low, []);
  // The sweep hands over ids and averages; the database decides what's new and what's low, and keeps only keys.
  const s = sweepItems('kid', record);
  assert.deepEqual(s.missing.map((m) => `${m.courseId}:${m.itemId}`), ['M6:h3', 'S6:l1']);
  assert.deepEqual(s.courses.map((c) => [c.courseId, c.average]), [['M6', 88.5], ['S6', 66], ['B6', null]]);
});

test("only the sample records are connected; a real system says it isn't yet", () => {
  assert.ok(providerFor('sample'));
  for (const source of ['facts', 'blackbaud']) {
    assert.throws(() => providerFor(source, SYSTEMS[source].name),
      (e) => e instanceof NotConnected && e.message === `Grades from ${SYSTEMS[source].name} aren't connected to the app yet.`);
  }
  // The hourly sweep skips links it can't read yet.
  assert.deepEqual(['sample', 'facts', 'blackbaud', 'nope'].map(readsRecords), [true, false, false, false]);
});

const roster = (): Roster => ({
  students: [
    { sourcedId: 's1', givenName: ' Nia ', familyName: 'Ruiz', role: 'student' },
    { sourcedId: 's2', givenName: 'Omar', familyName: 'Ruiz', role: 'student' },
    { sourcedId: 's3', givenName: 'Gone', familyName: 'Away', role: 'student', status: 'tobedeleted' },
  ],
  teachers: [{ sourcedId: 't1', givenName: 'Ann', familyName: 'Lee', role: 'teacher', email: 'ann@school.test' }, { sourcedId: 't2', role: 'teacher', email: 'aide@school.test' }],
  demographics: [{ sourcedId: 's1', birthDate: '2015-03-04' }, { sourcedId: 's2', birthdate: '2015-06-07T00:00:00Z' }],
  sessions: [{ sourcedId: 'fall', endDate: '2026-12-18' }, { sourcedId: 'spring', endDate: '2027-05-21' }],
  classes: [
    { sourcedId: 'c1', title: 'Math 5', terms: [{ sourcedId: 'fall' }, { sourcedId: 'spring' }] },
    { sourcedId: 'c2', title: 'Art', terms: [{ sourcedId: 'fall' }] },          // ended
    { sourcedId: 'c3', title: '', classCode: 'BIB5', terms: [{ sourcedId: 'unknown' }] },
    { sourcedId: 'c4', title: 'Old', status: 'tobedeleted' },
  ],
  enrollments: [
    { sourcedId: 'e1', class: { sourcedId: 'c1' }, user: { sourcedId: 't2' }, role: 'teacher' },
    { sourcedId: 'e2', class: { sourcedId: 'c1' }, user: { sourcedId: 't1' }, role: 'teacher', primary: 'true' },
    { sourcedId: 'e3', class: { sourcedId: 'c1' }, user: { sourcedId: 's1' }, role: 'student' },
    { sourcedId: 'e4', class: { sourcedId: 'c1' }, user: { sourcedId: 's2' }, role: 'student', endDate: '2026-11-01' },   // moved out
    { sourcedId: 'e5', class: { sourcedId: 'c1' }, user: { sourcedId: 's3' }, role: 'student' },                          // left the school
    { sourcedId: 'e6', class: { sourcedId: 'c3' }, user: { sourcedId: 's2' }, role: 'student' },
    { sourcedId: 'e7', class: { sourcedId: 'c3' }, user: { sourcedId: 's2' }, role: 'student', status: 'tobedeleted' },
  ],
  warnings: [],
});

test("the roster sync: the system's students with birthdays, and the classes going on now with their main teacher", () => {
  const p = rosterPayload(roster(), '2027-01-10');
  assert.deepEqual(p.students, [
    { sisId: 's1', firstName: 'Nia', lastName: 'Ruiz', birthday: '2015-03-04' },
    { sisId: 's2', firstName: 'Omar', lastName: 'Ruiz', birthday: '2015-06-07' },
  ]);
  assert.deepEqual(p.sections, [
    { sisId: 'c1', name: 'Math 5', teacherEmail: 'ann@school.test', students: ['s1'] },
    { sisId: 'c3', name: 'BIB5', teacherEmail: null, students: ['s2'] },
  ]);
  assert.deepEqual(p.counts, { students: 2, withBirthday: 2, teachers: 2, classes: 2, classesWithTeacher: 1 });
  // In the fall, Art is still on and Omar still in Math; without terms, every class counts.
  const fall = rosterPayload(roster(), '2026-10-01');
  assert.deepEqual(fall.sections.map((x) => [x.sisId, x.students]), [['c1', ['s1', 's2']], ['c2', []], ['c3', ['s2']]]);
  assert.equal(rosterPayload({ ...roster(), sessions: [] }, '2027-01-10').sections.length, 3);
});

test('reading OneRoster: client credentials, the system\'s own headers, every page, and what it may not read', async () => {
  const calls: { url: string; headers: Record<string, string>; body?: string }[] = [];
  const people = Array.from({ length: 7 }, (_, i) => ({ sourcedId: `s${i}`, givenName: `Kid${i}`, familyName: 'X', role: 'student' }));
  const fake = async (url: string, init?: RequestInit) => {
    calls.push({ url, headers: init?.headers as Record<string, string>, body: init?.body as string | undefined });
    if (url === 'https://sis.test/token') return new Response(JSON.stringify({ access_token: 'tok' }));
    const u = new URL(url);
    const offset = Number(u.searchParams.get('offset'));
    if (u.pathname.endsWith('/students')) {
      // A system that sends 3 a page whatever it's asked, and says how many there are.
      return new Response(JSON.stringify({ users: people.slice(offset, offset + 3) }), { headers: { 'X-Total-Count': '7' } });
    }
    if (u.pathname.endsWith('/demographics')) return new Response('{}', { status: 403 });
    const key = u.pathname.split('/').pop()!;
    return new Response(JSON.stringify({ [key === 'teachers' ? 'users' : key]: [] }));
  };
  const r = await readRoster({ tokenUrl: 'https://sis.test/token', baseUrl: 'https://sis.test/or/v1p1/', clientId: 'id', clientSecret: 'secret',
    scope: 'roster.readonly', headers: { 'Bb-Api-Subscription-Key': 'sub' } }, fake);
  assert.equal(r.students.length, 7);
  const token = calls[0];
  assert.equal(token.headers.Authorization, `Basic ${btoa('id:secret')}`);
  assert.equal(token.body, 'grant_type=client_credentials&scope=roster.readonly');
  const api = calls.filter((c) => c.url.startsWith('https://sis.test/or/'));
  assert.ok(api.every((c) => c.headers.Authorization === 'Bearer tok' && c.headers['Bb-Api-Subscription-Key'] === 'sub'));
  assert.deepEqual(api.filter((c) => c.url.includes('/students')).map((c) => new URL(c.url).searchParams.get('offset')), ['0', '3', '6']);
  assert.deepEqual(r.warnings.map((w) => w.split(' (')[0]), ['No birthdays']);
  // A refused key stops it.
  await assert.rejects(readRoster({ tokenUrl: 'https://sis.test/token', baseUrl: 'https://sis.test', clientId: 'a', clientSecret: 'b' },
    async () => new Response('{}', { status: 401 })), /refused the app's key/);
});

test('every system names the keys it needs, and the setup script reads the same list', () => {
  for (const [source, sys] of Object.entries(SYSTEMS)) {
    assert.match(source, /^[a-z][a-z0-9_]{0,31}$/);
    assert.ok(sys.secrets.every((k) => /^[A-Z][A-Z0-9_]+$/.test(k) && !k.startsWith('SUPABASE_')), `${source}: secret names`);
    // With every key it connects; without one it says which.
    const conn = sys.roster((k) => (sys.secrets.includes(k) ? `https://${k.toLowerCase()}.test` : undefined));
    assert.ok(conn.tokenUrl.startsWith('https://') && conn.baseUrl.startsWith('https://'), source);
    for (const k of sys.secrets) assert.throws(() => sys.roster((x) => (x === k ? undefined : 'v')), new RegExp(`${k} isn't set`));
    assert.ok(sys.portal.url === null || sys.portal.url.startsWith('https://'));
  }
  const script = readFileSync(join(__dirname, '../scripts/student_system.mjs'), 'utf8');
  assert.match(script, /import\('\.\.\/supabase\/functions\/student-records\/systems\.ts'\)/);
});
