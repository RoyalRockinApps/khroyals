/**
 * One sign-in per account, held by this device (supabase/migrations/…_one_session.sql).
 *
 * After signing in, the app claims the sign-in (session_claim) with a new secret made on this device, which signs the
 * account out everywhere else. Every database and function request then carries a proof made with that secret
 * (deviceProof.ts), so a token copied off this device works nowhere else. When the server says this device's sign-in
 * is over (another device signed in, or a request came without its proof), the app signs out here and says why.
 */
import { Platform } from 'react-native';
import type { SupabaseClient } from '@supabase/supabase-js';
import { clearKey, loadKey, makeKey, storeKey, type DeviceKey } from './deviceKey';
import { PROOF_HEADER, proofMessage, proofValue, sessionIdOf, signedOutReason, type SignedOutReason } from './deviceProof';

type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

let client: SupabaseClient<any> | null = null;
let key: DeviceKey | null | undefined;          // undefined: not read from storage yet
let claiming: Promise<void> | null = null;
let ended: string | null = null;                // the session id already signed out here
let notice: SignedOutReason | null = null;
const listeners = new Set<() => void>();

/** This device's secret; `fresh` reads it again (another browser tab may have claimed meanwhile). */
async function currentKey(fresh = false): Promise<DeviceKey | null> {
  if (fresh || key === undefined) key = await loadKey();
  return key;
}

/** One claim at a time across this browser's tabs (they share the sign-in); a phone has one app. */
function oneAtATime<T>(run: () => Promise<T>): Promise<T> {
  const locks = (globalThis as { navigator?: { locks?: { request: (name: string, cb: () => Promise<T>) => Promise<T> } } }).navigator?.locks;
  return locks ? locks.request('khroyals-session-claim', run) : run();
}

const urlOf = (input: RequestInfo | URL) => (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
/** Only the database and the Edge Functions check proofs; auth, storage and realtime don't get the header. */
const checked = (url: string) => /\/(rest|functions)\/v1\//.test(url);
const isClaim = (url: string) => /\/rest\/v1\/rpc\/session_claim(\?|$)/.test(url);

async function withProof(init: RequestInit | undefined, sid: string | null, fresh = false): Promise<{ init: RequestInit | undefined; proved: boolean }> {
  const k = sid ? await currentKey(fresh) : null;
  if (!k || !sid || k.sessionId !== sid) return { init, proved: false };
  const seconds = Math.floor(Date.now() / 1000 + k.offset);
  const headers = new Headers(init?.headers);
  headers.set(PROOF_HEADER, proofValue(seconds, await k.sign(proofMessage(sid, seconds))));
  return { init: { ...init, headers }, proved: true };
}

function endHere(sid: string, reason: SignedOutReason) {
  if (ended === sid) return;
  ended = sid; notice = reason;
  listeners.forEach((l) => l());
  // Not inside the request: signing out takes Supabase's auth lock.
  setTimeout(() => { client?.auth.signOut({ scope: 'local' }).catch(() => {}); }, 0);
}

/** Adds this device's proof to database and function requests, and signs out here when the server ends the sign-in. */
export function withDeviceProof(base: Fetch): Fetch {
  return async (input, init) => {
    const url = urlOf(input);
    if (!checked(url)) return base(input, init);
    if (claiming && !isClaim(url)) await claiming.catch(() => {});
    const bearer = new Headers(init?.headers).get('authorization')?.replace(/^Bearer\s+/i, '');
    const sid = sessionIdOf(bearer);
    const first = await withProof(init, sid);
    let res = await base(input, first.init);
    if (res.status !== 401 || !sid) return res;
    let reason = signedOutReason(401, await res.clone().text().catch(() => ''));
    // Sent just before this device's claim was kept (here or in another tab): send it again with the proof.
    if (reason === 'device_proof' && !first.proved) {
      if (claiming) await claiming.catch(() => {});
      const again = await withProof(init, sid, true);
      if (again.proved) {
        res = await base(input, again.init);
        reason = res.status === 401 ? signedOutReason(401, await res.clone().text().catch(() => '')) : null;
      }
    }
    if (reason) endHere(sid, reason);
    return res;
  };
}

/**
 * Make the current sign-in this device's (and the account's only one), unless it already is. Called whenever the app
 * loads who's signed in, so it runs after every sign-in and once after updating from an app without it.
 */
export async function claimSession(): Promise<void> {
  if (!client) return;
  const { data } = await client.auth.getSession();
  const sid = sessionIdOf(data.session?.access_token);
  if (!sid || ended === sid) return;
  if ((await currentKey())?.sessionId === sid) return;
  if (claiming) return claiming;
  const c = client;
  claiming = oneAtATime(async () => {
    if ((await currentKey(true))?.sessionId === sid) return;   // another tab claimed it
    const hex = await makeKey();
    const { data: answer, error } = await c.rpc('session_claim', { p_key: hex, p_platform: Platform.OS });
    if (error) {
      // A server from before this change has no session_claim: carry on as before.
      if (/session_claim|function .* does not exist|PGRST202/i.test(`${error.code} ${error.message}`)) return;
      throw new Error(error.message);
    }
    const now = Number((answer as { now?: number } | null)?.now);
    key = await storeKey(sid, hex, Number.isFinite(now) ? now - Date.now() / 1000 : 0);
    notice = null; listeners.forEach((l) => l());
  }).finally(() => { claiming = null; });
  return claiming;
}

/** Called once with the Supabase client: forgets this device's secret whenever it signs out. */
export function attachClient(c: SupabaseClient<any>) {
  client = c;
  c.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') { key = null; clearKey().catch(() => {}); }
  });
}

/** Why this device was signed out by the server (another device signed in), until the next sign-in or dismiss. */
export const signedOutNotice = () => notice;
export const dismissSignedOutNotice = () => { notice = null; listeners.forEach((l) => l()); };
export function onSignedOutNotice(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}
