/**
 * Clean start (ROADMAP → Clean start): the whitelist of emails that may make an account, the role new people pick and
 * the office approves, and support mode. Internal API implementation; screens import the connect facade.
 */
import { live, rpc } from './client';
import { current } from './session';

/** What a new person may ask to be. Admin roles and duties are given, never asked for (ROLES.md). */
export const ASKABLE_ROLES = ['parent', 'teacher', 'staff', 'family', 'substitute'] as const;
export type AskableRole = (typeof ASKABLE_ROLES)[number];
export const ASKABLE_LABELS: Record<AskableRole, { label: string; sub: string }> = {
  parent: { label: 'Parent', sub: 'A mom or dad of a student here' },
  teacher: { label: 'Teacher', sub: 'You teach a class here' },
  staff: { label: 'Staff', sub: 'You work at the school, not teaching a class' },
  family: { label: 'Family', sub: 'A grandparent or relative who picks up or visits' },
  substitute: { label: 'Substitute', sub: 'You cover classes when a teacher is out' },
};

export type RoleRequestStatus = 'waiting' | 'approved' | 'changed' | 'declined';
export type MyRoleRequest = {
  id: string; role: AskableRole; status: RoleRequestStatus; askedAt: string;
  decidedAt: string | null; decidedRole: string | null; reason: string | null;
};
export type WaitingRequest = { id: string; userId: string; role: AskableRole; note: string; askedAt: string };
export type AllowedEmail = {
  email: string; firstName: string; lastName: string; role: string | null; tier: string | null; note: string;
  addedAt: string; usedAt: string | null; addedBy: string | null;
};
export type Whitelist = { on: boolean; entries: AllowedEmail[] };
export type SupportStatus = { allowed: boolean; until: string | null };

const demo = () => new Error('This needs the school server; this build is running on demo data.');

/** The caller's latest role request (null when they haven't asked). */
export async function myRoleRequest(): Promise<MyRoleRequest | null> {
  if (!live || !current) return null;
  return ((await rpc('my_role_request')) as unknown as MyRoleRequest | null) ?? null;
}

export async function askForRole(role: AskableRole, note = ''): Promise<void> {
  if (!live) throw demo();
  await rpc('role_request', { p_role: role, p_note: note.trim() });
}

/** Waiting requests, oldest first (people.approve). */
export async function roleRequestsWaiting(): Promise<WaitingRequest[]> {
  if (!live || !current) return [];
  return ((await rpc('role_requests_waiting')) as unknown as WaitingRequest[]) ?? [];
}

/** Approve as asked or as another role (`role`), or decline (`role` null, with a reason). */
export async function decideRoleRequest(id: string, role: AskableRole | null, reason = ''): Promise<void> {
  if (!live) throw demo();
  await rpc('role_request_decide', { p_id: id, p_role: role, p_reason: reason.trim() || null });
}

export async function whitelist(): Promise<Whitelist> {
  if (!live || !current) return { on: false, entries: [] };
  return (await rpc('allowed_emails_list')) as unknown as Whitelist;
}

/** `tier` and `note`: what the entry already has, when it's on the list (they're replaced by what's sent). */
export async function saveAllowedEmail(e: { email: string; firstName?: string; lastName?: string; role: string; tier?: string | null; note?: string }) {
  if (!live) throw demo();
  await rpc('allowed_email_save', {
    p_email: e.email, p_first: e.firstName ?? '', p_last: e.lastName ?? '', p_role: e.role ?? null, p_tier: e.tier ?? null, p_note: e.note ?? '',
  });
}

export async function removeAllowedEmail(email: string) {
  if (!live) throw demo();
  await rpc('allowed_email_remove', { p_email: email });
}

/** Many at once, all or nothing; returns how many. */
export async function importAllowedEmails(rows: { email: string; firstName?: string; lastName?: string; role: string }[]): Promise<number> {
  if (!live) throw demo();
  return Number(await rpc('allowed_emails_import', { p_rows: rows }));
}

export async function setWhitelistOn(on: boolean) {
  if (!live) throw demo();
  await rpc('whitelist_set', { p_on: on });
}

// ---------------------------------------------------------------- support mode

let supportUntil: string | null = null;
const listeners = new Set<(until: string | null) => void>();
const tell = (u: string | null) => { supportUntil = u; listeners.forEach((f) => f(u)); };

/** Until when support mode is on, as last heard (null when off); `onSupportChange` tells the banner. */
export const supportModeUntil = () => (supportUntil && Date.parse(supportUntil) > Date.now() ? supportUntil : null);
export function onSupportChange(f: (until: string | null) => void) { listeners.add(f); return () => { listeners.delete(f); }; }

export async function supportStatus(): Promise<SupportStatus> {
  if (!live || !current) return { allowed: false, until: null };
  const who = current.id;
  const s = (await rpc('support_status')) as unknown as SupportStatus;
  if (current?.id !== who) return { allowed: false, until: null };
  if (s.until !== supportUntil) tell(s.until);
  return s;
}

/** On for an hour (needs the authenticator code: MFA_REQUIRED until verified) or off. */
export async function setSupportMode(on: boolean): Promise<string | null> {
  if (!live) throw demo();
  const who = current?.id;
  const until = ((await rpc('support_mode', { p_on: on })) as string | null) ?? null;
  if (current?.id === who) tell(until);
  return until;
}

/** The account has left this phone: no banner for the next person (on the server it ended with the sign-in). */
export function forgetSupportMode() { if (supportUntil) tell(null); }

/** Signing out ends it (the server also ties it to this sign-in). */
export async function endSupportMode() {
  if (!supportUntil) return;
  await setSupportMode(false).catch(() => tell(null));
}
