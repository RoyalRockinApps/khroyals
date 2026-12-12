/**
 * The proof a signed-in device sends with every request (supabase/migrations/…_one_session.sql): the sign-in's
 * session id and the time, signed with the secret only this device holds. A copied token is useless without it.
 * Pure, so the database test checks the app's proofs against the server's check.
 */
import { hmac } from '@noble/hashes/hmac';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils';

export const PROOF_HEADER = 'x-device-proof';

/** What's signed: "<session id>.<unix seconds>". */
export const proofMessage = (sessionId: string, seconds: number) => `${sessionId}.${seconds}`;

/** HMAC-SHA256 of a message with a hex key, in hex. */
export const hmacHex = (keyHex: string, message: string) => bytesToHex(hmac(sha256, hexToBytes(keyHex), utf8ToBytes(message)));

/** The header's value: "<seconds>.<hex signature>". */
export const proofValue = (seconds: number, signatureHex: string) => `${seconds}.${signatureHex}`;

/** The sign-in a Supabase (session_id) or Cognito (origin_jti) access token belongs to; null for the publishable key. */
export function sessionIdOf(token: string | null | undefined): string | null {
  const part = token?.split('.')[1];
  if (!part) return null;
  try {
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const json = typeof atob === 'function' ? atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)) : Buffer.from(b64, 'base64').toString('utf8');
    const claims = JSON.parse(json);
    const id = claims.session_id ?? claims.origin_jti;
    return typeof id === 'string' && id ? id : null;
  } catch {
    return null;
  }
}

/** Answers that mean this device's sign-in is over (PT401 from app.check_request). */
export const SIGNED_OUT_REASONS = ['session_replaced', 'device_proof', 'session_unclaimed', 'link_ended'] as const;
export type SignedOutReason = (typeof SIGNED_OUT_REASONS)[number];
export function signedOutReason(status: number, body: string): SignedOutReason | null {
  if (status !== 401) return null;
  try {
    const message = JSON.parse(body)?.message;
    return (SIGNED_OUT_REASONS as readonly string[]).includes(message) ? (message as SignedOutReason) : null;
  } catch {
    return null;
  }
}

/** What to tell the person whose sign-in ended. */
export const signedOutText = (r: SignedOutReason) =>
  r === 'link_ended'
    ? "This computer's link to your phone ended. To use it again, get a new code on your phone: My profile → Use on a computer."
    : r === 'session_replaced'
    ? 'You were signed out because your account signed in on another phone or computer. Only one can be signed in at a time.'
    : 'You were signed out to keep your account safe. Sign in again on this device.';
