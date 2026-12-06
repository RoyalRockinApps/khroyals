/**
 * "I'm on my way" on the car line: when the button shows, the arrival time worked out without Apple Maps, and how the
 * time reads to parents and staff. No app imports, so tests run it (tests/carline-on-way.test.ts).
 * The server keeps the same rules (supabase/migrations/…_carline_on_my_way.sql).
 */

/** Parents can say they're on the way from this long before the line opens (the server refuses earlier). */
export const ON_WAY_EARLY_MINUTES = 60;

/** An "on the way" stays on the board this long after its time, then drops off (as on the server). */
export const ON_WAY_KEEP_MINUTES = 30;

/** While the Car Line screen is open, the arrival time is worked out again this often. */
export const ON_WAY_REFRESH_MS = 2 * 60_000;

/** The button shows while the line is open, and in the hour before it opens on a school day. */
export function canSayOnTheWay(line: { state: 'open' | 'early' | 'closed'; opensAt?: string } | undefined, now = Date.now()): boolean {
  if (!line || line.state === 'closed') return false;
  if (line.state === 'open') return true;
  return !line.opensAt || Date.parse(line.opensAt) - now <= ON_WAY_EARLY_MINUTES * 60_000;
}

/** Metres between two points on the map (as the crow flies). */
export function metresBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Roads wind: the drive is about this much longer than the straight line. */
const ROAD_FACTOR = 1.35;
/** Town driving (about 25 mph with lights and stops) for the first 5 km, then faster roads (about 45 mph). */
const TOWN_M = 5000;
const TOWN_SPEED = 11.2;
const ROAD_SPEED = 20;

/**
 * Minutes to drive this far (straight-line metres) when Apple Maps can't say: Android, the web, or no route. Rounded
 * up, plus a minute to pull in, so it errs late rather than early.
 */
export function estimateMinutes(straightMetres: number): number {
  const road = Math.max(0, straightMetres) * ROAD_FACTOR;
  const seconds = Math.min(road, TOWN_M) / TOWN_SPEED + Math.max(0, road - TOWN_M) / ROAD_SPEED;
  return Math.ceil(seconds / 60) + 1;
}

/** Minutes until the arrival time: never below zero. */
export const minutesUntil = (eta: string, now = Date.now()) => Math.max(0, Math.ceil((Date.parse(eta) - now) / 60_000));

/** "6 min" ("1 h 5 min" when it's further off), or "Any minute" once the time is here or past. */
export function comingIn(eta: string, now = Date.now()): string {
  const m = minutesUntil(eta, now);
  if (m < 1) return 'Any minute';
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}

/** Soonest first, leaving out ones half an hour past their time (between reloads). */
export function comingOrder<T extends { eta: string }>(rows: T[], now = Date.now()): T[] {
  return rows.filter((r) => Date.parse(r.eta) > now - ON_WAY_KEEP_MINUTES * 60_000)
    .sort((a, b) => Date.parse(a.eta) - Date.parse(b.eta));
}

/** Where the time came from, for the parent: Apple Maps' driving time, or the app's estimate. */
export const sourceLabel = (source: 'maps' | 'estimate') => (source === 'maps' ? 'Apple Maps, with traffic' : 'estimated from your distance');
