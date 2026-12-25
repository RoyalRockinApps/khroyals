/** Who a critical alert reaches with the app closed (src/alerts/reach.ts, app/alerts/new.tsx, the Emergency alerts card). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { wasRefused } from '../src/api/errors';
import { confirmText, reachLine, sendTrouble, toReach } from '../src/alerts/reach';

test("the send screen says how many staff phones get it with the app closed, and warns when not all do", () => {
  const none = reachLine({ people: 40, phones: 0 });
  assert.ok(none.warn);
  assert.match(none.text, /None of the 40 people/);
  assert.match(none.text, /only shows for people with the app open/);
  const some = reachLine({ people: 40, phones: 12 });
  assert.ok(some.warn);
  assert.match(some.text, /^12 of the 40 people/);
  const all = reachLine({ people: 40, phones: 40 });
  assert.equal(all.warn, false);
  assert.match(all.text, /^All 40 people/);
  assert.match(reachLine({ people: 1, phones: 1 }).text, /^The 1 person it goes to has/);
});

test('a count still on its way, or that could not be read, is said to be so: never nobody, never everybody', () => {
  assert.deepEqual([reachLine('checking').warn, reachLine('unknown').warn, reachLine({ people: 0, phones: 0 }).warn], [false, true, true]);
  assert.match(reachLine('unknown').text, /Couldn't check how many.*You can still send it/);
  assert.match(reachLine({ people: 0, phones: 0 }).text, /^Nobody else gets it/);
  for (const odd of [null, undefined, {}, [], 'x', { people: 3 }, { people: '3', phones: '3' }, { people: NaN, phones: 0 }, { people: -1, phones: 0 }]) {
    assert.equal(toReach(odd), 'unknown', JSON.stringify(odd));
  }
  assert.deepEqual(toReach({ people: 3, phones: 5 }), { people: 3, phones: 3 });
});

test("phones on a platform that's refusing the school's pushes are said to be left out", () => {
  const r = toReach({ people: 40, phones: 12, broken: ['ios'] });
  assert.deepEqual(r, { people: 40, phones: 12, broken: ['ios'] });
  assert.equal(reachLine(r).warn, true);
  assert.match(reachLine(r).text, /^Pushes to iPhones aren't getting through right now.*12 of the 40 people/);
  assert.match(reachLine({ people: 4, phones: 4, broken: ['android', 'ios'] }).text, /Android phones and iPhones/);
  assert.equal(reachLine({ people: 4, phones: 4, broken: ['android'] }).warn, true, 'even when the rest are all set up');
  assert.deepEqual(toReach({ people: 4, phones: 4, broken: [] }), { people: 4, phones: 4 });
});

test('the question before sending says the same as the line, and never promises that phones ring', () => {
  for (const r of ['checking', 'unknown', { people: 0, phones: 0 }, { people: 40, phones: 0 }, { people: 40, phones: 12 }, { people: 40, phones: 40 }] as const) {
    const text = confirmText(r);
    assert.ok(text.startsWith(reachLine(r).text));
    assert.match(text, /won't ring\. The roll call shows who has answered/);
    assert.doesNotMatch(text, /right away|on their phone|every teacher/i);
  }
  assert.match(readFileSync('app/alerts/new.tsx', 'utf8'), /const ask = confirmText\(reach\)/);
  assert.doesNotMatch(readFileSync('app/alerts/index.tsx', 'utf8'), /your phone alerts you right away/);
});

test('a send with no answer back may be out; one the school refused is not', () => {
  assert.match(sendTrouble('x', false), /may not have gone out.*look in Alerts before you send it again/);
  assert.equal(sendTrouble('Add a short title.', true), "This alert didn't go out. Add a short title.");
  // Only the database's own refusals carry a code: not a dropped connection, nor a gateway that gave up waiting.
  assert.deepEqual([{ code: 'P0001' }, { code: '' }, {}, null].map(wasRefused), [true, false, false, false]);
});

test('the Emergency alerts card only says alerts arrive with the app closed once this phone is registered', () => {
  const card = readFileSync('src/alerts/EmergencyAlertsCard.tsx', 'utf8');
  assert.match(card, /\{registered\s*\? 'Lockdowns[^']*even when the app is closed/);
  assert.match(card, /pushConfigured\(\)/);
  // An Android build without the school's Firebase app can't get a push token, so it isn't "set up" (no failing button).
  const push = readFileSync('src/comms/push.ts', 'utf8');
  assert.match(push, /pushConfigured = \(\): boolean => Platform\.OS !== 'web' && !!projectId\(\) && firebaseReady\(\)/);
  assert.match(push, /Platform\.OS !== 'android' \|\| !!\(Constants\.expoConfig[^;]*googleServicesFile/);
  // The database's counts are the sender's only: never names.
  const sql = readFileSync('supabase/migrations/20261224000133_push_receipts.sql', 'utf8');
  assert.match(sql, /app\.require_permission\('alerts\.send'\)/);
  assert.match(sql, /jsonb_build_object\('people', count\(\*\)/);
});

test('on the web, an alert also notifies, beeps and flashes the tab, and the live connection survives a background tab', () => {
  const ping = readFileSync('src/alerts/ping.ts', 'utf8');
  assert.match(ping, /if \(Platform\.OS === 'web'\) webAlert\([^;]*\{ urgent: true \}\);/, 'a new alert');
  assert.match(ping, /pingCleared[\s\S]*if \(Platform\.OS === 'web'\) webAlert\(`All clear/, 'its all clear');
  const web = readFileSync('src/alerts/webAlert.ts', 'utf8');
  assert.match(web, /permission === 'granted'/, 'the browser notification only when allowed');
  assert.match(web, /requireInteraction: !!opts\.urgent/);
  assert.match(readFileSync('src/alerts/EmergencyAlertsCard.tsx', 'utf8'), /Platform\.OS === 'web' \? <BrowserAlertsCard \/> : <PhoneAlertsCard \/>/);
  assert.match(readFileSync('src/api/supabase.ts', 'utf8'), /Platform\.OS === 'web' \? \{ realtime: \{ worker: true \} \}/);
});

test('an alert sent, or answered on another device, while this one was offline shows as soon as it reconnects', () => {
  assert.match(readFileSync('src/api/realtime.ts', 'utf8'), /ch\.subscribe\(\(status\) => \{ if \(opts\.onConnect && status === 'SUBSCRIBED'\) fire\(\);/);
  const api = readFileSync('src/api/alerts.ts', 'utf8');
  assert.match(api, /'subscribeAlerts', \[\{ event: '\*', table: 'critical_alerts' \}, \{ event: '\*', table: 'critical_alert_responses' \}\], onChange,\s*\{ onConnect: true \}/);
  // The full-screen alert hides once there's an answer, from whichever device.
  assert.match(readFileSync('src/alerts/AlertTakeover.tsx', 'utf8'), /unansweredAlerts\(known\)/);
  assert.match(readFileSync('src/alerts/watch.ts', 'utf8'), /!st\.answers\.some\(\(x\) => x\.alertId === a\.id\)/);
});
