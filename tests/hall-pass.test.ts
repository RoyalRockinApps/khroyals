/** src/hallPass/timer.ts: Hall Pass's timer words. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { minutesLabel, timerLabel } from '../src/hallPass/timer';

test('the timer reads minutes and seconds (hours once past one)', () => {
  assert.deepEqual([0, 42_000, 245_900, 3_730_000, -5].map(timerLabel), ['0:00', '0:42', '4:05', '1:02:10', '0:00']);
});

test('how long it took, rounded up like the arrival notification', () => {
  assert.deepEqual([30_000, 60_000, 61_000, 12 * 60_000].map(minutesLabel), ['under a minute', '1 minute', '2 minutes', '12 minutes']);
});
