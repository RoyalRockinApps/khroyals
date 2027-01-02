// Phone, location and timer boundaries are fake. The background task, API,
// local inbox, notification payloads and scheduling decisions are the app's.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, deferred, memoryStore } = require('./support/fixture.cjs');

const minute = 60000;
const start = Date.parse('2026-12-07T20:00:00Z');
const early = delay => ({ state: 'early', opensAt: new Date(start + delay).toISOString() });
const open = { state: 'open', checkedIn: ['first', 'second'], names: ['Example A', 'Example B'] };
const content = { title: 'Test notice', body: 'Example' };
const ok = data => ({ data, error: null });

function phone({ arrival = () => open, foreground = 'granted', background = 'granted',
  permission = 'granted', position = true, last = null } = {}) {
  const store = memoryStore();
  let now = start, task, active = false;
  const scheduled = new Map(), requests = [], permissions = [], fallback = [];
  const clock = { Date: class extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  } };
  const expo = {
    SchedulableTriggerInputTypes: { DATE: 'date' },
    getPermissionsAsync: async () => ({ status: permission }),
    requestPermissionsAsync: async () => ({ status: permission }),
    // As Android does: a category without a button is refused.
    setNotificationCategoryAsync: async (_, actions) => { if (!actions.length) throw Error('Must provide at least one action.'); },
    scheduleNotificationAsync: async req => { scheduled.set(req.identifier, req); return req.identifier; },
    cancelScheduledNotificationAsync: async id => { scheduled.delete(id); },
  };
  const entries = fixture('src/comms/inbox.ts', {}, clock);
  const inbox = fixture('src/comms/localInbox.ts', {
    '../api/vault': store, 'expo-notifications': expo, './inbox': entries,
  }, clock);
  const location = {
    GeofencingEventType: { Enter: 1, Exit: 2 }, Accuracy: { High: 1 },
    getCurrentPositionAsync: async () => {
      if (!position) throw Error('No fix');
      return { coords: { latitude: 1, longitude: 2, accuracy: 8 } };
    },
    getLastKnownPositionAsync: async opts => { fallback.push(opts); return last; },
    requestForegroundPermissionsAsync: async () => { permissions.push('foreground'); return { status: foreground }; },
    requestBackgroundPermissionsAsync: async () => { permissions.push('background'); return { status: background }; },
    startGeofencingAsync: async () => { active = true; },
    stopGeofencingAsync: async () => { active = false; },
    hasStartedGeofencingAsync: async () => active,
  };
  const supabase = { rpc: async (name, args) => {
    requests.push([name, args]);
    if (name === 'carline_arrived') return ok(await arrival());
    if (name === 'carline_config') return ok({ latitude: 1, longitude: 2, radius: 100 });
    throw Error('Unexpected car operation');
  } };
  const connect = fixture('src/api/carline.ts', {
    './client': fixture('src/api/client.ts', { './supabase': { supabase } }),
    './realtime': {}, './session': {}, './schemas': {}, './mappers': {},
  });
  const api = fixture('src/carline/autoCheckIn.ts', {
    '@react-native-async-storage/async-storage': store,
    'expo-task-manager': { defineTask: (_, callback) => { task = callback; } },
    'react-native': { Platform: { OS: 'android' } }, 'expo-notifications': expo,
    'expo-location': location, 'expo-router': {}, '../school': { SCHOOL: { appName: 'Test school' } },
    '../api/connect': connect, '../comms/localInbox': inbox, './location': {},
  }, clock);
  assert.equal(typeof task, 'function');
  return {
    api, inbox, entries, store, scheduled, requests, permissions, fallback,
    enter: () => task({ data: { eventType: 1 } }), exit: () => task({ data: { eventType: 2 } }),
    advance: ms => { now += ms; },
  };
}

for (const [denied, expected] of [
  ['foreground', ['foreground']], ['background', ['foreground', 'background']],
  ['permission', ['foreground', 'background']],
]) {
  test('No automatic check-in when ' + denied + ' permission is denied', async () => {
    const f = phone({ [denied]: 'denied' });
    assert.match(await f.api.enableAutoCheckIn(), /location|notifications/i);
    assert.deepEqual(f.permissions, expected);
    assert.equal(await f.api.autoCheckInEnabled(), false);
    assert.deepEqual(f.requests, []);
  });
}

test('Opt-in starts the zone and disabling stops it', async () => {
  const f = phone();
  assert.equal(await f.api.autoCheckInEnabled(), false);
  assert.equal(await f.api.enableAutoCheckIn(), null);
  assert.equal(await f.api.autoCheckInEnabled(), true);
  await f.api.disableAutoCheckIn();
  assert.equal(await f.api.autoCheckInEnabled(), false);
  assert.deepEqual(f.requests.map(([name]) => name), ['carline_config']);
});

test('No location means no arrival report and no success banner', async () => {
  const f = phone({ position: false });
  await f.enter();
  assert.deepEqual(f.fallback, [{ maxAge: 120000 }]);
  assert.deepEqual(f.requests, []);
  assert.equal(f.scheduled.size, 0);
});

test('A recent fallback position preserves unknown accuracy and sends no notification coordinates', async () => {
  const f = phone({ position: false, last: { coords: { latitude: 3, longitude: 4 } } });
  await f.enter();
  assert.deepEqual(f.requests, [['carline_arrived', { p_lat: 3, p_lng: 4, p_accuracy: null }]]);
  const [notice] = await f.inbox.localNotifications();
  assert.deepEqual(notice.data, { carline: 'checked-in', pickupIds: open.checkedIn });
  assert.equal(f.entries.notificationHref(notice.data), '/carline');
  assert.deepEqual([...f.scheduled.values()][0].content.data, notice.data);
});

for (const [reason, arrival] of [
  ['closed line', () => ({ state: 'closed' })],
  ['no new pickups', () => ({ state: 'open', checkedIn: [], names: [] })],
  ['offline phone', () => { throw Error('Offline'); }],
]) {
  test('No false check-in on ' + reason, async () => {
    const f = phone({ arrival });
    await f.enter();
    assert.deepEqual(f.requests, [['carline_arrived', { p_lat: 1, p_lng: 2, p_accuracy: 8 }]]);
    assert.equal(f.scheduled.size, 0);
    assert.deepEqual(await f.inbox.localNotifications(), []);
  });
}

for (const delay of [45 * minute, 45 * minute + 1]) {
  test('Early reminder at opening minus ' + delay + ' milliseconds', async () => {
    const f = phone({ arrival: () => early(delay) });
    await f.enter();
    assert.equal(f.requests.length, 1);
    const due = delay === 45 * minute;
    assert.equal(f.scheduled.size, Number(due));
    f.advance(delay - 1);
    assert.deepEqual(await f.inbox.localNotifications(), []);
    f.advance(1);
    assert.deepEqual((await f.inbox.localNotifications()).map(n => n.data.carline), due ? ['opens'] : []);
  });
}

test('Leaving removes the pending reminder from both the phone and the inbox', async () => {
  const f = phone({ arrival: () => early(10 * minute) });
  await f.enter();
  assert.equal(f.scheduled.size, 1);
  await f.exit();
  f.advance(11 * minute);
  assert.equal(f.scheduled.size, 0);
  assert.deepEqual(await f.inbox.localNotifications(), []);
});

test('An actual check-in replaces an earlier reminder without a second notice', async () => {
  const results = [early(5 * minute), open];
  const f = phone({ arrival: () => results.shift() });
  await f.enter();
  await f.enter();
  f.advance(6 * minute);
  assert.equal(f.scheduled.size, 1);
  assert.deepEqual((await f.inbox.localNotifications()).map(n => n.data.carline), ['checked-in']);
});

test('Dismissing one entry preserves its neighbor until the 30-day boundary', async () => {
  const f = phone();
  await f.inbox.notifyLocal(content, { id: 'a' });
  f.advance(minute);
  await f.inbox.notifyLocal(content, { id: 'b' });
  const [latest, older] = await f.inbox.localNotifications();
  assert.equal(latest.notificationId, 'b');
  await f.inbox.dismissLocal(older.key);
  f.advance(30 * 24 * 60 * minute - 1);
  assert.deepEqual(await f.inbox.localNotifications(), [latest]);
  f.advance(1);
  assert.deepEqual(await f.inbox.localNotifications(), []);
});

test('Both notices scheduled together remain in local history', async () => {
    const f = phone();
    await Promise.all(['a', 'b'].map(id => f.inbox.notifyLocal(content, { id })));
    assert.deepEqual([...f.scheduled.keys()].sort(), ['a', 'b']);
    assert.deepEqual((await f.inbox.localNotifications()).map(n => n.notificationId).sort(), ['a', 'b']);
  });

test('Simultaneous dismissals do not restore a dismissed notice', async () => {
    const f = phone();
    for (const id of ['a', 'b']) { await f.inbox.notifyLocal(content, { id }); f.advance(minute); }
    const shown = await f.inbox.localNotifications();
    assert.deepEqual(shown.map(n => n.notificationId), ['b', 'a']);
    await Promise.all(shown.map(n => f.inbox.dismissLocal(n.key)));
    assert.deepEqual(await f.inbox.localNotifications(), []);
  });

test('Clearing local history during sign-out invalidates an in-flight update', async () => {
    const f = phone();
    await f.inbox.notifyLocal(content, { id: 'original' });
    f.advance(minute);
    const pending = f.inbox.notifyLocal(content, { id: 'pending' });
    await f.inbox.clearLocalNotifications();
    await pending;
    assert.deepEqual(await f.inbox.localNotifications(), []);
    assert.equal(f.scheduled.has('pending'), false);
  });

test('Signing out takes back a reminder still to come; Clear all keeps it for when it shows', async () => {
  const f = phone({ arrival: () => early(10 * minute) });
  await f.inbox.notifyLocal(content, { id: 'shown' });
  await f.enter();
  await f.inbox.clearShownLocal();
  assert.deepEqual(await f.inbox.localNotifications(), []);
  assert.equal(f.scheduled.has('carline-opens'), true);
  f.advance(11 * minute);
  assert.deepEqual((await f.inbox.localNotifications()).map(n => n.data.carline), ['opens']);

  const g = phone({ arrival: () => early(10 * minute) });
  await g.enter();
  await g.inbox.clearLocalNotifications();
  assert.equal(g.scheduled.size, 0);
});

for (const disable of [false, true]) {
  test('Delayed opening time cannot restore a reminder after ' + (disable ? 'opt-out' : 'leaving the zone'), async () => {
      const started = deferred(), waiting = deferred();
      const f = phone({ arrival: () => { started.resolve(); return waiting.promise; } });
      assert.equal(await f.api.enableAutoCheckIn(), null);
      const arrival = f.enter();
      await started.promise;
      if (disable) await f.api.disableAutoCheckIn();
      else await f.exit();
      waiting.resolve(early(5 * minute));
      await arrival;
      f.advance(6 * minute);
      assert.equal(f.scheduled.size, 0);
      assert.deepEqual(await f.inbox.localNotifications(), []);
    });
}

test('A check-in that went through is still said after driving off, but not after the account left', async () => {
  for (const [leave, said] of [['exit', ['checked-in']], ['account', []]]) {
    const started = deferred(), waiting = deferred();
    const f = phone({ arrival: () => { started.resolve(); return waiting.promise; } });
    await f.api.enableAutoCheckIn();
    const arrival = f.enter();
    await started.promise;
    if (leave === 'exit') await f.exit(); else await f.api.pauseAutoCheckIn('a');
    waiting.resolve(open);
    await arrival;
    assert.deepEqual((await f.inbox.localNotifications()).map(n => n.data.carline), said, leave);
  }
});

test('Signed out by the server, automatic check-in stops and comes back only for the same parent', async () => {
  const f = phone();
  await f.api.enableAutoCheckIn();
  await f.api.pauseAutoCheckIn('a');
  assert.equal(await f.api.autoCheckInEnabled(), false);
  await f.api.resumeAutoCheckIn('a');
  assert.equal(await f.api.autoCheckInEnabled(), true);
  await f.api.pauseAutoCheckIn('a');
  await f.api.resumeAutoCheckIn('b');
  await f.api.resumeAutoCheckIn('a');
  assert.equal(await f.api.autoCheckInEnabled(), false);
  await f.api.enableAutoCheckIn();
  await f.api.pauseAutoCheckIn('a');
  await f.api.disableAutoCheckIn();   // turned off by hand: off means off
  await f.api.resumeAutoCheckIn('a');
  assert.equal(await f.api.autoCheckInEnabled(), false);
});
