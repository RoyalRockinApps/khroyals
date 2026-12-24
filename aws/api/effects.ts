/**
 * Sends what the database put in the outbox, after its transaction committed: Lambda invocations (send-push,
 * send-email, student-records, remove-files), live-update pokes (AppSync Events), Cognito users of deleted accounts and S3 files of
 * deleted rows. Plain signed HTTPS calls (aws/api/sigv4.ts), so nothing here needs the AWS SDK. Returns the messages
 * that failed, which the API puts back in the outbox for the scheduler to retry.
 */
import type { OutboxMessage } from './db';
import { signRequest, type Credentials } from './sigv4';

export type AwsTargets = {
  region: string;
  credentials: () => Credentials;
  /** The school's Lambdas are named <prefix><function>, e.g. kh-send-push. */
  functionPrefix: string;
  /** The school's AppSync Events API, its HTTP host (…appsync-api.<region>.amazonaws.com). */
  eventsHost: string;
  userPoolId: string;
  bucket: string;
  fetch?: typeof fetch;
  now?: () => Date;
};

type Call = { service: string; method: string; host: string; path: string; body?: string; headers?: Record<string, string> };

/** The AWS call that carries out one message. */
export function callFor(m: OutboxMessage, t: AwsTargets): Call {
  switch (m.kind) {
    case 'invoke':
      if (!/^[a-z0-9-]{1,40}$/.test(m.target)) throw new Error(`Not a function name: ${m.target}`);
      return { service: 'lambda', method: 'POST', host: `lambda.${t.region}.amazonaws.com`,
        path: `/2015-03-31/functions/${t.functionPrefix}${m.target}/invocations`, body: JSON.stringify(m.body ?? {}),
        headers: { 'content-type': 'application/json', 'x-amz-invocation-type': 'Event' } };
    case 'poke':
      return { service: 'appsync', method: 'POST', host: t.eventsHost, path: '/event',
        body: JSON.stringify({ channel: m.target, events: [JSON.stringify({ changed: true })] }), headers: { 'content-type': 'application/json' } };
    case 'login.delete':
      return { service: 'cognito-idp', method: 'POST', host: `cognito-idp.${t.region}.amazonaws.com`, path: '/',
        body: JSON.stringify({ UserPoolId: t.userPoolId, Username: m.target }),
        headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.AdminDeleteUser' } };
    case 'file.delete':
      return { service: 's3', method: 'DELETE', host: `${t.bucket}.s3.${t.region}.amazonaws.com`, path: `/${m.target}` };
  }
}

/** Sends the messages (several at once); answers the ones that failed. A Cognito user already gone counts as done. */
export async function sendOutbox(messages: OutboxMessage[], t: AwsTargets): Promise<OutboxMessage[]> {
  const doFetch = t.fetch ?? fetch;
  const seen = new Set<string>();
  const unique = messages.filter((m) => {
    if (m.kind === 'invoke') return true;     // each push or email kick is its own
    const key = `${m.kind}:${m.target}`;
    return seen.has(key) ? false : (seen.add(key), true);
  });
  const failed: OutboxMessage[] = [];
  const queue = [...unique];
  const worker = async () => {
    for (let m = queue.shift(); m; m = queue.shift()) {
      try {
        const c = callFor(m, t);
        const headers = signRequest({ method: c.method, host: c.host, path: c.path, headers: c.headers, body: c.body, region: t.region,
          service: c.service, credentials: t.credentials(), date: t.now ? t.now() : new Date() });
        const res = await doFetch(`https://${c.host}${c.path}`, { method: c.method, headers, body: c.body });
        const gone = m.kind === 'login.delete' && res.status === 400 && /UserNotFoundException/.test(await res.text().catch(() => ''));
        if (!res.ok && !gone) failed.push(m);
      } catch {
        failed.push(m);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, queue.length) }, worker));
  return failed;
}
