/** session: internal API implementation. Screens import the connect facade. */
import * as mock from './mockApi';
import type { Person } from './types';
import { clearHomeSnapshot } from '../homeSnapshot';
import { live, run, sb } from './client';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { avatarSigned, avatarUrl, signAvatars } from './storage';
import { toPerson } from './mappers';
import { clearSignedUrls } from './storage';
import { claimSession } from './oneSession';

export const directory = new Map<string, Person>();

export let current: Person | null = null;
let accountId: string | null = null;

const leavers = new Set<(uid: string) => void>();
/**
 * Told at once when an account leaves this phone while the app runs: signed out here or by the server, the sign-in
 * ran out, or another account signed in. src/accountCleanup.ts forgets everything of theirs.
 */
export function onAccountLeft(cb: (uid: string) => void) { leavers.add(cb); return () => { leavers.delete(cb); }; }

/** The one place the signed-in account changes. */
function become(uid: string | null) {
  if (uid === accountId) return;
  const left = accountId;
  accountId = uid;
  clearSession();
  if (!left) return;
  clearHomeSnapshot(); forgetDirectory();
  leavers.forEach((cb) => { try { cb(left); } catch { /* the rest still goes */ } });
}

/**
 * The directory of everyone's profile (names, roles, grades, photo paths: what every screen shows for a person) is kept
 * on this phone, per account, with the photos' signed links, so the app starts with it and nothing waits for it. The
 * server's copy loads in the background a page at a time, each page shown as it arrives, when the app starts and again
 * every 15 minutes. Forgotten on sign-out. Your own profile is read on its own (one small request).
 */
const DIRECTORY_KEY = 'khroyals.directory.v1';
const DIRECTORY_MAX_AGE = 15 * 60_000;
const ME_MAX_AGE = 60_000;
const PAGE = 500;
let directoryAt = 0;     // when the server's directory last finished loading (0: not this run)
let meAt = 0;
let restored: Promise<void> | null = null;
let directoryLoad: Promise<void> | null = null;
let generation = 0;
const watchers = new Set<() => void>();
const changed = () => watchers.forEach((w) => { try { w(); } catch { /* a screen's own problem */ } });

/** Told when the signed-in person or the directory changes (a page of it arrives, your profile is read again). */
export function onPeopleChange(cb: () => void) { watchers.add(cb); return () => { watchers.delete(cb); }; }

type Row = Parameters<typeof toPerson>[0] & { avatar_url?: string | null };
type Stored = { uid: string; rows: Row[]; signed: [string, { url: string; until: number }][] };

function clearSession() {
  generation++; directory.clear(); clearSignedUrls(); current = null; directoryAt = 0; meAt = 0;
  directoryLoad = null; meLoad = null; restored = null; rowsById = new Map();
}

const personOf = (r: Row) => toPerson(r, avatarUrl(r.avatar_url));
let rowsById = new Map<string, Row>();

/** This account's directory as kept on the phone (no network), once per run. */
function restoreDirectory(uid: string): Promise<void> {
  restored ??= (async () => {
    const gen = generation;
    const raw = await AsyncStorage.getItem(DIRECTORY_KEY).catch(() => null);
    if (!raw || gen !== generation || accountId !== uid) return;
    try {
      const kept = JSON.parse(raw) as Stored;
      if (kept.uid !== uid) return;
      const now = Date.now();
      for (const [path, s] of kept.signed) if (s.until > now && !avatarSigned.has(path)) avatarSigned.set(path, s);
      rowsById = new Map(kept.rows.map((r) => [r.id, r]));
      for (const r of kept.rows) if (!directory.has(r.id)) directory.set(r.id, personOf(r));
    } catch { /* an old or broken copy: the server's comes in the background */ }
  })();
  return restored;
}

function keepDirectory(uid: string) {
  const rows = [...rowsById.values()];
  const signed = rows.map((r) => r.avatar_url).filter((p): p is string => !!p && avatarSigned.has(p)).map((p) => [p, avatarSigned.get(p)!] as [string, { url: string; until: number }]);
  AsyncStorage.setItem(DIRECTORY_KEY, JSON.stringify({ uid, rows, signed } satisfies Stored)).catch(() => {});
}

/** The server's directory in the background, a page at a time; people no longer there drop off at the end. */
function loadDirectory(uid: string): Promise<void> {
  if (directoryLoad) return directoryLoad;
  const gen = generation;
  const p = (async () => {
    const seen = new Set<string>();
    for (let offset = 0; ; offset += PAGE) {
      const page = await run(sb().from('profiles').select('*').order('id').range(offset, offset + PAGE - 1));
      await signAvatars(page.map((r) => r.avatar_url)).catch(() => {});
      if (gen !== generation || accountId !== uid) return;
      for (const r of page) {
        seen.add(r.id); rowsById.set(r.id, r);
        const person = personOf(r);
        if (r.id === uid) { person.email = current?.email; current = person; }
        directory.set(r.id, person);
      }
      changed();
      if (page.length < PAGE) break;
    }
    for (const id of [...directory.keys()]) if (!seen.has(id)) { directory.delete(id); rowsById.delete(id); }
    directoryAt = meAt = Date.now();
    keepDirectory(uid);
    changed();
  })().finally(() => { if (directoryLoad === p) directoryLoad = null; });
  directoryLoad = p;
  return p;
}

/** Just your own profile (one small request; screens asking at once share it, never another account's: clearSession). */
let meLoad: Promise<void> | null = null;
function loadMe(uid: string): Promise<void> {
  if (meLoad) return meLoad;
  const p = readMe(uid).finally(() => { if (meLoad === p) meLoad = null; });
  meLoad = p;
  return p;
}
async function readMe(uid: string): Promise<void> {
  const gen = generation;
  const row = await run(sb().from('profiles').select('*').eq('id', uid).single());
  await signAvatars([row.avatar_url]).catch(() => {});
  if (gen !== generation || accountId !== uid) return;
  rowsById.set(uid, row);
  const person = personOf(row);
  person.email = current?.email;
  directory.set(uid, person);
  current = person;
  meAt = Date.now();
  changed();
}

/**
 * Signed-in person (null = signed out). Never waits on the directory: it answers from this phone's copy and refreshes
 * in the background (onPeopleChange tells screens). It waits only to read your own profile when the phone has none
 * (the first sign-in here), and with `refresh` (after you change your profile). `refresh: 'all'` also waits for the
 * whole directory (after changing someone else's profile). The person and directory stay there until the new ones
 * arrive, so screens never see nobody signed in meanwhile.
 */
export async function session(opts: { refresh?: boolean | 'all' } = {}): Promise<Person | null> {
  if (!live) return mock.me();
  const { data, error } = await sb().auth.getSession();
  if (error) throw error;
  const uid = data.session?.user.id;
  if (!uid) { become(null); clearSession(); return null; }
  become(uid);
  // This sign-in becomes the account's only one, held by this device (signs out the others).
  await claimSession().catch(() => {});
  await restoreDirectory(uid);
  if (opts.refresh === 'all') await loadDirectory(uid);
  else if (opts.refresh || !directory.has(uid)) await loadMe(uid);
  else if (Date.now() - meAt > ME_MAX_AGE) loadMe(uid).catch(() => { /* keep what's shown */ });
  if (!directoryAt || Date.now() - directoryAt > DIRECTORY_MAX_AGE) loadDirectory(uid).catch(() => { /* try again next time */ });
  if (accountId !== uid) return null;
  current = directory.get(uid) ?? null;
  if (!current) throw new Error('Your school profile could not be loaded.');
  current.email = data.session?.user.email;
  return current;
}

/** Signing out: the phone's copy of the directory goes too. */
function forgetDirectory() { rowsById = new Map(); AsyncStorage.removeItem(DIRECTORY_KEY).catch(() => {}); }

export const me = (): Person | null => (live ? current : mock.me());

export const getUser = (id: string): Person | undefined => (live ? directory.get(id) : mock.getUser(id));

export const listUsers = async (): Promise<Person[]> => (live ? [...directory.values()] : mock.listUsers());

/**
 * The signed-in account's id from the sign-in stored on the phone: null when nobody is signed in, undefined when that
 * can't be told (a sign-in that ran out and can't be renewed without a connection is still a sign-in).
 */
export async function storedAccount(): Promise<string | null | undefined> {
  if (!live) return undefined;
  const { data, error } = await sb().auth.getSession();
  return data.session?.user.id ?? (error ? undefined : null);
}

/** Whether this device has a saved sign-in (no network needed): keeps someone in when their profile can't load offline. */
export async function hasSignIn(): Promise<boolean> {
  if (!live) return true;
  const { data } = await sb().auth.getSession();
  return !!data.session;
}

function leave() { become(null); clearSession(); clearHomeSnapshot(); forgetDirectory(); }

export async function signOut() {
  if (live) { const { error } = await sb().auth.signOut(); if (error) throw error; }
  leave();
}

/** Sign out on this device only, without asking the server (once the account is deleted there). */
export async function signOutHere() {
  if (live) await sb().auth.signOut({ scope: 'local' }).catch(() => {});
  leave();
}

export const onAuthChange = (cb: () => void) => {
  if (!live) return () => {};
  const { data } = sb().auth.onAuthStateChange((event, auth) => {
    const uid = auth?.user.id ?? null;
    // Without a connection the first event says nobody is signed in when the sign-in only couldn't be renewed. Just
    // SIGNED_OUT (or another account) means this one is over; session() finds out about anything else.
    if (uid || event === 'SIGNED_OUT') become(uid);
    if (event === 'USER_UPDATED') clearSession();
    // Supabase holds an auth lock during this callback; database reads run after it returns.
    setTimeout(cb, 0);
  });
  return () => data.subscription.unsubscribe();
};

/** Demo-data mode only: view the app as another person. */
export const setMockUser = mock.setCurrentUser;
