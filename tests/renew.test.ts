/**
 * src/api/renew.ts with the real Supabase client: a sign-in that ran out without a connection. Nothing goes out as a
 * signed-out visitor (whose answers are empty lists), and it's renewed as soon as the server answers.
 */
import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { isNetworkError } from '../src/api/errors';
import { signedInAs, signInKeyFor } from '../src/api/offline';
import { RENEW_AGAIN, signInRenewer } from '../src/api/renew';

const URL_ = 'https://school.supabase.co', KEY = 'sb_publishable_test', PLACE = signInKeyFor(URL_);
const NOW = Date.parse('2026-12-23T18:00:00Z');
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = (sid: string) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'pat', session_id: sid, exp: NOW / 1000 + 600 })}.c2ln`;

beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW }));
afterEach(() => mock.timers.reset());

/** The answer, with the clock moving on while the client waits (its tries at renewing take half a minute). */
async function settle<T>(p: PromiseLike<T>): Promise<T> {
  let done = false;
  const q = Promise.resolve(p).finally(() => { done = true; });
  q.catch(() => {});
  for (let i = 0; !done && i < 2_000; i++) { await new Promise((r) => setImmediate(r)); mock.timers.tick(100); }
  assert.ok(done, 'still waiting');
  return q;
}

type Net = { up: boolean; token?: () => Response };
/** A phone that kept a sign-in (`ranOut` ms ago), or none. `asked`: who each table read went out as. */
function phone(net: Net, ranOut: number | null = 60_000) {
  const store = new Map<string, string>();
  const user = { id: 'pat', aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '' };
  if (ranOut !== null) store.set(PLACE, JSON.stringify({ access_token: token('s1'), refresh_token: 'r1', token_type: 'bearer', expires_in: 600, expires_at: (NOW - ranOut) / 1000, user }));
  const asked: string[] = [];
  let renewals = 0;
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const web = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes('/token')) renewals++;
    if (!net.up) throw new TypeError('Network request failed');
    if (url.includes('/auth/v1/settings')) return json({});
    if (url.includes('/token')) return net.token?.() ?? json({ access_token: token('s1'), refresh_token: 'r2', token_type: 'bearer', expires_in: 600, expires_at: Date.now() / 1000 + 600, user });
    const who = new Headers(init?.headers).get('authorization') === `Bearer ${token('s1')}` ? 'pat' : 'visitor';
    asked.push(who);
    return json(who === 'pat' ? [{ id: 'child' }] : []);
  };
  const storage = { getItem: async (k: string) => store.get(k) ?? null, setItem: async (k: string, v: string) => { store.set(k, v); }, removeItem: async (k: string) => { store.delete(k); } };
  const { renew, asMe } = signInRenewer({
    auth: () => client.auth, holds: async () => !!signedInAs(store.get(PLACE) ?? null),
    reachable: async () => (await web(`${URL_}/auth/v1/settings`).catch(() => null))?.ok ?? false,
  });
  const client = createClient(URL_, KEY, { auth: { storage, storageKey: PLACE, persistSession: true, autoRefreshToken: false, detectSessionInUrl: false }, global: { fetch: asMe(web) } });
  return { store, asked, renew, read: () => client.from('guardians').select('*'), renewals: () => renewals };
}

test('back from a dead spot, the first thing asked is asked as the person, not as a visitor', async () => {
  const net: Net = { up: false }, p = phone(net);
  const off = await settle(p.read());
  assert.ok(off.error && isNetworkError(off.error), 'no connection reads as no connection');
  net.up = true;
  const back = await settle(p.read());
  assert.deepEqual([back.error, back.data], [null, [{ id: 'child' }]]);
  assert.deepEqual(p.asked, ['pat']);
});

test('without a connection, each try fails like any other and never comes back empty', async () => {
  const p = phone({ up: false });
  for (let i = 0; i < 3; i++) {
    const { data, error } = await settle(p.read());
    assert.equal(data, null);
    assert.ok(error && isNetworkError(error));
  }
  assert.deepEqual(p.asked, []);
});

test('a server that answers but cannot renew is not asked again and again', async () => {
  const net: Net = { up: false }, p = phone(net);
  await settle(p.read());
  Object.assign(net, { up: true, token: () => new Response('{}', { status: 503 }) });
  assert.ok((await settle(p.read())).error);
  assert.deepEqual(p.asked, [], 'and nothing goes out as a visitor meanwhile');
  mock.timers.tick(RENEW_AGAIN);
  assert.equal(await settle(p.renew()), null);
  const tries = p.renewals();
  assert.equal(await settle(p.renew()), null);
  assert.equal(p.renewals(), tries, 'not before RENEW_AGAIN');
  net.token = undefined;
  mock.timers.tick(RENEW_AGAIN);
  assert.equal(await settle(p.renew()), token('s1'));
});

test('a sign-in the server ended is over: it leaves the phone, and what is asked after that is a visitor\'s', async () => {
  const net: Net = { up: false }, p = phone(net);
  await settle(p.read());
  Object.assign(net, { up: true, token: () => new Response(JSON.stringify({ code: 'refresh_token_not_found', message: 'Invalid Refresh Token' }), { status: 400, headers: { 'content-type': 'application/json' } }) });
  await settle(p.read());
  assert.equal(p.store.has(PLACE), false);
  assert.deepEqual((await settle(p.read())).data, []);
  assert.ok(!p.asked.includes('pat'));
  assert.equal(await settle(p.renew()), null);
});

test('a visitor, or a sign-in that still counts, is asked as before', async () => {
  const visitor = phone({ up: true }, null);
  assert.deepEqual((await settle(visitor.read())).data, []);
  const fresh = phone({ up: true }, -500_000);
  assert.deepEqual((await settle(fresh.read())).data, [{ id: 'child' }]);
  assert.deepEqual([visitor.asked, fresh.asked, visitor.renewals(), fresh.renewals()], [['visitor'], ['pat'], 0, 0]);
});

test('the app\'s client goes through it, before the device\'s proof is added', () => {
  assert.match(readFileSync(join(__dirname, '../src/api/supabase.ts'), 'utf8'), /fetch: asMe\(withDeviceProof\(retryingFetch\(/);
});
