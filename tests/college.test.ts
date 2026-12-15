/** src/college/lists.ts: scholarships' and grants' deadlines and who they're for, and the counselors' Students list. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { CollegeProgress } from '../src/api/college';
import {
  KIND_LABEL, MARK_LABEL, OPPORTUNITY_LABEL, activityLine, audienceLabel, deadlineLine, filterProgress, marksLine, progressLine, splitByDeadline, yearShare,
} from '../src/college/lists';

const migrations = readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql')).sort()
  .map((f) => readFileSync(join('supabase/migrations', f), 'utf8')).join('\n');

test('kinds and marks match the database checks', () => {
  assert.match(migrations, /college_opportunities \([\s\S]*?kind\s+text not null check \(kind in \('scholarship', 'grant'\)\)/);
  assert.deepEqual(Object.keys(OPPORTUNITY_LABEL), ['scholarship', 'grant']);
  assert.match(migrations, /status\s+text not null check \(status in \('applied', 'awarded'\)\)/);
  assert.deepEqual(Object.keys(MARK_LABEL), ['applied', 'awarded']);
  assert.match(migrations, /add constraint college_dates_kind_check check \(kind in \('test', 'event'\)\)/);
  assert.deepEqual(Object.keys(KIND_LABEL), ['test', 'event']);
});

test('a deadline reads as days left, urgent within a week, then closed', () => {
  const today = '2026-12-15';
  assert.deepEqual(deadlineLine('2026-12-15', today), { text: 'Due today', urgent: true, closed: false });
  assert.deepEqual(deadlineLine('2026-12-16', today), { text: 'Due Dec 16 (1 day left)', urgent: true, closed: false });
  assert.deepEqual(deadlineLine('2026-12-22', today), { text: 'Due Dec 22 (7 days left)', urgent: true, closed: false });
  assert.deepEqual(deadlineLine('2027-01-20', today), { text: 'Due Jan 20 (36 days left)', urgent: false, closed: false });
  assert.deepEqual(deadlineLine('2026-12-01', today), { text: 'Closed Dec 1', urgent: false, closed: true });
  const { open, closed } = splitByDeadline([{ deadline: '2027-02-01' }, { deadline: '2026-11-01' }, { deadline: '2026-12-15' }, { deadline: '2026-12-01' }], today);
  assert.deepEqual(open.map((o) => o.deadline), ['2026-12-15', '2027-02-01']);
  assert.deepEqual(closed.map((o) => o.deadline), ['2026-12-01', '2026-11-01']);
});

test('who one is for, and who applied', () => {
  const none = { forStudents: false, students: [] };
  assert.equal(audienceLabel({ ...none, grades: [9, 10, 11, 12] }), 'All high schoolers');
  assert.equal(audienceLabel({ ...none, grades: [12, 11] }), '11th and 12th grade');
  assert.equal(audienceLabel({ ...none, grades: [9, 10, 12] }), '9th, 10th and 12th grade');
  assert.equal(audienceLabel({ ...none, grades: [12] }), '12th grade');
  const ava = { id: 'a', name: 'Ava Reyes', grade: 11 };
  assert.equal(audienceLabel({ grades: [9, 10, 11, 12], forStudents: true, students: [ava] }), 'Ava Reyes');
  assert.equal(audienceLabel({ grades: [9, 10, 11, 12], forStudents: true, students: [ava, { ...ava, id: 'b' }, { ...ava, id: 'c' }] }), '3 students');
  assert.equal(marksLine([]), 'No one has applied yet');
  assert.equal(marksLine([{ status: 'applied' }, { status: 'awarded' }, { status: 'applied' }]), '3 applied · 1 won');
});

test('the counselors find students by grade, by name, or the ones behind', () => {
  const p = (name: string, grade: number, o: Partial<CollegeProgress> = {}): CollegeProgress => ({
    id: name, name, grade, hasLogin: true, done: 0, total: 4, behind: 0, applied: 0, awarded: 0, waiting: 0, lastDoneAt: null, ...o,
  });
  const list = [p('Isaac Turner', 12, { behind: 3 }), p('Maya Collins', 11), p('Lucas Reed', 10, { behind: 1 }), p('Maya Brooks', 9)];
  const names = (l: CollegeProgress[]) => l.map((x) => x.name);
  assert.deepEqual(names(filterProgress(list, 'all', '')), names(list));
  assert.deepEqual(names(filterProgress(list, 'behind', '')), ['Isaac Turner', 'Lucas Reed']);
  assert.deepEqual(names(filterProgress(list, 11, '')), ['Maya Collins']);
  assert.deepEqual(names(filterProgress(list, 'all', 'maya')), ['Maya Collins', 'Maya Brooks']);
  assert.deepEqual(names(filterProgress(list, 'all', ' maya  col ')), ['Maya Collins']);
  assert.deepEqual(names(filterProgress(list, 10, 'maya')), []);

  assert.equal(yearShare({ done: 3, total: 4 }), 0.75);
  assert.equal(yearShare({ done: 0, total: 0 }), 1);
  assert.equal(progressLine(p('A', 11, { done: 3, total: 5, behind: 2 })), '3 of 5 steps this year · 2 left from earlier years');
  assert.equal(progressLine(p('A', 9, { done: 1, total: 1, hasLogin: false })), '1 of 1 step this year · No login yet');
  assert.equal(activityLine(p('A', 12)), null);
  assert.equal(activityLine(p('A', 12, { applied: 2, awarded: 1, waiting: 1 })), 'Applied for 2 · won 1 · 1 transcript waiting');
});
