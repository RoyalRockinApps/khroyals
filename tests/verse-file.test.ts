/** src/devotion/verseFile.ts: daily verses read from a spreadsheet file. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDay, plusDays, readVerseFile, rowsToLoad } from '../src/devotion/verseFile';

const TODAY = '2026-12-15';

test('dates read the ways spreadsheets write them; one without a year is the next from today on', () => {
  const cases: [string, string | null][] = [
    ['1/5/2027', '2027-01-05'], ['01/05/2027', '2027-01-05'], ['1/5/27', '2027-01-05'], ['2027-01-05', '2027-01-05'],
    ['2027-01-05 00:00:00', '2027-01-05'], ['2027/1/5', '2027-01-05'], ['1-5-2027', '2027-01-05'], ['1/5/2027 0:00', '2027-01-05'],
    ['Jan 5, 2027', '2027-01-05'], ['January 5 2027', '2027-01-05'], ['Tue, Jan 5, 2027', '2027-01-05'],
    ['Tuesday, January 5th, 2027', '2027-01-05'], ['5 January 2027', '2027-01-05'], ['Sept. 7, 2027', '2027-09-07'],
    ['Jan 5', '2027-01-05'], ['1/5', '2027-01-05'], ['Dec 15', '2026-12-15'], ['12/20', '2026-12-20'], ['Dec 14', '2027-12-14'],
    ['2/30/2027', null], ['13/1/2027', null], ['Janx 5', null], ['next Tuesday', null], ['', null], ['46392', null],
  ];
  for (const [text, want] of cases) assert.equal(parseDay(text, TODAY), want, text);
  assert.equal(plusDays('2026-12-31', 1), '2027-01-01');
});

test('a file with a header: columns by name in any order, quoted verses with commas, Thought optional', () => {
  const csv = '﻿Scripture,Date,Text\r\n'
    + 'Psalm 118:24,1/5/2027,"This is the day which the LORD hath made; we will rejoice and be glad in it."\r\n'
    + '"Philippians 4:13",1/6/2027,"I can do all things through Christ, which strengtheneth me."\r\n'
    + ',,\r\n';
  const f = readVerseFile('verses.csv', csv, TODAY);
  assert.deepEqual(f.missing, []);
  assert.deepEqual(rowsToLoad(f), [
    { line: 2, day: '2027-01-05', reference: 'Psalm 118:24', verse: 'This is the day which the LORD hath made; we will rejoice and be glad in it.', thought: '' },
    { line: 3, day: '2027-01-06', reference: 'Philippians 4:13', verse: 'I can do all things through Christ, which strengtheneth me.', thought: '' },
  ]);

  const tsv = 'Day\tReference\tVerse\tThought for the day\n2027-01-07\tJohn 3:16\tFor God so loved the world.\tHe gave.\n';
  assert.deepEqual(rowsToLoad(readVerseFile('verses.tsv', tsv, TODAY))[0], { line: 2, day: '2027-01-07', reference: 'John 3:16', verse: 'For God so loved the world.', thought: 'He gave.' });
  const semi = 'Date;Reference;Verse\n1/8/2027;Psalm 23:1;"The LORD is my shepherd; I shall not want."\n';
  assert.equal(rowsToLoad(readVerseFile('verses.csv', semi, TODAY))[0].verse, 'The LORD is my shepherd; I shall not want.', 'a semicolon-separated file');
});

test('a file without a header is read as Date, Reference, Verse, Thought when it starts with a date', () => {
  const f = readVerseFile('verses.csv', '1/5/2027,Psalm 118:24,This is the day.,A new start.\n1/6/2027,John 3:16,For God so loved the world.\n', TODAY);
  assert.deepEqual(rowsToLoad(f).map((r) => [r.line, r.day, r.reference, r.thought]),
    [[1, '2027-01-05', 'Psalm 118:24', 'A new start.'], [2, '2027-01-06', 'John 3:16', '']]);
  assert.deepEqual(readVerseFile('verses.csv', 'Day,Passage\n1/5/2027,Psalm 118:24\n', TODAY).missing, ['Verse']);
  assert.deepEqual(readVerseFile('verses.csv', 'Week,Notes\n1,Hello\n', TODAY).missing, ['Date', 'Reference', 'Verse']);
  assert.deepEqual(readVerseFile('verses.csv', '\n\n', TODAY), { rows: [], missing: ['Date', 'Reference', 'Verse'] });
});

test("rows with problems are left out, each saying why by its row in the spreadsheet", () => {
  const csv = [
    'Date,Reference,Verse,Thought',
    '12/14/2026,Psalm 1:1,Blessed is the man.,',
    '1/5/2028,Psalm 1:2,His delight is in the law of the LORD.,',
    'someday,Psalm 1:3,He shall be like a tree.,',
    ',Psalm 1:4,The ungodly are not so.,',
    '1/5/2027,,Blessed is the man.,',
    '1/6/2027,Psalm 1:5,,',
    `1/7/2027,Psalm 1:6,${'x'.repeat(801)},`,
    `1/8/2027,${'y'.repeat(81)},A verse.,`,
    `1/11/2027,Psalm 2:1,A verse.,${'z'.repeat(1501)}`,
    '1/12/2027,Psalm 2:2,A verse.,',
    '2027-01-12,Psalm 2:3,Another verse for the same day.,',
    '12/15/2026,Psalm 2:4,Today is fine.,',
  ].join('\n');
  const f = readVerseFile('verses.csv', csv, TODAY);
  assert.deepEqual(f.rows.map((r) => [r.line, r.problem]), [
    [2, 'That day has passed.'],
    [3, 'More than a year ahead.'],
    [4, "Can't read the date “someday” (write it like 1/5/2027)."],
    [5, 'No date.'],
    [6, 'No reference.'],
    [7, 'No verse.'],
    [8, 'The verse is over 800 characters.'],
    [9, 'The reference is over 80 characters.'],
    [10, 'The thought is over 1,500 characters.'],
    [11, null],
    [12, 'Same day as row 11.'],
    [13, null],
  ]);
  assert.deepEqual(rowsToLoad(f).map((r) => r.line), [11, 13]);
});
