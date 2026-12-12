/**
 * Checks a Cognito access token (RS256) with node's crypto: signature against the user pool's published keys, issuer
 * (each school has its own pool, so a token from one school's app never opens another's API), token use, app client
 * and expiry. No library: Cognito publishes plain JWKs, which node reads directly.
 */
import { createPublicKey, verify, type KeyObject } from 'node:crypto';

export type Jwk = { kid: string; kty: string; alg?: string; n: string; e: string; use?: string };
export type Identity = {
  /** The Cognito user. */
  sub: string;
  /** The sign-in this token belongs to (the same through refreshes): the key for step-up MFA. */
  session: string;
  /** When that sign-in happened (seconds): a sign-in from before the account's claimed one is over (app.check_request). */
  authTime?: number;
  exp: number;
};
export type VerifyOptions = {
  issuer: string;                     // https://cognito-idp.<region>.amazonaws.com/<pool id>
  clientIds: string[];                // the school's app clients
  keys: (issuer: string) => Promise<Jwk[]>;
  now?: () => number;                 // seconds
};

export class TokenError extends Error {}

const b64url = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
const json = (s: string) => {
  try { return JSON.parse(b64url(s).toString('utf8')); } catch { throw new TokenError('Malformed token'); }
};

const keyCache = new Map<string, KeyObject>();

export async function verifyAccessToken(token: string, opts: VerifyOptions): Promise<Identity> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new TokenError('Malformed token');
  const [h, p, s] = parts;
  const header = json(h);
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new TokenError('Unexpected token algorithm');
  const claims = json(p);
  if (claims.iss !== opts.issuer) throw new TokenError('Token from another sign-in service');

  const cacheKey = `${opts.issuer}#${header.kid}`;
  let key = keyCache.get(cacheKey);
  if (!key) {
    const jwk = (await opts.keys(opts.issuer)).find((k) => k.kid === header.kid);
    if (!jwk || jwk.kty !== 'RSA') throw new TokenError('Unknown signing key');
    key = createPublicKey({ key: { kty: jwk.kty, n: jwk.n, e: jwk.e }, format: 'jwk' });
    keyCache.set(cacheKey, key);
  }
  if (!verify('RSA-SHA256', Buffer.from(`${h}.${p}`), key, b64url(s))) throw new TokenError('Bad token signature');

  const now = opts.now ? opts.now() : Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== 'number' || claims.exp <= now - 30) throw new TokenError('JWT expired');
  if (typeof claims.iat === 'number' && claims.iat > now + 300) throw new TokenError('Token from the future');
  if (claims.token_use !== 'access') throw new TokenError('Not an access token');
  if (!opts.clientIds.includes(claims.client_id)) throw new TokenError('Token for another app');
  if (typeof claims.sub !== 'string' || !claims.sub) throw new TokenError('Token without a user');
  return {
    sub: claims.sub, session: String(claims.origin_jti ?? claims.jti ?? ''), exp: claims.exp,
    ...(typeof claims.auth_time === 'number' ? { authTime: claims.auth_time } : {}),
  };
}

/** The pool's keys from its well-known address (cached by the caller between requests). */
export async function cognitoKeys(issuer: string): Promise<Jwk[]> {
  const res = await fetch(`${issuer}/.well-known/jwks.json`);
  if (!res.ok) throw new TokenError(`Couldn't read the sign-in keys (${res.status})`);
  return ((await res.json()) as { keys: Jwk[] }).keys;
}
