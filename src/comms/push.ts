/**
 * Push notifications through Expo's free push service. After sign-in the phone
 * asks permission (iOS: "Allow notifications?"), gets an Expo push token and
 * registers it with the backend; the send-push Edge Function delivers to it.
 * It counts as registered only once the school has confirmed it (registration.ts).
 * Tapping a notification opens what it's about.
 *
 * Delivery needs an Expo project id (app.json → extra.eas.projectId, from
 * `eas init`) plus an APNs key (iPhone) or Firebase credentials (Android) in
 * that Expo project. Until then the phone still asks permission, so the app's
 * own notifications (car line) work, and the school's still reach the
 * Notifications page; they just don't buzz the phone.
 */
import { AppState, Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { dropPushTokens, errorText, markNotificationsOpened, registerPushToken, session, unregisterPushToken } from '../api/connect';
import { handleCarlineResponse } from '../carline/autoCheckIn';
import { setUpChannels } from '../alerts/loudness';
import { notificationHref } from './inbox';
import { clearLocalNotifications } from './localInbox';
import { aboutOpenChat } from './openChat';
import { pushRegistration, type PushOptions, type PushResult } from './registration';
import appJson from '@school/app.json';
import { SCHOOL } from '../school';

// A push about the chat the person is reading stays quiet: the message is already on their screen.
Notifications.setNotificationHandler({
  handleNotification: async (n) => {
    const show = !aboutOpenChat(n.request.content.data);
    return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: show, shouldSetBadge: false };
  },
});

const STOP_WAIT_MS = 8000;
let stopping: Promise<unknown> = Promise.resolve();    // the last account's pushes being turned off

const phone = pushRegistration({
  blocked, issue, register: (token) => registerPushToken(token, Platform.OS), unregister: unregisterPushToken, drop: dropPushTokens, why: errorText,
});

/** True once the school has confirmed this phone for the account signed in (its pushes ring for alerts, so the app needn't). */
export const pushRegistered = phone.ready;
/** Why the last try to register failed, while this phone isn't registered. */
export const pushTrouble = phone.trouble;
/** Told whenever either of those may have changed. */
export const onPushChange = phone.subscribe;

/** Whether this build can get the school's pushes at all (it has the Expo project id; DEVELOPING.md §7). */
export const pushConfigured = (): boolean => Platform.OS !== 'web' && !!projectId() && firebaseReady();

/** Android gets pushes through the school's Firebase app, built in from its google-services.json; without it the
 *  phone can't get a push token, so the build counts as not set up rather than failing when someone tries. */
const firebaseReady = (): boolean =>
  Platform.OS !== 'android' || !!(Constants.expoConfig as { android?: { googleServicesFile?: string } } | null)?.android?.googleServicesFile;

/** Whether this device can get a push token: a real phone, or an Android emulator (one with Google Play gets FCM
 *  pushes like a phone, which is how Android pushes are tested; DEVELOPING.md §7). iPhone simulators can't. */
const getsPushes = (): boolean => Device.isDevice || Platform.OS === 'android';

export type Permission = 'granted' | 'denied' | 'undetermined' | 'unsupported';

const projectId = (): string | undefined => (Constants.expoConfig?.extra as any)?.eas?.projectId
  ?? (Constants as any).easConfig?.projectId ?? (appJson as any).expo?.extra?.eas?.projectId;

/** Why this phone can't get the school's pushes, after asking to show notifications (once; iOS won't ask again after
 *  "Don't Allow"). For staff, iPhone also asks to let critical alerts ring on silent (only once the app has Apple's
 *  Critical Alerts entitlement; until then iOS skips that question). */
async function blocked(opts: PushOptions): Promise<PushResult | null> {
  await setUpChannels();  // Android 13+ only asks once a channel exists
  let perm = await Notifications.getPermissionsAsync();
  if (!opts.quiet) {
    if (perm.status !== 'granted' && perm.canAskAgain) perm = await Notifications.requestPermissionsAsync();
    if (perm.status === 'granted' && opts.critical && Platform.OS === 'ios' && !perm.ios?.allowsCriticalAlerts) {
      perm = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowBadge: true, allowSound: true, allowCriticalAlerts: true } });
    }
  }
  if (perm.status !== 'granted') return { state: 'denied', detail: `Notifications are turned off for ${SCHOOL.appName} in your phone's Settings.` };
  if (!getsPushes()) return { state: 'unsupported', detail: 'The school\'s pushes need a real phone; simulators only show the app\'s own notifications.' };
  if (!projectId()) return { state: 'not-configured', detail: 'Push isn\'t set up for this build yet (missing Expo project id).' };
  if (!firebaseReady()) return { state: 'not-configured', detail: 'Push isn\'t set up for this build yet (missing the school\'s Firebase app).' };
  return null;
}

/** This phone's push token, once the last account's pushes are off. Never held up for long, since this is also how critical
 *  alerts reach the phone; one that finishes late may have turned off this registration too, so register again. */
async function issue(): Promise<string> {
  const off = stopping;
  let stopped = false;
  off.then(() => { stopped = true; });
  await Promise.race([off, new Promise((done) => setTimeout(done, STOP_WAIT_MS))]);
  if (!stopped) off.then(phone.again);
  return (await Notifications.getExpoPushTokenAsync({ projectId: projectId() })).data;
}

/** Ask to show notifications, then register for the school's pushes. `critical`: teachers and staff, who get critical alerts. */
export async function enablePush(opts: PushOptions = {}): Promise<PushResult> {
  if (Platform.OS === 'web') return { state: 'unsupported', detail: 'Notifications need the Android or iPhone app.' };
  return phone.enable(opts);
}

/** Each time the app comes back to the front: notice notifications turned off or on in the phone's settings, and try a
 *  registration that failed again. Asks nothing. Returns an unsubscribe function. */
export function keepPushCurrent(): () => void {
  if (Platform.OS === 'web') return () => {};
  const sub = AppState.addEventListener('change', (st) => { if (st === 'active') phone.refresh(); });
  return () => sub.remove();
}

/** For the Notifications page: may this phone show notifications, and can the school's pushes reach it? */
export async function pushStatus(): Promise<{ permission: Permission; delivered: boolean }> {
  if (Platform.OS === 'web') return { permission: 'unsupported', delivered: false };
  const { status } = await Notifications.getPermissionsAsync();
  return { permission: status as Permission, delivered: getsPushes() && pushConfigured() };
}

/** Stop notifications to this device (on sign-out), and forget its own ones. */
export async function disablePush() {
  await phone.stop();
  await clearLocalNotifications();
}

/**
 * The account left this phone (src/accountCleanup.ts), perhaps without signing out here: the school's pushes for it stop
 * coming, even when the server couldn't be told, and the ones already showing go (a critical alert stays up).
 */
export async function forgetPush() {
  phone.leave();
  if (Platform.OS === 'web') return;
  stopping = Notifications.unregisterForNotificationsAsync().catch(() => {});
  const shown = await Notifications.getPresentedNotificationsAsync();
  await Promise.all(shown.filter((n) => !n.request.content.data?.alertId).map((n) => Notifications.dismissNotificationAsync(n.request.identifier)));
  await stopping;
}

/** Act on a tapped notification (car line Cancel, or open what it's about). Returns an unsubscribe function. */
export function handleNotificationTaps(): () => void {
  if (Platform.OS === 'web') return () => {};
  const open = (r: Notifications.NotificationResponse) => {
    Notifications.clearLastNotificationResponse();  // so the next launch doesn't replay it
    if (handleCarlineResponse(r)) return;
    const data: any = r.notification.request.content.data;
    // Count the open for the sender (the app may have just started, so load the session first).
    if (data?.notificationId) session().then(() => markNotificationsOpened([data.notificationId])).catch(() => {});
    const href = notificationHref(data);
    if (href) router.push(href);
  };
  const last = Notifications.getLastNotificationResponse();
  if (last) open(last);
  const sub = Notifications.addNotificationResponseReceivedListener(open);
  return () => sub.remove();
}
