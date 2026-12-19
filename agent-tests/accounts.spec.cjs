const { test } = require('node:test');
const assert = require('node:assert/strict');
const { phone } = require('./support/account.cjs');
const { deferred } = require('./support/fixture.cjs');
const { regression } = require('./support/check.cjs');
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

for (const [suffix, next] of [['a', null], ['b', 'family-b']]) {
  regression('R3' + suffix, 'Discard the last folder after an auth event switches to ' + (next || 'signed out'),
    null, ['Example'], async t => {
      const { change, api, home } = phone();
      t.after(api.onAuthChange(() => {}));
      change('family-a');
      await home.saveHomeSnapshot({ folder: ['Example'] });
      assert.equal((await home.loadHomeSnapshot()).uid, 'family-a');
      change(next);
      return (await home.loadHomeSnapshot())?.folder ?? null;
    });
}

regression('R17', 'Concurrent Home saves keep all completed updates after restart',
  ['admin', 'folder', 'kids', 'uid'], ['folder', 'uid'], async () => {
    const { home, store } = phone();
    await Promise.all([home.saveHomeSnapshot({ kids: true }), home.saveHomeSnapshot({ admin: false }),
      home.saveHomeSnapshot({ folder: ['Example'] })]);
    const inMemory = await home.loadHomeSnapshot();
    const onDisk = await phone(store).home.loadHomeSnapshot();
    assert.deepEqual(inMemory, onDisk);
    return Object.keys(onDisk).sort();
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
