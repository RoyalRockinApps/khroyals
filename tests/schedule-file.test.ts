/** src/schedule/scheduleFile.ts: student schedules read from a spreadsheet file. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchedRows, parseDays, parseGrade, parseTime, parseTimeRange, previewOrder, readScheduleFile, rowsToLoad } from '../src/schedule/scheduleFile';

test('days read the ways schools write them', () => {
  const cases: [string, number[] | null][] = [
    ['Mon, Wed, Fri', [1, 3, 5]], ['MWF', [1, 3, 5]], ['TTh', [2, 4]], ['Tue/Thu', [2, 4]], ['M-F', [1, 2, 3, 4, 5]],
    ['Mon–Thu', [1, 2, 3, 4]], ['Every day', [1, 2, 3, 4, 5]], ['daily', [1, 2, 3, 4, 5]], ['Tuesdays and Thursdays', [2, 4]],
    ['MTWRF', [1, 2, 3, 4, 5]], ['Wednesday', [3]], ['1, 3', [1, 3]],
    ['Sat', null], ['', null], ['Fri-Mon', null], ['sometimes', null],
  ];
  for (const [text, want] of cases) assert.deepEqual(parseDays(text), want, text);
});

test('times: 12- or 24-hour; without AM/PM, 1:00 to 6:59 is the afternoon', () => {
  const cases: [string, string | null][] = [
    ['1:00 PM', '13:00'], ['1pm', '13:00'], ['10:30 a.m.', '10:30'], ['12:15 PM', '12:15'], ['12:00 AM', '00:00'],
    ['13:00', '13:00'], ['13:00:00', '13:00'], ['9:05', '09:05'], ['1:30', '13:30'], ['7:45', '07:45'],
    ['noon', null], ['1', null], ['25:00', null], ['13:00 PM', null],
  ];
  for (const [text, want] of cases) assert.equal(parseTime(text), want, text);
  assert.deepEqual(parseTimeRange('10:00–10:30 AM'), ['10:00', '10:30']);
  assert.deepEqual(parseTimeRange('1-1:30 pm'), ['13:00', '13:30']);
  assert.deepEqual(parseTimeRange('11:30-12:15 PM'), ['11:30', '12:15']);
  assert.deepEqual(parseTimeRange('8:00 AM to 8:50 AM'), ['08:00', '08:50']);
  assert.equal(parseTimeRange('all morning'), null);
});

test('grades: numbers, ordinals and the kindergarten years', () => {
  const cases: [string, number | null][] = [['10', 10], ['10th', 10], ['Grade 3', 3], ['1st', 1], ['K', 0], ['Kindergarten', 0],
    ['K2', -3], ['K4', -1], ['K-4', -1], ['K 3', -2], ['K5', 0], ['', null], ['13', null], ['senior', null],
    // A spreadsheet writes the number 1 as 1.0; a range or a list of grades isn't one.
    ['1.0', 1], ['10.00', 10], ['Gr. 7', 7], ['10th grade', 10], ['1-2', null], ['10/11', null], ['1.5', null], ['0', null], ['-1', null], ['K-12', null]];
  for (const [text, want] of cases) assert.equal(parseGrade(text), want, text);
});

test('a file: columns by their headers in any order, a row number for each problem', () => {
  const csv = [
    'Room,Student,Grade,What,Days,Start,End,Teacher',
    'Room 110,Ava Reyes,10th,Speech,Tue/Thu,10:00 AM,10:30 AM,Mrs. Allen',
    'Cafeteria,Ava Reyes,10,Lunch,Every day,11:30,12:00,',
    ',"Chen, Liam",10,Reading help,MWF,9:15,9:45,lchen@example.org',
    'Gym,Noah Smith,,PE,Sat,1:00,1:50,',
    'Gym,Noah Smith,,PE,MWF,2:00,1:50,',
    '',
  ].join('\r\n');
  const f = readScheduleFile('schedules.csv', csv);
  assert.deepEqual(f.missing, []);
  assert.deepEqual(f.rows.map((r) => [r.line, r.student, r.grade, r.weekdays, r.start, r.end, r.activity, r.place, r.with, r.problem]), [
    [2, 'Ava Reyes', 10, [2, 4], '10:00', '10:30', 'Speech', 'Room 110', 'Mrs. Allen', null],
    [3, 'Ava Reyes', 10, [1, 2, 3, 4, 5], '11:30', '12:00', 'Lunch', 'Cafeteria', '', null],
    [4, 'Chen, Liam', 10, [1, 3, 5], '09:15', '09:45', 'Reading help', '', 'lchen@example.org', null],
    [5, 'Noah Smith', null, [], '13:00', '13:50', 'PE', 'Gym', '', 'Days not understood: “Sat”'],
    [6, 'Noah Smith', null, [1, 3, 5], '14:00', '13:50', 'PE', 'Gym', '', 'It ends before it starts'],
  ]);
  const load = rowsToLoad(f);
  assert.equal(load.rows.length, 3);
  assert.equal(load.students, 2);
  assert.ok(load.rows.every((r) => !('problem' in r)));
});

test('First and Last columns, a Time column with a range, tabs; a file without the columns it needs says which', () => {
  const tsv = 'First\tLast\tDays\tTime\tActivity\nAva\tReyes\tM-F\t8:00-8:50 AM\tHomeroom\n';
  const f = readScheduleFile('s.tsv', tsv);
  assert.deepEqual(f.rows.map((r) => [r.student, r.weekdays.length, r.start, r.end, r.activity]), [['Ava Reyes', 5, '08:00', '08:50', 'Homeroom']]);
  assert.deepEqual(readScheduleFile('s.csv', 'Name,Start\nAva Reyes,9:00\n').missing, ['Days', 'End', 'What']);
  assert.deepEqual(readScheduleFile('s.csv', '').missing, ['Student', 'Days', 'Start', 'End', 'What']);
});

test('a grade or birthday that cannot be read stops the row; blank ones do not', () => {
  const f = readScheduleFile('s.csv', ['Student,Student ID,DOB,Grade,Days,Time,What',
    'Ava Reyes,A-17,3/4/2012,1.0,MWF,9:00-10:00,Lab', 'Ava Reyes,,,13,MWF,9:00-10:00,Lab', 'Ava Reyes,,,1-2,MWF,9:00-10:00,Lab',
    'Ava Reyes,,3/4,,MWF,9:00-10:00,Lab', 'Ava Reyes,,2099-01-01,,MWF,9:00-10:00,Lab', 'Ava Reyes,,,,MWF,9:00-10:00,Lab'].join('\n'), '2026-12-23');
  assert.deepEqual(f.rows.map((r) => [r.id, r.birthday, r.grade, r.problem]), [
    ['A-17', '2012-03-04', 1, null], ['', null, null, 'Grade not understood: “13”'], ['', null, null, 'Grade not understood: “1-2”'],
    ['', null, null, 'Birthday not understood: “3/4”'], ['', null, null, 'Birthday not understood: “2099-01-01”'], ['', null, null, null],
  ]);
  assert.deepEqual(rowsToLoad(f).rows.map((r) => r.line), [2, 7]);
});

test('only rows the preview matched are loaded, by the student it showed; shared names are read first', () => {
  const { rows } = rowsToLoad(readScheduleFile('s.csv', 'Student,Days,Time,What\nA B,M,9:00-10:00,Lab\nC D,M,9:00-10:00,Lab\nA B,T,9:00-10:00,Art'));
  const student = (id: string, lines: number[], sameName = false, before: { title: string; weekdays: number[]; start: string; end: string }[] = []) =>
    ({ id, name: id, grade: 1, lines, sameName, before });
  assert.deepEqual(matchedRows(rows, { students: [student('one', [2, 4])] }).map((r) => [r.line, r.id]), [[2, 'one'], [4, 'one']]);
  assert.deepEqual(matchedRows(rows, { students: [] }), []);
  const had = [{ title: 'Lunch', weekdays: [1], start: '11:30', end: '12:00' }];
  assert.deepEqual(previewOrder([student('new', [1]), student('replaced', [2], false, had), student('twin', [3], true)]).map((s) => s.id), ['twin', 'replaced', 'new']);
});
