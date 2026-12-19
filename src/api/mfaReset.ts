/**
 * Lost my authenticator (migration …_mfa_reset.sql): the person asks from the "Verify it's you" card, and holders of
 * Reset authenticators (`mfa.reset`: directors, Administrator, IT) check it's them in person or by phone, then reset it:
 * every authenticator on the account goes and it's signed out everywhere. Internal API implementation; screens import
 * the connect facade.
 */
import { live, rpc } from './client';
import { current } from './session';

export type ResetMethod = 'in_person' | 'phone_call' | 'video_call';
export const RESET_METHODS: [ResetMethod, string][] = [['in_person', 'In person'], ['phone_call', 'A phone call'], ['video_call', 'A video call']];

export type MfaResetRequest = {
  id: string; personId: string; name: string; email: string | null; role: string | null; director: boolean; note: string;
  status: 'open' | 'done' | 'declined'; method: ResetMethod | null; staffNote: string; createdAt: string;
  handledAt: string | null; handledBy: string | null; factors: number;
};

const demo = () => new Error('This needs the school server; this build is running on demo data.');

/** Ask the school to reset my authenticator. */
export async function requestMfaReset(note = ''): Promise<void> {
  if (!live) throw demo();
  await rpc('mfa_reset_request', { p_note: note.trim() });
}

/** My open request, if any. */
export async function myMfaReset(): Promise<{ id: string; createdAt: string } | null> {
  if (!live || !current) return null;
  return ((await rpc('mfa_reset_mine')) as unknown as { id: string; createdAt: string } | null) ?? null;
}

export async function cancelMfaReset(): Promise<void> {
  if (!live) throw demo();
  await rpc('mfa_reset_cancel');
}

/** Open requests, and with `all` the last 90 days' handled ones (`mfa.reset`). */
export async function mfaResets(all = false): Promise<MfaResetRequest[]> {
  if (!live || !current) return [];
  return ((await rpc('mfa_resets_list', { p_all: all })) as unknown as MfaResetRequest[]) ?? [];
}

/** Reset their authenticator, once you've checked it's them. */
export async function resetMfa(personId: string, method: ResetMethod, note = ''): Promise<void> {
  if (!live) throw demo();
  await rpc('mfa_reset_do', { p_person: personId, p_method: method, p_note: note.trim() });
}

export async function declineMfaReset(id: string, note = ''): Promise<void> {
  if (!live) throw demo();
  await rpc('mfa_reset_decline', { p_id: id, p_note: note.trim() });
}
