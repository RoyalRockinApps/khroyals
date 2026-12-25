/**
 * The app is for approved accounts only (src/AccountGate.tsx covers it otherwise). Where someone
 * stands: still checking, signed out, signed in but waiting for the office's approval, choosing whether this computer
 * links to their phone or takes the sign-in over (src/api/oneSession.ts), signed in but the server can't say whether
 * they're approved ('unknown': covered until it does, or this phone's own copy may be believed, src/api/offline.ts), or in.
 * No app imports, so tests run it.
 */
export type Gate = 'checking' | 'out' | 'waiting' | 'device' | 'unknown' | 'in';

export const gateFor = (person: { pending?: boolean } | null, choosing = false): Gate =>
  (!person ? 'out' : person.pending ? 'waiting' : choosing ? 'device' : 'in');

/** The same when the server didn't answer, from what the phone knows (offlineAccount). Never in without a known person. */
export const gateOffline = (known: { signedIn: boolean; person: { pending?: boolean } | null }, choosing = false): Gate =>
  (known.signedIn && !known.person ? 'unknown' : gateFor(known.person, choosing));

/**
 * While waiting for approval, the school's public screens can be opened from the waiting screen (ROADMAP → Clean
 * start, 4b): what signed-out visitors may read anyway, nothing with other people's information. The welcome screen
 * lifts only on these paths and comes back on any other (the tabs, a link to another screen).
 */
export const BROWSE_WHILE_WAITING: readonly { path: string; label: string }[] = [
  { path: '/calendar', label: 'Calendar' },
  { path: '/royal-news', label: 'Newsletter' },  // shown with the school's own name (SCHOOL.newsName)
  { path: '/news', label: 'News' },
  { path: '/handbook', label: 'Handbook' },
  { path: '/about', label: 'About the school' },
];

/**
 * The car line on a TV (app/tv.tsx) needs nobody signed in, so the welcome screen lifts on it: it shows only a code until
 * someone at school types it, then the board and nothing else. Only this one path, and only in a browser.
 */
export const isTvPage = (path: string, web: boolean): boolean => web && path === '/tv';

export const browsable = (path: string): boolean =>
  BROWSE_WHILE_WAITING.some((b) => path === b.path || path.startsWith(`${b.path}/`));
