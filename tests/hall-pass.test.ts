/** src/hallPass/timer.ts: Hall Pass's timer words; src/hallPass/nurse.ts: why a student goes to the nurse. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { minutesLabel, timerLabel } from '../src/hallPass/timer';
import { NURSE_REASONS, nurseReady, reasonsText, toggleReason } from '../src/hallPass/nurse';

test('the timer reads minutes and seconds (hours once past one)', () => {
  assert.deepEqual([0, 42_000, 245_900, 3_730_000, -5].map(timerLabel), ['0:00', '0:42', '4:05', '1:02:10', '0:00']);
});

test('how long it took, rounded up like the arrival notification', () => {
  assert.deepEqual([30_000, 60_000, 61_000, 12 * 60_000].map(minutesLabel), ['under a minute', '1 minute', '2 minutes', '12 minutes']);
});

test("the nurse's reasons are the same in the app and the database, in words too", () => {
  const dir = join(__dirname, '../supabase/migrations');
  const sql = readFileSync(join(dir, readdirSync(dir).find((f) => f.endsWith('_hall_pass_nurse.sql'))!), 'utf8');
  const check = /reasons <@ array\[([^\]]*)\]/.exec(sql);
  assert.ok(check, 'hall_passes.reasons has a check');
  assert.deepEqual([...check[1].matchAll(/'([^']+)'/g)].map((m) => m[1]), NURSE_REASONS.map((r) => r.key));
  const labels = Object.fromEntries([...sql.matchAll(/when '([a-z_]+)' then '([^']+)'/g)].map((m) => [m[1], m[2]]));
  assert.deepEqual(labels, Object.fromEntries(NURSE_REASONS.map((r) => [r.key, r.label])));
});

test('reasons read in the list order, toggle on and off, and a note alone is enough', () => {
  assert.equal(reasonsText(['upset_stomach', 'headache']), 'Headache, Upset stomach');
  assert.equal(reasonsText([]), '');
  assert.deepEqual(toggleReason(['vomit'], 'sore_throat'), ['sore_throat', 'vomit']);
  assert.deepEqual(toggleReason(['sore_throat', 'vomit'], 'sore_throat'), ['vomit']);
  assert.equal(nurseReady([], '  '), false);
  assert.equal(nurseReady([], 'Fell at recess'), true);
  assert.equal(nurseReady(['head_bump'], ''), true);
});
