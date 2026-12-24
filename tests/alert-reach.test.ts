/** Who a critical alert reaches with the app closed (src/alerts/reach.ts, app/alerts/new.tsx, the Emergency alerts card). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { confirmText, reachLine } from '../src/alerts/reach';

test("the send screen says how many staff phones get it with the app closed, and warns when not all do", () => {
  assert.equal(reachLine(null), null, 'nothing until it loads');
  assert.equal(reachLine({ people: 0, phones: 0 }), null);
  const none = reachLine({ people: 40, phones: 0 })!;
  assert.ok(none.warn);
  assert.match(none.text, /None of the 40 people/);
  assert.match(none.text, /only pops up for people with the app open/);
  const some = reachLine({ people: 40, phones: 12 })!;
  assert.ok(some.warn);
  assert.match(some.text, /^12 of the 40 people/);
  const all = reachLine({ people: 1, phones: 1 })!;
  assert.equal(all.warn, false);
  assert.match(all.text, /All 1 person/);
});

test("the confirm question never promises a phone alert to people whose phone can't get one", () => {
  assert.match(confirmText({ people: 40, phones: 12 }), /12 of 40 have a phone set up/);
  assert.match(confirmText({ people: 40, phones: 40 }), /with an alert on their phone/);
  assert.doesNotMatch(confirmText({ people: 40, phones: 0 }), /with an alert on their phone/);
  assert.doesNotMatch(confirmText(null), /loud/);
  const screen = readFileSync('app/alerts/new.tsx', 'utf8');
  assert.match(screen, /const ask = confirmText\(reach\)/);
  assert.match(screen, /alertReach\(\)/);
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
  const sql = readFileSync('supabase/migrations/20261203000101_alert_reach.sql', 'utf8');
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
  assert.match(readFileSync('src/api/realtime.ts', 'utf8'), /ch\.subscribe\(\(status\) => \{ if \(opts\.onConnect && status === 'SUBSCRIBED'\) fire\(\); \}\)/);
  const api = readFileSync('src/api/alerts.ts', 'utf8');
  assert.match(api, /'subscribeAlerts', \[\{ event: '\*', table: 'critical_alerts' \}, \{ event: '\*', table: 'critical_alert_responses' \}\], onChange,\s*\{ onConnect: true \}/);
  // The full-screen alert hides once there's an answer, from whichever device.
  assert.match(readFileSync('src/alerts/AlertTakeover.tsx', 'utf8'), /unansweredAlerts\(known\)/);
  assert.match(readFileSync('src/alerts/watch.ts', 'utf8'), /!st\.answers\.some\(\(x\) => x\.alertId === a\.id\)/);
});
