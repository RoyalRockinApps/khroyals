/**
 * Critical alerts in a web browser. The web app gets no pushes, so it only hears of an alert while it's open in a tab
 * (the live connection). Then, besides the full-screen alert on the page, a new alert or its all clear:
 * - shows as the browser's own notification, when the person allowed it (Profile → Emergency alerts), so it pops up
 *   even while they're in another tab or app; it stays until they click it, where the browser allows;
 * - plays a short alarm tone (browsers allow sound once the person has used the page);
 * - flashes the tab's title until they come back to it.
 * A closed tab gets nothing: staff get alerts with the app closed on their phone.
 */
import { Platform } from 'react-native';

export type WebNotifyPermission = 'granted' | 'denied' | 'default' | 'unsupported';

type BrowserNotification = { onclick: (() => void) | null; close: () => void };
type NotificationApi = {
  permission: 'granted' | 'denied' | 'default';
  requestPermission: () => Promise<'granted' | 'denied' | 'default'>;
  new (title: string, opts: { body?: string; tag?: string; requireInteraction?: boolean; renotify?: boolean }): BrowserNotification;
};

const api = (): NotificationApi | null =>
  Platform.OS === 'web' && typeof window !== 'undefined' && 'Notification' in window
    ? (window as unknown as { Notification: NotificationApi }).Notification : null;

/** May this browser show the app's notifications? */
export function webNotifyPermission(): WebNotifyPermission {
  return api()?.permission ?? 'unsupported';
}

/** Ask to show notifications (the browser asks once; after "Block" only its site settings change it). */
export async function askWebNotify(): Promise<WebNotifyPermission> {
  const N = api();
  if (!N) return 'unsupported';
  try { return await N.requestPermission(); } catch { return N.permission; }
}

/** A new alert (or its all clear) while the app is open in this browser. */
export function webAlert(title: string, body: string, tag: string, opts: { urgent?: boolean } = {}) {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  const N = api();
  if (N?.permission === 'granted') {
    try {
      const n = new N(title, { body, tag, requireInteraction: !!opts.urgent, renotify: true });
      n.onclick = () => { window.focus(); n.close(); };
    } catch { /* some mobile browsers only notify from a service worker */ }
  }
  tone(opts.urgent ? 3 : 1);
  flashTitle(title);
}

/** A few short beeps through the page's audio. */
function tone(beeps: number) {
  try {
    const Ctx = (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext
      ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    ctx.resume?.().catch(() => {});
    for (let i = 0; i < beeps; i++) {
      const start = ctx.currentTime + i * 0.45;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.3, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.3);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.32);
    }
    setTimeout(() => { ctx.close?.().catch(() => {}); }, beeps * 450 + 500);
  } catch { /* no sound: the page and the notification still show it */ }
}

let flashing: (() => void) | null = null;

/** While the tab isn't in front, its title takes turns with the alert's, until they come back to it. */
function flashTitle(text: string) {
  if (document.visibilityState === 'visible') return;
  flashing?.();
  const original = document.title;
  let on = false;
  const timer = setInterval(() => { document.title = (on = !on) ? `⚠️ ${text}` : original; }, 1000);
  const stop = () => {
    clearInterval(timer);
    document.title = original;
    document.removeEventListener('visibilitychange', back);
    flashing = null;
  };
  const back = () => { if (document.visibilityState === 'visible') stop(); };
  document.addEventListener('visibilitychange', back);
  flashing = stop;
}
