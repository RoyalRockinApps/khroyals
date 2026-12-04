/**
 * Step-up MFA (/auth/v1/…), what Supabase Auth gave the app (src/api/auth.ts): admin powers count only in a session
 * verified with an authenticator-app code (aal2). A session is one Cognito sign-in (the token's origin_jti), so the
 * code is asked once per sign-in, through every token refresh, as on Supabase.
 *
 *   GET    /auth/v1/factors              → { all, totp }  (like mfa.listFactors)
 *   GET    /auth/v1/aal                  → { currentLevel, nextLevel }
 *   POST   /auth/v1/factors              { friendly_name } → { id, type, totp: { secret, uri, qr_code: null } }
 *   POST   /auth/v1/factors/<id>/verify  { code } → { aal: 'aal2' }   (like mfa.challengeAndVerify)
 *   DELETE /auth/v1/factors/<id>         (a verified factor only from an aal2 session)
 *
 * The app draws the QR code from `uri` on AWS. Wrong codes are answered, not thrown, so the count of them is kept.
 */
import type { Tx } from './db';
import { apiError } from './errors';
import type { Identity } from './jwt';
import type { Answer } from './rpc';
import { matchStep, newSecret, otpauthUri } from './totp';

export type MfaCaller = { uid: string; aal: 'aal1' | 'aal2' };

type Factor = { id: string; friendly_name: string | null; status: string; created_at: string; updated_at: string };
const LOCK_AFTER = 5;
const LOCK_MINUTES = 5;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const refuse = (status: number, code: string, message: string): Answer => ({ status, body: { code, message, details: null, hint: null } });

export async function mfaRequest(tx: Tx, caller: MfaCaller, who: Identity, method: string, parts: string[], body: any, issuer: string, now: Date): Promise<Answer> {
  const list = () => tx.query<Factor>(
    `select id, friendly_name, status, 'totp' as factor_type, created_at, updated_at from auth.mfa_factors where user_id = $1 order by created_at`, [caller.uid]);

  if (method === 'GET' && parts[0] === 'factors' && parts.length === 1) {
    const all = await list();
    return { status: 200, body: { all, totp: all.filter((f) => f.status === 'verified') } };
  }
  if (method === 'GET' && parts[0] === 'aal' && parts.length === 1) {
    const verified = (await list()).some((f) => f.status === 'verified');
    return { status: 200, body: { currentLevel: caller.aal, nextLevel: verified ? 'aal2' : 'aal1' } };
  }
  if (method === 'POST' && parts[0] === 'factors' && parts.length === 1) {
    const name = typeof body?.friendly_name === 'string' ? body.friendly_name.slice(0, 80) : null;
    await tx.query(`delete from auth.mfa_factors where user_id = $1 and status = 'unverified'`, [caller.uid]);
    if ((await list()).length >= 10) return refuse(422, 'too_many_enrolled_mfa_factors', 'Maximum number of verified factors reached');
    const secret = newSecret();
    const [f] = await tx.query<{ id: string; email: string }>(
      `insert into auth.mfa_factors (user_id, friendly_name, secret) values ($1, $2, $3)
       returning id, (select email from auth.users where id = $1) as email`, [caller.uid, name, secret]);
    return { status: 200, body: { id: f.id, type: 'totp', friendly_name: name, totp: { secret, uri: otpauthUri(secret, f.email ?? caller.uid, issuer), qr_code: null } } };
  }

  const factorId = parts[1];
  if (parts[0] !== 'factors' || !factorId || !UUID.test(factorId)) throw apiError(404, 'not_found', 'Not found');

  if (method === 'POST' && parts[2] === 'verify' && parts.length === 3) {
    if (!who.session) return refuse(400, 'session_not_found', 'This sign-in has no session to verify');
    const [f] = await tx.query<{ secret: string; last_step: string; failures: number; locked: boolean }>(
      `select secret, last_step::text as last_step, failures,
              (failures >= $3 and last_failure > $4::timestamptz - make_interval(mins => $5)) as locked
       from auth.mfa_factors where id = $1 and user_id = $2 for update`, [factorId, caller.uid, LOCK_AFTER, now.toISOString(), LOCK_MINUTES]);
    if (!f) return refuse(404, 'mfa_factor_not_found', 'Factor not found');
    if (f.locked) return refuse(429, 'too_many_requests', 'Too many wrong codes. Wait a few minutes and try again.');
    const step = matchStep(f.secret, String(body?.code ?? '').trim(), Math.floor(now.getTime() / 1000), Number(f.last_step));
    if (step === null) {
      await tx.query(`update auth.mfa_factors set failures = failures + 1, last_failure = $2 where id = $1`, [factorId, now.toISOString()]);
      return refuse(422, 'mfa_verification_failed', 'Invalid TOTP code entered');
    }
    await tx.query(`update auth.mfa_factors set status = 'verified', last_step = $2, failures = 0, updated_at = $3 where id = $1`,
      [factorId, step, now.toISOString()]);
    await tx.query(
      `insert into auth.sessions (id, user_id, aal, factor_id) values ($1, $2, 'aal2', $3)
       on conflict (id) do update set aal = 'aal2', factor_id = excluded.factor_id, updated_at = now()
       where auth.sessions.user_id = excluded.user_id`, [who.session, caller.uid, factorId]);
    return { status: 200, body: { aal: 'aal2' } };
  }

  if (method === 'DELETE' && parts.length === 2) {
    const [f] = await tx.query<{ status: string }>(`select status from auth.mfa_factors where id = $1 and user_id = $2`, [factorId, caller.uid]);
    if (!f) return refuse(404, 'mfa_factor_not_found', 'Factor not found');
    if (f.status === 'verified' && caller.aal !== 'aal2') return refuse(403, 'insufficient_aal', 'AAL2 required to unenroll a verified factor');
    await tx.query(`delete from auth.mfa_factors where id = $1`, [factorId]);
    return { status: 200, body: { id: factorId } };
  }

  throw apiError(404, 'not_found', 'Not found');
}
