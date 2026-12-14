/** session: internal API implementation. Screens import the connect facade. */
import * as mock from './mockApi';
import type { Person } from './types';
import { clearHomeSnapshot } from '../homeSnapshot';
import { live, run, sb } from './client';
import { avatarUrl, signAvatars } from './storage';
import { toPerson } from './mappers';
import { clearSignedUrls } from './storage';
import { claimSession } from './oneSession';

export const directory = new Map<string, Person>();

export let current: Person | null = null;
let accountId: string | null = null;

/** The whole directory loads once per sign-in, then again in the background once it's this old. */
const DIRECTORY_MAX_AGE = 15 * 60_000;
/** Your own profile is read again when a screen asks after this long (one small request). */
const ME_MAX_AGE = 60_000;
let directoryAt = 0;
let meAt = 0;
let directoryLoad: Promise<void> | null = null;
let generation = 0;

function clearSession() {
  generation++; directory.clear(); clearSignedUrls(); current = null; directoryAt = 0; meAt = 0; directoryLoad = null;
}

/** Everyone's profile (names and photos for every screen), replacing the directory once it's in. */
function loadDirectory(uid: string): Promise<void> {
  if (directoryLoad) return directoryLoad;
  const gen = generation;
  const p = (async () => {
    const rows = [];
    for (let offset = 0; ; offset += 500) {
      const page = await run(sb().from('profiles').select('*').order('id').range(offset, offset + 499));
      rows.push(...page);
      if (page.length < 500) break;
    }
    await signAvatars(rows.map((r) => r.avatar_url)).catch(() => {});
    if (gen !== generation || accountId !== uid) return;
    const email = current?.email;
    directory.clear();
    rows.forEach((r) => { const person = toPerson(r, avatarUrl(r.avatar_url)); directory.set(person.id, person); });
    current = directory.get(uid) ?? null;
    if (current) current.email = email;
    directoryAt = meAt = Date.now();
  })().finally(() => { if (directoryLoad === p) directoryLoad = null; });
  directoryLoad = p;
  return p;
}

/** Just your own profile (after you change it, or when the app comes back to the front). */
async function loadMe(uid: string): Promise<void> {
  const gen = generation;
  const row = await run(sb().from('profiles').select('*').eq('id', uid).single());
  await signAvatars([row.avatar_url]).catch(() => {});
  if (gen !== generation || accountId !== uid) return;
  const person = toPerson(row, avatarUrl(row.avatar_url));
  person.email = current?.email;
  directory.set(uid, person);
  current = person;
  meAt = Date.now();
}

/**
 * Signed-in person (null = signed out). The first call after signing in (or starting the app) loads the directory of
 * everyone's profile for names and photos and waits for it. After that a call never waits on the whole directory: it
 * reads your own profile again when it's over a minute old, or at once with `refresh` (after a profile change, or when
 * the app comes back to the front), and reloads the directory in the background once it's 15 minutes old.
 * `refresh: 'all'` waits for the whole directory (after changing someone else's profile). The person and directory stay
 * there until the new ones arrive, so screens never see nobody signed in meanwhile.
 */
export async function session(opts: { refresh?: boolean | 'all' } = {}): Promise<Person | null> {
  if (!live) return mock.me();
  const { data, error } = await sb().auth.getSession();
  if (error) throw error;
  const uid = data.session?.user.id;
  if (!uid) { accountId = null; clearSession(); return null; }
  if (accountId !== uid) { clearSession(); accountId = uid; }
  // This sign-in becomes the account's only one, held by this device (signs out the others).
  await claimSession().catch(() => {});
  const age = Date.now() - directoryAt;
  if (!directoryAt || opts.refresh === 'all') await loadDirectory(uid);
  else {
    if (opts.refresh || Date.now() - meAt > ME_MAX_AGE) await loadMe(uid);
    if (age > DIRECTORY_MAX_AGE) loadDirectory(uid).catch(() => { /* try again next time */ });
  }
  if (accountId !== uid) return null;
  current = directory.get(uid) ?? null;
  if (!current) throw new Error('Your school profile could not be loaded.');
  current.email = data.session?.user.email;
  return current;
}

export const me = (): Person | null => (live ? current : mock.me());

export const getUser = (id: string): Person | undefined => (live ? directory.get(id) : mock.getUser(id));

export const listUsers = async (): Promise<Person[]> => (live ? [...directory.values()] : mock.listUsers());

/** Whether this device has a saved sign-in (no network needed): keeps someone in when their profile can't load offline. */
export async function hasSignIn(): Promise<boolean> {
  if (!live) return true;
  const { data } = await sb().auth.getSession();
  return !!data.session;
}

export async function signOut() {
  if (live) { const { error } = await sb().auth.signOut(); if (error) throw error; }
  accountId = null; clearSession(); clearHomeSnapshot();
}

/** Sign out on this device only, without asking the server (once the account is deleted there). */
export async function signOutHere() {
  if (live) await sb().auth.signOut({ scope: 'local' }).catch(() => {});
  accountId = null; clearSession(); clearHomeSnapshot();
}

export const onAuthChange = (cb: () => void) => {
  if (!live) return () => {};
  const { data } = sb().auth.onAuthStateChange((event, auth) => {
    if ((auth?.user.id ?? null) !== accountId || event === 'USER_UPDATED') {
      clearSession(); accountId = auth?.user.id ?? null;
    }
    // Supabase holds an auth lock during this callback; database reads run after it returns.
    setTimeout(cb, 0);
  });
  return () => data.subscription.unsubscribe();
};

/** Demo-data mode only: view the app as another person. */
export const setMockUser = mock.setCurrentUser;
