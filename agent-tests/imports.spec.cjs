const { test } = require('node:test');
const assert = require('node:assert/strict');
const { regression } = require('./support/check.cjs');
const { parseWhitelist } = require('../src/admin/whitelistText.ts');
const schedule = require('../src/schedule/scheduleFile.ts');
const devotion = require('../src/devotion/verseFile.ts');
const { csvRows } = require('../src/study/cardFile.ts');
const { money, parseDollars } = require('../src/schoolForms/payments.ts');

const email = 'sample@example.test';
test('Roster header, CRLF, tabs, capitalization and sub alias survive one paste', () => {
  const data = 'Email\tFirst\tLast\tRole\r\nSAMPLE@example.test\tRobin\tExample\tSub\r\n';
  const { rows, problems } = parseWhitelist(data);
  assert.deepEqual([rows, problems], [[{ email, firstName: 'Robin', lastName: 'Example', role: 'substitute' }], []]);
});

test('A missing roster role uses the selected default while a bad address gets a line number', () => {
  const { rows, problems } = parseWhitelist(email + ',Robin,Example,\nmissing,Example\n', 'family');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].role, 'family');
  assert.match(problems[0], /Line 2/);
});

test('Identical roster entries with case differences import only once', () => {
  const line = email + ',Robin,Example,Parent';
  assert.equal(parseWhitelist(line + '\n' + line.toUpperCase()).rows.length, 1);
});

test('[R6a] An explicit role takes precedence over a surname that matches a role', () => {
  for (const line of [email + ',Robin,Parent,Teacher', email + '\tRobin\tParent\tTeacher', 'Role,Last,First,Email\nTeacher,Parent,Robin,' + email]) {
    const { rows, problems } = parseWhitelist(line);
    assert.deepEqual([problems, rows[0].lastName, rows[0].role], [[], 'Parent', 'teacher']);
  }
});
test('[R6b] Flag a misspelled role before applying the paste default', () => {
  assert.match(parseWhitelist(email + ',Robin,Example,Teachre').problems[0], /Line 1: “Teachre” isn't a role/);
});
test('[R6c] Flag conflicting roles for the same normalized email', () => {
  assert.match(parseWhitelist(email + ',Robin,Example,Staff\n' + email.toUpperCase() + ',Robin,Example,Parent').problems[0], /both Staff and Parent/);
});

test('Fee display round-trips penny amounts, grouping and upper limit exactly', () => {
  for (const cents of [1, 9, 10, 29, 99, 100, 101, 123456, 9999999, 10000000]) {
    assert.equal(parseDollars(money(cents)), cents);
  }
});
test('Fees reject zero, negatives, excess precision, exponent notation and amounts over the limit', () => {
  for (const raw of ['', '0.00', '-5', '20.999', '1e2', 'NaN', '$100,000.01']) {
    assert.equal(parseDollars(raw), null, raw);
  }
});
for (const [suffix, raw, observed] of [['a', '12,50', 125000], ['b', '1 2.50', 1250], ['c', '1$5', 1500]]) {
  regression('R15' + suffix, 'Reject ambiguous dollar input ' + JSON.stringify(raw),
    null, observed, () => parseDollars(raw));
}

test('Quoted spreadsheet cells preserve embedded commas, escaped quotes and newlines', () => {
  assert.deepEqual(csvRows('topic,"a, b"\r\n"two\nlines","say ""yes"""'),
    [['topic', 'a, b'], ['two\nlines', 'say "yes"']]);
});

function timetable(lines) {
  const file = schedule.readScheduleFile('fixture.csv', 'Student,Grade,Days,Time,What\n' + lines.join('\n'));
  assert.deepEqual(file.missing, []);
  assert.equal(file.rows.length, lines.length);
  return schedule.rowsToLoad(file);
}

test('Mixed schedule preview keeps original line numbers and rejects bad days and reversed times', () => {
  const { rows, students } = timetable([
    'Casey Example,Grade 1,MWF,9:00-10:00,Lab',
    'Casey Example,Grade 1,Unknown,9:00-10:00,Skipped',
    'Casey Example,Grade 1,TTh,11:30–12:15 PM,Art',
    'Casey Example,Grade 1,TTh,10:00 AM-9:30 AM,Skipped',
  ]);
  assert.equal(students, 1);
  assert.deepEqual(rows.map(r => [r.line, r.grade, r.weekdays, r.start, r.end]),
    [[2, 1, [1, 3, 5], '09:00', '10:00'], [4, 1, [2, 4], '11:30', '12:15']]);
});

test('Grade is optional and K2, K3, K4, K and 12th stay distinct', () => {
  const grades = ['', 'K2', 'K3', 'K4', 'K', '12th'];
  const { rows, students } = timetable(grades.map(g => 'Casey Example,' + g + ',Mon,9:00-10:00,Lab'));
  assert.deepEqual(rows.map(r => r.grade), [null, -3, -2, -1, 0, 12]);
  assert.equal(students, grades.length);
});
for (const [suffix, grade, expected] of [['a', '1.0', [1]], ['b', '1-2', []], ['c', '13', []]]) {
  test('[R16' + suffix + '] Schedule preview resolves or flags grade ' + grade, () => {
    const { rows } = timetable(['Casey Example,' + grade + ',MWF,9:00-10:00,Lab']);
    assert.deepEqual(rows.map(r => r.grade), expected);
  });
}
test('Missing schedule columns block the entire import', () => {
  const file = schedule.readScheduleFile('fixture.csv', 'Student,Grade\nExample,2');
  assert.ok(file.missing.length);
  assert.equal(schedule.rowsToLoad(file).rows.length, 0);
});
test('Daily readings skip expired days and duplicate dates without dropping the valid leap day', () => {
  const file = devotion.readVerseFile('fixture.csv', [
    'Date,Reference,Verse,Thought', '2028-02-27,A,Text,Example', '2028-02-29,B,Text,Example',
    '2028-02-29,C,Second,Example', '2028-02-30,D,Text,Example',
  ].join('\n'), '2028-02-28');
  assert.deepEqual(file.missing, []);
  assert.deepEqual(devotion.rowsToLoad(file).map(r => [r.line, r.day]), [[3, '2028-02-29']]);
  assert.match(file.rows[2].problem, /row 3/);
});
