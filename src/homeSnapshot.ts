/**
 * The Home page's last-known answers, kept on this phone so the page draws complete at once on weak service: who's
 * signed in (their role, grade and approval), whether they hold admin powers or send announcements, and whether they
 * have children here, and the Class Folder's papers. The page shows these straight away and replaces them as the live answers come in. It's only
 * what to draw: the database still decides what anyone may do. Kept per account (the sign-in's user id), so another
 * account signing in on this phone never sees someone else's tiles. Saves go one at a time, so none is lost, and an
 * answer asked for by the last account is never kept for the next (homeSaver). It's encrypted (api/vault.ts), and goes
 * once it's too old to count offline.
 */
import { useEffect, useState } from 'react';
import { live, signInKey } from './api/client';
import { signedInAs, stillApproved } from './api/offline';
import type { Person } from './api/types';
import vault from './api/vault';

const KEY = 'khroyals.home.v1';

/** `folder`: the Class Folder's papers as last loaded (src/schoolForms/MainFolder.tsx); null when it has none to show. `at`: when it was last saved. */
export type HomeSnapshot = { uid: string; at?: number; person?: Person; admin?: boolean; announce?: boolean; kids?: boolean; folder?: unknown };

/** The signed-in account's id, from the sign-in stored on the phone (no network, so one that ran out still counts). */
async function signedInId(): Promise<string | null> {
  if (!live) return null;
  try { return signedInAs(await vault.getItem(signInKey))?.id ?? null; } catch { return null; }
}

let loaded: Promise<HomeSnapshot | null> | null = null;
let turn = 0;                                      // goes up when it's forgotten: saves from before are dropped
let writes: Promise<unknown> = Promise.resolve();  // one at a time

/** This account's snapshot, or null (none yet, or it belongs to another account). */
export function loadHomeSnapshot(): Promise<HomeSnapshot | null> {
  loaded ??= (async () => {
    const [uid, raw] = await Promise.all([signedInId(), vault.getItem(KEY).catch(() => null)]);
    if (!uid || !raw) return null;
    try {
      const snap = JSON.parse(raw) as HomeSnapshot;
      if (snap.uid !== uid) return null;
      if (stillApproved(snap.at ?? Date.now(), Date.now())) return snap;   // no time: an app from before it was kept
      await vault.removeItem(KEY);
      return null;
    } catch { return null; }
  })();
  return loaded;
}

/** Keep the latest live answers (merged into what's kept for this account). `asked`: from homeSaver. */
export function saveHomeSnapshot(patch: Omit<HomeSnapshot, 'uid' | 'at'>, asked = turn): Promise<void> {
  const saved = writes.then(() => save(patch, asked));
  writes = saved.catch(() => {});
  return saved;
}

/** Call it before asking the server; it saves the answer unless the account has left the phone meanwhile. */
export function homeSaver() {
  const asked = turn;
  return (patch: Omit<HomeSnapshot, 'uid' | 'at'>) => { saveHomeSnapshot(patch, asked).catch(() => {}); };
}

async function save(patch: Omit<HomeSnapshot, 'uid' | 'at'>, asked: number) {
  if (asked !== turn) return;
  const uid = await signedInId();
  const was = await loadHomeSnapshot();
  if (!uid || asked !== turn) return;
  // A profile photo's link runs out, so it's never kept.
  const person = patch.person ? { ...patch.person, avatar: '' } : undefined;
  const next: HomeSnapshot = { ...(was?.uid === uid ? was : {}), ...patch, ...(person ? { person } : {}), uid, at: Date.now() };
  loaded = Promise.resolve(next);
  await vault.setItem(KEY, JSON.stringify(next)).catch(() => {});
}

/** Forget it (the account has left this phone). */
export function clearHomeSnapshot() {
  turn++;
  loaded = Promise.resolve(null);
  writes = writes.then(() => vault.removeItem(KEY)).catch(() => {});   // after a save already on its way
}

/** The snapshot for the page's first draw (null until it's read, a few milliseconds). */
export function useHomeSnapshot() {
  const [snap, setSnap] = useState<HomeSnapshot | null>(null);
  useEffect(() => {
    let on = true;
    loadHomeSnapshot().then((s) => { if (on) setSnap(s); }).catch(() => {});
    return () => { on = false; };
  }, []);
  return snap;
}
