const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const renderer = require('react-test-renderer');
const { fixture, deferred } = require('./support/fixture.cjs');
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

// The real alert API, watcher and screens on a local table. `down` names the tables that can't be read; `hold` keeps
// reads waiting until the test lets them go.
const drill = (i, ended = false) => ({
  id: 'alert-' + i, title: 'Drill ' + i, kind: 'weather', body: '', created_by: null, end_note: null, ended_by: null,
  created_at: new Date(Date.UTC(2026, 10, 2, 15, i)).toISOString(),
  ended_at: ended ? new Date(Date.UTC(2026, 10, 2, 15, i, 30)).toISOString() : null,
});
function school({ rows = [], role = 'teacher', answers = [], down = [] } = {}) {
  const s = { rows, answers, down: new Set(down), hold: null, reads: 0, person: { id: 'teacher', schoolRole: role }, started: [], cleared: [], splash: null };
  let changed, authChanged;
  const read = (table, find) => {
    if (table === 'critical_alerts') s.reads++;
    const failed = s.down.has(table), data = failed ? null : find();
    const reply = () => { if (failed) throw Error('Network request failed'); return data; };
    return s.hold && table === 'critical_alerts' ? new Promise(go => s.hold.push(go)).then(reply) : Promise.resolve().then(reply);
  };
  const db = { from: table => ({
    select() { return this; },
    order(field, opts) {
      assert.deepEqual([table, field, opts], ['critical_alerts', 'ended_at', { ascending: false, nullsFirst: true }]);
      return this;
    },
    // Postgres' own order: no end time first, then the last to end.
    limit: n => read(table, () => s.rows.map(r => ({ ...r })).sort((a, b) => (b.ended_at ?? '9').localeCompare(a.ended_at ?? '9')).slice(0, n)),
    is(field, value) {
      assert.deepEqual([table, field, value], ['critical_alerts', 'ended_at', null]);
      return read(table, () => s.rows.filter(r => !r.ended_at));
    },
    eq(key, id) {
      assert.deepEqual([table, key], ['critical_alert_responses', 'user_id']);
      return read(table, () => s.answers.filter(a => a.user_id === id));
    },
  }) };
  const api = fixture('src/api/alerts.ts', {
    './client': { live: true, sb: () => db, run: p => p }, './session': { get current() { return s.person; } },
    './validation': require('../src/api/validation.ts'), './mappers': require('../src/api/mappers.ts'), './realtime': {},
  });
  const staff = p => !!p && ['admin', 'teacher', 'staff'].includes(p.schoolRole);
  const connect = {
    ...api, live: true, me: () => s.person, getUser: () => null, session: async () => s.person,
    isSchoolStaff: staff, isSubstitute: p => p?.schoolRole === 'substitute',
    subscribeAlerts: fn => { changed = fn; return () => {}; }, onAuthChange: fn => { authChanged = fn; return () => {}; },
    onPeopleChange: subscribe, myAccess: async () => ({ permissions: [] }), endAlert: assert.fail,
    mySplash: async () => s.splash, markSplash: async () => {}, myLocationConsent: async () => null, setLocationConsent: assert.fail,
  };
  const watch = require('../src/alerts/watch.ts'), kinds = require('../src/alerts/kinds.ts');
  const liveAlerts = fixture('src/alerts/liveAlerts.ts', { ...base, '../api/connect': connect, './watch': watch });
  const ui = { Button: 'button', C: {}, s: {}, Card: 'card', Field: 'input', H: 'h1', P: 'p', Loading: 'loading' };
  const icons = { MaterialCommunityIcons: 'icon', Ionicons: 'icon' };
  const parts = { AnswerButtons: 'answers', RollCall: 'rollcall' };
  const focus = { Stack: { Screen: 'header' }, router: { push() {} }, useFocusEffect: fn => React.useEffect(fn, [fn]) };
  const screens = {
    takeover: () => fixture('src/alerts/AlertTakeover.tsx', {
      ...base, 'expo-router': focus, '@expo/vector-icons': icons, '../api/connect': connect, '../carline/time': { clock: () => '12 PM' },
      './AlertParts': parts, './kinds': kinds, './liveAlerts': liveAlerts, './watch': watch,
      './ping': { pingCleared: a => s.cleared.push(a.id), pingStarted: a => s.started.push(a.id) },
    }).AlertTakeover,
    details: () => fixture('app/alerts/index.tsx', {
      ...base, 'expo-router': focus, '@expo/vector-icons': icons, '../../src/api/connect': connect,
      '../../src/alerts/AlertParts': parts, '../../src/alerts/kinds': kinds, '../../src/alerts/liveAlerts': liveAlerts, '../../src/alerts/watch': watch,
      '../../src/carline/time': { clock: () => '12 PM' }, '../../src/comms/mfa': { mayHave: () => false, needsCodeFor: () => false },
      '../../src/comms/MfaGate': {}, '../../src/ui': ui,
    }).default,
    splash: () => fixture('src/announcements/SplashGate.tsx', {
      ...base, 'expo-router': focus, '../api/connect': connect, '../alerts/liveAlerts': liveAlerts, '../alerts/watch': watch, './Splash': { SplashView: 'splash' },
    }).SplashGate,
    location: () => fixture('src/alerts/LocationConsent.tsx', {
      ...base, '@expo/vector-icons': icons, 'expo-location': {}, '../api/connect': connect, '../ui': ui, '../school': { SCHOOL: { theme: {} } },
      './liveAlerts': liveAlerts, './watch': watch,
    }).LocationConsent,
  };
  return {
    s, liveAlerts,
    open: async (t, name, props) => (await render(t, screens[name](), props)).root,
    update: () => React.act(async () => changed()),
    signIn: person => React.act(async () => { s.person = person; await authChanged(); }),
  };
}
const asking = root => root.findAllByType('answers').map(el => el.props.alert.id);
const words = root => root.findAll(el => typeof el.type === 'string').flatMap(el => el.children.filter(c => typeof c === 'string')).join(' ');

async function alerts(t, closed, { staff = true, answered = false } = {}) {
  const rows = Array.from({ length: closed + 1 }, (_, i) => drill(i, i > 0));
  const page = school({ rows, role: staff ? 'teacher' : 'parent', answers: answered ? [{ user_id: 'teacher', status: 'safe', alert_id: 'alert-0' }] : [] });
  const root = await page.open(t, 'takeover');
  assert.equal(page.s.reads, staff ? 1 : 0);
  return { ...page, root, visible: () => asking(root) };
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
  page.s.rows[0].ended_at = '2026-11-02T16:00:00Z';
  await page.update();
  await page.update();
  assert.deepEqual(page.visible(), []);
  assert.deepEqual(page.s.cleared, ['alert-0']);
  assert.match(words(page.root), /All clear/);
});
for (const closed of [5, 20, 60]) {
  test('[R9] An unanswered active emergency survives ' + closed + ' newer closed alerts on the takeover and Details', async t => {
    const page = await alerts(t, closed);
    assert.deepEqual(page.visible(), ['alert-0']);
    assert.deepEqual(asking(await page.open(t, 'details')), ['alert-0']);
  });
}
test('Overlapping alerts each ask in turn, past the history limit too', async t => {
  const page = school({ rows: Array.from({ length: 25 }, (_, i) => drill(i)) });
  const root = await page.open(t, 'takeover');
  assert.deepEqual(asking(root), ['alert-24']);
  assert.equal(asking(await page.open(t, 'details')).length, 25);
  await React.act(async () => page.liveAlerts.alertAnswered({ alertId: 'alert-24', userId: 'teacher', status: 'safe', note: null, updatedAt: '' }));
  page.s.answers.push({ user_id: 'teacher', status: 'safe', alert_id: 'alert-24' });
  await page.update();
  assert.deepEqual(asking(root), ['alert-23']);
});
test('[A3] Details says it cannot verify after a failed first read, then recovers', async t => {
  const page = school({ rows: [drill(0)], down: ['critical_alerts'] });
  const root = await page.open(t, 'details');
  assert.match(words(root), /Unable to verify/);
  assert.doesNotMatch(words(root), /No active alerts/);
  page.s.down.clear();
  await React.act(async () => root.findByProps({ label: 'Try again' }).props.onPress());
  assert.doesNotMatch(words(root), /Unable to verify/);
  assert.deepEqual(asking(root), ['alert-0']);
});
test('[A3] Details says there are no active alerts only once the school has said so', async t => {
  const page = school();
  page.s.hold = [];
  const root = await page.open(t, 'details');
  assert.match(words(root), /Checking for active alerts/);
  assert.doesNotMatch(words(root), /No active alerts/);
  await React.act(async () => page.s.hold.splice(0).forEach(go => go()));
  assert.match(words(root), /No active alerts/);
});
test('[A3] A later failure keeps the last confirmed alert with its time', async t => {
  const page = school({ rows: [drill(0)] });
  const takeover = await page.open(t, 'takeover'), details = await page.open(t, 'details');
  page.s.down.add('critical_alerts').add('critical_alert_responses');
  await page.update();
  for (const root of [takeover, details]) {
    assert.deepEqual(asking(root), ['alert-0']);
    assert.match(words(root), /As of .*the alert shown was active/);
  }
});
test('[A3] Missing replies never hide a drill', async t => {
  const page = school({ rows: [drill(0)], down: ['critical_alert_responses'] });
  assert.deepEqual(asking(await page.open(t, 'takeover')), ['alert-0']);
  const details = await page.open(t, 'details');
  assert.deepEqual(asking(details), ['alert-0']);
  assert.match(words(details), /couldn't check whether you've answered/);
});
for (const ended of [false, true]) {
  test('[A5] An older reply can neither ' + (ended ? 'reopen a drill after its all-clear' : 'hide a newer drill'), async t => {
    const page = school({ rows: ended ? [drill(0)] : [] });
    const root = await page.open(t, 'takeover');
    page.s.hold = [];
    await page.update();
    if (ended) page.s.rows[0].ended_at = '2026-11-02T16:00:00Z'; else page.s.rows.push(drill(1));
    await page.update();
    const [older, newer] = page.s.hold;
    await React.act(async () => newer());
    const after = asking(root);
    assert.deepEqual(after, ended ? [] : ['alert-1']);
    await React.act(async () => older());
    assert.deepEqual(asking(root), after);
    assert.deepEqual([page.s.started, page.s.cleared], ended ? [[], ['alert-0']] : [['alert-1'], []]);
  });
}
test('[A5] The next account on a shared device gets none of the last one\'s alerts or late replies', async t => {
  const page = school({ rows: [drill(0)] });
  const root = await page.open(t, 'takeover');
  page.s.hold = [];
  await page.update();
  await page.signIn({ id: 'parent', schoolRole: 'parent' });
  assert.deepEqual(asking(root), []);
  await React.act(async () => page.s.hold.forEach(go => go()));
  assert.deepEqual(asking(root), []);
});
test('A pending announcement waits while alerts are active or cannot be checked', async t => {
  const page = school({ rows: [drill(0), ...Array.from({ length: 6 }, (_, i) => drill(i + 1, true))] });
  page.s.splash = { id: 'notice' };
  const shown = root => root.findAllByType('splash').length;
  assert.equal(shown(await page.open(t, 'splash', { open: true })), 0, 'an active alert behind six closed ones');

  const offline = school({ down: ['critical_alerts'] });
  offline.s.splash = { id: 'notice' };
  const root = await offline.open(t, 'splash', { open: true });
  assert.equal(shown(root), 0, 'unknown is not clear');
  offline.s.down.clear();
  await offline.update();
  assert.equal(shown(root), 1, 'shows once the school says there is none');
  offline.s.rows.push(drill(0));
  await offline.update();
  assert.equal(shown(root), 0, 'an alert puts it away');
  offline.s.rows[0].ended_at = '2026-11-02T16:00:00Z';
  await offline.update();
  assert.equal(shown(root), 0, 'and it never lands on top of the all-clear');
});
test('An announcement held back while offline never lands on the all-clear of an alert found on reconnect', async t => {
  const page = school({ rows: [drill(0)], down: ['critical_alerts'] });
  page.s.splash = { id: 'notice' };
  const root = await page.open(t, 'splash', { open: true });
  page.s.down.clear();
  await page.update();
  page.s.rows[0].ended_at = '2026-11-02T16:00:00Z';
  await page.update();
  assert.equal(root.findAllByType('splash').length, 0);
});
test('A parent still gets announcements with the alert table unreadable', async t => {
  const page = school({ role: 'parent', down: ['critical_alerts'] });
  page.s.splash = { id: 'notice' };
  assert.equal((await page.open(t, 'splash', { open: true })).findAllByType('splash').length, 1);
});
test('The location question makes way for an alert and waits when alerts cannot be checked', async t => {
  const page = school();
  const root = await page.open(t, 'location');
  assert.equal(root.findAllByType('Modal').length, 1);
  page.s.rows.push(drill(0));
  await page.update();
  assert.equal(root.findAllByType('Modal').length, 0);
  const offline = school({ down: ['critical_alerts'] });
  assert.equal((await offline.open(t, 'location')).findAllByType('Modal').length, 0);
});

function alertParts(connect, answered = () => {}) {
  return fixture('src/alerts/AlertParts.tsx', {
    ...base, 'react-native': { ...base['react-native'], TextInput: 'TextInput', Alert: { alert: assert.fail }, Linking: {} },
    '@expo/vector-icons': { Ionicons: 'icon' }, '../ui': { C: {}, P: 'p', PLACEHOLDER: '', s: {} }, '../carline/time': { clock: () => '12 PM' },
    '../api/connect': { ROLE_LABELS: {}, errorText: e => e.message, ...connect }, './liveAlerts': { alertAnswered: answered },
    './locate': {}, './rollCall': require('../src/alerts/rollCall.ts'), './watch': require('../src/alerts/watch.ts'),
    './whereabouts': require('../src/alerts/whereabouts.ts'),
  });
}
test('[A5] The roll call keeps its newest answers through late replies and failures', async t => {
  const reads = [];
  const { RollCall } = alertParts({ alertStatus: () => { const d = deferred(); reads.push(d); return d.promise; } });
  const page = await render(t, RollCall, { alertId: 'drill', tick: 1 });
  const tick = n => React.act(async () => page.update(React.createElement(RollCall, { alertId: 'drill', tick: n })));
  const person = status => [{ id: 'a', name: 'Ada', role: 'teacher', status, note: null, updatedAt: null }];
  await tick(2);
  await React.act(async () => reads[1].resolve(person('help')));
  await React.act(async () => reads[0].resolve(person('none')));
  assert.match(words(page.root), /NEED HELP\s+\( 1 \)/);
  await tick(3);
  await React.act(async () => reads[2].reject(Error('Network request failed')));
  assert.match(words(page.root), /Couldn't update\. Answers as of/);
  assert.match(words(page.root), /NEED HELP\s+\( 1 \)/);
});
test('Tapping safe hands the recorded answer to the watcher', async t => {
  const answer = { alertId: 'drill', userId: 'teacher', status: 'safe', note: null, updatedAt: '' }, sent = [];
  const { AnswerButtons } = alertParts({ answerAlert: async () => answer, myLocationConsent: async () => false }, a => sent.push(a));
  const { root } = await render(t, AnswerButtons, { alert: { id: 'drill' } });
  await React.act(async () => root.findByProps({ accessibilityLabel: "I'm safe" }).props.onPress());
  assert.deepEqual(sent, [answer]);
});
