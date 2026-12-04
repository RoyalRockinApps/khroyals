/**
 * Who is calling, set for one transaction the way PostgREST sets it, so auth.uid(), auth.jwt() ->> 'aal' and every RLS
 * policy see the same thing as on Supabase.
 */
import type { OutboxMessage, Tx } from './db';

export type Caller =
  | { role: 'anon' }
  | { role: 'authenticated'; uid: string; aal: 'aal1' | 'aal2' }
  | { role: 'service_role' };

export const signedIn = (c: Caller) => c.role !== 'anon';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Switches the transaction to the caller: their role, their claims, the public schema and a time limit. */
export async function actAs(tx: Tx, caller: Caller): Promise<void> {
  let sub = '';
  let claims: Record<string, string> = { role: caller.role };
  if (caller.role === 'authenticated') {
    if (!UUID.test(caller.uid)) throw new Error('A signed-in caller needs a profile id');
    sub = caller.uid;
    claims = { sub, role: caller.role, aal: caller.aal };
  }
  await tx.query(
    `select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true),
            set_config('search_path', 'public', true), set_config('statement_timeout', '15s', true),
            set_config('role', $3, true)`,
    [sub, JSON.stringify(claims), caller.role],
  );
}

/** Takes what this transaction left in the outbox, as the service role, before it commits (sent after it does). */
export async function takeOutbox(tx: Tx): Promise<OutboxMessage[]> {
  await tx.query(`select set_config('role', 'service_role', true)`);
  return tx.query<OutboxMessage>(`select kind, target, body from aws.drain()`);
}
