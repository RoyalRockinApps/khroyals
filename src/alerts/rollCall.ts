/**
 * A critical alert's roll call, sorted for the senders: who needs help (soonest first, so
 * the longest waiting is on top), who hasn't answered (whoever the push didn't reach first) and
 * who's safe (by name), and which list to open first. No app imports, so tests run it.
 */
import type { AlertStatusRow } from '../api/types';

export type RollCallTab = AlertStatusRow['status'];

const byName = (a: AlertStatusRow, b: AlertStatusRow) => a.name.localeCompare(b.name);
/** Whether the alert's push got nowhere: these people need another way. */
const unreached = (r: AlertStatusRow) => r.phone === 'failed' || r.phone === 'none' || r.phone === 'unknown';
const byTime = (a: AlertStatusRow, b: AlertStatusRow) => (a.updatedAt ?? '').localeCompare(b.updatedAt ?? '') || byName(a, b);

export function rollCall(rows: AlertStatusRow[]) {
  const groups: Record<RollCallTab, AlertStatusRow[]> = {
    help: rows.filter((r) => r.status === 'help').sort(byTime),
    none: rows.filter((r) => r.status === 'none').sort((a, b) => Number(unreached(b)) - Number(unreached(a)) || byName(a, b)),
    safe: rows.filter((r) => r.status === 'safe').sort(byName),
  };
  /** Open on Need help when someone does, else on who hasn't answered, else on Safe. */
  const first: RollCallTab = groups.help.length ? 'help' : groups.none.length ? 'none' : 'safe';
  return { groups, first };
}

const PHONE = {
  passed: 'Push sent', waiting: 'Push on its way', unknown: "Push not confirmed", failed: "Push didn't get through", none: 'No phone set up for alerts',
} as const;

/** How far the alert's push got on this person's phone. Null for whoever sent it, whose own phone gets none. */
export const phoneLine = (r: Pick<AlertStatusRow, 'phone'>): string | null => (r.phone ? PHONE[r.phone] : null);

/** Above the people who haven't answered: how many the push never reached, and what to do about the rest. A push that was
 *  sent isn't an answer, and the app is never the only way to check on someone. */
export function noAnswerHelp(rows: AlertStatusRow[]): string | null {
  const quiet = rows.filter((r) => r.status === 'none');
  if (!quiet.length) return null;
  const lost = quiet.filter(unreached).length;
  const sent = quiet.some((r) => r.phone === 'passed');
  return [
    lost > 0 && `The alert's push isn't known to have reached ${lost === quiet.length ? (lost === 1 ? 'this phone' : 'any of these phones') : `${lost} of these ${quiet.length} phones`}.`,
    sent && '"Push sent" means Apple or Google took it for their phone, not that it rang or that they saw it.',
    "Don't wait on the app: check on them by radio, by phone or in person, as the school's emergency plan says.",
  ].filter(Boolean).join(' ');
}
