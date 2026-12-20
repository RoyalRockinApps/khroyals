// Client + session + private media cache, with an in-memory profile service.
// All paths and results are inert labels. No actual links or user records.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, deferred, memoryStore } = require('./support/fixture.cjs');
const { regression } = require('./support/check.cjs');

const ok = data => ({ data, error: null });
const turn = () => new Promise(resolve => setImmediate(resolve));
const HOUR = 3600000;
const profile = (id, role = 'parent') => ({ id, school_role: role, avatar_url: null });
const signed = paths => ok(paths.map(path => ({ path, signedUrl: 'image-' + path })));

function device({ store = memoryStore(), page, one, sign } = {}) {
  let uid = 'a', now = Date.parse('2026-12-01T12:00:00Z');
  const reads = [], pages = [], signs = [];
  const supabase = {
    auth: {
      getSession: async () => ok({ session: uid ? { user: { id: uid, email: 'synthetic@example.invalid' } } : null }),
      signOut: async () => { uid = null; return ok(null); },
    },
    from(table) {
      assert.equal(table, 'profiles');
      return { select: () => ({
        order: () => ({ range: async (start, end) => {
          pages.push([uid, start, end]);
          return page ? page(uid, start, end) : ok([profile(uid)]);
        } }),
        eq: (col, id) => ({ single: async () => {
          assert.equal(col, 'id');
          reads.push(id);
          return one ? one(id) : ok(profile(id));
        } }),
      }) };
    },
    storage: { from: bucket => ({ createSignedUrls: async (paths, duration) => {
      signs.push({ bucket, paths, duration });
      return sign ? sign(paths, bucket) : signed(paths);
    } }) },
  };
  const client = fixture('src/api/client.ts', { './supabase': { supabase } });
  const clock = { Date: class extends Date { static now() { return now; } } };
  const media = fixture('src/api/storage.ts', { './client': client }, clock);
  const api = fixture('src/api/session.ts', {
    './client': client, './storage': media, '@react-native-async-storage/async-storage': store,
    './mappers': { toPerson: (p, avatar) => ({ id: p.id, schoolRole: p.school_role, avatar }) },
    './oneSession': { claimSession: async () => {} }, './mockApi': {},
    '../homeSnapshot': { clearHomeSnapshot() {} },
  }, clock);
  return { api, media, reads, pages, signs, store, switchTo(id) { uid = id; }, advance(ms) { now += ms; } };
}

test('Concurrent screens share a profile read within one account', async () => {
  const { api, reads } = device();
  const users = await Promise.all(Array.from({ length: 8 }, () => api.session({ refresh: true })));
  assert.deepEqual(reads, ['a']);
  assert.ok(users.every(u => u.id === 'a'));
});

test('Full refresh pages through a directory, then removes profiles no longer returned', async () => {
  const rows = [profile('a'), ...Array.from({ length: 500 }, (_, i) => profile('student-' + i, 'student'))];
  const { api, pages } = device({ page: (_, start, end) => ok(rows.slice(start, end + 1)) });
  await api.session({ refresh: 'all' });
  assert.equal((await api.listUsers()).length, 501);
  assert.deepEqual(pages, [['a', 0, 499], ['a', 500, 999]]);
  rows.splice(1);
  await api.session({ refresh: 'all' });
  assert.deepEqual((await api.listUsers()).map(p => p.id), ['a']);
});

test('A full refresh saves the directory without the auth email and explicit sign-out removes it', async () => {
  const { api, store } = device();
  assert.equal((await api.session({ refresh: 'all' })).email, 'synthetic@example.invalid');
  assert.equal(store.values.size, 1);
  assert.doesNotMatch([...store.values.values()][0], /synthetic@example/);
  await api.signOut();
  assert.equal(api.me(), null);
  assert.deepEqual(await api.listUsers(), []);
  assert.equal(store.values.size, 0);
});

test('Another account cannot restore the saved directory while its own read is offline', async () => {
  const { api, store } = device({ page: () => ok([profile('a'), profile('private')]) });
  await api.session({ refresh: 'all' });
  const other = device({ store, one: () => ({ error: { message: 'Offline' } }) });
  other.switchTo('b');
  await assert.rejects(other.api.session(), /Offline/);
  assert.deepEqual(await other.api.listUsers(), []);
});

test('An old directory page cannot replace the next account’s people', async () => {
  const stale = deferred(), started = deferred();
  const { api, switchTo } = device({ page: id => {
    if (id === 'a') { started.resolve(); return stale.promise; }
    return ok([profile('b')]);
  } });
  const first = api.session({ refresh: 'all' });
  await started.promise;
  switchTo('b');
  await api.session({ refresh: 'all' });
  stale.resolve(ok([profile('a')]));
  assert.equal(await first, null);
  assert.deepEqual((await api.listUsers()).map(p => p.id), ['b']);
});

regression('R39', 'The next family gets its own profile lookup even if the last read is in flight',
  { user: 'b', reads: ['a', 'b'] }, { user: 'missing', reads: ['a'] }, async () => {
    const prior = deferred(), started = deferred();
    const { api, reads, switchTo } = device({ one: id => {
      if (id === 'a') { started.resolve(); return prior.promise; }
      return ok(profile(id));
    } });
    const first = api.session();
    await started.promise;
    switchTo('b');
    const second = api.session().then(p => p?.id, e => {
      assert.equal(e.message, 'Your school profile could not be loaded.');
      return 'missing';
    });
    await turn();
    prior.resolve(ok(profile('a')));
    assert.equal(await first, null);
    return { user: await second, reads };
  });

test('Photo batches deduplicate paths and keep separate bucket entries', async () => {
  const { media, signs } = device();
  const paths = ['one', 'two', 'one'];
  await media.signedPhotoUrls('boards', paths);
  await media.signedPhotoUrls('boards', ['one']);
  await media.signedPhotoUrls('volunteer', ['one']);
  assert.deepEqual(signs, [
    { bucket: 'boards', paths: ['one', 'two'], duration: 3600 },
    { bucket: 'volunteer', paths: ['one'], duration: 3600 },
  ]);
});

test('Sign-out invalidates completed avatar and board photo reads', async () => {
  const { api, media, signs } = device();
  await api.session({ refresh: 'all' });
  await media.signAvatars(['one', null, 'one']);
  await media.signedPhotoUrls('boards', ['two']);
  assert.equal(media.avatarUrl('one'), 'image-one');
  await api.signOut();
  assert.equal(media.avatarUrl('one'), '');
  await media.signedPhotoUrls('boards', ['two']);
  assert.deepEqual(signs.map(x => x.bucket), ['avatars', 'boards', 'boards']);
});

regression('R40a', 'An avatar lookup completing after sign-out cannot refill the cleared photo cache',
  '', 'image-portrait', async () => {
    const reply = deferred(), started = deferred();
    const { api, media } = device({
      page: () => ok([{ ...profile('a'), avatar_url: 'portrait' }]),
      sign: () => { started.resolve(); return reply.promise; },
    });
    const read = api.session({ refresh: 'all' });
    await started.promise;
    await api.signOut();
    reply.resolve(signed(['portrait']));
    assert.equal(await read, null);
    assert.equal(api.getUser('a'), undefined);
    return media.avatarUrl('portrait');
  });

regression('R40b', 'After sign-out a delayed board image must be looked up again for the next account',
  { calls: 2, result: {} }, { calls: 1, result: { photo: 'image-photo' } }, async () => {
    const reply = deferred();
    let calls = 0;
    const { api, media, switchTo } = device({ sign: () => ++calls === 1 ? reply.promise : ok([]) });
    await api.session({ refresh: 'all' });
    const first = media.signedPhotoUrls('boards', ['photo']);
    assert.equal(calls, 1);
    await api.signOut();
    switchTo('b');
    await api.session({ refresh: 'all' });
    reply.resolve(signed(['photo']));
    await first;
    const result = await media.signedPhotoUrls('boards', ['photo']);
    return { calls, result };
  });

for (const kind of ['avatars', 'boards']) {
  regression(kind === 'avatars' ? 'R41a' : 'R41b',
    'Failed renewal must drop expired links for ' + kind,
    '', 'image-one', async () => {
      let calls = 0;
      const { media, advance } = device({
        sign: paths => ++calls === 1 ? signed(paths) : { data: null, error: { message: 'Offline' } },
      });
      const read = async () => {
        if (kind === 'avatars') { await media.signAvatars(['one']); return media.avatarUrl('one'); }
        return (await media.signedPhotoUrls('boards', ['one'])).one ?? '';
      };
      assert.equal(await read(), 'image-one');
      advance((kind === 'avatars' ? 24 : 1) * HOUR + 1);
      const after = await read();
      assert.equal(calls, 2);
      return after;
    });
}
