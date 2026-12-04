/**
 * AWS Signature Version 4 with node's crypto: signed requests (Lambda, AppSync Events, Cognito, S3 deletes), presigned
 * S3 links for reading files, and signed S3 POST policies for uploading them (the policy caps the size and type, which
 * a presigned PUT can't). Lambda's own credentials come from its environment, session token included.
 */
import { createHash, createHmac } from 'node:crypto';

export type Credentials = { accessKeyId: string; secretAccessKey: string; sessionToken?: string };

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const hmac = (key: string | Buffer, data: string) => createHmac('sha256', key).update(data).digest();

/** RFC 3986 encoding as SigV4 wants it ("/" kept in paths when asked). */
export function uriEncode(s: string, keepSlash = false): string {
  return Array.from(Buffer.from(s, 'utf8')).map((b) => {
    const c = String.fromCharCode(b);
    if (/[A-Za-z0-9\-._~]/.test(c) || (keepSlash && c === '/')) return c;
    return `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
  }).join('');
}

export const amzDate = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

export function signingKey(secret: string, day: string, region: string, service: string): Buffer {
  return hmac(hmac(hmac(hmac(`AWS4${secret}`, day), region), service), 'aws4_request');
}

function canonicalQuery(query: Record<string, string>): string {
  return Object.keys(query).sort().map((k) => `${uriEncode(k)}=${uriEncode(query[k])}`).join('&');
}

type Signable = {
  method: string;
  host: string;
  path: string;                       // already-decoded path, e.g. /photos/a b.jpg
  query?: Record<string, string>;
  headers?: Record<string, string>;   // lower-case names; host is added
  payloadHash: string;
  region: string;
  service: string;
  credentials: Credentials;
  date: Date;
};

function signature(r: Signable): { signedHeaders: string; signature: string; scope: string } {
  const stamp = amzDate(r.date);
  const day = stamp.slice(0, 8);
  const scope = `${day}/${r.region}/${r.service}/aws4_request`;
  const headers: Record<string, string> = { ...(r.headers ?? {}), host: r.host };
  const names = Object.keys(headers).map((h) => h.toLowerCase()).sort();
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const signedHeaders = names.join(';');
  // S3 encodes the path once; other services sign the path encoded twice.
  const once = uriEncode(r.path, true);
  const path = r.service === 's3' ? once : uriEncode(once, true);
  const canonical = [r.method, path, canonicalQuery(r.query ?? {}),
    names.map((n) => `${n}:${String(lower[n]).trim().replace(/\s+/g, ' ')}\n`).join(''), signedHeaders, r.payloadHash].join('\n');
  const toSign = ['AWS4-HMAC-SHA256', stamp, scope, sha256(canonical)].join('\n');
  const sig = createHmac('sha256', signingKey(r.credentials.secretAccessKey, day, r.region, r.service)).update(toSign).digest('hex');
  return { signedHeaders, signature: sig, scope };
}

/** Headers for a signed request (add them to the request with its body). */
export function signRequest(r: Omit<Signable, 'payloadHash'> & { body?: string }): Record<string, string> {
  const stamp = amzDate(r.date);
  const payloadHash = sha256(r.body ?? '');
  const headers: Record<string, string> = { ...(r.headers ?? {}), 'x-amz-date': stamp };
  if (r.service === 's3') headers['x-amz-content-sha256'] = payloadHash;
  if (r.credentials.sessionToken) headers['x-amz-security-token'] = r.credentials.sessionToken;
  const s = signature({ ...r, headers, payloadHash });
  return {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${r.credentials.accessKeyId}/${s.scope}, SignedHeaders=${s.signedHeaders}, Signature=${s.signature}`,
  };
}

/** A presigned link (S3 GET of a file), valid for `expires` seconds (at most 7 days). */
export function presignUrl(r: { method: string; host: string; path: string; region: string; service: string; credentials: Credentials; date: Date; expires: number;
  query?: Record<string, string> }): string {
  const stamp = amzDate(r.date);
  const scope = `${stamp.slice(0, 8)}/${r.region}/${r.service}/aws4_request`;
  const query: Record<string, string> = {
    ...(r.query ?? {}),
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${r.credentials.accessKeyId}/${scope}`,
    'X-Amz-Date': stamp,
    'X-Amz-Expires': String(Math.min(Math.max(1, Math.floor(r.expires)), 604800)),
    'X-Amz-SignedHeaders': 'host',
  };
  if (r.credentials.sessionToken) query['X-Amz-Security-Token'] = r.credentials.sessionToken;
  const s = signature({ ...r, query, headers: {}, payloadHash: 'UNSIGNED-PAYLOAD' });
  return `https://${r.host}${uriEncode(r.path, true)}?${canonicalQuery(query)}&X-Amz-Signature=${s.signature}`;
}

/**
 * The form fields for a browser-style S3 upload (POST to https://<bucket>.s3.<region>.amazonaws.com/): exactly this
 * key and content type, at most `maxBytes`, within `expires` seconds.
 */
export function presignPost(r: { bucket: string; key: string; contentType: string; maxBytes: number; region: string; credentials: Credentials; date: Date; expires: number }): Record<string, string> {
  const stamp = amzDate(r.date);
  const credential = `${r.credentials.accessKeyId}/${stamp.slice(0, 8)}/${r.region}/s3/aws4_request`;
  const fields: Record<string, string> = {
    key: r.key,
    'Content-Type': r.contentType,
    'x-amz-algorithm': 'AWS4-HMAC-SHA256',
    'x-amz-credential': credential,
    'x-amz-date': stamp,
  };
  if (r.credentials.sessionToken) fields['x-amz-security-token'] = r.credentials.sessionToken;
  const policy = {
    expiration: new Date(r.date.getTime() + r.expires * 1000).toISOString(),
    conditions: [
      { bucket: r.bucket },
      ['content-length-range', 1, r.maxBytes],
      ...Object.entries(fields).map(([k, v]) => ({ [k]: v })),
    ],
  };
  const encoded = Buffer.from(JSON.stringify(policy)).toString('base64');
  const sig = createHmac('sha256', signingKey(r.credentials.secretAccessKey, stamp.slice(0, 8), r.region, 's3')).update(encoded).digest('hex');
  return { ...fields, policy: encoded, 'x-amz-signature': sig };
}

/**
 * A database password for IAM authentication (RDS Proxy / Aurora): a 15-minute signed "connect" link, so the API
 * never holds a database password. The Lambda's role needs rds-db:connect for that user.
 */
export function rdsAuthToken(r: { host: string; port: number; user: string; region: string; credentials: Credentials; date: Date }): string {
  return presignUrl({ method: 'GET', host: `${r.host}:${r.port}`, path: '/', region: r.region, service: 'rds-db', credentials: r.credentials,
    date: r.date, expires: 900, query: { Action: 'connect', DBUser: r.user } }).replace(/^https:\/\//, '');
}

export const hashPayload = sha256;
