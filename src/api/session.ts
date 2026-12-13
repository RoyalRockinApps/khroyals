/** session: internal API implementation. Screens import the connect facade. */
import * as mock from './mockApi';
import type { Person } from './types';
import { clearHomeSnapshot } from '../homeSnapshot';
import { live, run, sb } from './client';
import { avatarUrl, signAvatars } from './storage';
import { toPerson } from './mappers';
import { AsyncCache } from './cache';
import { clearSignedUrls } from './storage';
import { claimSession } from './oneSession';

export const directory = new Map<string, Person>();

export let current: Person | null = null;
const profiles = new AsyncCache<Person[]>(60_000);
let accountId: string | null = null;

function clearSession() {
  profiles.clear(); directory.clear(); clearSignedUrls(); current = null;
}

/**
 * Signed-in person (null = signed out). Loads the directory for author names. `refresh` loads it again (after a profile
 * change, or when the app comes back to the front) but keeps the person and directory there until the new ones arrive,
 * so screens never see nobody signed in meanwhile (the Main Page drew the parents' tiles for a student).
 */
export async function session(opts: { refresh?: boolean } = {}): Promise<Person | null> {
  if (!live) return mock.me();
  const { data, error } = await sb().auth.getSession();
  if (error) throw error;
  const uid = data.session?.user.id;
  if (!uid) { accountId = null; clearSession(); return null; }
  if (accountId !== uid) { clearSession(); accountId = uid; }
  else if (opts.refresh) { profiles.clear(); clearSignedUrls(); }
  // This sign-in becomes the account's only one, held by this device (signs out the others).
  await claimSession().catch(() => {});
  const people = await profiles.get(uid, async () => {
    const rows = [];
    for (let offset = 0; ; offset += 500) {
      const page = await run(sb().from('profiles').select('*').order('id').range(offset, offset + 499));
      rows.push(...page);
      if (page.length < 500) break;
    }
    await signAvatars(rows.map((p) => p.avatar_url)).catch(() => {});
    return rows.map((row) => toPerson(row, avatarUrl(row.avatar_url)));
  });
  if (accountId !== uid) return null;
  directory.clear();
  people.forEach((p) => directory.set(p.id, p));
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
