/**
 * The car line on CarPlay. Loaded by index.js before anything renders: CarPlay can launch the
 * app without its phone screen, and then native code starts JavaScript with the empty "carplay"
 * component registered here, so this file is all that runs. Uses the same sign-in and car line
 * functions as the phone (src/api/connect.ts): checking in sends the phone's location, which
 * the server checks against the pickup spot and hours. "I'm on my way" sends only when you'll
 * get there, worked out again every two minutes while the car shows this screen, never behind another app.
 */
import { AppRegistry, AppState } from 'react-native';
import CarPlay from '../../modules/carplay';
import {
  carlineAnnounce, carlineCancel, carlineConfig, carlineOnMyWay, carlineOnMyWayCancel, carlineOnWayMine, carlineToday, live, myPickupChildren, onAccountLeft, onAuthChange, pickupNumbers, session, subscribeCarline,
} from '../api/connect';
import { arrivalTime } from '../carline/driveTime';
import { currentSpot } from '../carline/location';
import { ON_WAY_REFRESH_MS, canSayOnTheWay } from '../carline/onTheWay';
import { hoursLabel } from '../carline/time';
import { carScreen, parseAction, type CarState } from './screen';

const REFRESH_MS = 30_000;  // in case a live update is missed

async function load(): Promise<CarState> {
  if (!live) return { kind: 'offline' };
  const me = await session();
  if (!me) return { kind: 'signed-out' };
  if (me.pending) return { kind: 'pending' };
  const [kids, pickups, config, onWay, numbers] = await Promise.all([
    myPickupChildren(), carlineToday(), carlineConfig().catch(() => null), carlineOnWayMine().catch(() => []), pickupNumbers().catch(() => ({} as Record<string, string>)),
  ]);
  return {
    kind: 'parent',
    kids: kids.map((k) => ({ id: k.id, firstName: k.firstName, lastName: k.lastName, number: numbers[k.id] ?? null })),
    pickups,
    hours: config ? hoursLabel(config.start, config.end) : undefined,
    line: config?.line.state,
    canSay: canSayOnTheWay(config?.line),
    onWay: onWay.filter((w) => w.mine),
  };
}

/** "I'm on my way" for these children: how long the drive takes is worked out here, and only the time is sent. */
async function sayOnMyWay(ids: string[]) {
  const [config, at] = await Promise.all([carlineConfig(), currentSpot("to work out when you'll get to school")]);
  if (config.latitude == null || config.longitude == null) throw new Error("The school hasn't set where the car line is yet.");
  const { eta, source } = await arrivalTime(at, { latitude: config.latitude, longitude: config.longitude });
  await carlineOnMyWay(ids, eta, source);
}

if (CarPlay) {
  const car = CarPlay;
  AppRegistry.registerComponent('carplay', () => () => null);

  // Looks can come back in any order: one asked for before what's shown, or before a check-in, is dropped.
  let asked = 0, shown = 0;
  let coming: { studentId: string; updatedAt?: string }[] = [];   // yours on the way, as last shown
  const refresh = async () => {
    const look = ++asked;
    const state = await load().catch((e): CarState => ({ kind: 'error', message: e?.message ?? String(e) }));
    if (look <= shown) return;
    shown = look;
    car.setScreen(carScreen(state));
    coming = state.kind === 'parent' ? state.onWay ?? [] : [];
  };

  const act = async (id: string) => {
    const action = parseAction(id);
    try {
      if (action && 'checkIn' in action) await carlineAnnounce(action.checkIn, await currentSpot());
      else if (action && 'onWay' in action) await sayOnMyWay(action.onWay);
      else if (action && 'notComing' in action) await carlineOnMyWayCancel(action.notComing);
      else if (action) await carlineCancel(action.cancel);
    } catch (e: any) {
      await car.showAlert(e?.message ?? "That didn't go through. Try again.");
    }
    shown = asked;
    await refresh();
  };

  let stop: (() => void) | null = null;
  const start = () => {
    stop?.();
    const offLive = subscribeCarline(refresh);
    const offAuth = onAuthChange(refresh);
    const offLeft = onAccountLeft(() => { shown = asked; coming = []; });   // a look for the last family is dropped too
    const timer = setInterval(async () => {
      const old = coming.filter((w) => Date.now() - Date.parse(w.updatedAt ?? '') >= ON_WAY_REFRESH_MS);
      if (old.length && AppState.currentState === 'active') await sayOnMyWay(old.map((w) => w.studentId)).catch(() => {});   // the last time stays
      refresh();
    }, REFRESH_MS);
    stop = () => { offLive(); offAuth(); offLeft(); clearInterval(timer); };
    refresh();
  };

  car.addListener('onConnect', start);
  car.addListener('onDisconnect', () => { stop?.(); stop = null; });
  car.addListener('onSelect', ({ id }) => { act(id); });
  if (car.isConnected()) start();  // CarPlay connected before this file loaded
}
