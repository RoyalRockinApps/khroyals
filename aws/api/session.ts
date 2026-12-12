/**
 * Who is calling, set for one transaction the way PostgREST sets it, so auth.uid(), auth.jwt() ->> 'aal' and every RLS
 * policy see the same thing as on Supabase.
 */
import type { OutboxMessage, Tx } from './db';

export type Caller =
  | { role: 'anon' }
  | { role: 'authenticated'; uid: string; aal: 'aal1' | 'aal2'; session?: string; authTime?: number }
  | { role: 'service_role' };

export const signedIn = (c: Caller) => c.role !== 'anon';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What PostgREST would set from the request for app.check_request: this device's proof and the path. */
export type RequestInfo = { proof?: string; path?: string };

/**
 * Switches the transaction to the caller: their role, their claims, the public schema and a time limit. A signed-in
 * caller's request then goes through app.check_request, as PostgREST's db-pre-request does on Supabase: one sign-in
 * per account, and a token only with its device's proof.
 */
export async function actAs(tx: Tx, caller: Caller, request: RequestInfo = {}): Promise<void> {
  let sub = '';
  let claims: Record<string, unknown> = { role: caller.role };
  if (caller.role === 'authenticated') {
    if (!UUID.test(caller.uid)) throw new Error('A signed-in caller needs a profile id');
    sub = caller.uid;
    claims = {
      sub, role: caller.role, aal: caller.aal,
      ...(caller.session ? { origin_jti: caller.session } : {}),
      ...(caller.authTime ? { auth_time: caller.authTime } : {}),
    };
  }
  await tx.query(
    `select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true),
            set_config('request.headers', $4, true), set_config('request.path', $5, true),
            set_config('search_path', 'public', true), set_config('statement_timeout', '15s', true),
            set_config('role', $3, true)`,
    [sub, JSON.stringify(claims), caller.role, JSON.stringify(request.proof ? { 'x-device-proof': request.proof } : {}), request.path ?? ''],
  );
  if (caller.role === 'authenticated') await tx.query(`select app.check_request()`);
}

/** Takes what this transaction left in the outbox, as the service role, before it commits (sent after it does). */
export async function takeOutbox(tx: Tx): Promise<OutboxMessage[]> {
  await tx.query(`select set_config('role', 'service_role', true)`);
  return tx.query<OutboxMessage>(`select kind, target, body from aws.drain()`);
}
