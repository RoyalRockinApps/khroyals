const { test } = require('node:test');
const assert = require('node:assert/strict');
const { phone } = require('./support/account.cjs');
const { deferred, fixture } = require('./support/fixture.cjs');
const { AsyncCache } = require('../src/api/cache.ts');
const { retryingFetch, askForCode } = require('../src/api/retryFetch.ts');
const { needsCodeFor, mayHave } = require('../src/comms/mfa.ts');
const { browsable } = require('../src/gate.ts');

test('A cold start checks the stored owner before showing folder contents', async () => {
  const { home, store } = phone();
  await home.saveHomeSnapshot({ folder: ['Example'] });
  const other = phone(store);
  other.change('family-b');
  assert.equal(await other.home.loadHomeSnapshot(), null);
  assert.deepEqual((await phone(store).home.loadHomeSnapshot()).folder, ['Example']);
});

test('Sequential Home updates merge and never persist temporary avatar URLs', async () => {
  const { home, store } = phone();
  await home.saveHomeSnapshot({ person: { id: 'family-a', avatar: 'temporary' } });
  await home.saveHomeSnapshot({ kids: true });
  const saved = await phone(store).home.loadHomeSnapshot();
  assert.equal(saved.kids, true);
  assert.equal(saved.person.avatar, '');
  assert.equal(saved.person.id, 'family-a');
});

test('A signed-out device cannot save a new snapshot', async () => {
  const { change, home, store } = phone();
  change(null);
  await home.saveHomeSnapshot({ admin: true });
  assert.equal(store.values.size, 0);
});

for (const method of ['signOutHere', 'signOut']) {
  test(method + ' clears in-memory and persisted Home data', async () => {
    const { api, home, store, scopes } = phone();
    await home.saveHomeSnapshot({ kids: true });
    await api[method]();
    if (method === 'signOutHere') assert.deepEqual(scopes, ['local']);
    assert.equal(await home.loadHomeSnapshot(), null);
    assert.equal(await phone(store).home.loadHomeSnapshot(), null);
  });
}

for (const next of [null, 'family-b']) {
  test('The last folder is gone, on the phone too, after an auth event switches to ' + (next || 'signed out'), async t => {
    const { change, api, home, store } = phone();
    t.after(api.onAuthChange(() => {}));
    change('family-a');
    await home.saveHomeSnapshot({ folder: ['Example'] });
    assert.equal((await home.loadHomeSnapshot()).uid, 'family-a');
    change(next);
    assert.equal(await home.loadHomeSnapshot(), null);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(store.values.has('khroyals.home.v1'), false);
  });
}

test('A folder asked for by the last family is not kept for the next one', async t => {
  const { change, api, home, store } = phone();
  t.after(api.onAuthChange(() => {}));
  change('family-a');
  const save = home.homeSaver();   // family A's folder is on its way
  change('family-b');
  save({ folder: ['Example'] });
  await home.saveHomeSnapshot({ kids: false });
  const { at, ...kept } = await home.loadHomeSnapshot();
  assert.deepEqual(kept, { uid: 'family-b', kids: false });
  assert.doesNotMatch(store.values.get('khroyals.home.v1'), /Example/);
});

test('An account leaving at any moment of a save leaves none of it behind', async t => {
  for (let steps = 0; steps < 12; steps++) {
    const { change, api, home, store } = phone();
    const off = api.onAuthChange(() => {});
    change('family-a');
    const saving = home.saveHomeSnapshot({ folder: ['Example'] });
    for (let i = 0; i < steps; i++) await null;
    change('family-b');
    await saving;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(await home.loadHomeSnapshot(), null, 'after ' + steps + ' steps');
    assert.equal(store.values.has('khroyals.home.v1'), false, 'after ' + steps + ' steps');
    off();
  }
});

test('Concurrent Home saves keep all completed updates after restart', async () => {
  const { home, store } = phone();
  await Promise.all([home.saveHomeSnapshot({ kids: true }), home.saveHomeSnapshot({ admin: false }),
    home.saveHomeSnapshot({ folder: ['Example'] })]);
  const inMemory = await home.loadHomeSnapshot();
  const onDisk = await phone(store).home.loadHomeSnapshot();
  assert.deepEqual(inMemory, onDisk);
  assert.deepEqual(Object.keys(onDisk).sort(), ['admin', 'at', 'folder', 'kids', 'uid']);
});

test('Cache refuses late reads after an account switch even when the new request finishes first', async () => {
  const cache = new AsyncCache(1000);
  const old = deferred();
  const stale = cache.get('old', () => old.promise);
  cache.clear();
  assert.equal(await cache.get('new', async () => 2), 2);
  old.resolve(1);
  await assert.rejects(stale, /account changed/);
  assert.equal(await cache.get('new', async () => 3), 2);
});

test('Cache coalesces simultaneous reads, expires at its deadline and recovers from a rejection', async () => {
  let now = 0, count = 0;
  const cache = new AsyncCache(30, () => now);
  const read = () => cache.get('one', async () => ++count);
  assert.deepEqual(await Promise.all(Array.from({ length: 20 }, read)), Array(20).fill(1));
  now = 29;
  assert.equal(await read(), 1);
  now = 30;
  await assert.rejects(cache.get('one', async () => { throw Error('Offline'); }), /Offline/);
  assert.equal(await read(), 2);
});

test('Waiting accounts may browse only the listed public sections and their subpages', () => {
  assert.equal(browsable('/calendar/2027'), true);
  for (const path of ['/calendar-private', '/admin', '/carline', '/forms', '/chat', '/alerts']) {
    assert.equal(browsable(path), false, path);
  }
});
test('An assigned capability requests verification before use and a verified session needs no second prompt', () => {
  const access = { tier: null, permissions: [], granted: ['alerts.send'], mfaRequired: true, mfaVerified: false };
  assert.ok(needsCodeFor(access, 'alerts.send'));
  assert.ok(!mayHave(access, 'other'));
  assert.ok(!mayHave(null, 'alerts.send'));
  const verified = { ...access, mfaVerified: true, permissions: ['alerts.send'] };
  assert.ok(mayHave(verified, 'alerts.send'));
  assert.ok(!needsCodeFor(verified, 'alerts.send'));
});

test('A transient read retries on schedule and stops at the first server response', async () => {
  const waits = [];
  let tries = 0;
  const fetch = retryingFetch(async () => {
    if (++tries === 1) throw Error('Network request failed');
    return new Response(null, { status: 503 });
  }, [400, 1200], async ms => { waits.push(ms); });
  assert.equal((await fetch('/rest/v1/rpc/my_forms', { method: 'POST' })).status, 503);
  assert.deepEqual(waits, [400]);
  assert.equal(tries, 2);
});
for (const method of ['POST', 'PATCH', 'DELETE']) {
  test('No automatic replay of a dropped ' + method + ' write', async () => {
    let tries = 0;
    const fetch = retryingFetch(async () => { tries++; throw Error('Disconnected'); }, [1], async () => {});
    await assert.rejects(fetch('/rest/v1/rpc/carline_confirm', { method }), /Disconnected/);
    assert.equal(tries, 1);
  });
}
test('An aborted read exits before backoff', async () => {
  const fetch = retryingFetch(async () => { throw new DOMException('cancelled', 'AbortError'); }, [1], assert.fail);
  await assert.rejects(fetch('/read'), { name: 'AbortError' });
});
test('An emailed code acknowledged after a dropped response is treated as already sent', async () => {
  let calls = 0;
  const result = await askForCode(async () => {
    if (++calls === 1) throw Error('Network request failed');
    return { error: { message: 'You can only request this after 60 seconds' } };
  }, [1], async () => {});
  assert.equal(result, null);
  assert.equal(calls, 2);
});

// Signing out on a computer next to the phone (the real src/api/oneSession.ts; `status` is the server's answer).
function leaving(OS, status) {
  const asked = [];
  const mod = fixture('src/api/oneSession.ts', {
    'react-native': { Platform: { OS } }, './deviceProof': require('../src/api/deviceProof.ts'),
    './deviceKey': { clearKey: async () => {}, loadKey: async () => null, makeKey: async () => 'aa', storeKey: async (sessionId) => ({ sessionId, offset: 0, sign: async () => '' }) },
  });
  const token = 'h.' + Buffer.from(JSON.stringify({ sub: 'u', session_id: 'computer' })).toString('base64url') + '.s';
  mod.attachClient({
    auth: { onAuthStateChange() {}, getSession: async () => ({ data: { session: { access_token: token } } }) },
    rpc: async name => { asked.push(name); return name === 'session_status' && !status ? { error: { message: 'Network request failed' } } : { data: name === 'session_status' ? status : null }; },
  });
  return { mod, asked };
}
for (const [what, OS, status, scope, asked] of [
  ['a phone ends the account everywhere, its linked computer too', 'ios', { here: 'holder' }, 'global', []],
  ['a linked computer ends its link and leaves the phone signed in', 'web', { here: 'linked' }, 'local', ['session_status', 'session_unlink']],
  ['a computer that holds the account ends everything', 'web', { here: 'holder' }, 'global', ['session_status']],
  ['a computer another device replaced leaves that one alone', 'web', { here: 'other' }, 'local', ['session_status']],
  ['a computer that cannot ask leaves the phone alone', 'web', null, 'local', ['session_status']],
]) {
  test('[R12] Signing out: ' + what, async () => {
    const page = leaving(OS, status);
    assert.equal(await page.mod.leaveScope(), scope);
    assert.deepEqual(page.asked, asked);
  });
}
test('[R12] Signing out before choosing how to use the computer changes nothing on the phone', async () => {
  const { mod, asked } = leaving('web', { here: 'other', holder: { platform: 'ios' } });
  await mod.claimSession();
  assert.ok(mod.deviceChoice(), 'asked first');
  asked.length = 0;
  assert.equal(await mod.leaveScope(), 'local');
  assert.deepEqual(asked, [], 'never ends a link another computer has');
});
