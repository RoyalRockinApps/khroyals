/**
 * What the critical alert send screen says about who it reaches with the app closed (`alert_reach`). An alert fills the
 * screen of anyone with the app open, and of everyone else as soon as they open it; with the app in the background or
 * closed, only a push reaches the phone, and only phones the app has registered get pushes. The counts are of everyone else
 * it goes to: the sender's own phone gets no push. Set up isn't received, and received isn't answered (the roll call), so
 * nothing here promises that a phone rings, least of all when the counts couldn't be read. No app imports, so tests run it.
 */
export type Reach = { people: number; phones: number };
/** Still asking, couldn't find out (tried again by itself), or the counts. */
export type ReachState = 'checking' | 'unknown' | Reach;

/** The server's answer. Anything but two sensible counts is unknown, never zero. */
export function toReach(r: unknown): ReachState {
  const { people, phones } = (r ?? {}) as { people?: unknown; phones?: unknown };
  const count = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0;
  return count(people) && count(phones) ? { people, phones: Math.min(phones, people) } : 'unknown';
}

const others = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;
const REST = 'see it full screen as soon as they open the app';

/** The line above the Send button, and whether it's a warning. */
export function reachLine(r: ReachState): { text: string; warn: boolean } {
  if (r === 'checking') return { warn: false, text: 'Checking how many phones can get it with the app closed…' };
  if (r === 'unknown') return { warn: true, text: `Couldn't check how many phones can get it with the app closed, so don't count on every phone ringing. You can still send it: people with the app open see it, and the rest ${REST}.` };
  if (r.people === 0) return { warn: true, text: 'Nobody else gets it: there are no other teachers or staff with an account, and no substitutes on duty.' };
  if (r.phones === 0) return { warn: true, text: `None of the ${others(r.people)} it goes to have a phone set up to get it with the app closed. It only shows for people with the app open; the rest ${REST}.` };
  if (r.phones < r.people) return { warn: true, text: `${r.phones} of the ${others(r.people)} it goes to have a phone set up to get it with the app closed. The rest ${REST}.` };
  return { warn: false, text: r.people === 1 ? 'The 1 person it goes to has a phone set up to get it with the app closed.' : `All ${others(r.people)} it goes to have a phone set up to get it with the app closed.` };
}

/** The "Send this critical alert?" question's text: the same count, and where to see who really got it. */
export const confirmText = (r: ReachState): string =>
  `${reachLine(r).text}\n\nA phone that's off or has no connection won't ring. The roll call shows who has answered.`;

/** What to say when sending failed. Unless the school's database refused it, the alert may be out all the same: never send
 *  it twice blindly. */
export const sendTrouble = (message: string, refused: boolean): string => refused
  ? `This alert didn't go out. ${message}`
  : "The school's server didn't confirm this alert, so it may not have gone out. Check your connection, then look in Alerts before you send it again.";
