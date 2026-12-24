/** Car line times, with no app imports (so CarPlay's screen logic and tests can use them). Grades: src/comms/grades.ts. */
import { schoolMinutes } from '../calendar/past';

export const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

/** "14:45" → "2:45". */
const hm12 = (hm: string) => { const [h, m] = hm.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')}`; };
/** Pickup hours like "2:45–3:30 PM". */
export const hoursLabel = (start: string, end: string) => `${hm12(start)}–${hm12(end)} ${Number(end.split(':')[0]) >= 12 ? 'PM' : 'AM'}`;

export const minutesSince = (iso: string, now = Date.now()) => Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));

/**
 * Milliseconds until the line opens or closes by itself, on the school's clock; null when it won't today (it's over, or
 * staff opened it for the rest of the day). Never under 15 seconds, so a phone whose clock is a little fast asks again
 * until the school agrees.
 */
export function untilLineChanges(c: { end: string; line: { state: 'open' | 'early' | 'closed'; opensAt?: string; openedNow?: boolean } }, now = Date.now()): number | null {
  const at = (ms: number) => Math.max(15_000, ms + 1000);
  if (c.line.state === 'early') return c.line.opensAt ? at(Date.parse(c.line.opensAt) - now) : null;
  if (c.line.state === 'closed' || c.line.openedNow) return null;
  const [h, m] = c.end.split(':').map(Number);
  return at((h * 60 + m - schoolMinutes(new Date(now))) * 60_000 - (now % 60_000));
}
