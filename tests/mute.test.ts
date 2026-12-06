/** Muting a group (src/comms/mute.ts): whether it's muted now, how that reads, and the group screen offering it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MUTE_CHOICES, MUTED_FOREVER, isMuted, muteLabel, muteUntil } from '../src/comms/mute';

const NOW = new Date(2026, 11, 2, 15, 0);  // Wednesday Dec 2, 3:00 PM
const later = (minutes: number) => new Date(+NOW + minutes * 60_000).toISOString();

test('mute: muted until the time passes, or until turned back on', () => {
  assert.equal(isMuted(null, NOW), false);
  assert.equal(isMuted(undefined, NOW), false);
  assert.equal(isMuted(later(-1), NOW), false, 'run out');
  assert.equal(isMuted(later(1), NOW), true);
  assert.equal(isMuted('infinity', NOW), true);
  assert.equal(isMuted('Infinity', NOW), true);
  assert.equal(isMuted('not a date', NOW), false);
});

test('mute: reads as the time today, the weekday this week, else the date', () => {
  assert.equal(muteLabel(null, NOW), null);
  assert.equal(muteLabel(later(-5), NOW), null);
  assert.equal(muteLabel(MUTED_FOREVER, NOW), 'Muted');
  assert.equal(muteLabel(later(60), NOW), 'Muted until 4:00 PM');
  assert.equal(muteLabel(later(8 * 60), NOW), 'Muted until 11:00 PM', 'still today');
  assert.equal(muteLabel(later(18 * 60), NOW), 'Muted until Thu 9:00 AM');
  assert.equal(muteLabel(later(7 * 24 * 60), NOW), 'Muted until Dec 9');
});

test('mute: the choices are an hour, 8 hours, a week and until turned back on, as the database stores them', () => {
  assert.deepEqual(MUTE_CHOICES.map((c) => c.minutes), [60, 480, 10080, null]);
  assert.equal(muteUntil(null, NOW), 'infinity');
  assert.equal(muteUntil(0, NOW), null);
  assert.equal(muteUntil(60, NOW), later(60));
});

test('mute: the group screen offers it to members, and the + holds the poll', () => {
  const screen = readFileSync('app/group/[id]/index.tsx', 'utf8');
  assert.match(screen, /muteGroup\(/);
  assert.match(screen, /<MuteSheet\b/);
  assert.match(readFileSync('src/comms/ChatMute.tsx', 'utf8'), /MUTE_CHOICES/);
  assert.match(screen, /\{\.\.\.attach\.composer\}/, 'the chat box has the +');
  assert.match(screen, /label: 'Create a poll'/, 'which holds the poll');
  assert.doesNotMatch(screen, /📊 Create a poll/, 'no poll link under the box any more');
  const migration = readFileSync('supabase/migrations/20261202000098_group_mute.sql', 'utf8');
  assert.match(migration, /push_muted_until/);
});
