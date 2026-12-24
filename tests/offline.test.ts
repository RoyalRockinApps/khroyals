/** src/api/offline.ts and src/gate.ts: who gets in when the school's server can't be asked (AccountGate, session.ts). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { OFFLINE_DAYS, signedInAs, signInKeyFor, stillApproved, within } from '../src/api/offline';
import { gateOffline } from '../src/gate';

const DAY = 24 * 3600_000;
const NOW = Date.parse('2026-12-23T18:00:00Z');

test('an approval counts offline for a week after the server last gave it', () => {
  assert.equal(OFFLINE_DAYS, 7);
  assert.equal(stillApproved(NOW, NOW), true);
  assert.equal(stillApproved(NOW - 7 * DAY + 1, NOW), true);
  assert.equal(stillApproved(NOW - 7 * DAY, NOW), false);
  assert.equal(stillApproved(0, NOW), false, 'never given (or kept by an app from before this)');
  assert.equal(stillApproved(NaN, NOW), false);
  assert.equal(stillApproved(NOW + 3 * DAY, NOW), false, 'the phone\'s clock was set back');
  assert.equal(stillApproved(NOW + 60_000, NOW), true, 'a clock corrected by a minute');
});

test('without the server, only a person this phone knows gets past the welcome screen', () => {
  const known = (person: { pending?: boolean } | null, signedIn = true) => ({ signedIn, person });
  assert.equal(gateOffline(known(null, false)), 'out');
  assert.equal(gateOffline(known(null)), 'unknown');
  assert.equal(gateOffline(known(null), true), 'unknown');
  assert.equal(gateOffline(known({ pending: true })), 'waiting');
  assert.equal(gateOffline(known({ pending: false }), true), 'device');
  assert.equal(gateOffline(known({ pending: false })), 'in');
});

test('the sign-in is read from where Supabase itself keeps it', () => {
  // A different key would sign everyone out when they update the app.
  for (const url of ['https://abcdefgh.supabase.co', 'http://127.0.0.1:54321']) {
    const own = (createClient(url, 'test', { auth: { persistSession: false, autoRefreshToken: false } }).auth as unknown as { storageKey: string }).storageKey;
    assert.equal(signInKeyFor(url), own);
  }
  assert.match(readFileSync(join(__dirname, '../src/api/supabase.ts'), 'utf8'), /storageKey: signInKey/);
  assert.deepEqual(signedInAs(JSON.stringify({ access_token: 'x', expires_at: 1, user: { id: 'a', email: 'a@example.test', role: 'x' } })), { id: 'a', email: 'a@example.test' });
  for (const nobody of [null, '', 'not json', 'null', '{}', '{"user":{}}', '{"user":{"id":5}}']) assert.equal(signedInAs(nobody), null, String(nobody));
});

test('waiting for an answer has an end, and an answer or a failure in time is passed on', async () => {
  assert.equal(await within(new Promise(() => {}), 5), null);
  assert.equal(await within(Promise.resolve('here'), 1000), 'here');
  await assert.rejects(within(Promise.reject(new Error('no')), 1000), /no/);
});
