/**
 * Who gets in without the school's server (src/AccountGate.tsx, session.ts): only an account the server itself said is
 * approved, on the phone still signed in to it, for OFFLINE_DAYS since it last said so. It sees what this phone keeps;
 * everything else needs the server, which decides again on every request. No app imports, so tests run it.
 */
export const OFFLINE_DAYS = 7;
/** How long opening the app waits for a sign-in to be renewed before going on with what the phone keeps. */
export const RENEW_PATIENCE = 2_000;

const DAY = 24 * 3600_000;

/** `confirmedAt`: when the server last gave this account's own profile. A phone's clock set back doesn't add days. */
export const stillApproved = (confirmedAt: number, now: number): boolean =>
  confirmedAt > 0 && now - confirmedAt < OFFLINE_DAYS * DAY && confirmedAt - now < DAY;

/** Where Supabase keeps the sign-in on the device: its own default, so changing this would sign everyone out. */
export const signInKeyFor = (url: string): string => `sb-${new URL(url).hostname.split('.')[0]}-auth-token`;

/** Whose sign-in that is, read without the network (one that ran out is still theirs), or null for nobody. */
export function signedInAs(stored: string | null): { id: string; email?: string } | null {
  if (!stored) return null;
  try {
    const { user } = JSON.parse(stored) as { user?: { id?: unknown; email?: unknown } };
    return typeof user?.id === 'string' && user.id ? { id: user.id, ...(typeof user.email === 'string' ? { email: user.email } : null) } : null;
  } catch { return null; }
}

/** The promise's answer, or null when it takes longer than `ms` (it carries on by itself). */
export async function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([p, new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), ms); })]);
  } finally { clearTimeout(timer); }
}
