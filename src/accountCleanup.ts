/**
 * A phone may be shared: when an account leaves it, nothing of theirs stays for the next person. This is the one list of
 * what goes. It runs however the account leaves: signed out here, signed out by the server (another device signed in, the
 * authenticator was reset, the sign-in ran out), another account signing in, or a sign-in that ended while the app was
 * closed. Losing the connection isn't leaving. src/api/session.ts clears the profile, the directory, photo links and the
 * Main Page's kept answers itself (again here, for a sign-in that ended while the app was closed), and app/_layout.tsx starts every screen fresh (useAccountTurn).
 *
 * Anything new that's kept for an account, on the phone or in memory, is cleared here
 * (tests/shared-phone.test.ts lists everything that stores).
 */
import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  dropKeptDirectory, forgetBlocks, forgetGalleryLinks, forgetSupportMode, live, onAccountLeft, onAuthChange, storedAccount,
} from './api/connect';
import { pauseAutoCheckIn, resumeAutoCheckIn } from './carline/autoCheckIn';
import { forgetCarPass } from './carline/carPass';
import { forgetChatFileLinks } from './chat/fileUrls';
import { clearLocalNotifications, tidyLocalNotifications } from './comms/localInbox';
import { clearMessages } from './comms/messages';
import { forgetPush } from './comms/push';
import { clearUnread } from './comms/unread';
import { clearHomeSnapshot, loadHomeSnapshot } from './homeSnapshot';
import { forgetRecentActivities } from './sports/recent';
import { clearTempFiles } from './tempFiles';
import { stopTour } from './tour/tour';
import { dropWebMessages } from './webMessage';

/** Whose things this phone holds: an account's id, '' once theirs are gone, null when it was never noted. */
const OWNER = 'khroyals.account';

const attempt = async (f: () => unknown) => { try { await f(); } catch { /* the rest still goes */ } };

/** What the app holds in memory. */
const inMemory = [clearUnread, clearMessages, forgetChatFileLinks, forgetGalleryLinks, forgetBlocks, forgetSupportMode, stopTour, dropWebMessages];

/** What's kept on the phone or set up on it. Each starts at once, so an answer still on its way is already too late. */
const onPhone = (uid: string) => Promise.all([
  dropKeptDirectory, clearHomeSnapshot, clearLocalNotifications, forgetRecentActivities, forgetCarPass, forgetPush, clearTempFiles, () => pauseAutoCheckIn(uid),
].map(attempt));

let work: Promise<unknown> = Promise.resolve();
const next = (run: () => Promise<unknown>) => { work = work.then(run).catch(() => {}); return work; };

function left(uid: string) {
  inMemory.forEach(attempt);
  const gone = onPhone(uid);
  next(() => gone.then(() => AsyncStorage.setItem(OWNER, '')));
}

/** At the start and after each sign-in: clear what someone else left here (their sign-in ended while the app was closed). */
async function settle() {
  const uid = await storedAccount().catch(() => undefined);
  if (uid === undefined) return;   // can't tell without a connection
  const owner = await AsyncStorage.getItem(OWNER);
  if (!uid) {
    if (owner) { await onPhone(owner); await AsyncStorage.setItem(OWNER, ''); }
    return;   // never noted: leave it alone (a phone nobody has unlocked since it restarted can't read its sign-in either)
  }
  if (owner !== uid) {
    // Pushes and the car pass are already this person's (enablePush, syncCarPass).
    if (owner !== '') await Promise.all([clearLocalNotifications, forgetRecentActivities, ...(owner ? [() => pauseAutoCheckIn(owner)] : [])].map(attempt));
    await AsyncStorage.setItem(OWNER, uid);
  }
  await resumeAutoCheckIn(uid);
}

/** Keep the phone clean between accounts, for as long as the app runs (app/_layout.tsx). */
export function watchAccounts(): () => void {
  if (!live) return () => {};
  // Reading what an older app kept in the clear encrypts it, and what's too old goes, whichever screen opens first.
  [clearTempFiles, tidyLocalNotifications, loadHomeSnapshot].forEach(attempt);
  const offLeft = onAccountLeft(left);
  const offAuth = onAuthChange(() => { next(settle); });   // told once at the start, too
  return () => { offLeft(); offAuth(); };
}

/** Goes up each time an account leaves: the key that starts every screen fresh. */
export function useAccountTurn(): number {
  const [turn, setTurn] = useState(0);
  useEffect(() => onAccountLeft(() => setTurn((n) => n + 1)), []);
  return turn;
}
