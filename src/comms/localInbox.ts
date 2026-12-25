/**
 * Notifications the phone shows by itself (the car line's "You're checked in"
 * and "The car line is open"), kept on the phone so the Notifications page lists
 * them beside the school's. Show every on-device notification with
 * notifyLocal(), never Notifications.scheduleNotificationAsync directly
 * (tests/inbox.test.ts checks), so nothing the phone shows is missing there.
 * Changes to the list go one at a time, so two at once both count, and clearing it when the account leaves the phone
 * comes after any still under way. They name children, so they're kept encrypted (src/api/vault.ts).
 */
import * as Notifications from 'expo-notifications';
import { addLocal, cancelLocalEntry, recentLocal, removeLocal, shownLocal, type LocalNotice } from './inbox';
import vault from '../api/vault';

const KEY = 'khroyals.localNotifications';

async function read(): Promise<LocalNotice[]> {
  try {
    return JSON.parse((await vault.getItem(KEY)) ?? '[]');
  } catch {
    return [];
  }
}
const write = (list: LocalNotice[]) => vault.setItem(KEY, JSON.stringify(list)).catch(() => {});

let turn = 0;                                    // goes up when the account leaves the phone
let last: Promise<unknown> = Promise.resolve();  // the change under way
function change(edit: (list: LocalNotice[]) => LocalNotice[]): Promise<void> {
  const done = last.then(async () => write(edit(await read())));
  last = done.catch(() => {});
  return done;
}

type Content = { title: string; body: string; data?: Record<string, unknown>; categoryIdentifier?: string; sound?: boolean };

/**
 * Show a notification now, or at `at`. It joins the Notifications page from the moment it shows,
 * even if notifications are off for the app (it's recorded before the phone is asked to show it).
 */
export async function notifyLocal(content: Content, opts: { id?: string; at?: Date; channelId?: string } = {}): Promise<string> {
  const id = opts.id ?? `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const showAt = (opts.at ?? new Date()).toISOString(), key = `${id}@${showAt}`;
  const asked = turn;
  await change((list) => addLocal(list, {
    key, notificationId: id, title: content.title, body: content.body, data: content.data ?? {}, showAt,
  }));
  if (asked !== turn) return id;   // the account left the phone meanwhile
  await Notifications.scheduleNotificationAsync({
    identifier: id,
    content,
    trigger: opts.at ? { type: Notifications.SchedulableTriggerInputTypes.DATE, date: opts.at, channelId: opts.channelId }
      : opts.channelId ? { channelId: opts.channelId } : null,
  });
  // Taken back (or the account left) while the phone was scheduling it.
  if (opts.at && (asked !== turn || !(await kept()).some((n) => n.key === key))) {
    await Notifications.cancelScheduledNotificationAsync(id).catch(() => {});
  }
  return id;
}

/** Take back a scheduled notification that hasn't shown yet (it won't appear on the page either). */
export async function cancelLocal(id: string) {
  await Notifications.cancelScheduledNotificationAsync(id).catch(() => {});
  await change((list) => cancelLocalEntry(list, id));
}

/** The list, once the changes under way are in. */
const kept = () => last.then(read);

/** This phone's own notifications that have shown, newest first. */
export async function localNotifications(): Promise<LocalNotice[]> {
  return shownLocal(await kept());
}

/** Delete one from the Notifications page. */
export async function dismissLocal(key: string) {
  await change((list) => removeLocal(list, key));
}

/** As the app starts: the ones too old for the page go, and a list an older app kept in the clear is encrypted. */
export function tidyLocalNotifications(): Promise<void> {
  const done = last.then(async () => {
    const list = await read(), recent = recentLocal(list);
    if (recent.length < list.length) await write(recent);
  });
  last = done.catch(() => {});
  return done;
}

/** "Clear all" on the Notifications page. A reminder still to come stays, so it's listed once it shows. */
export async function clearShownLocal() {
  await change((list) => { const shown = new Set(shownLocal(list).map((n) => n.key)); return list.filter((n) => !shown.has(n.key)); });
}

/** The account has left this phone: forget them all, the reminders still to come, and any being added right now. */
export async function clearLocalNotifications() {
  turn++;
  const done = last.then(async () => {
    const waiting = (await read()).filter((n) => Date.parse(n.showAt) > Date.now());
    await vault.removeItem(KEY).catch(() => {});
    await Promise.all(waiting.map((n) => Notifications.cancelScheduledNotificationAsync(n.notificationId).catch(() => {})));
  });
  last = done.catch(() => {});
  await done;
}
