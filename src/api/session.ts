/** session: internal API implementation. Screens import the connect facade. */
import * as mock from './mockApi';
import type { Person } from './types';
import { clearHomeSnapshot } from '../homeSnapshot';
import { live, renewSignIn, run, sb, signInKey } from './client';
import vault from './vault';
import { avatarSigned, avatarUrl, signAvatars } from './storage';
import { toPerson } from './mappers';
import { clearSignedUrls } from './storage';
import { claimSession, deviceChoice, leaveScope } from './oneSession';
import { RENEW_PATIENCE, signedInAs, stillApproved, within } from './offline';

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
 * on this phone (encrypted: vault.ts), per account, with the photos' signed links, so the app starts with it and nothing
 * waits for it. Only what screens show is asked for and kept (PROFILE), for as long as it counts offline. The
 * server's copy loads in the background a page at a time, each page shown as it arrives, when the app starts and again
 * every 15 minutes. Forgotten on sign-out. Your own profile is read on its own (one small request).
 */
const DIRECTORY_KEY = 'khroyals.directory.v1';
const DIRECTORY_MAX_AGE = 15 * 60_000;
const ME_MAX_AGE = 60_000;
const PAGE = 500;
const PROFILE = 'id, first_name, last_name, school_role, grade, avatar_url, carline_duty, volunteer_lead, extended_care_duty';
let directoryAt = 0;     // when the server's directory last finished loading (0: not this run)
let meAt = 0;
let confirmedAt = 0;     // when the server last gave this account's own profile, this run or an earlier one (offline.ts)
let restored: Promise<void> | null = null;
let directoryLoad: Promise<void> | null = null;
let generation = 0;
const watchers = new Set<() => void>();
const changed = () => watchers.forEach((w) => { try { w(); } catch { /* a screen's own problem */ } });

/** Told when the signed-in person or the directory changes (a page of it arrives, your profile is read again). */
export function onPeopleChange(cb: () => void) { watchers.add(cb); return () => { watchers.delete(cb); }; }

type Row = Parameters<typeof toPerson>[0] & { avatar_url?: string | null };
type Stored = { uid: string; rows: Row[]; signed: [string, { url: string; until: number }][]; confirmedAt?: number };

function clearSession() {
  generation++; directory.clear(); clearSignedUrls(); current = null; directoryAt = 0; meAt = 0; confirmedAt = 0;
  directoryLoad = null; meLoad = null; restored = null; rowsById = new Map();
}

const personOf = (r: Row) => toPerson(r, avatarUrl(r.avatar_url));
let rowsById = new Map<string, Row>();

/** This account's directory as kept on the phone (no network), once per run. */
function restoreDirectory(uid: string): Promise<void> {
  restored ??= (async () => {
    const gen = generation;
    const raw = await vault.getItem(DIRECTORY_KEY).catch(() => null);
    if (!raw || gen !== generation || accountId !== uid) return;
    try {
      const kept = JSON.parse(raw) as Stored;
      if (kept.uid !== uid) return;
      const now = Date.now();
      confirmedAt ||= kept.confirmedAt ?? 0;
      if (!stillApproved(kept.confirmedAt ?? 0, now) && kept.rows.some((r) => r.id !== uid)) {   // too old to count: everyone else's goes
        kept.rows = kept.rows.filter((r) => r.id === uid); kept.signed = [];
        await vault.setItem(DIRECTORY_KEY, JSON.stringify(kept));
        if (gen !== generation || accountId !== uid) return;
      }
      for (const [path, s] of kept.signed) if (s.until > now && !avatarSigned.has(path)) avatarSigned.set(path, s);
      rowsById = new Map(kept.rows.map((r) => [r.id, r]));
      for (const r of kept.rows) if (!directory.has(r.id)) directory.set(r.id, personOf(r));
    } catch { /* an old or broken copy: the server's comes in the background */ }
  })();
  return restored;
}

function keepDirectory(uid: string) {
  if (deviceChoice()) return;   // a computer that hasn't linked or taken over yet keeps nothing
  const rows = [...rowsById.values()];
  const signed = rows.map((r) => r.avatar_url).filter((p): p is string => !!p && avatarSigned.has(p)).map((p) => [p, avatarSigned.get(p)!] as [string, { url: string; until: number }]);
  vault.setItem(DIRECTORY_KEY, JSON.stringify({ uid, rows, signed, confirmedAt } satisfies Stored)).catch(() => {});
}

/** The server's directory in the background, a page at a time; people no longer there drop off at the end. */
function loadDirectory(uid: string): Promise<void> {
  if (directoryLoad) return directoryLoad;
  const gen = generation;
  const p = (async () => {
    const seen = new Set<string>();
    for (let offset = 0; ; offset += PAGE) {
      const page = await run(sb().from('profiles').select(PROFILE).order('id').range(offset, offset + PAGE - 1));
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
    directoryAt = meAt = confirmedAt = Date.now();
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
  const row = await run(sb().from('profiles').select(PROFILE).eq('id', uid).single());
  await signAvatars([row.avatar_url]).catch(() => {});
  if (gen !== generation || accountId !== uid) return;
  const before = rowsById.get(uid);
  rowsById.set(uid, row);
  const person = personOf(row);
  person.email = current?.email;
  directory.set(uid, person);
  current = person;
  meAt = confirmedAt = Date.now();
  // New here, approved, or approval taken away: kept at once, since the phone's copy says who gets in without a connection.
  if (!before || before.school_role !== row.school_role) keepDirectory(uid);
  changed();
}

/**
 * Signed-in person (null = signed out). Never waits on the directory: it answers from this phone's copy and refreshes
 * in the background (onPeopleChange tells screens). It waits only to read your own profile when the phone has none
 * (the first sign-in here), and with `refresh` (after you change your profile). `refresh: 'all'` also waits for the
 * whole directory (after changing someone else's profile). The person and directory stay there until the new ones
 * arrive, so screens never see nobody signed in meanwhile.
 *
 * Without a connection to renew the sign-in (or a slow one), an approved account goes on with this phone's copy
 * (offlineAccount); `refresh` always asks the server.
 */
export async function session(opts: { refresh?: boolean | 'all' } = {}): Promise<Person | null> {
  if (!live) return mock.me();
  const asked = sb().auth.getSession();
  if (!opts.refresh) {
    const soon = await within(asked, RENEW_PATIENCE);
    const kept = !soon || soon.error ? (await offlineAccount()).person : null;
    if (kept) return kept;
  }
  let { data, error } = await asked;
  // It ran out without a connection: Supabase says so for another minute, so with the server back, ask again now.
  if (error && await renewSignIn()) ({ data, error } = await sb().auth.getSession());
  if (error) throw error;
  const uid = data.session?.user.id;
  if (!uid) { become(null); clearSession(); return null; }
  become(uid);
  // This sign-in becomes the account's only one, held by this device (signs out the others).
  await claimSession().catch(() => {});
  await restoreDirectory(uid);
  if (opts.refresh === 'all') await loadDirectory(uid);
  else if (opts.refresh || !directory.has(uid) || !stillApproved(confirmedAt, Date.now())) await loadMe(uid);
  else if (Date.now() - meAt > ME_MAX_AGE) loadMe(uid).catch(() => { /* keep what's shown */ });
  if (!directoryAt || Date.now() - directoryAt > DIRECTORY_MAX_AGE) loadDirectory(uid).catch(() => { /* try again next time */ });
  if (accountId !== uid) return null;
  current = directory.get(uid) ?? null;
  if (!current) throw new Error('Your school profile could not be loaded.');
  current.email = data.session?.user.email;
  return current;
}

/** Signing out: the phone's copy of the directory goes too. */
function forgetDirectory() { rowsById = new Map(); dropKeptDirectory().catch(() => {}); }
/** Just the copy on the phone: of someone whose sign-in ended while the app was closed (src/accountCleanup.ts). */
export const dropKeptDirectory = () => vault.removeItem(DIRECTORY_KEY);

export const me = (): Person | null => (live ? current : mock.me());

export const getUser = (id: string): Person | undefined => (live ? directory.get(id) : mock.getUser(id));

/**
 * These people, in this order. The ones this phone doesn't have yet (the directory is still loading, or they're new) are
 * read from the server right here: a parent's children must never be missing because a page of the directory hasn't come.
 * Fails when they can't be read, so nobody takes "not loaded" for "none"; someone the server doesn't show is left out.
 */
export async function peopleById(ids: string[]): Promise<Person[]> {
  const missing = [...new Set(ids)].filter((id) => !directory.has(id));
  if (missing.length) {
    const gen = generation;
    const rows = await run(sb().from('profiles').select(PROFILE).in('id', missing));
    await signAvatars(rows.map((r) => r.avatar_url)).catch(() => {});
    if (gen !== generation) return [];   // that account has left this phone
    for (const r of rows) { rowsById.set(r.id, r); directory.set(r.id, personOf(r)); }
    if (rows.length) changed();
  }
  return ids.flatMap((id) => directory.get(id) ?? []);
}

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

/**
 * What this phone knows without the server: whether someone is signed in (true when that can't be read), and who, if the
 * server said so before: a person still waiting for approval, or an approved one within OFFLINE_DAYS (offline.ts).
 * Null: signed in, but nothing here says they may come in.
 */
export async function offlineAccount(): Promise<{ signedIn: boolean; person: Person | null }> {
  if (!live) return { signedIn: true, person: mock.me() };
  let kept: ReturnType<typeof signedInAs>;
  try { kept = signedInAs(await vault.getItem(signInKey)); } catch { return { signedIn: true, person: null }; }
  if (!kept) return { signedIn: false, person: null };
  if (accountId && accountId !== kept.id) return { signedIn: true, person: null };   // changing accounts right now
  become(kept.id);
  await restoreDirectory(kept.id);
  if (accountId !== kept.id) return { signedIn: !!accountId, person: null };
  const person = current ?? directory.get(kept.id) ?? null;
  if (!person || (!person.pending && !stillApproved(confirmedAt, Date.now()))) return { signedIn: true, person: null };
  person.email ??= kept.email;
  current = person;
  return { signedIn: true, person };
}

function leave() { become(null); clearSession(); clearHomeSnapshot(); forgetDirectory(); }

/** Sign out: on a phone everywhere, on a computer only there (leaveScope). */
export async function signOut() {
  if (live) { const { error } = await sb().auth.signOut({ scope: await leaveScope() }); if (error) throw error; }
  leave();
}

/** Sign out on this device only: the account was deleted, or a computer stopped before it was linked. */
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
