/**
 * The car line on CarPlay. Loaded by index.js before anything renders: CarPlay can launch the
 * app without its phone screen, and then native code starts JavaScript with the empty "carplay"
 * component registered here, so this file is all that runs. Uses the same sign-in and car line
 * functions as the phone (src/api/connect.ts): checking in sends the phone's location, which
 * the server checks against the pickup spot and hours.
 */
import { AppRegistry } from 'react-native';
import CarPlay from '../../modules/carplay';
import {
  carlineAnnounce, carlineCancel, carlineConfig, carlineToday, live, myPickupChildren, onAccountLeft, onAuthChange, pickupNumbers, session, subscribeCarline,
} from '../api/connect';
import { currentSpot } from '../carline/location';
import { hoursLabel } from '../carline/time';
import { carScreen, parseAction, type CarState } from './screen';

const REFRESH_MS = 30_000;  // in case a live update is missed

async function load(): Promise<CarState> {
  if (!live) return { kind: 'offline' };
  const me = await session();
  if (!me) return { kind: 'signed-out' };
  if (me.pending) return { kind: 'pending' };
  const [kids, pickups, config, numbers] = await Promise.all([
    myPickupChildren(), carlineToday(), carlineConfig().catch(() => null), pickupNumbers().catch(() => ({} as Record<string, string>)),
  ]);
  return {
    kind: 'parent',
    kids: kids.map((k) => ({ id: k.id, firstName: k.firstName, lastName: k.lastName, number: numbers[k.id] ?? null })),
    pickups,
    hours: config ? hoursLabel(config.start, config.end) : undefined,
    line: config?.line.state,
  };
}

if (CarPlay) {
  const car = CarPlay;
  AppRegistry.registerComponent('carplay', () => () => null);

  // Looks can come back in any order: one asked for before what's shown, or before a check-in, is dropped.
  let asked = 0, shown = 0;
  const refresh = async () => {
    const look = ++asked;
    const state = await load().catch((e): CarState => ({ kind: 'error', message: e?.message ?? String(e) }));
    if (look <= shown) return;
    shown = look;
    car.setScreen(carScreen(state));
  };

  const act = async (id: string) => {
    const action = parseAction(id);
    try {
      if (action && 'checkIn' in action) await carlineAnnounce(action.checkIn, await currentSpot());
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
    const offLeft = onAccountLeft(() => { shown = asked; });   // a look for the last family is dropped too
    const timer = setInterval(refresh, REFRESH_MS);
    stop = () => { offLive(); offAuth(); offLeft(); clearInterval(timer); };
    refresh();
  };

  car.addListener('onConnect', start);
  car.addListener('onDisconnect', () => { stop?.(); stop = null; });
  car.addListener('onSelect', ({ id }) => { act(id); });
  if (car.isConnected()) start();  // CarPlay connected before this file loaded
}
