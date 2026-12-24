// Local integration tests for data that can outlive the family that requested it.
// Pause real module calls at fake I/O boundaries. No provider, network or device.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, deferred, memoryStore } = require('./support/fixture.cjs');

const nextTurn = () => new Promise(resolve => setImmediate(resolve));
const ok = data => ({ data, error: null });
const localClient = rpc => fixture('src/api/client.ts', { './supabase': { supabase: { rpc } } });
const row = (id, unread = 1) => ({ id, kind: 'group', title: 'Test group', unread, last_body: 'Example ' + id });

// Observe the same subscription a mounted Messages screen uses, including
// intermediate updates that checking only the eventual list would miss.
async function messages(t) {
  let account = 'a';
  const responses = { a: [ok([row('initial')])], b: [] };
  const calls = [], history = [];
  const client = localClient(async name => {
    calls.push([name, account]);
    const result = responses[account].shift();
    if (!result) return { error: { message: 'Unexpected read' } };
    return result;
  });
  const chats = fixture('src/api/chats.ts', {
    './session': { get current() { return { id: account }; } }, './client': client,
    './mockApi': {}, '../comms/mute': {}, '../boards/sample': {}, '../sports/sample': {}, './teachers': {},
  });
  const api = fixture('src/comms/messages.ts', {
    '../api/connect': chats, './conversations': {},
    react: {
      useEffect(effect) { t.after(effect()); },
      useState(initial) { return [initial, value => history.push(value)]; },
    },
  });
  await api.loadMessages();
  assert.equal(api.useConversations()[0].id, 'initial');
  history.length = 0;
  return { api, calls, responses, history, switchToB() { account = 'b'; api.clearMessages(); } };
}

test('Messages maps counts and previews, and only marks the requested conversation kind read', async t => {
  const { api, responses, history } = await messages(t);
  responses.a.push(ok([row('shared', '4'), { ...row('shared', 2), kind: 'teacher' }]));
  await api.loadMessages();
  assert.equal(history.at(-1)[0].lastBody, 'Example shared');
  assert.deepEqual(history.at(-1).map(c => c.unread), [4, 2]);
  api.markReadNow([{ kind: 'teacher', id: 'shared' }]);
  assert.deepEqual(history.at(-1).map(c => c.unread), [4, 0]);
});

test('A failed refresh in the same account preserves its existing messages', async t => {
  const { api, responses, history } = await messages(t);
  responses.a.push({ error: { message: 'Offline' } });
  await api.loadMessages();
  api.markReadNow([{ kind: 'group', id: 'initial' }]);
  assert.equal(history.at(-1)[0].id, 'initial');
});

test('A normal account change clears the list before showing the new family', async t => {
  const { switchToB, responses, history } = await messages(t);
  responses.b.push(ok([row('new')]));
  switchToB();
  assert.equal(history[0], null);
  await nextTurn();
  assert.deepEqual(history.at(-1).map(c => c.id), ['new']);
});

for (const offline of [false, true]) {
  test('No previous conversation preview after switching while a read is pending' + (offline ? ' and offline' : ''),
    async t => {
      const { api, calls, responses, history, switchToB } = await messages(t);
      const previous = deferred();
      responses.a.push(previous.promise);
      const loading = api.loadMessages();
      responses.b.push(offline ? { error: { message: 'Offline' } } : ok([row('new')]));
      switchToB();
      assert.equal(history[0], null);
      previous.resolve(ok([row('old')]));
      await loading;
      await nextTurn();
      assert.deepEqual(calls, ['a', 'a', 'b'].map(id => ['my_conversations', id]));
      if (!offline) assert.deepEqual(history.at(-1).map(c => c.id), ['new']);

      // Check every render, including an old preview that a successful reload might hide.
      assert.deepEqual(history.flatMap(list => list ?? []).filter(c => c.id !== 'new').map(c => c.lastBody), []);
    });
}

// The native module is represented by a single device-local slot. These labels
// model ownership only. Nothing is signed or sent outside the process.
function carScreen(issue = () => ok('first'), revoked = () => ok(null)) {
  let installed = null;
  const calls = [];
  const client = localClient(async (name, args) => {
    calls.push([name, args]);
    if (name === 'create_car_pass') return issue();
    if (name === 'revoke_car_pass') return revoked();
    throw Error('Unexpected car operation');
  });
  const connect = fixture('src/api/carline.ts', {
    './client': client, './realtime': {}, './schemas': {}, './session': {}, './mappers': {},
  });
  const api = fixture('src/carline/carPass.ts', {
    '@react-native-async-storage/async-storage': memoryStore(),
    '../../modules/car-line': { CarLine: {
      token: () => installed, setPass: (_url, _key, value) => { installed = value; },
      clearPass: () => { installed = null; },
    } },
    '../api/connect': connect,
    '../api/supabase': { supabaseUrl: 'https://example.invalid', supabaseKey: 'fixture' },
  });
  return { api, installed: () => installed, calls };
}
const parent = { id: 'a', schoolRole: 'parent' };

for (const [label, person] of [['signed out', null], ['pending', { ...parent, pending: true }],
  ['student', { id: 'student', schoolRole: 'student' }]]) {
  test('Car screen does not request a pass for ' + label, async () => {
    const { api, calls, installed } = carScreen();
    await api.syncCarPass(person);
    assert.deepEqual(calls, []);
    assert.equal(installed(), null);
  });
}

test('Repeated sync reuses the installed pass and sign-out revokes it once', async () => {
  const { api, calls, installed } = carScreen();
  await api.syncCarPass(parent);
  await api.syncCarPass(parent);
  assert.equal(installed(), 'first');
  await api.forgetCarPass();
  await api.forgetCarPass();
  assert.equal(installed(), null);
  assert.deepEqual(calls, [['create_car_pass', {}], ['revoke_car_pass', { p_token: 'first' }]]);
});

test('Sign-out removes the local pass even if the remote cleanup reports an error', async () => {
  const { api, installed } = carScreen(undefined, () => ({ error: { message: 'Offline' } }));
  await api.syncCarPass(parent);
  assert.equal(installed(), 'first');
  await api.forgetCarPass();
  assert.equal(installed(), null);
});

test('A failed pass request leaves the car display empty', async () => {
  const { api, installed, calls } = carScreen(() => ({ error: { message: 'Unavailable' } }));
  await api.syncCarPass(parent);
  assert.equal(calls.length, 1);
  assert.equal(installed(), null);
});

for (const replacement of [false, true]) {
  test('A delayed car pass cannot ' + (replacement ? 'replace the next family’s pass' : 'return after sign-out') + ' and is given back',
    async () => {
      const pending = deferred();
      const replies = [pending.promise, ok('second')];
      const { api, installed, calls } = carScreen(() => replies.shift());
      const old = api.syncCarPass(parent);
      assert.equal(calls[0][0], 'create_car_pass');
      await api.forgetCarPass();
      assert.equal(installed(), null);
      if (replacement) {
        await api.syncCarPass({ ...parent, id: 'b' });
        assert.equal(installed(), 'second');
      }
      pending.resolve(ok('first'));
      await old;
      assert.equal(installed(), replacement ? 'second' : null);
      assert.deepEqual(calls.at(-1), ['revoke_car_pass', { p_token: 'first' }]);
    });
}

test('Another account gets its own pass, never the one left on the phone', async () => {
  const replies = [ok('first'), ok('second')];
  const { api, installed, calls } = carScreen(() => replies.shift());
  await api.syncCarPass(parent);
  await api.syncCarPass({ ...parent, id: 'b' });
  assert.equal(installed(), 'second');
  assert.deepEqual(calls.map(c => c[0]), ['create_car_pass', 'revoke_car_pass', 'create_car_pass']);
});

test('A student signing in takes a parent’s pass off the phone without getting one', async () => {
  const { api, installed, calls } = carScreen();
  await api.syncCarPass(parent);
  await api.syncCarPass({ id: 'student', schoolRole: 'student' });
  assert.equal(installed(), null);
  assert.deepEqual(calls.map(c => c[0]), ['create_car_pass', 'revoke_car_pass']);
});

// Drive a mounted notification bell through the app's real unread count RPC
// adapter. There is no React renderer, realtime server or native device here.
async function bell(t) {
  let authChanged, signedIn = true, count, reads = 0;
  const answers = [ok('7')];
  const client = localClient(async name => {
    assert.equal(name, 'my_unread_count');
    reads++;
    return answers.shift();
  });
  const notifications = fixture('src/api/notifications.ts', {
    './client': client, './mappers': {}, './session': {}, './realtime': { subscribeChanges: () => () => {} },
  });
  const api = fixture('src/comms/unread.ts', {
    'react-native': { Platform: { OS: 'web' }, AppState: { addEventListener: () => ({ remove() {} }) } },
    'expo-notifications': {}, './messages': { loadMessages() {}, refreshMessages() {} },
    '../api/connect': { ...notifications, live: true, storedAccount: async () => signedIn ? 'a' : null,
      onAuthChange(cb) { authChanged = cb; return () => { authChanged = null; }; } },
    react: { useEffect(effect) { t.after(effect()); }, useState(initial) { return [initial, n => { count = n; }]; } },
  });
  api.useUnreadCount();
  await nextTurn();
  assert.equal(count, 7);
  return { api, answers, count: () => count, reads: () => reads,
    change(active) { signedIn = active; authChanged(); } };
}

test('The notification count clears on sign-out without another count lookup', async t => {
  const b = await bell(t);
  b.change(false);
  await nextTurn();
  assert.equal(b.count(), 0);
  assert.equal(b.reads(), 1);
});

test('A slow unread count cannot undo clearing the bell', async t => {
  const b = await bell(t);
  const response = deferred();
  b.answers.push(response.promise);
  b.api.refreshUnread();
  await nextTurn();
  assert.equal(b.reads(), 2);
  b.api.clearUnread();
  response.resolve(ok(9));
  await nextTurn();
  assert.equal(b.count(), 0);
});

test('The new signed-in account gets its own unread count when online', async t => {
  const b = await bell(t);
  b.answers.push(ok(2));
  b.change(true);
  await nextTurn();
  assert.equal(b.count(), 2);
});

test('An offline account switch does not keep the previous notification count', async t => {
  const b = await bell(t);
  b.answers.push({ error: { message: 'Offline' } });
  b.api.clearUnread();   // the account left (src/accountCleanup.ts; shared-phone.spec.cjs runs them together)
  b.change(true);
  await nextTurn();
  assert.equal(b.reads(), 2);
  assert.equal(b.count(), 0);
  b.answers.push(ok(2));
  b.api.refreshUnread();
  await nextTurn();
  assert.equal(b.count(), 2);
});

test('The sign-in renewing itself without a connection keeps this person’s count', async t => {
  const b = await bell(t);
  b.answers.push({ error: { message: 'Offline' } });
  b.change(true);
  await nextTurn();
  assert.equal(b.count(), 7);
});
