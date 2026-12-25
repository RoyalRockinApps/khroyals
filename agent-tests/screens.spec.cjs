const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const renderer = require('react-test-renderer');
const { fixture, deferred } = require('./support/fixture.cjs');
const { phone } = require('./support/account.cjs');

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
      me: () => null, offlineAccount: async () => ({ signedIn: true, person: null }), ...overrides,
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
  const page = await gate(t, { session: offline, offlineAccount: async () => ({ signedIn: false, person: null }) });
  assert.equal(page.state(), 'out');
});
test('[R4a] First launch stays covered if approval cannot be checked', async t => {
  assert.equal((await gate(t, { session: offline })).state(), 'unknown');
  assert.equal((await gate(t, { session: offline, offlineAccount: offline })).state(), 'unknown');
});
for (const [state, person, choosing] of [['waiting', { pending: true }, false], ['device', { pending: false }, true], ['in', { pending: false }, false]]) {
  test('[R4b] A failed refresh leaves the account where it was (' + state + ')', async t => {
    let online = true;
    const page = await gate(t, {
      session: async () => online ? person : offline(), deviceChoice: () => choosing ? {} : null,
      offlineAccount: async () => ({ signedIn: true, person }),
    });
    assert.equal(page.state(), state);
    online = false;
    await React.act(async () => page.authChanged());
    assert.equal(page.state(), state);
  });
}
test('An answer about an account that has left is not taken for the one that is here now', async t => {
  const page = await gate(t, { session: async () => null, me: () => ({ pending: false }) });
  assert.equal(page.state(), 'in');
});
test('Couldn’t check asks again by itself until the server answers', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let online = false, asked = 0;
  const page = await gate(t, { session: async () => { asked++; return online ? { pending: false } : offline(); } });
  assert.equal(page.state(), 'unknown');
  await React.act(async () => t.mock.timers.tick(15000));
  assert.deepEqual([page.state(), asked], ['unknown', 2]);
  online = true;
  await React.act(async () => t.mock.timers.tick(15000));
  assert.deepEqual([page.state(), asked], ['in', 3]);
  await React.act(async () => t.mock.timers.tick(60000));
  assert.equal(asked, 3);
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
test('[R12] Cancel signs out only the computer, exactly once', async t => {
  const { root, done, scopes } = await devicePage(t);
  await React.act(async () => root.findByProps({ label: 'Cancel' }).props.onPress());
  assert.equal(done(), 1);
  assert.deepEqual(scopes, ['local']);
});

// The real alert API, watcher and screens on a local table. `down` names the tables that can't be read; `hold` keeps
// reads waiting until the test lets them go.
const drill = (i, ended = false) => ({
  id: 'alert-' + i, title: 'Drill ' + i, kind: 'weather', body: '', created_by: null, end_note: null, ended_by: null,
  created_at: new Date(Date.UTC(2026, 10, 2, 15, i)).toISOString(),
  ended_at: ended ? new Date(Date.UTC(2026, 10, 2, 15, i, 30)).toISOString() : null,
});
// A substitute off duty is shown no alerts (the database's rule).
function school({ rows = [], role = 'teacher', answers = [], down = [], duty = true } = {}) {
  const s = { rows, answers, down: new Set(down), hold: null, reads: 0, person: { id: 'teacher', schoolRole: role }, duty, started: [], cleared: [], splash: null, opened: [] };
  let changed, authChanged;
  const read = (table, find) => {
    if (table === 'critical_alerts') s.reads++;
    const failed = s.down.has(table), hidden = table === 'critical_alerts' && s.person.schoolRole === 'substitute' && !s.duty;
    const data = failed ? null : hidden ? [] : find();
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
  const focus = { Stack: { Screen: 'header' }, router: { push: to => s.opened.push(to) }, useFocusEffect: fn => React.useEffect(fn, [fn]) };
  const screens = {
    takeover: () => fixture('src/alerts/AlertTakeover.tsx', {
      ...base, 'expo-router': focus, '@expo/vector-icons': icons, '../api/connect': connect, '../carline/time': { clock: () => '12 PM' },
      './AlertParts': parts, './kinds': kinds, './liveAlerts': liveAlerts, './watch': watch,
      './ping': { pingCleared: a => s.cleared.push(a.id), pingStarted: a => s.started.push(a.id) },
      '../textSize': { HEADING_GROWS: 2 }, './OverEverything': fixture('src/alerts/OverEverything.tsx', {
        ...base, 'react-native': { ...base['react-native'], Platform: { ...base['react-native'].Platform, OS: s.phone ?? base['react-native'].Platform.OS },
          Keyboard: { ...base['react-native'].Keyboard, dismiss: () => { s.keyboardAway = (s.keyboardAway ?? 0) + 1; } } },
        'react-native-screens': { FullWindowOverlay: 'overlay' },
      }),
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
for (const phone of ['ios', 'android', 'web']) {
  test('[A7] On ' + phone + ' an alert covers a sheet that is already open, with the keyboard away', async t => {
    const page = school({ rows: [drill(0)] });
    page.s.phone = phone;
    const root = await page.open(t, 'takeover');
    // iOS presents one Modal at a time and refuses the next, so there the alert goes in the window itself.
    const [over, under] = phone === 'ios' ? ['overlay', 'Modal'] : ['Modal', 'overlay'];
    assert.deepEqual([root.findAllByType(over).length, root.findAllByType(under).length], [1, 0]);
    assert.equal(asking(root.findByType(over)).length, 1);
    assert.equal(page.s.keyboardAway, 1);
    page.s.rows[0].ended_at = '2026-11-02T16:00:00Z';
    await page.update();
    assert.match(words(root.findByType(over)), /All clear/, 'the all clear too');
  });
}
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
const press = (root, label) => React.act(async () => root.findAll(el => el.props.onPress && words(el).includes(label)).at(-1).props.onPress());
test('[R24] A substitute on duty can still answer after Read the details, or from the notification', async t => {
  const page = school({ rows: [drill(0)], role: 'substitute' });
  const takeover = await page.open(t, 'takeover');
  assert.deepEqual(asking(takeover), ['alert-0']);
  await press(takeover, 'Read the details');
  assert.deepEqual([asking(takeover), page.s.opened], [[], [require('../src/comms/inbox.ts').notificationHref({ alertId: 'alert-0' })]]);
  const details = await page.open(t, 'details');
  assert.deepEqual(asking(details), ['alert-0']);
  assert.equal(details.findAllByProps({ label: 'Send a critical alert' }).length, 0);
  assert.equal(details.findAllByType('rollcall').length, 0, 'answering never brings the senders\' tools');
});
test('[R24] Off duty, a substitute is told the app can\'t say whether there is an alert', async t => {
  const page = school({ rows: [drill(0)], role: 'substitute' });
  const details = await page.open(t, 'details'), takeover = await page.open(t, 'takeover');
  page.s.duty = false;
  await page.update();
  for (const root of [details, takeover]) assert.deepEqual(asking(root), []);
  assert.match(words(details), /only while on duty/);
  assert.doesNotMatch(words(details), /No active alerts|All clear/);
  assert.doesNotMatch(words(takeover), /All clear/, 'the end of a shift is not the all clear');
});
test('[R24] Parents still can\'t open the staff\'s alerts', async t => {
  const page = school({ rows: [drill(0)], role: 'parent' });
  const details = await page.open(t, 'details');
  assert.match(words(details), /For teachers and staff/);
  assert.deepEqual([asking(details), page.s.reads], [[], 0]);
});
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

// The real car line API, screens and staff panel on a pretend school. `hold` keeps reads of the board waiting until the
// test lets them go, in whatever order; `down` fails every read; `refuse` answers a confirmation with that message.
function dismissal({ role = 'teacher', line = { state: 'open' } } = {}) {
  const s = { status: 'waiting', by: null, line, hold: null, down: false, refuse: null, person: { id: 'me', firstName: 'Mina', lastName: 'Vela', schoolRole: role }, said: [], timers: [] };
  const ava = { id: 'ava', firstName: 'Ava', lastName: 'Reyes', schoolRole: 'student' };
  let changed, onStatus, authChanged, appState;
  const at = '2026-12-14T20:50:00Z', done = '2026-12-14T21:00:00Z';
  const db = () => ({ id: 'p1', student_id: 'ava', guardian_id: 'rosa', status: s.status, arrived_at: at, picked_up_at: s.status === 'picked_up' ? done : null,
    picked_up_by: s.by, via: 'app', vehicle: null });
  const row = () => ({ id: 'p1', studentId: 'ava', status: s.status, via: 'app', arrivedAt: at, pickedUpAt: s.status === 'picked_up' ? done : null,
    distanceM: 5, number: '12', name: 'Ava Reyes', grade: 3, parent: 'Rosa Reyes', pickedUpBy: s.by ?? '', vehicle: null, vehicleColor: null, vehicleKind: null });
  const reads = {
    carline_board: () => [row()], carline_today: () => [db()], carline_coming: () => [], carline_on_way_mine: () => [],
    carline_config: () => ({ latitude: 0, longitude: 0, radius: 1, start: '14:45', end: '15:30', line: { ...s.line }, canEdit: false }),
  };
  const rpc = async name => {
    if (name === 'carline_confirm' || name === 'carline_reopen') {
      if (s.refuse) throw Error(s.refuse);
      Object.assign(s, name === 'carline_confirm' ? { status: 'picked_up', by: 'me' } : { status: 'waiting', by: null });
      return db();
    }
    if (s.down) throw Error('Network request failed');
    const answer = reads[name]();   // what the school knew when it was asked
    if (s.hold && name === 'carline_board') await new Promise(go => s.hold.push(go));
    return answer;
  };
  const carline = fixture('src/api/carline.ts', {
    './client': { live: true, rpc }, './session': {}, './schemas': {}, './mappers': require('../src/api/mappers.ts'),
    './realtime': { subscribeChanges: (_, __, fn, opts) => { changed = fn; onStatus = opts.onStatus; return () => {}; } },
  });
  const staff = p => !!p && ['admin', 'teacher', 'staff'].includes(p.schoolRole);
  const ok = value => async () => { if (s.down) throw Error('Network request failed'); return value; };
  const connect = {
    ...carline, live: true, me: () => s.person, session: async () => s.person, errorText: e => e.message, isFamily: () => false,
    isSchoolStaff: staff, isSubstitute: () => false, onAuthChange: fn => { authChanged = fn; return () => {}; },
    myChildren: ok([]), myPickupChildren: ok(role === 'parent' ? [ava] : []), myVehicles: ok([]), pickupNumbers: ok({ ava: '12' }),
    pickupTransfers: ok({ children: [], asked: [] }), schoolBreaks: ok([]),
  };
  const native = { ...base['react-native'], Alert: { alert: (_, text) => s.said.push(text) },
    AppState: { addEventListener: (_, fn) => { appState = fn; return { remove() {} }; } },
    ActivityIndicator: 'spinner', Image: 'img', useWindowDimensions: () => ({ width: 1200, height: 800 }),
    Animated: { Value: class { interpolate() { return 0; } setValue() {} }, View: 'View', stagger: () => ({ start() {}, stop() {} }), timing() {} },
    Easing: { quad: 0, out: x => x } };
  const focus = { Stack: { Screen: 'header' }, router: { push() {} }, useFocusEffect: fn => React.useEffect(fn, [fn]) };
  const icons = { Ionicons: 'icon', MaterialCommunityIcons: 'icon' };
  const time = require('../src/carline/time.ts'), fresh = require('../src/carline/freshLine.ts'), board = require('../src/carline/board.ts');
  const format = { ...time, gradeLabel: g => 'Grade ' + g };
  const useFreshLine = fixture('src/carline/useFreshLine.ts', { react: React, 'react-native': native, 'expo-router': focus, '../api/connect': connect, './freshLine': fresh });
  const ui = { Button: 'button', C: {}, s: {}, Card: 'card', H: 'h1', P: 'p', Loading: 'loading' };
  const onTheWay = require('../src/carline/onTheWay.ts');
  const duty = fixture('src/carline/DutyView.tsx', { '../checkin/ReleaseCheck': { PickupNote: 'note', ReleaseCheck: 'releasecheck' }, '../checkin/useFlags': { useFlags: () => [s.flags ?? {}, () => { s.asked = true; }] }, react: React, 'react-native': native, '@expo/vector-icons': icons, 'expo-router': focus, '../api/connect': connect,
    '../ui': ui, './format': format, './location': { distanceLabel: () => '' }, './onTheWay': onTheWay, './TrafficFlow': { TrafficFlow: 'map' }, './VehicleIcon': { VehicleIcon: 'icon' }, './freshLine': fresh });
  // Long timers (opening and closing time) are run by the test; the rest are the hook's own.
  const timers = { setTimeout: (fn, ms) => s.timers.push({ fn, ms }), clearTimeout: n => { if (s.timers[n - 1]) s.timers[n - 1].fn = null; } };
  const screens = {
    phone: () => fixture('app/carline.tsx', { react: React, 'react-native': native, 'expo-router': focus, '@expo/vector-icons': icons, '../src/api/connect': connect,
      '../src/carline/DutyView': duty, '../src/carline/ParentView': { ParentView: 'parents' }, '../src/carline/Transfers': { TransferAsks: 'asks' }, '../src/carline/board': board,
      '../src/carline/format': format, '../src/carline/freshLine': fresh, '../src/carline/time': time, '../src/carline/useFreshLine': useFreshLine,
      '../src/staffView': { useStaffView: staff }, '../src/ui': ui, '../src/ManageButton': {}, '../src/school': { SCHOOL: {} } }, timers).default,
    big: () => fixture('app/carline-board.tsx', { react: React, 'react-native': native, 'expo-router': focus, 'expo-keep-awake': { useKeepAwake() {} },
      '../src/api/connect': connect, '../src/calendar/past': require('../src/calendar/past.ts'), '../src/carline/BigBoard': bigBoard(native, ui),
      '../src/carline/useFreshLine': useFreshLine, '../src/school': { SCHOOL: {} } }).default,
  };
  const act = fn => React.act(async () => { await fn(); });
  return {
    s, open: async (t, name) => (await render(t, screens[name]())).root,
    update: () => act(() => changed()), connection: up => act(() => onStatus(up)), resume: () => act(() => appState('active')),
    signIn: person => act(() => { s.person = person; authChanged(); }),
    release: i => act(() => s.hold.splice(i, 1)[0]()),
  };
}
/** The big screen's real drawing, which staff's board and a paired TV share. */
function bigBoard(native, ui) {
  return fixture('src/carline/BigBoard.tsx', { react: React, 'react-native': native, '@expo/vector-icons': { Ionicons: 'icon', MaterialCommunityIcons: 'icon' },
    './board': require('../src/carline/board.ts'), './festive': require('../src/carline/festive.ts'), '../calendar/past': require('../src/calendar/past.ts'),
    './Fanfare': {}, './SeasonScene': { SeasonScene: 'scene', Snowfall: 'snow' }, './format': { ...require('../src/carline/time.ts'), gradeLabel: g => 'Grade ' + g },
    './VehicleIcon': { VehicleIcon: 'icon' }, './onTheWay': require('../src/carline/onTheWay.ts'), '../ui': ui, '../school': { SCHOOL: {} }, '@school/assets/icon.png': 1 });
}
const has = (root, text) => words(root).includes(text);
const tap = (root, label) => React.act(async () => root.findAll(el => typeof el.type === 'string' && el.props.onPress && has(el, label)).at(-1).props.onPress());

for (const name of ['phone', 'big']) {
  test('[P2] A late reply never puts a picked up child back in the line (' + name + ' screen)', async t => {
    const page = dismissal();
    const root = await page.open(t, name);
    assert.ok(has(root, 'Ava Reyes') && !has(root, 'PICKED UP TODAY'));
    page.s.hold = [];
    await page.update();                                          // asked while Ava was waiting
    Object.assign(page.s, { status: 'picked_up', by: 'other' });
    await page.update();
    await page.release(1);
    assert.ok(has(root, 'PICKED UP TODAY'));
    await page.release(0);
    assert.ok(has(root, 'PICKED UP TODAY'), 'the older answer is dropped');
  });
  test('[R8] The ' + name + ' screen says when it is not current, and catches up on reconnecting', async t => {
    const page = dismissal();
    const root = await page.open(t, name);
    await page.connection(true);
    assert.ok(!has(root, 'Not updating'));
    page.s.down = true;
    await page.connection(false);
    assert.match(words(root), /Not updating/);
    assert.match(words(root), /as of \d+:\d\d [AP]M/);
    assert.ok(has(root, 'Ava Reyes'), 'the line stays up');
    Object.assign(page.s, { down: false, status: 'picked_up', by: 'other' });
    await page.connection(true);
    await page.update();
    assert.ok(has(root, 'PICKED UP TODAY') && !has(root, 'Not updating'));
  });
}
test('A TV nobody signs in on shows only a code, then the board, and nothing of it once the line is over', async t => {
  const native = { ...base['react-native'], ActivityIndicator: 'spinner', Image: 'img', useWindowDimensions: () => ({ width: 1920, height: 1080 }),
    Animated: { Value: class { interpolate() { return 0; } setValue() {} }, View: 'View', stagger: () => ({ start() {}, stop() {} }), timing() {} }, Easing: { quad: 0, out: x => x } };
  const school = { state: 'waiting' }, stored = {}, asked = [], timers = [];
  let codes = 0;
  const later = { setTimeout: (fn, ms) => timers.push({ fn, ms }), clearTimeout: n => { if (timers[n - 1]) timers[n - 1].fn = null; } };
  const at = '2026-12-14T20:50:00Z';
  const { default: Tv } = fixture('app/tv.tsx', { react: React, 'react-native': native, 'expo-router': { Stack: { Screen: 'header' } }, 'expo-keep-awake': { useKeepAwake() {} },
    '../src/api/connect': { live: true, carlineScreenStart: async () => ({ key: 'key' + ++codes, code: '12345' + codes }), carlineScreenView: async key => { asked.push(key); return school.view ?? { state: 'waiting' }; } },
    '../src/api/vault': { __esModule: true, default: { getItem: async k => stored[k] ?? null, setItem: async (k, v) => { stored[k] = v; }, removeItem: async k => { delete stored[k]; } } },
    '../src/carline/board': require('../src/carline/board.ts'), '../src/carline/BigBoard': bigBoard(native, { C: {} }),
    '../src/carline/tv': fixture('src/carline/tv.ts', {}, later), '../src/school': { SCHOOL: {} } });
  const { root } = await render(t, Tv);
  const look = () => React.act(async () => { const due = timers.filter(x => x.fn && x.ms <= 5000); for (const x of due) { const { fn } = x; x.fn = null; fn(); } await new Promise(setImmediate); });
  const has = (_, text) => words(root).replace(/\s+/g, ' ').includes(text);
  await React.act(() => new Promise(setImmediate));
  assert.ok(has(root, '123 451'));
  await look();
  assert.ok(has(root, '123 451') && !has(root, 'STUDENT'));
  school.view = { state: 'on', left: 600, coming: [], breaks: [], config: { start: '14:45', end: '15:30', line: { state: 'open' } },
    board: [{ id: 'p1', status: 'waiting', via: 'app', arrivedAt: at, pickedUpAt: null, number: '12', name: 'Ava Reyes', grade: 3, parent: 'Rosa Reyes', vehicle: null, vehicleColor: null, vehicleKind: null }] };
  await look();
  assert.ok(has(root, 'Ava Reyes') && !has(root, '123 451'));
  assert.equal(root.findAllByProps({ label: 'Close board' }).length, 0, 'no way into the app from it');
  school.view = { state: 'ended' };
  await look();
  assert.ok(!has(root, 'Ava Reyes'));
  await look();
  assert.ok(has(root, '123 452'));
  assert.deepEqual(asked.filter(k => k !== 'key1' && k !== 'key2'), []);
});
test('[P2] Confirming moves the child down at once, and a look from before the tap changes nothing', async t => {
  const page = dismissal();
  const root = await page.open(t, 'phone');
  page.s.hold = [];
  await page.update();
  await tap(root, 'Picked up');
  assert.ok(has(root, 'PICKED UP TODAY') && has(root, 'Mina Vela'), 'before any look comes back');
  await page.release(0);
  assert.ok(has(root, 'PICKED UP TODAY'));
  page.s.hold = null;
  await tap(root, 'Undo');
  assert.ok(!has(root, 'PICKED UP TODAY'));
});
test('[P2] A refused confirmation says why and loads the line again', async t => {
  const page = dismissal();
  const root = await page.open(t, 'phone');
  Object.assign(page.s, { refuse: "That child isn't waiting in the car line.", status: 'picked_up', by: 'other' });
  await tap(root, 'Picked up');
  assert.deepEqual(page.s.said, ["That child isn't waiting in the car line."]);
  assert.ok(has(root, 'PICKED UP TODAY'));
});
test('[P1] Check-in hours follow the school at opening time, on resume and with every update', async t => {
  const page = dismissal({ role: 'parent', line: { state: 'early', opensAt: new Date(Date.now() + 60_000).toISOString() } });
  const root = await page.open(t, 'phone');
  const state = () => root.findByType('parents').props.config.line.state;
  assert.equal(state(), 'early');
  const opening = page.s.timers.filter(x => x.fn).at(-1);
  assert.ok(opening.ms > 55_000 && opening.ms < 70_000);
  page.s.line = { state: 'open' };
  await React.act(async () => opening.fn());
  assert.equal(state(), 'open');
  page.s.line = { state: 'closed' };
  await page.resume();
  assert.equal(state(), 'closed');
  page.s.line = { state: 'open', openedNow: true };
  await page.update();
  assert.equal(state(), 'open');
});
test('The car line of one account is never shown to the next', async t => {
  const page = dismissal();
  const root = await page.open(t, 'phone');
  page.s.hold = [];
  await page.signIn({ id: 'dan', firstName: 'Dan', lastName: 'Ortiz', schoolRole: 'teacher' });
  assert.ok(!has(root, 'Ava Reyes'));
  assert.equal(root.findAllByType('loading').length, 1);
});

const labelled = ({ label, ...props }) => React.createElement('button', props, label);
test('Refunding part of an order asks first, sends only the chosen tickets, and says when it is not done yet', async t => {
  const sent = [], asked = [];
  let result = { sent: 0, refused: 0, waiting: 1 };
  const labels = require('../src/tickets/labels.ts');
  const { SaleCard, RefundEveryone } = fixture('src/tickets/Refunds.tsx', { react: React, 'react-native': base['react-native'], '@expo/vector-icons': { Ionicons: 'icon' }, './labels': labels,
    '../api/connect': { refundTickets: async x => { sent.push(x); return result; }, errorText: e => e.message },
    '../ui': { Button: labelled, C: {}, s: {}, Card: 'card', P: 'p', ask: (title, message, yes, go) => asked.push({ title, message, yes, go }) } });
  const ticket = (id, priceCents, refund = null) => ({ id, type: 'Seat ' + id, priceCents, admitted: false, refund });
  const order = { id: 'o', buyer: 'Rosa Reyes', totalCents: 2250, paidAt: '2026-12-01T18:00:00Z', tickets: '3 Seat', admitted: 0, count: 2, refundedCents: 750,
    items: [ticket('a', 750), ticket('b', 750), ticket('c', 750, 'sent')] };
  let reloads = 0;
  const { root } = await render(t, SaleCard, { o: order, onDone: () => reloads++ });
  assert.ok(has(root, '$7.50 refunded'));
  await tap(root, 'Refund');
  assert.ok(has(root, 'Seat a') && !has(root, 'Seat c'), 'only what is left');
  await tap(root, 'Seat a');
  await tap(root, 'Refund $7.50');
  assert.deepEqual([sent, asked[0].title], [[], 'Refund Rosa Reyes $7.50?'], 'nothing before the answer');
  assert.match(asked[0].message, /stop working at the door.*can't be undone/);
  await React.act(async () => asked[0].go());
  assert.deepEqual([sent, reloads], [[{ orderId: 'o', ticketIds: ['b'] }], 1]);
  assert.match(words(root), /still on the way: the app keeps trying/);
  // A cancelled event: everyone who still has tickets, in one go.
  const event = { eventId: 'e', cancelled: true };
  const all = (await render(t, RefundEveryone, { ev: event, sales: [order], onDone() {} })).root;
  await tap(all, 'Refund everyone $15');
  result = { sent: 1, refused: 0, waiting: 0 };
  await React.act(async () => asked[1].go());
  assert.deepEqual(sent[1], { eventId: 'e' });
  assert.equal(words((await render(t, RefundEveryone, { ev: { ...event, cancelled: false }, sales: [order], onDone() {} })).root), '');
});

test('A child the office marked has no Picked up button, only the check; the others keep theirs', async t => {
  const page = dismissal();
  const root = await page.open(t, 'phone');
  assert.ok(has(root, 'Picked up'));
  page.s.flags = { ava: 'Only the mother.' };
  await page.update();
  assert.equal(root.findAll(el => el.type === 'note').length, 1);
  assert.ok(!has(root, 'Picked up'));
  await tap(root, 'Check who’s here');
  const check = root.findAll(el => el.type === 'releasecheck')[0];
  assert.deepEqual([check.props.child.id, check.props.note], ['ava', 'Only the mother.']);
});
test('Checking who has come: nothing is released before the school says they are on the list', async t => {
  const asked = [], released = [];
  let answer = { ok: false, message: 'Omar isn\'t on Ava\'s pickup list. Keep Ava with you and call the office.' };
  const { ReleaseCheck } = fixture('src/checkin/ReleaseCheck.tsx', { react: React, 'react-native': { ...base['react-native'], TextInput: 'input', Platform: { OS: 'ios' } }, '@expo/vector-icons': { Ionicons: 'icon' },
    'expo-camera': { CameraView: 'camera', useCameraPermissions: () => [{ granted: true }, async () => {}] }, '../school': { SCHOOL: { appName: 'App' } }, './labels': require('../src/checkin/labels.ts'),
    './PeoplePicker': { PeoplePicker: 'picker' }, '../ui': { Avatar: 'avatar', Button: labelled, C: {}, P: 'p', s: {} },
    '../api/connect': { errorText: e => e.message, getUser: () => null, checkRelease: async (id, by) => { asked.push([id, by]); return answer; } } });
  const { root } = await render(t, ReleaseCheck, { child: { id: 'ava', name: 'Ava Reyes' }, note: 'Only the mother.', onRelease: p => { released.push(p.id); } });
  const release = () => root.findAll(el => el.type === 'button' && /^Release/.test(words(el))).length;
  await tap(root, 'Scan their pickup code');
  const camera = root.findAll(el => el.type === 'camera')[0];
  await React.act(async () => { for (let i = 0; i < 5; i++) camera.props.onBarcodeScanned({ data: 'PICKUP-AAAA1111' }); });
  assert.deepEqual(asked, [['ava', { how: 'code', code: 'PICKUP-AAAA1111' }]], 'one question per scan');
  assert.match(words(root), /isn't on Ava's pickup list/);
  assert.equal(release(), 0);
  // Chosen by hand: still nothing until they say how they know.
  await React.act(async () => root.findAll(el => el.type === 'picker')[0].props.onChoose({ id: 'rosa', name: 'Rosa Reyes', relation: 'mother' }));
  assert.equal(release(), 0);
  answer = { ok: true, person: { id: 'rosa', name: 'Rosa Reyes', relation: 'mother' } };
  await tap(root, 'I checked their photo ID');
  assert.deepEqual(asked[1], ['ava', { how: 'photo_id', personId: 'rosa' }]);
  assert.ok(has(root, 'Rosa Reyes') && !released.length);
  await tap(root, 'Release Ava to Rosa');
  assert.deepEqual(released, ['rosa']);
});
