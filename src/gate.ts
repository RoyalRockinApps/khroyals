/**
 * The app is for approved accounts only (src/AccountGate.tsx covers it otherwise). Where someone
 * stands: still checking, signed out, signed in but waiting for the office's approval, choosing whether this computer
 * links to their phone or takes the sign-in over (src/api/oneSession.ts), or in.
 * No app imports, so tests run it.
 */
export type Gate = 'checking' | 'out' | 'waiting' | 'device' | 'in';

export const gateFor = (person: { pending?: boolean } | null, choosing = false): Gate =>
  (!person ? 'out' : person.pending ? 'waiting' : choosing ? 'device' : 'in');
