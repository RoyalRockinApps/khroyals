/**
 * A sign-in lasts 10 minutes and is renewed by itself, which needs a connection. Where there is none it runs out, and
 * Supabase then (1) repeats the failed renewal for a minute even once the connection is back, and (2) sends requests as
 * a signed-out visitor meanwhile, which the database answers with empty lists: a parent would seem to have no children.
 * So while this phone holds a sign-in, no request goes out as a visitor: the sign-in is renewed first, as soon as the
 * server answers, or the request fails like any other without a connection. No app imports, so tests run it.
 */
import { sessionIdOf } from './deviceProof';

type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
type Auth = { getSession: () => Promise<{ data: { session: { access_token: string } | null } }> };

/** After a renewal that failed although the server answers, how long before the next try. */
export const RENEW_AGAIN = 15_000;

export function signInRenewer({ auth, holds, reachable }: {
  auth: () => Auth;
  /** Whether this phone keeps a sign-in, even one that ran out. */
  holds: () => Promise<boolean>;
  /** Whether the school's server answers now. */
  reachable: () => Promise<boolean>;
}) {
  let trying: Promise<string | null> | null = null, notBefore = 0;

  async function attempt(): Promise<string | null> {
    if (Date.now() < notBefore || !(await holds()) || !(await reachable())) return null;
    // Supabase's note of the failure (tests/renew.test.ts checks that the installed version still keeps it here).
    (auth() as unknown as { lastRefreshFailure: unknown }).lastRefreshFailure = null;
    const token = (await auth().getSession()).data.session?.access_token ?? null;
    notBefore = token ? 0 : Date.now() + RENEW_AGAIN;
    return token;
  }

  /** Renew a sign-in that ran out, if the server answers. The token, or null. Requests asking at once share one try. */
  const renew = (): Promise<string | null> => (trying ??= attempt().catch(() => null).finally(() => { trying = null; }));

  /** fetch for the Supabase client: what's asked of the database, the functions or the files goes as the person signed in. */
  const asMe = (base: Fetch): Fetch => async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!/\/(rest|functions|storage)\/v1\//.test(url)) return base(input, init);
    const headers = new Headers(init?.headers);
    if (sessionIdOf(headers.get('authorization')?.replace(/^Bearer\s+/i, '')) || !(await holds())) return base(input, init);
    const token = await renew();
    if (!token) throw new TypeError('Network request failed');   // reads as no connection (errors.ts), which it is
    headers.set('Authorization', `Bearer ${token}`);
    return base(input, { ...init, headers });
  };

  return { renew, asMe };
}
