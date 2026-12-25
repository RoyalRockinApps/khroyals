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

function device({ store = memoryStore(), page, one, sign, some, links = [] } = {}) {
  let uid = 'a', now = Date.parse('2026-12-01T12:00:00Z');
  const reads = [], pages = [], signs = [], asked = [];
  const supabase = {
    auth: {
      getSession: async () => ok({ session: uid ? { user: { id: uid, email: 'synthetic@example.invalid' } } : null }),
      signOut: async () => { uid = null; return ok(null); },
    },
    rpc: async name => ok(name === 'my_access' ? { tier: 'director' } : name === 'my_children' ? links.map(id => ({ id })) : links),
    from(table) {
      if (table === 'guardians') return { select: () => ({ eq: async (col, id) => {
        assert.deepEqual([col, id], ['guardian_id', uid]);
        return ok(links.map(student_id => ({ student_id })));
      } }) };
      assert.equal(table, 'profiles');
      return { select: () => ({
        in: async (col, ids) => {
          assert.equal(col, 'id');
          asked.push(ids);
          return some ? some(ids) : ok(ids.map(id => profile(id, 'student')));
        },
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
  const media = fixture('src/api/storage.ts', { './client': client, './errors': {} }, clock);
  const api = fixture('src/api/session.ts', {
    './client': client, './storage': media, '@react-native-async-storage/async-storage': store,
    './mappers': { toPerson: (p, avatar) => ({ id: p.id, schoolRole: p.school_role, avatar }) },
    './oneSession': { claimSession: async () => {}, deviceChoice: () => null, leaveScope: async () => 'global' }, './offline': require('../src/api/offline.ts'), './mockApi': {},
    '../homeSnapshot': { clearHomeSnapshot() {} },
  }, clock);
  const family = () => {
    const imports = { './client': client, './session': api, './realtime': {}, './mappers': {}, './schemas': {} };
    const asIs = { parse: x => x };
    const more = { ...imports, './schemas': { accessSchema: asIs, childrenSchema: asIs }, './storage': media };
    return { ...fixture('src/api/carline.ts', imports), ...fixture('src/api/pickup.ts', imports), ...fixture('src/api/access.ts', more), ...fixture('src/api/children.ts', more) };
  };
  return { api, media, reads, pages, signs, asked, family, store, switchTo(id) { uid = id; }, advance(ms) { now += ms; } };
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

test('The next family gets its own profile lookup even if the last read is in flight', async () => {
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
    assert.deepEqual({ user: await second, reads }, { user: 'b', reads: ['a', 'b'] });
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

test('An avatar lookup completing after sign-out cannot refill the cleared photo cache', async () => {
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
    assert.equal(media.avatarUrl('portrait'), '');
  });

test('After sign-out a delayed board image must be looked up again for the next account', async () => {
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
    assert.deepEqual(await first, {});
    const result = await media.signedPhotoUrls('boards', ['photo']);
    assert.deepEqual({ calls, result }, { calls: 2, result: {} });
  });

for (const kind of ['avatars', 'boards']) {
  test('[R41' + (kind === 'avatars' ? 'a' : 'b') + '] Failed renewal keeps a working link and drops an expired one for ' + kind, async () => {
    let calls = 0, offline = false;
    const { media, advance } = device({ sign: paths => { calls++; return offline ? { data: null, error: { message: 'Offline' } } : signed(paths); } });
    const read = async () => {
      if (kind === 'avatars') { await media.signAvatars(['one']); return media.avatarUrl('one'); }
      return (await media.signedPhotoUrls('boards', ['one'])).one ?? '';
    };
    const life = (kind === 'avatars' ? 24 : 1) * HOUR;
    assert.equal(await read(), 'image-one');
    offline = true;
    advance(life * 0.95);
    assert.equal(await read(), 'image-one', 'still good while the renewal cannot get through');
    advance(life * 0.05 + 1);
    assert.equal(await read(), '');
    if (kind === 'avatars') assert.equal(media.avatarUrl('one'), '', 'without asking again too');
    assert.equal(calls, 3);
    offline = false;
    assert.equal(await read(), 'image-one', 'back once it is renewed');
  });
}

// A parent's children on a phone whose directory hasn't come yet: the real session, car line and pickup modules together.
const never = () => new Promise(() => {});
for (const [suffix, fn] of [['a', 'myChildren'], ['b', 'myPickupChildren']]) {
  test('[R7' + suffix + '] ' + fn + ' resolves a valid link on cold start', async () => {
    const d = device({ page: never, links: ['linked'] });
    const family = d.family();
    // Asked before anyone knows who's signed in (a Main Page drawn from the phone's copy): it waits for that too.
    assert.equal(d.api.me(), null);
    assert.deepEqual((await family[fn]()).map(c => c.id), ['linked']);
    assert.deepEqual((await family[fn]()).map(c => c.id), ['linked']);
    assert.deepEqual(d.asked, [['linked']], 'only read once');
  });
  test(fn + ' fails when a linked child cannot be read, and is right the next time', async () => {
    let offline = true;
    const d = device({ page: never, links: ['linked'], some: ids => offline ? { error: { message: 'Offline' } } : ok(ids.map(id => profile(id, 'student'))) });
    const family = d.family();
    await d.api.session();
    await assert.rejects(family[fn](), /Offline/);
    offline = false;
    assert.deepEqual((await family[fn]()).map(c => c.id), ['linked']);
  });
}
test('A screen opened straight from a notification waits to know who is signed in', async () => {
  const cold = () => device({ page: never, links: ['linked'] }).family();
  assert.deepEqual(await cold().myAccess(), { tier: 'director' });
  assert.deepEqual((await cold().myChildProfiles()).map(c => c.id), ['linked']);
  const out = device({ page: never, links: ['linked'] });
  out.switchTo(null);
  assert.deepEqual([await out.family().myAccess(), await out.family().myChildProfiles()], [null, []]);
});
test('[R7c] A partial directory does not silently omit a linked sibling', async () => {
  const rows = [profile('a'), profile('first', 'student'), ...Array.from({ length: 498 }, (_, i) => profile('other-' + i, 'student'))];
  const second = deferred();
  const d = device({ page: (_, start) => (start ? second.promise : ok(rows)), links: ['first', 'second'] });
  const family = d.family();
  await d.api.session();
  await turn(); await turn();
  assert.equal((await d.api.listUsers()).length, 500, 'only the first page is in');
  assert.deepEqual((await family.myPickupChildren()).map(c => c.id), ['first', 'second']);
  assert.deepEqual(d.asked, [['second']]);
});
test('Nobody signed in has no children, and a child read for the last account is not kept for the next', async () => {
  const prior = deferred(), started = deferred();
  const d = device({ page: never, links: ['linked'], some: () => { started.resolve(); return prior.promise; } });
  const family = d.family();
  await d.api.session();
  const mine = family.myChildren();
  await started.promise;
  await d.api.signOut();
  prior.resolve(ok([profile('linked', 'student')]));
  assert.deepEqual(await mine, []);
  assert.deepEqual(await d.api.listUsers(), []);
  assert.deepEqual([await family.myChildren(), await family.myPickupChildren()], [[], []]);
});
