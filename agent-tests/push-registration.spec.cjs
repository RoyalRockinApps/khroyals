// Is this phone really registered for the school's pushes? The app's real registration (src/comms/push.ts), the ring for a
// new alert (src/alerts/ping.ts) and the Emergency alerts card, on a made-up phone with a made-up school server.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { create } = require('react-test-renderer');
const { fixture, deferred } = require('./support/fixture.cjs');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const settled = async () => { for (let i = 0; i < 40; i++) await new Promise(resolve => setImmediate(resolve)); };
const alert = { id: 'x', kind: 'threat', title: 'Drill', body: '' };

/** `reply(token, n)`: the school's answer to the nth registration. */
function phone({ reply = async () => {}, permission = 'granted' } = {}) {
  const s = { permission, prompts: 0, registered: [], unregistered: [], rings: [], timers: [], dropped: 0, front: new Set(), token: 'this-phone' };
  const expo = {
    setNotificationHandler() {}, addNotificationResponseReceivedListener: () => ({ remove() {} }),
    getPermissionsAsync: async () => ({ status: s.permission, canAskAgain: s.permission === 'undetermined', ios: {} }),
    requestPermissionsAsync: async () => { s.prompts++; if (s.permission === 'undetermined') s.permission = 'granted'; return { status: s.permission, ios: {} }; },
    getExpoPushTokenAsync: async () => ({ data: s.token }), unregisterForNotificationsAsync: async () => {}, getPresentedNotificationsAsync: async () => [],
  };
  const native = {
    Platform: { OS: 'ios' }, Vibration: { vibrate() {} }, Text: 'text', Linking: { openSettings() {} },
    AppState: { addEventListener: (_, fn) => { s.front.add(fn); return { remove: () => s.front.delete(fn) }; } },
  };
  // The app's timers, run by `wait`.
  const later = { setTimeout: (fn, ms) => { const t = { fn, ms }; s.timers.push(t); return t; }, clearTimeout: t => { s.timers = s.timers.filter(x => x !== t); } };
  const school = { SCHOOL: { appName: 'Test school' } };
  const push = fixture('src/comms/push.ts', {
    'react-native': native, 'expo-constants': { default: { expoConfig: { extra: { eas: { projectId: 'test' } } } }, __esModule: true },
    'expo-device': { isDevice: true }, 'expo-notifications': expo, 'expo-router': {}, '../carline/autoCheckIn': {}, '../alerts/loudness': { setUpChannels: async () => {} },
    './inbox': {}, './localInbox': { clearLocalNotifications: async () => {} }, './openChat': {},
    './registration': fixture('src/comms/registration.ts', {}, later), '@school/app.json': {}, '../school': school,
    '../api/connect': {
      registerPushToken: async t => { s.registered.push(t); await reply(t, s.registered.length); }, unregisterPushToken: async t => { s.unregistered.push(t); }, dropPushTokens: async () => { s.dropped++; },
      errorText: e => e.message,
    },
  }, later);
  const ping = fixture('src/alerts/ping.ts', {
    'react-native': native, '../comms/push': push, '../comms/localInbox': { notifyLocal: async c => { s.rings.push(c.title); } },
    './kinds': require('../src/alerts/kinds.ts'), './loudness': {}, '../school': school, './webAlert': {},
  });
  const { EmergencyAlertsCard } = fixture('src/alerts/EmergencyAlertsCard.tsx', {
    react: React, 'react-native': native, '../comms/push': push, '../ui': { C: {}, Card: 'card', H: 'h1', P: 'p' }, '../school': school, './webAlert': {},
    './loudness': { alertReadiness: async () => ({ allowed: s.permission === 'granted', ringsThroughDnd: true }) },
  });
  return {
    s, push, EmergencyAlertsCard,
    /** Does the app ring by itself for a new alert? */
    rings: async () => { s.rings = []; await ping.pingStarted(alert); return s.rings.length === 1; },
    /** Run what's due within `sec` seconds. */
    wait: async sec => { const due = s.timers.filter(t => t.ms <= sec * 1000); s.timers = s.timers.filter(t => !due.includes(t)); due.forEach(t => t.fn()); await settled(); },
    resume: async () => { [...s.front].forEach(fn => fn('active')); await settled(); },
  };
}
const noConnection = async () => { throw Error('Network request failed'); };

test('[R21] While the school has not confirmed this phone, the app rings for an alert by itself', async () => {
  const slow = deferred(), p = phone({ reply: () => slow.promise });
  const asked = p.push.enablePush({ critical: true });
  await settled();
  assert.deepEqual([p.s.registered, p.push.pushRegistered(), await p.rings()], [['this-phone'], false, true]);
  slow.resolve();
  assert.equal((await asked).state, 'on');
  assert.deepEqual([p.push.pushRegistered(), await p.rings()], [true, false], 'confirmed: the push rings, and only the push');
});
test('[R21] A registration that failed is not ready', async () => {
  const p = phone({ reply: noConnection });
  assert.equal((await p.push.enablePush()).state, 'error');
  assert.deepEqual([p.push.pushRegistered(), await p.rings()], [false, true]);
});
test('[R21] A failed registration is tried again by itself, then rings only once', async () => {
  let up = false;
  const p = phone({ reply: async () => { if (!up) await noConnection(); } });
  await p.push.enablePush();
  await p.wait(5);
  assert.deepEqual([p.s.registered.length, p.push.pushRegistered(), await p.rings()], [2, false, true], 'still no connection');
  up = true;
  await p.wait(15);
  assert.deepEqual([p.s.registered.length, p.push.pushRegistered(), await p.rings()], [3, true, false]);
  await p.wait(9999);
  assert.equal(p.s.registered.length, 3, 'and then it rests');
});
test('[R21] Coming back to the app tries again at once', async () => {
  let up = false;
  const p = phone({ reply: async () => { if (!up) await noConnection(); } }), stop = p.push.keepPushCurrent();
  await p.push.enablePush();
  up = true;
  await p.resume();
  assert.equal(p.push.pushRegistered(), true);
  await p.resume();
  assert.equal(p.s.registered.length, 2, 'a phone confirmed a moment ago is left alone');
  stop();
  assert.equal(p.s.front.size, 0);
});
test('[R21] Notifications turned off in Settings end it; turned on again, the phone registers without asking', async () => {
  const p = phone(); p.push.keepPushCurrent();
  await p.push.enablePush();
  p.s.permission = 'denied';
  await p.resume();
  assert.deepEqual([p.push.pushRegistered(), p.s.dropped], [false, 1], 'and the school no longer counts on this phone');
  p.s.permission = 'granted';
  await p.resume();
  assert.deepEqual([p.push.pushRegistered(), p.s.prompts], [true, 0]);
});
test('[R21] Trying again by itself never brings up the permission question', async () => {
  const p = phone({ permission: 'undetermined' }); p.push.keepPushCurrent();
  await p.resume();
  assert.deepEqual([p.s.prompts, p.s.registered], [0, []], 'nobody signed in: nothing at all');
  await p.push.enablePush({ critical: true });
  const asked = p.s.prompts;
  assert.ok(asked > 0);
  await p.resume();
  assert.equal(p.s.prompts, asked);
});
test('[R21] The next account is ready only once the school has confirmed it, and a late answer for the last one takes nothing', async () => {
  const first = deferred(), second = deferred();
  const p = phone({ reply: (_, n) => n === 1 ? first.promise : n === 2 ? second.promise : undefined });
  const last = p.push.enablePush();
  await settled();
  await p.push.forgetPush();
  const next = p.push.enablePush();
  await settled();
  assert.equal(p.push.pushRegistered(), false);
  second.resolve();
  await next;
  assert.equal(p.push.pushRegistered(), true);
  first.resolve();
  assert.equal((await last).state, 'error');
  await settled();
  assert.deepEqual([p.s.registered.length, p.push.pushRegistered()], [3, true], 'registered again, in case the late one took the phone back');
});
test('[R21] Signing out tells the school even when its confirmation never came', async () => {
  const p = phone({ reply: noConnection });
  await p.push.enablePush();
  await p.push.disablePush();
  assert.deepEqual([p.s.unregistered, p.push.pushRegistered()], [['this-phone'], false]);
  await p.wait(9999);
  await p.resume();
  assert.equal(p.s.registered.length, 1, 'and nothing tries again for them');
});
test('[R21] The Emergency alerts card follows the registration as it happens', async t => {
  let up = false;
  const p = phone({ reply: async () => { if (!up) await noConnection(); } });
  let root;
  await React.act(async () => { root = create(React.createElement(p.EmergencyAlertsCard)); });
  t.after(() => React.act(async () => root.unmount()));
  const says = () => root.root.findAll(e => typeof e.type === 'string').flatMap(e => e.children.filter(c => typeof c === 'string')).join(' ');
  assert.match(says(), /Not getting alerts with the app closed yet/);
  await React.act(async () => { await p.push.enablePush(); });
  assert.match(says(), /Couldn't set up this phone for alerts.*Network request failed The app keeps trying/);
  assert.doesNotMatch(says(), /Gets alerts with the app closed/);
  up = true;
  await React.act(async () => { await p.wait(5); });
  assert.match(says(), /Gets alerts with the app closed/);
  assert.doesNotMatch(says(), /Couldn't set up|keeps trying/);
});
