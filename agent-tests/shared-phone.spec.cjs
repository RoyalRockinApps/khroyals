// One phone, several families: the app's real account modules running together (sign-in, the Main Page's kept answers,
// Messages, the bell, notices, the car pass, automatic check-in, pushes and src/accountCleanup.ts). The school server,
// the phone's storage and its notifications are in-memory stand-ins. Labels only: no real people, network or device.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, deferred, memoryStore } = require('./support/fixture.cjs');

const ok = data => ({ data, error: null });
const offline = { message: 'Network request failed' };
// Sign-in callbacks run a moment later (onAuthChange), so wait for timers as well as for answers.
const settled = async () => {
  for (let i = 0; i < 5; i++) {
    await new Promise(resolve => setTimeout(resolve, 2));
    for (let j = 0; j < 20; j++) await new Promise(resolve => setImmediate(resolve));
  }
};
const react = { useEffect: f => { f(); }, useState: v => [typeof v === 'function' ? v() : v, () => {}] };
const SIGN_IN = 'sign-in';

/** What stays when the app closes: storage, the phone's notification list, the car screen's pass and the zone. */
const newPhone = () => ({ store: memoryStore(), scheduled: new Map(), tray: [], pass: null, zone: false, pushes: 'off' });

/** The app starting on that phone. `net.up` false: no connection, and the sign-in has run out. */
function start(phone, { net = { up: true }, rpc = () => undefined, unregister = async () => {} } = {}) {
  const calls = [], listeners = new Set();
  const uid = () => phone.store.values.get(SIGN_IN) ?? null;
  const session = () => uid() ? { user: { id: uid(), email: uid() + '@example.invalid' } } : null;
  const emit = (event, s = session()) => listeners.forEach(cb => cb(event, s));
  const auth = {
    getSession: async () => net.up ? { data: { session: session() }, error: null }
      : { data: { session: null }, error: uid() ? offline : null },
    onAuthStateChange(cb) {
      listeners.add(cb);
      setImmediate(() => cb('INITIAL_SESSION', net.up ? session() : null));
      return { data: { subscription: { unsubscribe: () => listeners.delete(cb) } } };
    },
    signOut: async () => { await phone.store.removeItem(SIGN_IN); emit('SIGNED_OUT', null); return { error: null }; },
  };
  let issued = 0;
  const answer = async (name, args) => {
    const who = uid();
    calls.push([who, name, args]);
    const special = await rpc(name, who);
    if (special !== undefined) return special;
    if (!net.up) return { data: null, error: offline };
    if (name === 'my_conversations') return ok([{ kind: 'group', id: 'g-' + who, title: 'Chat ' + who, unread: 1, last_body: 'About ' + who }]);
    if (name === 'my_unread_count') return ok(who === 'a' ? 7 : 2);
    if (name === 'my_blocks') return ok(['blocked-by-' + who]);
    if (name === 'support_status') return ok({ allowed: true, until: '2999-01-01T00:00:00Z' });
    if (name === 'create_car_pass') return ok(`pass-${who}-${++issued}`);
    if (name === 'carline_config') return ok({ latitude: 1, longitude: 2, radius: 100 });
    return ok(null);
  };
  const profile = id => ({ id, school_role: 'parent', avatar_url: 'photo-' + id });
  const supabase = {
    auth, rpc: answer,
    from: () => ({ select: () => ({
      order: () => ({ range: async () => net.up ? ok([profile(uid()), profile('friend-of-' + uid())]) : { data: null, error: offline } }),
      eq: (_, id) => ({ single: async () => net.up ? ok(profile(id)) : { data: null, error: offline } }),
    }) }),
    storage: { from: () => ({ createSignedUrls: async paths => net.up ? ok(paths.map(path => ({ path, signedUrl: 'link-' + path }))) : { data: null, error: offline } }) },
  };
  const storage = { '@react-native-async-storage/async-storage': phone.store };
  const native = { Platform: { OS: 'ios' }, AppState: { addEventListener: () => ({ remove() {} }) } };
  const expo = {
    SchedulableTriggerInputTypes: { DATE: 'date' }, setNotificationHandler() {}, setNotificationCategoryAsync: async () => {},
    getPermissionsAsync: async () => ({ status: 'granted' }), requestPermissionsAsync: async () => ({ status: 'granted' }),
    addNotificationReceivedListener: () => ({ remove() {} }),
    getExpoPushTokenAsync: async () => { phone.pushes = 'on'; return { data: 'this-phone' }; },
    unregisterForNotificationsAsync: async () => { await unregister(); phone.pushes = 'off'; },
    getPresentedNotificationsAsync: async () => [...phone.tray],
    dismissNotificationAsync: async id => { phone.tray = phone.tray.filter(n => n.request.identifier !== id); },
    scheduleNotificationAsync: async req => { phone.scheduled.set(req.identifier, req); return req.identifier; },
    cancelScheduledNotificationAsync: async id => { phone.scheduled.delete(id); },
  };
  const client = fixture('src/api/client.ts', { './supabase': { supabase } });
  const media = fixture('src/api/storage.ts', { './client': client });
  const home = fixture('src/homeSnapshot.ts', { ...storage, './api/client': client, react });
  const people = fixture('src/api/session.ts', {
    ...storage, './client': client, './storage': media, './mockApi': {}, '../homeSnapshot': home,
    './mappers': { toPerson: (p, avatar) => ({ id: p.id, schoolRole: p.school_role, avatar }) },
    './oneSession': { claimSession: async () => {} },
  });
  const none = { './client': client, './session': people, './mappers': {}, './schemas': {}, './realtime': { subscribeChanges: () => () => {} } };
  const chats = fixture('src/api/chats.ts', { ...none, './mockApi': {}, '../comms/mute': {}, '../boards/sample': {}, '../sports/sample': {}, './teachers': {} });
  const gallery = fixture('src/api/gallery.ts', { ...none, '../gallery/years': {} });
  const moderation = fixture('src/api/moderation.ts', { ...none, react, '../comms/reportKinds': {} });
  const onboarding = fixture('src/api/onboarding.ts', none);
  const connect = {
    live: true, errorText: e => e.message, ...fixture('src/api/notifications.ts', none), ...fixture('src/api/carline.ts', none), ...chats, ...gallery, ...moderation, ...onboarding,
    chatFileUrls: async paths => Object.fromEntries(paths.map(p => [p, 'link-' + p])),
  };
  // `session` and friends are live bindings, so they come straight from the module.
  for (const k of ['session', 'me', 'hasSignIn', 'signOut', 'signOutHere', 'onAuthChange', 'onAccountLeft', 'storedAccount', 'listUsers', 'getUser']) connect[k] = people[k];
  const inbox = fixture('src/comms/localInbox.ts', { ...storage, 'expo-notifications': expo, './inbox': fixture('src/comms/inbox.ts', {}) });
  const auto = fixture('src/carline/autoCheckIn.ts', {
    ...storage, 'expo-task-manager': { defineTask() {} }, 'react-native': native, 'expo-notifications': expo, 'expo-router': {},
    'expo-location': {
      GeofencingEventType: { Enter: 1, Exit: 2 }, Accuracy: { High: 1 },
      requestForegroundPermissionsAsync: async () => ({ status: 'granted' }), requestBackgroundPermissionsAsync: async () => ({ status: 'granted' }),
      startGeofencingAsync: async () => { phone.zone = true; }, stopGeofencingAsync: async () => { phone.zone = false; },
      hasStartedGeofencingAsync: async () => phone.zone,
    },
    '../school': { SCHOOL: { appName: 'Test school' } }, '../api/connect': connect, '../comms/localInbox': inbox, './location': {},
  });
  const car = fixture('src/carline/carPass.ts', {
    ...storage, '../api/connect': connect, '../api/supabase': { supabaseUrl: 'https://example.invalid', supabaseKey: 'fixture' },
    '../../modules/car-line': { CarLine: { token: () => phone.pass, setPass: (_u, _k, v) => { phone.pass = v; }, clearPass: () => { phone.pass = null; } } },
  });
  const messages = fixture('src/comms/messages.ts', { react, '../api/connect': connect, './conversations': { newConversations: l => (l ?? []).length } });
  const unread = fixture('src/comms/unread.ts', { react, 'react-native': native, 'expo-notifications': expo, './messages': messages, '../api/connect': connect });
  const files = fixture('src/chat/fileUrls.ts', { react, '../api/connect': connect });
  const recent = fixture('src/sports/recent.ts', storage);
  // A phone left offline keeps trying to register; that mustn't keep the tests running.
  const registration = fixture('src/comms/registration.ts', {}, { setTimeout: (f, ms) => setTimeout(f, ms).unref() });
  const push = fixture('src/comms/push.ts', {
    'react-native': native, 'expo-constants': { default: { expoConfig: { extra: { eas: { projectId: 'test' } } } }, __esModule: true },
    'expo-device': { isDevice: true }, 'expo-notifications': expo, 'expo-router': {}, '../api/connect': connect, '../carline/autoCheckIn': auto,
    '../alerts/loudness': { setUpChannels: async () => {} }, './inbox': {}, './localInbox': inbox, './openChat': {}, './registration': registration, '@school/app.json': {}, '../school': { SCHOOL: {} },
  }, { setTimeout: (f, ms) => setTimeout(f, ms > 1000 ? 20 : ms) });
  let toured = 0;
  const cleanup = fixture('src/accountCleanup.ts', {
    ...storage, react, './api/connect': connect, './carline/autoCheckIn': auto, './carline/carPass': car, './chat/fileUrls': files,
    './comms/localInbox': inbox, './comms/messages': messages, './comms/push': push, './comms/unread': unread, './sports/recent': recent,
    './tour/tour': { stopTour() { toured++; } },
  });
  const stop = cleanup.watchAccounts();
  // What app/_layout.tsx does for whoever is signed in.
  const register = () => people.session().then(async p => { if (p) { car.syncCarPass(p); await push.enablePush(); } }).catch(() => {});
  register();
  people.onAuthChange(register);
  messages.useConversations(); unread.useUnreadCount();
  return {
    phone, calls, people, home, media, messages, unread, inbox, auto, car, push, recent, files, moderation, onboarding, gallery, stop,
    toured: () => toured, emit,
    signIn: async id => { await phone.store.setItem(SIGN_IN, id); emit('SIGNED_IN'); await settled(); },
    kicked: async () => { await phone.store.removeItem(SIGN_IN); emit('SIGNED_OUT', null); await settled(); },
    names: () => calls.map(c => c[1]),
  };
}

/** Family A uses everything that keeps something. */
async function used(app) {
  await app.signIn('a');
  await app.people.session({ refresh: 'all' });
  await app.home.saveHomeSnapshot({ folder: ['Folder of a'], kids: true });
  await app.messages.loadMessages();
  await app.inbox.notifyLocal({ title: 'Checked in', body: 'Child of a' }, { id: 'shown' });
  await app.inbox.notifyLocal({ title: 'Opens soon', body: 'Child of a' }, { id: 'later', at: new Date(Date.now() + 600000) });
  await app.recent.noteActivityViewed('activity-of-a');
  assert.equal(await app.auto.enableAutoCheckIn(), null);
  app.phone.tray = [
    { request: { identifier: 'message', content: { data: { chatId: 'x' } } } },
    { request: { identifier: 'alert', content: { data: { alertId: 'x' } } } },
  ];
  app.moderation.useBlocked();
  await app.onboarding.supportStatus();
  await settled();
  assert.equal(app.messages.useConversations()[0].lastBody, 'About a');
  assert.equal(app.unread.useUnreadCount(), 7);
  assert.ok(app.onboarding.supportModeUntil());
  assert.match(app.phone.pass, /^pass-a/);
  assert.deepEqual([app.phone.zone, app.phone.pushes], [true, 'on']);
  assert.match([...app.phone.store.values.values()].join(), /Folder of a/);
}

/** Nothing of family A is in storage, on the phone or in what the app shows. Only their own id, to give back automatic check-in. */
async function nothingLeft(app) {
  const kept = Object.fromEntries([...app.phone.store.values].filter(([k]) => k !== 'khroyals.autoCheckIn.paused'));
  assert.doesNotMatch(JSON.stringify(kept), /of a|of-a|"a"|photo-a/, JSON.stringify(kept));
  assert.doesNotMatch(String(app.phone.pass), /pass-a/);
  assert.equal(app.phone.scheduled.has('later'), false);
  assert.deepEqual(app.phone.tray.map(n => n.request.identifier), ['alert']);
  assert.deepEqual(await app.inbox.localNotifications(), []);
  assert.doesNotMatch(JSON.stringify(await app.home.loadHomeSnapshot()), /of a/);
  assert.doesNotMatch(JSON.stringify(app.messages.useConversations()), /About a/);
  assert.notEqual(app.unread.useUnreadCount(), 7);
  assert.equal(app.onboarding.supportModeUntil(), null);
  assert.equal(app.media.avatarUrl('photo-a'), '');
  assert.equal(app.people.getUser('friend-of-a'), undefined);
  assert.equal(app.phone.zone, false);
}

for (const [how, leave] of [
  ['another device signed in', app => app.kicked()],
  ['the Sign out button', async app => { await app.people.signOut(); await settled(); }],
  ['deleting the account', async app => { await app.people.signOutHere(); await settled(); }],
  ['another family’s sign-in link', app => app.signIn('b')],
]) {
  test('Nothing of a family stays on the phone after ' + how, async t => {
    const app = start(newPhone());
    t.after(app.stop);
    await used(app);
    await leave(app);
    await nothingLeft(app);
    assert.ok(app.toured() > 0);
    assert.ok(app.names().includes('revoke_car_pass'));
  });
}

test('The next family gets its own of everything, online or not', async t => {
  for (const up of [true, false]) {
    const net = { up: true }, app = start(newPhone(), { net, rpc: (_, who) => who === 'b' && !up ? { data: null, error: offline } : undefined });
    t.after(app.stop);
    await used(app);
    await app.kicked();
    await app.signIn('b');
    await nothingLeft(app);
    if (!up) continue;
    assert.equal(app.messages.useConversations()[0].lastBody, 'About b');
    assert.equal(app.unread.useUnreadCount(), 2);
    assert.match(app.phone.pass, /^pass-b/);
    assert.equal(app.phone.pushes, 'on');
    assert.equal(app.push.pushRegistered(), true);
  }
});

test('Automatic check-in comes back for the same parent and is never inherited', async t => {
  const app = start(newPhone());
  t.after(app.stop);
  await used(app);
  await app.kicked();
  await app.signIn('a');
  assert.equal(app.phone.zone, true);
  await app.kicked();
  await app.signIn('b');
  assert.equal(app.phone.zone, false);
  await app.kicked();
  await app.signIn('a');
  assert.equal(app.phone.zone, false);
});

test('A sign-in that ended while the app was closed is cleaned up at the next start', async t => {
  for (const next of [null, 'b']) {
    const phone = newPhone(), first = start(phone);
    await used(first);
    first.stop();
    if (next) await phone.store.setItem(SIGN_IN, next); else await phone.store.removeItem(SIGN_IN);
    const app = start(phone);
    t.after(app.stop);
    await settled();
    assert.equal(phone.store.values.get('khroyals.account'), next ?? '');
    assert.deepEqual(await app.inbox.localNotifications(), []);
    assert.deepEqual(await app.recent.recentActivities(), []);
    assert.equal(phone.scheduled.has('later'), false);
    assert.equal(phone.zone, false);
    assert.doesNotMatch(String(phone.pass), /pass-a/);
    assert.equal(await app.home.loadHomeSnapshot(), null);
  }
});

test('Losing the connection is not signing out: everything stays, also after a restart', async t => {
  const phone = newPhone(), net = { up: true }, first = start(phone, { net });
  await used(first);
  net.up = false;
  first.emit('TOKEN_REFRESHED');
  t.after(first.people.onAuthChange(() => {}));   // a screen opening now is first told nobody is signed in
  await settled();
  assert.equal(first.people.me().id, 'a');
  assert.deepEqual((await first.home.loadHomeSnapshot()).folder, ['Folder of a']);
  assert.equal(first.unread.useUnreadCount(), 7);
  assert.equal(first.messages.useConversations()[0].lastBody, 'About a');
  first.stop();
  const before = JSON.stringify([...phone.store.values]);
  const app = start(phone, { net });
  t.after(app.stop);
  await settled();
  assert.equal(JSON.stringify([...phone.store.values]), before);
  assert.match(phone.pass, /^pass-a/);
  assert.deepEqual([phone.zone, phone.pushes, phone.scheduled.has('later')], [true, 'on', true]);
});

test('A phone that cannot read its storage yet turns nothing off', async t => {
  const phone = newPhone(), first = start(phone);
  await used(first);
  first.stop();
  const locked = { ...phone, store: memoryStore() };
  const app = start(locked);
  t.after(app.stop);
  await settled();
  assert.deepEqual([locked.zone, locked.pushes], [true, 'on']);
});

test('Answers for the last family that arrive late are dropped', async t => {
  const late = { my_conversations: deferred(), my_blocks: deferred(), support_status: deferred(), create_car_pass: deferred() };
  const app = start(newPhone(), { rpc: (name, who) => who === 'a' ? late[name]?.promise : undefined });
  t.after(app.stop);
  await app.signIn('a');
  app.moderation.useBlocked();
  const status = app.onboarding.supportStatus();
  await app.signIn('b');
  late.my_conversations.resolve(ok([{ kind: 'group', id: 'g', title: 'Chat a', unread: 1, last_body: 'About a' }]));
  late.my_blocks.resolve(ok(['blocked-by-a']));
  late.support_status.resolve(ok({ allowed: true, until: '2999-01-01T00:00:00Z' }));
  late.create_car_pass.resolve(ok('pass-a'));
  await status;
  await settled();
  assert.equal(app.messages.useConversations()[0].lastBody, 'About b');
  assert.equal(app.onboarding.supportModeUntil(), null);
  assert.equal(app.moderation.useBlocked().has('blocked-by-a'), false);
  assert.match(app.phone.pass, /^pass-b/);
  assert.ok(app.calls.some(([, name, args]) => name === 'revoke_car_pass' && args.p_token === 'pass-a'));
});

test('A slow push shut-off never leaves the next person without pushes', async t => {
  const slow = deferred();
  let waits = 0;
  const app = start(newPhone(), { unregister: () => waits++ ? undefined : slow.promise });
  t.after(app.stop);
  await app.signIn('a');
  await app.kicked();
  await app.signIn('b');
  await new Promise(resolve => setTimeout(resolve, 60));
  await settled();
  assert.equal(app.phone.pushes, 'on');            // registered without waiting for it
  slow.resolve();
  await settled();
  assert.equal(app.phone.pushes, 'on');            // and again, since finishing late turned it off
  assert.equal(app.push.pushRegistered(), true);
});
