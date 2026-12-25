/** src/alerts/rollCall.ts: a critical alert's roll call lists for the senders. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noAnswerHelp, phoneLine, rollCall } from '../src/alerts/rollCall';

const row = (name: string, status: 'safe' | 'help' | 'none', updatedAt: string | null = null) =>
  ({ id: name, name, role: 'teacher' as const, status, note: null, updatedAt });

test('each list: help by who asked first, the others by name', () => {
  const { groups } = rollCall([
    row('Zoe', 'help', '2026-10-25T22:45:00Z'), row('Amy', 'help', '2026-10-25T22:44:00Z'),
    row('Pat', 'safe', '2026-10-25T22:43:00Z'), row('Ben', 'safe', '2026-10-25T22:44:00Z'),
    row('Kristal', 'none'), row('Hannah', 'none'),
  ]);
  assert.deepEqual(groups.help.map((r) => r.name), ['Amy', 'Zoe'], 'the longest waiting on top');
  assert.deepEqual(groups.none.map((r) => r.name), ['Hannah', 'Kristal']);
  assert.deepEqual(groups.safe.map((r) => r.name), ['Ben', 'Pat']);
});

test('opens on Need help when someone does, else on who has not answered', () => {
  assert.equal(rollCall([row('A', 'none'), row('B', 'help')]).first, 'help');
  assert.equal(rollCall([row('A', 'none'), row('B', 'safe')]).first, 'none');
  assert.equal(rollCall([row('B', 'safe')]).first, 'safe');
  assert.equal(rollCall([]).first, 'safe');
});

const quiet = (name: string, phone: 'passed' | 'waiting' | 'unknown' | 'failed' | 'none' | null) => ({ ...row(name, 'none'), phone });

test('whoever the push did not reach is first among the ones who have not answered', () => {
  const { groups } = rollCall([quiet('Amy', 'passed'), quiet('Ben', 'waiting'), quiet('Zoe', 'none'), quiet('Kim', 'failed'), quiet('Lou', 'unknown')]);
  assert.deepEqual(groups.none.map((r) => r.name), ['Kim', 'Lou', 'Zoe', 'Amy', 'Ben']);
});

test('a push that was sent is never said to have been seen, and a missing answer always says to check another way', () => {
  assert.deepEqual((['passed', 'waiting', 'unknown', 'failed', 'none'] as const).map((phone) => phoneLine({ phone })),
    ['Push sent', 'Push on its way', 'Push not confirmed', "Push didn't get through", 'No phone set up for alerts']);
  assert.equal(phoneLine({ phone: null }), null);
  assert.equal(phoneLine({}), null, 'an older server says nothing about phones');
  const sent = noAnswerHelp([quiet('Amy', 'passed'), quiet('Ben', 'passed'), row('Cal', 'safe')])!;
  assert.match(sent, /not that it rang or that they saw it.*by radio, by phone or in person/);
  assert.doesNotMatch(sent, /known to have reached/);
  assert.match(noAnswerHelp([quiet('Amy', 'passed'), quiet('Ben', 'failed'), quiet('Cal', 'none')])!, /reached 2 of these 3 phones\./);
  assert.match(noAnswerHelp([quiet('Ben', 'failed'), quiet('Cal', 'none')])!, /reached any of these phones\./);
  assert.match(noAnswerHelp([row('Ben', 'none')])!, /^Don't wait on the app/);
  assert.equal(noAnswerHelp([row('Ben', 'safe'), row('Cal', 'help')]), null, 'everyone answered');
});
