/**
 * The Home page's last-known answers, kept on this phone so the page draws complete at once on weak service: who's
 * signed in (their role, grade and approval), whether they hold admin powers or send announcements, and whether they
 * have children here, and the Class Folder's papers. The page shows these straight away and replaces them as the live answers come in. It's only
 * what to draw: the database still decides what anyone may do. Kept per account (the sign-in's user id), so another
 * account signing in on this phone never sees someone else's tiles.
 */
import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { live, sb } from './api/client';
import type { Person } from './api/types';

const KEY = 'khroyals.home.v1';

/** `folder`: the Class Folder's papers as last loaded (src/schoolForms/MainFolder.tsx); null when it has none to show. */
export type HomeSnapshot = { uid: string; person?: Person; admin?: boolean; announce?: boolean; kids?: boolean; folder?: unknown };

/** The signed-in account's id, from the sign-in stored on the phone (no network). */
async function signedInId(): Promise<string | null> {
  if (!live) return null;
  try { return (await sb().auth.getSession()).data.session?.user.id ?? null; } catch { return null; }
}

let loaded: Promise<HomeSnapshot | null> | null = null;

/** This account's snapshot, or null (none yet, or it belongs to another account). */
export function loadHomeSnapshot(): Promise<HomeSnapshot | null> {
  loaded ??= (async () => {
    const [uid, raw] = await Promise.all([signedInId(), AsyncStorage.getItem(KEY).catch(() => null)]);
    if (!uid || !raw) return null;
    try {
      const snap = JSON.parse(raw) as HomeSnapshot;
      return snap.uid === uid ? snap : null;
    } catch { return null; }
  })();
  return loaded;
}

/** Keep the latest live answers (merged into what's kept for this account). */
export async function saveHomeSnapshot(patch: Omit<HomeSnapshot, 'uid'>) {
  const uid = await signedInId();
  if (!uid) return;
  const was = await loadHomeSnapshot();
  // A profile photo's link runs out, so it's never kept.
  const person = patch.person ? { ...patch.person, avatar: '' } : undefined;
  const next: HomeSnapshot = { ...(was?.uid === uid ? was : {}), ...patch, ...(person ? { person } : {}), uid };
  loaded = Promise.resolve(next);
  await AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => {});
}

/** Forget it (signing out). */
export function clearHomeSnapshot() {
  loaded = Promise.resolve(null);
  AsyncStorage.removeItem(KEY).catch(() => {});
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
