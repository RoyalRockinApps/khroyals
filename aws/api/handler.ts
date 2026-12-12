/**
 * The AWS API: one request, one transaction, as PostgREST does it. The Lambda entry (aws/README.md) picks the school
 * from the address (/<school>/rest/v1/…), so each school's app reaches only its own database, user pool and bucket,
 * and passes the rest here.
 *
 *   /rest/v1/rpc/<fn>     functions (aws/api/rpc.ts)          /rest/v1/<table>   table reads and writes (rest.ts)
 *   /storage/v1/<action>  files (files.ts)                     /auth/v1/…         step-up MFA (mfa.ts)
 *
 * The caller comes from the Cognito access token (none = signed out); what the transaction left in the outbox is sent
 * once it commits, and anything that couldn't be sent goes back for the scheduler.
 */
import type { Db, OutboxMessage, Tx } from './db';
import { ApiError, apiError, fromDbError } from './errors';
import { fileRequest, type FileStore } from './files';
import { TokenError, type Identity } from './jwt';
import { mfaRequest } from './mfa';
import { tableRequest } from './rest';
import { callFunction, type Answer } from './rpc';
import { actAs, takeOutbox, type Caller } from './session';

export type HttpRequest = { method: string; path: string; query?: string; headers: Record<string, string | undefined>; body?: string | null };
export type HttpResponse = { status: number; headers: Record<string, string>; body: string };

export type Deps = {
  db: Db;
  /** Checks a Cognito access token for this school (aws/api/jwt.ts). */
  verify: (token: string) => Promise<Identity>;
  files: FileStore;
  /** Sends outbox messages; answers the ones that failed (aws/api/effects.ts). */
  send: (messages: OutboxMessage[]) => Promise<OutboxMessage[]>;
  /** The name authenticator apps show next to the code. */
  issuer: string;
  /** Web origins allowed to call (the school's web app). */
  origins: string[];
  now?: () => Date;
  log?: (message: string, detail?: unknown) => void;
};

const header = (h: Record<string, string | undefined>, name: string) =>
  Object.entries(h).find(([k]) => k.toLowerCase() === name)?.[1];

function cors(req: HttpRequest, deps: Deps): Record<string, string> {
  const origin = header(req.headers, 'origin');
  if (!origin || !deps.origins.includes(origin)) return {};
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-headers': 'authorization, apikey, content-type, accept, prefer, x-client-info, content-profile, accept-profile, x-device-proof',
    'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'access-control-max-age': '600',
    vary: 'Origin',
  };
}

function respond(answer: Answer, extra: Record<string, string>): HttpResponse {
  if (answer.body === undefined || answer.status === 204) return { status: answer.status, headers: { ...extra, ...answer.headers }, body: '' };
  return { status: answer.status, headers: { 'content-type': 'application/json; charset=utf-8', ...extra, ...answer.headers }, body: JSON.stringify(answer.body) };
}

/** The bearer token, if it's a JWT (supabase-js sends the publishable key when signed out: that's no one). */
function bearer(req: HttpRequest): string | null {
  const auth = header(req.headers, 'authorization') ?? '';
  const m = /^Bearer\s+(\S+)$/i.exec(auth);
  return m && m[1].split('.').length === 3 ? m[1] : null;
}

export async function handle(req: HttpRequest, deps: Deps): Promise<HttpResponse> {
  const extra = cors(req, deps);
  const method = req.method.toUpperCase();
  if (method === 'OPTIONS') return { status: 204, headers: extra, body: '' };

  let identity: Identity | null = null;
  let caller: Caller = { role: 'anon' };
  try {
    const token = bearer(req);
    if (token) identity = await deps.verify(token);
  } catch (e) {
    const message = e instanceof TokenError ? e.message : 'Invalid token';
    return respond({ status: 401, body: { code: 'PGRST301', message, details: null, hint: null } }, extra);
  }

  let body: unknown = undefined;
  if (req.body) {
    try { body = JSON.parse(req.body); } catch { return respond({ status: 400, body: { code: 'PGRST102', message: 'Empty or invalid json', details: null, hint: null } }, extra); }
  }

  const parts = req.path.split('/').filter(Boolean).map(decodeURIComponent);
  const now = deps.now ? deps.now() : new Date();
  let out: OutboxMessage[] = [];
  let answer: Answer;
  try {
    answer = await deps.db.transaction(async (tx: Tx) => {
      // Who it is: the service role reads the link from Cognito user to profile and the session's level.
      if (identity) {
        await tx.query(`select set_config('role', 'service_role', true)`);
        const [c] = await tx.query<{ uid: string | null; aal: 'aal1' | 'aal2' }>(`select uid, aal from auth.caller($1, $2)`, [identity.sub, identity.session]);
        if (!c?.uid) throw apiError(401, 'PGRST301', "This sign-in isn't linked to an account yet. Sign in again.");
        caller = { role: 'authenticated', uid: c.uid, aal: c.aal, session: identity.session, ...(identity.authTime ? { authTime: identity.authTime } : {}) };
      }
      let a: Answer;
      if (parts[0] === 'auth' && parts[1] === 'v1') {
        if (caller.role !== 'authenticated' || !identity) throw apiError(401, 'PGRST301', 'Sign in first');
        a = await mfaRequest(tx, caller, identity, method, parts.slice(2), body, deps.issuer, now);
      } else {
        await actAs(tx, caller, { proof: header(req.headers, 'x-device-proof'), path: '/' + parts.slice(2).join('/') });
        if (parts[0] === 'rest' && parts[1] === 'v1' && parts[2] === 'rpc' && parts.length === 4) {
          if (method !== 'POST') throw apiError(405, 'PGRST117', 'Call functions with POST');
          a = await callFunction(tx, parts[3], body ?? {});
        } else if (parts[0] === 'rest' && parts[1] === 'v1' && parts.length === 3) {
          a = await tableRequest(tx, { method, table: parts[2], params: new URLSearchParams(req.query ?? ''), headers: req.headers, body });
        } else if (parts[0] === 'storage' && parts[1] === 'v1' && parts.length === 3 && method === 'POST') {
          a = await fileRequest(tx, parts[2], body, deps.files);
        } else {
          throw apiError(404, 'PGRST125', `Invalid path ${req.path}`);
        }
      }
      out = await takeOutbox(tx);
      return a;
    });
  } catch (e) {
    const err = fromDbError(e, caller.role !== 'anon');
    if (!(e instanceof ApiError) && !(e as { code?: string })?.code) deps.log?.('request failed', e);
    return respond({ status: err.status, body: err.body }, extra);
  }

  if (out.length) {
    const failed = await deps.send(out).catch(() => out);
    if (failed.length) {
      await deps.db.transaction(async (tx) => {
        await tx.query(`select set_config('role', 'service_role', true)`);
        await tx.query(`select aws.requeue($1::jsonb)`, [JSON.stringify(failed)]);
      }).catch((e) => deps.log?.('requeue failed', e));
    }
  }
  return respond(answer, extra);
}
