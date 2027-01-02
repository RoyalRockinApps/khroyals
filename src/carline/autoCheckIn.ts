/**
 * Automatic car line check-in (opt-in, iPhone and Android).
 *
 * A geofence around the car line wakes the app when the parent's phone arrives.
 * The server checks their children in if the line is open (carline_arrived()
 * decides: pickup hours on school days) and the app posts "You're checked in"
 * with a Cancel button. Arriving shortly before the line opens schedules a
 * reminder for opening time instead, dropped again if they leave. The phone's
 * location stays on the phone; the server only hears "I've arrived". Both
 * notifications also appear on the Notifications page (notifyLocal).
 *
 * Geofence events can start the app in the background, so the task has to be
 * defined as the bundle loads: index.js imports this file before expo-router.
 */
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { router } from 'expo-router';
import { carlineArrived, carlineCancel, carlineConfig, type Arrival, type Spot } from '../api/connect';
import { cancelLocal, notifyLocal } from '../comms/localInbox';
import { currentSpot } from './location';
import { SCHOOL } from '../school';

const TASK = 'carline-arrival';
const CATEGORY = 'carline-checked-in';
const OPENS = 'carline-opens-category';
const CANCEL = 'carline-cancel';
const REMINDER = 'carline-opens';
/** The account that had it on when the server signed this phone out (it comes back on when they sign in here again). */
const PAUSED = 'khroyals.autoCheckIn.paused';
/** Only remind people who arrive this close to opening time (not, say, at morning drop-off). */
const REMIND_WITHIN_MS = 45 * 60_000;

export const autoCheckInSupported = Platform.OS === 'ios' || Platform.OS === 'android';

const list = (n: string[]) => (n.length < 2 ? n.join('') : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`);

// Both car line notifications also show on CarPlay, where the driver is looking.
const setUpCategory = () => Promise.all([
  Notifications.setNotificationCategoryAsync(CATEGORY, [
    { identifier: CANCEL, buttonTitle: 'Cancel check-in', options: { isDestructive: true, opensAppToForeground: true } },
  ], { allowInCarPlay: true }),
  // It has no buttons and is only for CarPlay. Android refuses a category without one, which kept this from turning on.
  ...(Platform.OS === 'ios' ? [Notifications.setNotificationCategoryAsync(OPENS, [], { allowInCarPlay: true })] : []),
]);

// An arrival can take a while to come back. By then the car may have left the zone or this may be off (no reminder any
// more; a check-in that went through is still said), or the account may have left the phone (then nothing is said).
let zone = 0, account = 0;

async function arrived(spot: () => Promise<Spot>) {
  const inZone = zone, whose = account;
  const r = await carlineArrived(await spot());
  await notifyArrival(r, () => whose === account && (r.state !== 'early' || inZone === zone));
}

async function notifyArrival(r: Arrival, still: () => boolean) {
  if (!still()) return;
  if (r.state === 'open' && r.checkedIn.length > 0) {
    await cancelLocal(REMINDER);
    await setUpCategory();
    if (!still()) return;
    await notifyLocal({
      title: "You're checked in",
      body: `The car line staff know you're here for ${list(r.names)}.`,
      categoryIdentifier: CATEGORY,
      data: { carline: 'checked-in', pickupIds: r.checkedIn },
    });
  } else if (r.state === 'early') {
    const opens = new Date(r.opensAt);
    if (opens.getTime() - Date.now() > REMIND_WITHIN_MS) return;
    await setUpCategory();
    if (!still()) return;
    await notifyLocal({ title: 'The car line is open', body: 'Tap to check in.', categoryIdentifier: OPENS, data: { carline: 'opens' } }, { id: REMINDER, at: opens });
  }
}

if (autoCheckInSupported) {
  TaskManager.defineTask<{ eventType: Location.GeofencingEventType }>(TASK, async ({ data, error }) => {
    if (error || !data) return;
    try {
      if (data.eventType === Location.GeofencingEventType.Enter) await arrived(backgroundSpot);
      else { zone++; await cancelLocal(REMINDER); }
    } catch {
      // Signed out or offline: nothing to do until the next arrival.
    }
  });
}

/** The phone's position from a background wake-up (permission was granted when auto check-in was turned on). */
async function backgroundSpot(): Promise<Spot> {
  const p = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High })
    .catch(() => Location.getLastKnownPositionAsync({ maxAge: 120_000 }));
  if (!p) throw new Error('No location');
  return { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy ?? null };
}

async function registerZone() {
  const c = await carlineConfig();
  await Location.startGeofencingAsync(TASK, [{
    identifier: 'carline', latitude: c.latitude, longitude: c.longitude, radius: c.radius, notifyOnEnter: true, notifyOnExit: true,
  }]);
}

export async function autoCheckInEnabled(): Promise<boolean> {
  return autoCheckInSupported && (await Location.hasStartedGeofencingAsync(TASK).catch(() => false));
}

/** Turn it on. Asks for location ("Always") and notifications; returns why not if one is refused. */
export async function enableAutoCheckIn(): Promise<string | null> {
  if ((await Location.requestForegroundPermissionsAsync()).status !== 'granted') {
    return `Location access is off for ${SCHOOL.appName}.`;
  }
  if ((await Location.requestBackgroundPermissionsAsync()).status !== 'granted') {
    return Platform.OS === 'ios'
      ? `Set ${SCHOOL.appName} location access to "Always" in Settings so it can notice when you arrive.`
      : `Set ${SCHOOL.appName} location access to "Allow all the time" in Settings so it can notice when you arrive.`;
  }
  let notes = await Notifications.getPermissionsAsync();
  if (notes.status !== 'granted') notes = await Notifications.requestPermissionsAsync();
  if (notes.status !== 'granted') return `Turn on notifications for ${SCHOOL.appName} so you know when you're checked in.`;
  await setUpCategory();
  await registerZone();
  return null;
}

export async function disableAutoCheckIn() {
  zone++;
  if (!autoCheckInSupported) return;
  await AsyncStorage.removeItem(PAUSED).catch(() => {});   // off means off
  if (await Location.hasStartedGeofencingAsync(TASK).catch(() => false)) await Location.stopGeofencingAsync(TASK);
  await cancelLocal(REMINDER);
}

/**
 * The account left this phone without turning it off (signed out by the server, say): it goes off, and the phone
 * remembers whose it was, so a parent signing back in here doesn't lose it without knowing.
 */
export async function pauseAutoCheckIn(uid: string) {
  account++; zone++;
  if (!(await autoCheckInEnabled())) return;
  await disableAutoCheckIn();
  await AsyncStorage.setItem(PAUSED, uid).catch(() => {});
}

/** Someone is signed in: turn it back on if it was paused for them, and forget that it was for anyone else. */
export async function resumeAutoCheckIn(uid: string) {
  if (!autoCheckInSupported) return;
  const paused = await AsyncStorage.getItem(PAUSED).catch(() => null);
  if (!paused) return;
  if (paused === uid) await registerZone();   // no connection: tried again later
  await AsyncStorage.removeItem(PAUSED).catch(() => {});
}

/** Keep the zone in step with the school's settings (called when the Car Line screen opens). */
export async function refreshAutoCheckIn() {
  if (await autoCheckInEnabled()) await registerZone().catch(() => {});
}

/** Taps on car line notifications. Returns true if the response was one of ours. */
export function handleCarlineResponse(r: Notifications.NotificationResponse): boolean {
  const data = r.notification.request.content.data as { carline?: string; pickupIds?: string[] } | undefined;
  if (data?.carline === 'checked-in') {
    const cancel = r.actionIdentifier === CANCEL
      ? Promise.all((data.pickupIds ?? []).map((id) => carlineCancel(id).catch(() => {})))
      : Promise.resolve();
    cancel.finally(() => router.push('/carline'));
    return true;
  }
  if (data?.carline === 'opens') {
    arrived(currentSpot).catch(() => {}).finally(() => router.push('/carline'));
    return true;
  }
  return false;
}
