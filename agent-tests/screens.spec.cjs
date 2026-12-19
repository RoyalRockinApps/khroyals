const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const renderer = require('react-test-renderer');
const { fixture } = require('./support/fixture.cjs');
const { phone } = require('./support/account.cjs');
const { regression } = require('./support/check.cjs');

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const listen = () => ({ remove() {} });
const subscribe = () => () => {};
const base = {
  react: React,
  'react-native': {
    Platform: { OS: 'ios' }, AppState: { addEventListener: listen }, Keyboard: { addListener: listen },
    StyleSheet: { create: styles => styles, absoluteFillObject: {} },
    Text: 'Text', View: 'View', Modal: 'Modal', Pressable: 'Pressable',
    ScrollView: 'ScrollView', KeyboardAvoidingView: 'KeyboardAvoidingView',
  },
  'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
};

async function render(t, Screen, props = {}) {
  let root;
  await React.act(async () => { root = renderer.create(React.createElement(Screen, props)); });
  t.after(async () => { await React.act(async () => { root.unmount(); }); });
  return root;
}

async function gate(t, overrides) {
  let authChanged;
  const { useAccountGate } = fixture('src/AccountGate.tsx', {
    ...base, './gate': require('../src/gate.ts'), './school': { SCHOOL: {} }, './ui': { C: {} },
    './api/connect': {
      live: true, onAuthChange: cb => { authChanged = cb; return () => {}; },
      onPeopleChange: subscribe, onSignedOutNotice: subscribe, deviceChoice: () => null,
      hasSignIn: async () => true, ...overrides,
    },
    './comms/DeviceChoice': {}, './carline/autoCheckIn': {}, './carline/carPass': {},
    './comms/DeleteAccount': {}, './comms/SignIn': {}, './comms/push': {}, './homeShield': {}, './Shield': {},
  });
  function Probe() { return React.createElement('gate', { state: useAccountGate().gate }); }
  const root = await render(t, Probe);
  return { state: () => root.root.findByType('gate').props.state, authChanged };
}

for (const [expected, person, choice] of [
  ['out', null, false], ['waiting', { pending: true }, true],
  ['device', { pending: false }, true], ['in', { pending: false }, false],
]) {
  test('Account gate selects ' + expected + ' after profile lookup', async t => {
    const page = await gate(t, { session: async () => person, deviceChoice: () => choice });
    assert.equal(page.state(), expected);
  });
}
const offline = async () => { throw Error('Profile unavailable'); };
test('A failed profile lookup with no session returns to sign-in', async t => {
  const page = await gate(t, { session: offline, hasSignIn: async () => false });
  assert.equal(page.state(), 'out');
});
regression('R4a', 'First launch stays covered if approval cannot be checked', true, false, async t => {
  const page = await gate(t, { session: offline });
  return page.state() !== 'in';
});
regression('R4b', 'A failed refresh keeps a pending account covered', 'waiting', 'in', async t => {
  let online = true;
  const page = await gate(t, { session: async () => online ? { pending: true } : offline() });
  assert.equal(page.state(), 'waiting');
  online = false;
  await React.act(async () => page.authChanged());
  return page.state();
});
test('A successful approval refresh opens the app without a restart', async t => {
  let pending = true;
  const page = await gate(t, { session: async () => ({ pending }) });
  assert.equal(page.state(), 'waiting');
  pending = false;
  await React.act(async () => page.authChanged());
  assert.equal(page.state(), 'in');
});

async function devicePage(t) {
  const { api, scopes } = phone();
  let done = 0;
  const { DeviceChoice } = fixture('src/comms/DeviceChoice.tsx', {
    ...base, '../api/connect': { ...api, deviceChoice: () => ({ holder: 'ios' }) },
    '../ui': { Button: 'button', C: {}, s: {}, Card: 'card', Field: 'input', H: 'h1', P: 'p' },
  });
  const root = await render(t, DeviceChoice, { onDone: () => { done++; } });
  return { root: root.root, scopes, done: () => done };
}
test('A partially entered phone code cannot link the computer', async t => {
  const { root } = await devicePage(t);
  const link = () => root.findByProps({ label: 'Link this computer' }).props;
  const type = text => React.act(async () => root.findByType('input').props.onChangeText(text));
  await type('12ab34');
  assert.equal(link().disabled, true);
  await type('123456');
  assert.equal(link().disabled, false);
});
regression('R12', 'Cancel requests device-local sign-out exactly once', ['local'], ['default'], async t => {
  const { root, done, scopes } = await devicePage(t);
  await React.act(async () => root.findByProps({ label: 'Cancel' }).props.onPress());
  assert.equal(done(), 1);
  return scopes;
});

// The real API applies ordering and the requested history limit to a local table.
async function alerts(t, closed, { staff = true, answered = false } = {}) {
  const current = { id: 'teacher' };
  const rows = Array.from({ length: closed + 1 }, (_, i) => ({
    id: 'alert-' + i, title: 'Drill ' + i, kind: 'weather', created_at: new Date(i * 60000).toISOString(),
    ended_at: i ? new Date(i * 60000 + 1).toISOString() : null,
  }));
  let reads = 0, refresh;
  const errors = [], cleared = [];
  const db = { from: table => ({
    select() { return this; },
    order(field, opts) {
      assert.equal(table, 'critical_alerts');
      assert.equal(field, 'created_at');
      assert.equal(opts.ascending, false);
      return this;
    },
    limit(n) { reads++; return rows.slice().reverse().slice(0, n); },
    eq(key, id) {
      assert.equal(table, 'critical_alert_responses');
      assert.deepEqual([key, id], ['user_id', current.id]);
      return answered ? [{ user_id: id, status: 'safe', alert_id: 'alert-0' }] : [];
    },
  }) };
  const api = fixture('src/api/alerts.ts', {
    './client': { live: true, sb: () => db, run: async rows => rows }, './session': { current },
    './validation': require('../src/api/validation.ts'), './mappers': require('../src/api/mappers.ts'),
    './realtime': {},
  });
  // The screen catches offline errors. Preserve unexpected fixture failures for the test.
  const watch = fn => async (...args) => {
    try { return await fn(...args); } catch (e) { errors.push(e); throw e; }
  };
  const { AlertTakeover } = fixture('src/alerts/AlertTakeover.tsx', {
    ...base, 'expo-router': {}, '@expo/vector-icons': { MaterialCommunityIcons: 'icon' },
    '../api/connect': {
      live: true, me: () => current, session: async () => current, isSchoolStaff: () => staff,
      isSubstitute: () => false, listAlerts: watch(api.listAlerts), myAlertAnswers: watch(api.myAlertAnswers),
      subscribeAlerts: fn => { refresh = fn; return () => {}; }, onAuthChange: subscribe,
    },
    '../carline/time': { clock: () => '12 PM' }, './AlertParts': { AnswerButtons: 'answers' },
    './changes': require('../src/alerts/changes.ts'), './kinds': require('../src/alerts/kinds.ts'),
    './ping': { pingCleared: a => cleared.push(a.id), pingStarted: assert.fail },
  });
  const root = await render(t, AlertTakeover);
  function visible() {
    assert.deepEqual(errors, []);
    return root.root.findAllByType('answers').map(el => el.props.alert.id);
  }
  assert.equal(reads, staff ? 1 : 0);
  return { rows, refresh, visible, cleared };
}
test('An unanswered alert remains visible behind four closed alerts', async t => {
  assert.deepEqual((await alerts(t, 4)).visible(), ['alert-0']);
});
test('An answer suppresses the corresponding alert', async t => {
  assert.deepEqual((await alerts(t, 0, { answered: true })).visible(), []);
});
test('Nonstaff skip the alert lookup and see no takeover', async t => {
  assert.deepEqual((await alerts(t, 0, { staff: false })).visible(), []);
});
test('Repeated updates give the teacher a single all-clear after closure', async t => {
  const page = await alerts(t, 0);
  assert.deepEqual(page.visible(), ['alert-0']);
  page.rows[0].ended_at = '2026-11-01T10:00:00Z';
  await React.act(page.refresh);
  await React.act(page.refresh);
  assert.deepEqual(page.visible(), []);
  assert.deepEqual(page.cleared, ['alert-0']);
});
regression('R9', 'An unanswered active emergency survives five newer closed alerts', ['alert-0'], [],
  async t => (await alerts(t, 5)).visible());
