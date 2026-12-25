/**
 * One sign-in per account, held by this device (supabase/migrations/…_one_session.sql).
 *
 * After signing in, the app claims the sign-in (session_claim) with a new secret made on this device, which signs the
 * account out everywhere else. Every database and function request then carries a proof made with that secret
 * (deviceProof.ts), so a token copied off this device works nowhere else. When the server says this device's sign-in
 * is over (another device signed in, or a request came without its proof), the app signs out here and says why.
 *
 * A computer next to the phone: signing in on the web while a phone holds the account asks first (deviceChoice):
 * link this computer with a code from the phone (it stays signed in until tonight and the phone keeps its alerts), or
 * sign in here instead (the phone is signed out). The phone makes the code on My profile → Use on a computer.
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
let choice: { sessionId: string; holder: string | null } | null = null;   // web: waiting to link or take over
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

/** The sign-in this device has now, if any. */
async function currentSession(): Promise<string | null> {
  if (!client) return null;
  const { data } = await client.auth.getSession();
  return sessionIdOf(data.session?.access_token);
}

const missing = (e: { code?: string; message: string }) => /function .* does not exist|could not find the function|PGRST202/i.test(`${e.code} ${e.message}`);
const changed = () => listeners.forEach((l) => l());

/** Keep the secret the server took for this sign-in; `now` is the server's clock. */
async function keep(sid: string, hex: string, now: unknown) {
  const at = Number(now);
  key = await storeKey(sid, hex, Number.isFinite(at) ? at - Date.now() / 1000 : 0);
  notice = null; choice = null; changed();
}

function claim(c: SupabaseClient<any>, sid: string): Promise<void> {
  claiming = oneAtATime(async () => {
    if ((await currentKey(true))?.sessionId === sid) return;   // another tab claimed (or linked) it
    const hex = await makeKey();
    const { data: answer, error } = await c.rpc('session_claim', { p_key: hex, p_platform: Platform.OS });
    if (error) {
      if (missing(error)) return;   // a server from before this change: carry on as before
      throw new Error(error.message);
    }
    await keep(sid, hex, (answer as { now?: number } | null)?.now);
  }).finally(() => { claiming = null; });
  return claiming;
}

/**
 * Make the current sign-in this device's (and the account's only one), unless it already is. Called whenever the app
 * loads who's signed in, so it runs after every sign-in and once after updating from an app without it. On the web,
 * while another device holds the account, it waits for the person to choose (deviceChoice) instead.
 */
export async function claimSession(): Promise<void> {
  if (!client) return;
  const sid = await currentSession();
  if (!sid || ended === sid) return;
  if ((await currentKey())?.sessionId === sid) return;
  if (claiming) return claiming;
  if (choice?.sessionId === sid) return;
  if (Platform.OS === 'web') {
    const { data, error } = await client.rpc('session_status');
    const status = data as { here?: string; holder?: { platform?: string } } | null;
    if (!error && status?.here === 'other') {
      choice = { sessionId: sid, holder: status.holder?.platform ?? null };
      changed();
      return;
    }
    if (error && !missing(error)) throw new Error(error.message);
  }
  return claim(client, sid);
}

/** Web: another device holds the account; this computer waits to be linked or to take over. */
export const deviceChoice = () => choice;

/** Sign in here instead: the other device is signed out. */
export async function takeOverHere(): Promise<void> {
  const sid = await currentSession();
  if (!client || !sid) return;
  await claim(client, sid);
  choice = null; changed();
}

/** Link this computer to the phone's sign-in with the code the phone shows. */
export async function linkThisDevice(code: string): Promise<void> {
  const sid = await currentSession();
  if (!client || !sid) throw new Error('Sign in first.');
  const c = client;
  await oneAtATime(async () => {
    const hex = await makeKey();
    const { data, error } = await c.rpc('session_link', { p_code: code, p_key: hex, p_platform: Platform.OS });
    if (error) throw new Error(error.message);
    const answer = data as { ok?: boolean; error?: string; now?: number } | null;
    if (!answer?.ok) throw new Error(answer?.error ?? "That code didn't work. Try a new one.");
    await keep(sid, hex, answer.now);
  });
}

export type DeviceStatus = {
  here: 'holder' | 'linked' | 'other' | 'none';
  holder?: { platform: string | null; since: string } | null;
  linked?: { platform: string | null; since: string; expiresAt: string } | null;
};

/** Where this account is signed in: this device, the one holding it, and a linked computer. */
export async function deviceStatus(): Promise<DeviceStatus> {
  if (!client) return { here: 'holder', holder: { platform: Platform.OS, since: new Date().toISOString() }, linked: null };
  const { data, error } = await client.rpc('session_status');
  if (error) throw new Error(error.message);
  return (data as DeviceStatus | null) ?? { here: 'none' };
}

/** On the phone holding the sign-in: a 6-digit code for linking a computer, good for 5 minutes. */
export async function makeLinkCode(): Promise<{ code: string; expiresAt: string }> {
  if (!client) return { code: '482913', expiresAt: new Date(Date.now() + 5 * 60_000).toISOString() };
  const { data, error } = await client.rpc('session_link_code');
  if (error) throw new Error(error.message);
  return data as { code: string; expiresAt: string };
}

/** End the computer's link (from the phone or the computer): the computer is signed out. */
export async function unlinkComputer(): Promise<void> {
  if (!client) return;
  const { error } = await client.rpc('session_unlink');
  if (error) throw new Error(error.message);
}

/**
 * How far signing out reaches. On the phone, everywhere: a linked computer goes with it. On a computer, only there, so the
 * phone beside it stays signed in and keeps its alerts: Supabase signs out every device unless it's told not to. A linked
 * computer ends its link first, so the phone stops listing it; one still being asked how to sign in changes nothing.
 */
export async function leaveScope(): Promise<'global' | 'local'> {
  if (Platform.OS !== 'web') return 'global';
  if (!client || choice) return 'local';
  const here = await deviceStatus().then((s) => s.here, () => null);
  if (here === 'linked') {
    const sid = await currentSession();
    await unlinkComputer().then(() => { ended = sid; }, () => {});   // ended by its person: nothing to explain on the sign-in card
  }
  return here === 'holder' ? 'global' : 'local';   // a computer that holds the account by itself: the phone was signed out before
}

/** Called once with the Supabase client: forgets this device's secret whenever it signs out. */
export function attachClient(c: SupabaseClient<any>) {
  client = c;
  c.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') { key = null; choice = null; clearKey().catch(() => {}); changed(); }
  });
}

/** Why this device was signed out by the server (another device signed in), until the next sign-in or dismiss. */
export const signedOutNotice = () => notice;
export const dismissSignedOutNotice = () => { notice = null; changed(); };
export function onSignedOutNotice(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}
