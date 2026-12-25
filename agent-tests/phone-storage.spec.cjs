// What a phone keeps about people (src/api/vault.ts and what uses it): the real store with the phone's encryption and
// its keychain stood in for by Node's, and the real Supabase client on top. Made-up accounts, no network, no device.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const { createClient, AuthClient } = require('@supabase/supabase-js');
const { fixture, memoryStore, deferred } = require('./support/fixture.cjs');

const from64 = s => Buffer.from(s, 'base64');
const SIGN_IN = 'sb-example-auth-token';

/** expo-crypto's AES-GCM, as the phone does it: text goes in and comes out as base64, the nonce first and the tag last. As strict
 * as Android, where fromCombined refuses the base64 its types allow (found on an emulator: everyone was signed out). */
const phoneCrypto = {
  AESEncryptionKey: class Key {
    static async import(hex) { const k = new Key(); k.hex = hex; k.key = await webcrypto.subtle.importKey('raw', Buffer.from(hex, 'hex'), 'AES-GCM', false, ['encrypt', 'decrypt']); return k; }
    static generate() { return Key.import(Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))).toString('hex')); }
    async encoded() { return this.hex; }
  },
  AESSealedData: {
    fromCombined: bytes => { if (typeof bytes === 'string') throw Error('Cannot convert a string to ByteArray'); return { all: Buffer.from(bytes) }; },
    fromParts: (nonce, rest) => ({ all: Buffer.concat([from64(nonce), from64(rest)]) }),
  },
  async aesEncryptAsync(plain, { key }, { additionalData }) {
    const iv = webcrypto.getRandomValues(new Uint8Array(12));
    const sealed = await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: from64(additionalData) }, key, from64(plain));
    return { combined: async () => Buffer.concat([iv, Buffer.from(sealed)]).toString('base64') };
  },
  async aesDecryptAsync({ all }, { key }, { additionalData }) {
    return Buffer.from(await webcrypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12), additionalData: from64(additionalData) }, key, all.subarray(12))).toString('base64');
  },
};
/** The phone: its storage and its keychain stay when the app closes. `locked`: nobody has unlocked it since it restarted. */
function phone({ files = memoryStore(), keys = new Map(), crypto = phoneCrypto } = {}) {
  const p = { files, keys, locked: false, broken: false, asked: [] };
  const check = () => { if (p.locked) throw Error('User interaction is not allowed.'); };
  p.open = () => fixture('src/api/vault.ts', {
    '@react-native-async-storage/async-storage': files, 'expo-crypto': crypto,
    'expo-secure-store': {
      AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'after-first-unlock-this-device',
      async getItemAsync(name, options) { check(); p.asked.push(options.keychainAccessible); return keys.get(name) ?? null; },
      async setItemAsync(name, value, options) { check(); if (p.broken) throw Error('Keystore failed'); p.asked.push(options.keychainAccessible); keys.set(name, value); },
    },
  }).default;
  return p;
}
const signIn = (id, more) => JSON.stringify({ access_token: 'token-' + id, refresh_token: 'refresh-' + id, user: { id, email: id + '@example.invalid' }, ...more });

test('Nothing about a person is written in the clear, and it reads the same after the app restarts', async () => {
  const p = phone(), vault = p.open();
  const kept = { [SIGN_IN]: signIn('a'), directory: JSON.stringify([{ first_name: 'José', last_name: 'Nuñez 🙂 李' }]), long: JSON.stringify('Ünique name '.repeat(60_000)), empty: '' };
  for (const [name, text] of Object.entries(kept)) await vault.setItem(name, text);
  for (const raw of p.files.values.values()) {
    const stored = raw + Buffer.from(raw.slice(8), 'base64').toString('latin1');
    assert.ok(/^sealed1:[A-Za-z0-9+/]+=*$/.test(raw));
    for (const word of ['token-a', 'refresh-a', 'example.invalid', 'first_name', 'last_name', 'nique name']) assert.ok(!stored.includes(word), word);
  }
  const again = p.open();
  for (const [name, text] of Object.entries(kept)) { assert.equal(await vault.getItem(name), text); assert.equal(await again.getItem(name), text); }
  assert.equal(p.keys.size, 1);
  assert.match([...p.keys.values()][0], /^[0-9a-f]{64}$/);
  assert.deepEqual([...new Set(p.asked)], ['after-first-unlock-this-device'], 'never backed up, and readable for a background check-in');
  await again.removeItem(SIGN_IN);
  assert.equal(await again.getItem(SIGN_IN), null);
  assert.equal(p.files.values.has(SIGN_IN), false);
});

test('What an older app wrote is still there after the update, and encrypted from its first read', async () => {
  const p = phone(), before = signIn('a');
  await p.files.setItem(SIGN_IN, before);
  const vault = p.open();
  assert.deepEqual(await Promise.all([vault.getItem(SIGN_IN), vault.getItem(SIGN_IN)]), [before, before]);
  assert.match(p.files.values.get(SIGN_IN), /^sealed1:/);
  assert.equal(await p.open().getItem(SIGN_IN), before);
});

test('Encrypting an old sign-in never puts it back over one renewed meanwhile', async () => {
  for (const order of ['read first', 'write first']) {
    const p = phone(), vault = p.open();
    await p.files.setItem(SIGN_IN, signIn('a'));
    const read = () => vault.getItem(SIGN_IN), write = () => vault.setItem(SIGN_IN, signIn('a', { refresh_token: 'renewed' }));
    await Promise.all(order === 'read first' ? [read(), write()] : [write(), read()]);
    assert.match(await p.open().getItem(SIGN_IN), /renewed/, order);
  }
});

test('A phone nobody has unlocked yet cannot tell, and loses nothing', async () => {
  const p = phone();
  await p.open().setItem(SIGN_IN, signIn('a'));
  const raw = p.files.values.get(SIGN_IN);
  p.locked = true;
  const vault = p.open();   // woken in the background
  await assert.rejects(vault.getItem(SIGN_IN), /not allowed/);
  assert.equal(p.files.values.get(SIGN_IN), raw);
  p.locked = false;
  assert.equal(await vault.getItem(SIGN_IN), signIn('a'), 'and again without restarting');
});

test('Files copied to another phone, or put in another entry, open nothing', async () => {
  const p = phone(), vault = p.open();
  await vault.setItem(SIGN_IN, signIn('a'));
  await vault.setItem('other', JSON.stringify('b'));
  const copy = phone({ files: p.files });   // the files without the keychain
  assert.equal(await copy.open().getItem(SIGN_IN), null);
  copy.keys.set('vault-key', 'ab'.repeat(32));
  assert.equal(await copy.open().getItem(SIGN_IN), null);
  p.files.values.set(SIGN_IN, p.files.values.get('other'));
  assert.equal(await p.open().getItem(SIGN_IN), null);
  // The new phone's own sign-in is kept as usual.
  const next = copy.open();
  await next.setItem(SIGN_IN, signIn('b'));
  assert.equal(await copy.open().getItem(SIGN_IN), signIn('b'));
});

test('A phone that cannot encrypt keeps the sign-in in memory, and stores it as soon as it can', async () => {
  const p = phone(), vault = p.open();
  p.broken = true;
  await vault.setItem(SIGN_IN, signIn('a'));
  assert.equal(await vault.getItem(SIGN_IN), signIn('a'));
  assert.equal(p.files.values.size, 0, 'never in the clear');
  assert.equal(await p.open().getItem(SIGN_IN), null);
  p.broken = false;   // it had only failed for a moment
  assert.equal(await vault.getItem(SIGN_IN), signIn('a'));
  assert.match(p.files.values.get(SIGN_IN), /^sealed1:/);
  assert.equal(await p.open().getItem(SIGN_IN), signIn('a'));
  // An older app's sign-in there still works.
  const old = phone();
  old.broken = true;
  await old.files.setItem(SIGN_IN, signIn('a'));
  assert.equal(await old.open().getItem(SIGN_IN), signIn('a'));
});

test('A phone that cannot open what it encrypts never replaces the sign-in an older app left', async () => {
  const p = phone({ crypto: { ...phoneCrypto, aesDecryptAsync: async () => { throw Error('AES decryption failed'); } } });
  await p.files.setItem(SIGN_IN, signIn('a'));
  for (const run of ['the update', 'the next start']) assert.equal(await p.open().getItem(SIGN_IN), signIn('a'), run);
  assert.equal(p.files.values.get(SIGN_IN), signIn('a'));
  const vault = p.open();
  await vault.setItem(SIGN_IN, signIn('b'));   // a new one is only in memory
  assert.equal(await vault.getItem(SIGN_IN), signIn('b'));
  assert.equal(p.files.values.has(SIGN_IN), false);
});

test('Entries first written at the same moment share one key', async () => {
  const p = phone(), vault = p.open();
  await Promise.all(['a', 'b', 'c', 'd'].map(n => vault.setItem(n, JSON.stringify(n))));
  const again = p.open();
  assert.deepEqual(await Promise.all(['a', 'b', 'c', 'd'].map(n => again.getItem(n))), ['"a"', '"b"', '"c"', '"d"']);
});

const client = (storage, answer) => createClient('https://example.invalid', 'test', {
  auth: { storage, storageKey: SIGN_IN, persistSession: true, autoRefreshToken: false, detectSessionInUrl: false, flowType: 'pkce' },
  global: { fetch: answer ?? (async () => { throw Error('No network here'); }) },
});
const inAnHour = () => Math.floor(Date.now() / 1000) + 3600;

test('Updating the app keeps the person signed in: the real Supabase client reads, renews and removes it', async () => {
  const p = phone();
  // Written by the app from before, with the same client.
  await p.files.setItem(SIGN_IN, signIn('a', { token_type: 'bearer', expires_in: 3600, expires_at: inAnHour() }));
  const first = client(p.open());
  const { data } = await first.auth.getSession();
  assert.equal(data.session.user.id, 'a');
  assert.match(p.files.values.get(SIGN_IN), /^sealed1:/);

  // Renewed by the server: the new one is kept, encrypted, for the next start.
  const asked = [];
  const renewing = client(p.open(), async (url, init) => {
    asked.push(JSON.parse(init.body).refresh_token);
    return Response.json({ access_token: 'token-2', refresh_token: 'refresh-2', token_type: 'bearer', expires_in: 3600, expires_at: inAnHour(), user: { id: 'a', email: 'a@example.invalid' } });
  });
  assert.equal((await renewing.auth.refreshSession()).data.session.access_token, 'token-2');
  assert.deepEqual(asked, ['refresh-a']);
  const next = client(p.open(), async () => new Response(null, { status: 204 }));
  assert.equal((await next.auth.getSession()).data.session.refresh_token, 'refresh-2');
  assert.doesNotMatch([...p.files.values.values()].join(), /refresh-2|token-2/);

  await next.auth.signOut({ scope: 'local' });
  assert.equal([...p.files.values.keys()].length, 0);
  assert.equal((await client(p.open()).auth.getSession()).data.session, null);
});

test('A sign-in that cannot be read yet is never taken for nobody', async t => {
  const p = phone();
  await p.open().setItem(SIGN_IN, signIn('a', { expires_at: inAnHour() }));
  p.locked = true;
  t.mock.method(console, 'error', () => {});   // Supabase says so in the log
  const auth = new AuthClient({ url: 'https://example.invalid/auth/v1', storage: p.open(), storageKey: SIGN_IN, persistSession: true, autoRefreshToken: false, detectSessionInUrl: false });
  await assert.rejects(auth.getSession(), /not allowed/);
  p.locked = false;
  assert.equal((await auth.getSession()).data.session.user.id, 'a');
});

// The Main Page's copy and the directory.
const DAY = 24 * 3600_000;
const rules = require('../src/api/offline.ts');
const home = store => fixture('src/homeSnapshot.ts', {
  react: {}, './api/client': { live: true, signInKey: SIGN_IN }, './api/offline': rules, './api/vault': store,
});
test("The Main Page's copy goes once it is too old to count offline", async () => {
  for (const [days, left] of [[0, true], [6.9, true], [7.1, false], [undefined, true]]) {
    const store = memoryStore();
    await store.setItem(SIGN_IN, signIn('a'));
    await store.setItem('khroyals.home.v1', JSON.stringify({ uid: 'a', kids: true, folder: ['Paper'], ...(days === undefined ? {} : { at: Date.now() - days * DAY }) }));
    assert.equal((await home(store).loadHomeSnapshot())?.kids ?? false, left, days + ' days');
    assert.equal(store.values.has('khroyals.home.v1'), left);
  }
  const store = memoryStore();
  await store.setItem(SIGN_IN, signIn('a'));
  await home(store).saveHomeSnapshot({ kids: true });
  assert.ok(Date.now() - JSON.parse(store.values.get('khroyals.home.v1')).at < 5000, 'saved with its time');
});

test("The Main Page's copy from an older app is encrypted by the look at the start", async () => {
  const p = phone(), old = JSON.stringify({ uid: 'a', kids: true, folder: ['Field trip form'] });
  await p.files.setItem(SIGN_IN, signIn('a'));
  await p.files.setItem('khroyals.home.v1', old);
  await home(p.open()).loadHomeSnapshot();   // what src/accountCleanup.ts does as the app starts
  assert.match(p.files.values.get('khroyals.home.v1'), /^sealed1:/);
  assert.equal(await p.open().getItem('khroyals.home.v1'), old);
});

function directory(store, { up = true, asked = [] } = {}) {
  const row = id => ({ id, first_name: id, last_name: 'Example', school_role: 'parent', grade: null, avatar_url: null, carline_duty: false, volunteer_lead: false, extended_care_duty: false });
  const page = up ? { data: [row('a'), row('b')], error: null } : { data: null, error: { message: 'Network request failed' } };
  const sb = () => ({
    auth: { getSession: async () => ({ data: { session: up ? JSON.parse(signIn('a')) : null }, error: up ? null : { message: 'Network request failed' } }) },
    from: () => ({ select: columns => { asked.push(columns); return { order: () => ({ range: async () => page }), eq: () => ({ single: async () => ({ ...page, data: page.data?.[0] ?? null }) }), in: async () => page }; } }),
  });
  return fixture('src/api/session.ts', {
    './mockApi': {}, '../homeSnapshot': { clearHomeSnapshot() {} }, './vault': store, './offline': rules,
    './client': { live: true, signInKey: SIGN_IN, sb, renewSignIn: async () => false, run: async q => { const { data, error } = await q; if (error) throw Error(error.message); return data; } },
    './storage': { avatarSigned: new Map(), avatarUrl: () => '', signAvatars: async () => {}, clearSignedUrls() {} },
    './mappers': { toPerson: r => ({ id: r.id, firstName: r.first_name, pending: r.school_role == null }) },
    './oneSession': { claimSession: async () => {}, deviceChoice: () => null, leaveScope: async () => 'global' },
  });
}
test('The phone asks for and keeps only what screens show about people', async () => {
  const store = memoryStore(), asked = [];
  await directory(store, { asked }).session({ refresh: 'all' });
  assert.ok(asked.length);
  for (const columns of asked) assert.doesNotMatch(columns, /\*|admin_tier|permissions|managed|class_of|school_nurse|created_at/);
  const kept = JSON.parse(store.values.get('khroyals.directory.v1'));
  assert.deepEqual(kept.rows.map(r => r.id), ['a', 'b']);
});
test('Without the server, everyone else leaves the phone after a week', async () => {
  for (const [days, pending, left, comesIn] of [[6, false, ['a', 'b'], true], [8, false, ['a'], false], [8, true, ['a'], true]]) {
    const store = memoryStore();
    await store.setItem(SIGN_IN, signIn('a'));
    await store.setItem('khroyals.directory.v1', JSON.stringify({ uid: 'a', confirmedAt: Date.now() - days * DAY, signed: [['photo', { url: 'link', until: Date.now() + DAY }]],
      rows: [{ id: 'a', first_name: 'A', school_role: pending ? null : 'parent' }, { id: 'b', first_name: 'B', school_role: 'parent' }] }));
    const api = directory(store, { up: false });
    const { signedIn, person } = await api.offlineAccount();
    assert.deepEqual([signedIn, !!person], [true, comesIn], days + ' days' + (pending ? ', waiting for approval' : ''));
    const kept = JSON.parse(store.values.get('khroyals.directory.v1'));
    assert.deepEqual([kept.rows.map(r => r.id), kept.signed.length], [left, left.length > 1 ? 1 : 0]);
    assert.deepEqual([...api.directory.keys()], left);
  }
});

// The phone's own notices.
const inbox = store => fixture('src/comms/localInbox.ts', { '../api/vault': store, 'expo-notifications': {}, './inbox': fixture('src/comms/inbox.ts', {}) });
const notice = (key, days) => ({ key, notificationId: key, title: "You're checked in", body: 'Child A', data: {}, showAt: new Date(Date.now() - days * DAY).toISOString() });
test('Notices from an older app are encrypted at the start, and old ones go', async () => {
  const p = phone();
  await p.files.setItem('khroyals.localNotifications', JSON.stringify([notice('new', 1), notice('old', 31)]));
  await inbox(p.open()).tidyLocalNotifications();
  assert.doesNotMatch(p.files.values.get('khroyals.localNotifications'), /Child/);
  assert.deepEqual(JSON.parse(await p.open().getItem('khroyals.localNotifications')).map(n => n.key), ['new']);
  // Nothing there, or nothing readable yet: nothing is written.
  const empty = phone();
  await inbox(empty.open()).tidyLocalNotifications();
  assert.equal(empty.files.values.size, 0);
  const raw = p.files.values.get('khroyals.localNotifications');
  p.locked = true;
  await inbox(p.open()).tidyLocalNotifications();
  assert.equal(p.files.values.get('khroyals.localNotifications'), raw);
});

test('Picked and shared files leave the phone, on every platform that has them', () => {
  const folders = new Set(['DocumentPicker', 'ImagePicker', 'ImageManipulator', 'Shared', 'Photos']);
  class Directory { constructor(_, name) { this.name = name; } get exists() { return folders.has(this.name); } delete() { if (this.name === 'ImagePicker') throw Error('In use'); folders.delete(this.name); } }
  const temp = OS => fixture('src/tempFiles.ts', { 'react-native': { Platform: { OS } }, 'expo-file-system': { Directory, File: class {}, Paths: { cache: 'cache' } } });
  temp('web').clearTempFiles();
  assert.equal(folders.size, 5);
  temp('ios').clearTempFiles();
  assert.deepEqual([...folders], ['ImagePicker', 'Photos'], 'one in use waits for the next start; the rest go');
});
