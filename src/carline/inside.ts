/** The display where children line up (app/carline-inside.tsx): who's next, in words as well as colors. No app imports, so tests run it. */
import { comingIn } from './onTheWay';

type Row = { name: string; state: 'line' | 'coming' | 'none'; since: string | null; eta: string | null };

export const INSIDE = {
  line: { title: 'YOUR CAR IS HERE', icon: 'car-sport' },
  coming: { title: 'ON THE WAY', icon: 'navigate' },
  none: { title: 'NOT YET', icon: 'time' },
} as const;

/** Cars in line first, in the order they came; then on the way, soonest first; then the rest as sent (by last name). */
export function insideGroups<T extends Row>(rows: T[]): { state: Row['state']; rows: T[] }[] {
  const at = (t: string | null) => (t ? Date.parse(t) : 0);
  const of = (state: Row['state']) => rows.filter((r) => r.state === state);
  return [
    { state: 'line' as const, rows: of('line').sort((a, b) => at(a.since) - at(b.since)) },
    { state: 'coming' as const, rows: of('coming').sort((a, b) => at(a.eta) - at(b.eta)) },
    { state: 'none' as const, rows: of('none') },
  ].filter((g) => g.rows.length);
}

/** What a child's tile says under their name. */
export const insideWords = (r: Row, now = Date.now()) => (r.state === 'line' ? 'Go to the car line' : r.state === 'coming' && r.eta ? comingIn(r.eta, now) : 'Not yet');

/** Which class or grades the display shows, from its address (?section=… or ?grades=3,4). */
export function insideChoice(section?: string, grades?: string): { section: string } | { grades: number[] } | null {
  if (section) return { section };
  const list = (grades ?? '').split(',').filter((g) => /^-?\d{1,2}$/.test(g)).map(Number);
  return list.length ? { grades: list } : null;
}
