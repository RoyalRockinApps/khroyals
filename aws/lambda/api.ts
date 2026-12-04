/** The API Lambda behind API Gateway (HTTP API, payload format 2.0): https://<api>/<school>/rest/v1/… and so on. */
import { sendOutbox } from '../api/effects';
import { handle } from '../api/handler';
import { cognitoKeys, verifyAccessToken, type Jwk } from '../api/jwt';
import { issuerOf, lambdaCredentials, platform, schoolDb } from './config';

export type HttpEvent = {
  rawPath: string;
  rawQueryString?: string;
  headers?: Record<string, string | undefined>;
  body?: string;
  isBase64Encoded?: boolean;
  requestContext: { http: { method: string } };
};
export type HttpResult = { statusCode: number; headers: Record<string, string>; body: string };

const keys = new Map<string, { at: number; keys: Jwk[] }>();
/** The pool's signing keys, read again at most hourly (Cognito rotates them rarely). */
async function poolKeys(issuer: string): Promise<Jwk[]> {
  const known = keys.get(issuer);
  if (known && Date.now() - known.at < 3600_000) return known.keys;
  const fresh = await cognitoKeys(issuer);
  keys.set(issuer, { at: Date.now(), keys: fresh });
  return fresh;
}

export async function handler(event: HttpEvent): Promise<HttpResult> {
  const p = platform();
  const [, schoolId, ...rest] = event.rawPath.split('/');
  const school = p.schools.find((s) => s.id === schoolId);
  if (!school) return { statusCode: 404, headers: {}, body: '' };
  const res = await handle({
    method: event.requestContext.http.method,
    path: `/${rest.join('/')}`,
    query: event.rawQueryString,
    headers: event.headers ?? {},
    body: event.body ? (event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body) : null,
  }, {
    db: await schoolDb(p, school),
    verify: (token) => verifyAccessToken(token, { issuer: issuerOf(p, school), clientIds: school.clientIds, keys: poolKeys }),
    files: { bucket: school.bucket, region: p.region, credentials: lambdaCredentials },
    send: (messages) => sendOutbox(messages, { region: p.region, credentials: lambdaCredentials, functionPrefix: `${school.id}-`,
      eventsHost: school.eventsHost, userPoolId: school.userPoolId, bucket: school.bucket }),
    issuer: school.name,
    origins: school.origins,
    log: (message, detail) => console.error(message, detail),
  });
  return { statusCode: res.status, headers: res.headers, body: res.body };
}
