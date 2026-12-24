/** The whitelist's pasted rows (src/admin/whitelistText.ts) and support mode's minutes left (src/support/time.ts). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseWhitelist, reviewWhitelist, rowsToSave } from '../src/admin/whitelistText';
import { minutesLeft } from '../src/support/time';

test('whitelist paste: email anywhere, names in order, then the role; the same line twice counts once', () => {
  const text = [
    'JDoe@Example.com, Jane, Doe, Teacher',
    'Sam\tSmith\tsam@example.com\tsub',
    '"pat@example.com"',
    'jdoe@example.com, jane, doe, TEACHER',
    '',
  ].join('\n');
  const { rows, problems } = parseWhitelist(text);
  assert.deepEqual(problems, []);
  assert.deepEqual(rows, [
    { email: 'jdoe@example.com', firstName: 'Jane', lastName: 'Doe', role: 'teacher' },
    { email: 'sam@example.com', firstName: 'Sam', lastName: 'Smith', role: 'substitute' },
    { email: 'pat@example.com', firstName: '', lastName: '', role: 'parent' },
  ]);
  // A line without a role is a Parent, unless the office picked another role for the paste.
  assert.equal(parseWhitelist(text, 'teacher').rows[2].role, 'teacher');
  assert.deepEqual(parseWhitelist('Jane Doe\nok@example.com').problems, ['Line 1: no email address']);
});

test('whitelist paste: with a header, every column is what its header says', () => {
  const want = [{ email: 'jdoe@example.com', firstName: 'Jane', lastName: 'Parent', role: 'teacher' }];
  for (const text of [
    'Role,Last name,First name,Phone,E-mail address\nTeacher,Parent,Jane,555-0100,JDoe@example.com',
    '\n"Full Name"\tEmail\tType\r\n"Parent, Jane"\tjdoe@example.com\tTeachers\r\n',
    'Name,Parent email,Role\nJane Parent,jdoe@example.com,teacher',
  ]) {
    const got = parseWhitelist(text);
    assert.deepEqual([got.rows, got.problems, got.defaulted], [want, [], []], text);
  }
  assert.deepEqual(parseWhitelist('Email,Phone,Grade\na@example.com,1,2').unused, ['Phone', 'Grade']);
  const bad = (text: string) => { const { problems } = parseWhitelist(`Email,First,Last,Role\n${text}`); return problems; };
  assert.deepEqual(bad('Sam,Smith,sam@example.com,sub'), ['Line 2: “Sam” isn\'t an email address']);
  assert.deepEqual(bad(',Sam,Smith,sub'), ['Line 2: no email address']);
  assert.deepEqual(bad('sam@example.com,Sam,Smith,sub,extra'), ['Line 2: it has more columns than the header row']);
  assert.deepEqual(parseWhitelist('Email,Role,Role\na@example.com,Parent,Staff').problems, ['Line 1: there\'s more than one Role column']);
});

test('whitelist paste: anything that could be read two ways is a problem, never a guess', () => {
  const problems = (text: string) => parseWhitelist(text).problems;
  assert.match(problems('a@example.com,Robin,Example,Teachre')[0], /^Line 1: “Teachre” isn't a role \(Parent, Teacher/);
  assert.match(problems('a@example.com,Robin,Example,Admin')[0], /isn't a role/);
  assert.match(problems('a@example.com, Jane Doe, Teacher')[0], /can't tell whether “Teacher” is a name or the role/);
  assert.match(problems('a@example.com,staff')[0], /can't tell/);
  assert.match(problems('a@example.com,b@example.com,Jane,Parent')[0], /two email addresses/);
  assert.match(problems('a@example.com,Jane,Marie,Doe,Teacher')[0], /“Doe” isn't a role|more than an email/);
  assert.match(problems('<a@example.com>,Jane,Doe,Teacher')[0], /no email address/);
  // A missing role is only an empty one.
  assert.deepEqual(parseWhitelist('a@example.com,Robin,Parent,').rows[0], { email: 'a@example.com', firstName: 'Robin', lastName: 'Parent', role: 'parent' });
  assert.deepEqual(parseWhitelist('a@example.com,,,Teacher').rows[0].role, 'teacher');
  // The same address twice.
  assert.deepEqual(problems('a@example.com,Robin,Example,Staff\nA@example.com,Robin,Example,Parent'), ['Lines 1 and 2: a@example.com is both Staff and Parent']);
  assert.deepEqual(problems('a@example.com,Robin,Example,Teacher\na@example.com,Robin,Example,'), ['Lines 1 and 2: a@example.com is both Teacher and Parent']);
  assert.match(problems('a@example.com,Robin,Example,Staff\na@example.com,Rowan,Example,Staff')[0], /has two names \(Robin Example, Rowan Example\)/);
  const once = parseWhitelist('a@example.com\nA@example.com,Robin,Example,Parent');
  assert.deepEqual([once.problems, once.rows.length, once.rows[0].firstName], [[], 1, 'Robin']);
});

test('whitelist paste next to the list: what is added, what changes, and an admin role is never touched', () => {
  const entry = (email: string, role: string, tier: string | null = null) => ({ email, firstName: 'Old', lastName: 'Name', role, tier, usedAt: null });
  const entries = [entry('same@example.com', 'teacher'), entry('change@example.com', 'teacher'), entry('keeps@example.com', 'staff'), entry('it@example.com', 'staff', 'it')];
  const review = (text: string) => reviewWhitelist(parseWhitelist(text), entries);
  const { rows, problems } = review(['new@example.com,New,Person,Teacher', 'same@example.com,,,Teacher', 'change@example.com,Old,Name,Parent',
    'keeps@example.com', 'it@example.com,Other,Name,Staff'].join('\n'));
  assert.deepEqual(problems, []);
  assert.deepEqual(rows.map((r) => [r.email, r.state, r.was, r.role, r.defaulted]), [
    ['new@example.com', 'new', null, 'teacher', false], ['same@example.com', 'same', 'teacher', 'teacher', false],
    ['change@example.com', 'change', 'teacher', 'parent', false], ['keeps@example.com', 'same', 'staff', 'staff', true],
    ['it@example.com', 'same', 'staff', 'staff', false],
  ]);
  assert.deepEqual(rowsToSave(rows).map((r) => r.email), ['new@example.com', 'change@example.com']);
  assert.match(review('it@example.com,Old,Name,Teacher').problems[0], /has an admin role on the list/);
  assert.deepEqual(review('same@example.com,New,Name,Teacher').rows.map((r) => [r.state, r.firstName]), [['change', 'New']]);
});

test('support mode: whole minutes left, rounded up; nothing once over', () => {
  const now = Date.parse('2026-12-17T15:00:00Z');
  assert.equal(minutesLeft('2026-12-17T16:00:00Z', now), 60);
  assert.equal(minutesLeft('2026-12-17T15:00:10Z', now), 1);
  assert.equal(minutesLeft('2026-12-17T14:59:00Z', now), null);
  assert.equal(minutesLeft(null, now), null);
});

test("step 7's whitelist comes from ROADMAP.md's Beta testers: everyone's kind, only set admin roles; support mode is marked", async () => {
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { betaTesters } = await import('../scripts/clean_start_setup.mjs');
  const people = betaTesters(readFileSync(join(__dirname, '..', 'ROADMAP.md'), 'utf8')) as
    { email: string; first: string; last: string; role: string | null; tier: string | null; support: boolean }[];
  assert.ok(people.length >= 10);
  assert.ok(people.every((p) => /^[^@\s]+@[^@\s]+\.[a-z]+$/.test(p.email)));
  // Being on the list is the approval, so every tester has a kind: Parent when the row names none.
  assert.deepEqual(people.filter((p) => !p.role).map((p) => p.email), []);
  assert.equal(betaTesters('### Beta testers\n| A B | a@example.com | — | — |\n')[0].role, 'parent');
  const by = (first: string) => people.find((p) => p.first === first)!;
  assert.deepEqual([by('Rachel').role, by('Rachel').tier], ['admin', 'director']);
  assert.deepEqual([by('Brenton').role, by('Brenton').tier], ['staff', 'it']);
  assert.deepEqual([by('Kelly').role, by('Kelly').tier], ['admin', null]);
  assert.deepEqual([by('Pat').role, by('Pat').tier], ['admin', 'app_admin']);
  // Ben and Pat build and test the app.
  assert.deepEqual([by('Ben').role, by('Ben').tier], ['admin', 'app_admin']);
  assert.equal(people.filter((p) => p.tier === 'director').length, 1);
});
