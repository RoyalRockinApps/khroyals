/** The AWS API's pieces that need no database (aws/api): tokens, authenticator codes, AWS signing, request parsing. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, generateKeyPairSync, sign } from 'node:crypto';
import { TokenError, verifyAccessToken, type Jwk } from '../aws/api/jwt';
import { base32Decode, base32Encode, codeAt, matchStep, newSecret, otpauthUri } from '../aws/api/totp';
import { amzDate, presignPost, presignUrl, signRequest, signingKey } from '../aws/api/sigv4';
import { parseCondition, parseList, parseOr, parseOrder, parseSelect, splitTop } from '../aws/api/rest';
import { choose } from '../aws/api/rpc';
import { isDue } from '../aws/db/jobs';
import { callFor, sendOutbox, type AwsTargets } from '../aws/api/effects';
import { pgDb, type PgClient } from '../aws/api/pg';
import { channel, channelsFor } from '../aws/api/realtime';
import { rdsAuthToken } from '../aws/api/sigv4';
import type { OutboxMessage } from '../aws/api/db';
import { statusFor } from '../aws/api/errors';

// --- Tokens -------------------------------------------------------------------------------------------------------
const ISS = 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_TEST';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...(publicKey.export({ format: 'jwk' }) as Jwk), kid: 'k1', alg: 'RS256', use: 'sig' };
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function token(claims: Record<string, unknown>, header: Record<string, unknown> = { alg: 'RS256', kid: 'k1' }, key = privateKey) {
  const body = `${b64(header)}.${b64(claims)}`;
  return `${body}.${sign('RSA-SHA256', Buffer.from(body), key).toString('base64url')}`;
}
const NOW = 1_800_000_000;
const good = { sub: 'cog-1', iss: ISS, token_use: 'access', client_id: 'app-kh', exp: NOW + 3600, iat: NOW - 10, origin_jti: 'sess-1', jti: 'j1' };
const opts = { issuer: ISS, clientIds: ['app-kh'], keys: async () => [jwk], now: () => NOW };

test("a Cognito access token from this school's pool and app is accepted, with its sign-in session", async () => {
  assert.deepEqual(await verifyAccessToken(token(good), opts), { sub: 'cog-1', session: 'sess-1', exp: NOW + 3600 });
});

test('tokens that are forged, expired, from another school or app, or ID tokens are refused', async () => {
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  const refused: [string, string][] = [
    [token(good, undefined, other), 'signed with another key'],
    [token({ ...good, exp: NOW - 120 }), 'expired'],
    [token({ ...good, iss: ISS.replace('TEST', 'OTHER') }), "another school's pool"],
    [token({ ...good, client_id: 'app-example' }), 'another app'],
    [token({ ...good, token_use: 'id' }), 'an ID token'],
    [token(good, { alg: 'HS256', kid: 'k1' }), 'another algorithm'],
    [token(good, { alg: 'RS256', kid: 'nope' }), 'an unknown key'],
    [token(good).replace(/\.[^.]+\./, `.${b64({ ...good, sub: 'someone-else' })}.`), 'claims changed after signing'],
    ['not.a.token', 'garbage'],
  ];
  for (const [t, why] of refused) await assert.rejects(verifyAccessToken(t, opts), TokenError, why);
});

// --- Authenticator codes ------------------------------------------------------------------------------------------
test('authenticator codes match RFC 6238 (SHA-1) and base32 round-trips', () => {
  const seed = Buffer.from('12345678901234567890');
  for (const [t, code] of [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130']] as const) {
    assert.equal(codeAt(seed, Math.floor(t / 30)), code, `T=${t}`);
  }
  assert.equal(base32Encode(Buffer.from('foobar')), 'MZXW6YTBOI', 'RFC 4648 (padding dropped)');
  assert.deepEqual(base32Decode('MZXW6YTBOI'), Buffer.from('foobar'));
  const s = newSecret();
  assert.match(s, /^[A-Z2-7]{32}$/);
  assert.deepEqual(base32Decode(s).length, 20);
  assert.match(otpauthUri(s, 'pat@example.test', 'KH Royals'), /^otpauth:\/\/totp\/KH%20Royals%3Apat%40example\.test\?secret=[A-Z2-7]+&issuer=KH%20Royals/);
});

test('a code works once, within a step of clock drift', () => {
  const s = base32Encode(Buffer.from('12345678901234567890'));
  const step = Math.floor(NOW / 30);
  const now = codeAt(base32Decode(s), step);
  assert.equal(matchStep(s, now, NOW), step);
  assert.equal(matchStep(s, codeAt(base32Decode(s), step - 1), NOW), step - 1, '30 seconds late is fine');
  assert.equal(matchStep(s, codeAt(base32Decode(s), step - 2), NOW), null, 'a minute late is not');
  assert.equal(matchStep(s, now, NOW, step), null, 'never twice');
  assert.equal(matchStep(s, '12345', NOW), null);
  assert.equal(matchStep(s, 'abcdef', NOW), null);
});

// --- AWS signing --------------------------------------------------------------------------------------------------
const EXAMPLE = { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' };
const MAY_24 = new Date('2013-05-24T00:00:00Z');

test("S3 presigned links match AWS's documented example", () => {
  const url = presignUrl({ method: 'GET', host: 'examplebucket.s3.amazonaws.com', path: '/test.txt', region: 'us-east-1', service: 's3',
    credentials: EXAMPLE, date: MAY_24, expires: 86400 });
  assert.match(url, /X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404$/);
  assert.match(url, /^https:\/\/examplebucket\.s3\.amazonaws\.com\/test\.txt\?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request&/);
});

test("signed requests match AWS's documented S3 GET example", () => {
  const h = signRequest({ method: 'GET', host: 'examplebucket.s3.amazonaws.com', path: '/test.txt', headers: { range: 'bytes=0-9' },
    region: 'us-east-1', service: 's3', credentials: EXAMPLE, date: MAY_24 });
  assert.equal(h.authorization, 'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, '
    + 'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
  assert.equal(h['x-amz-date'], '20130524T000000Z');
  const withToken = signRequest({ method: 'POST', host: 'x.appsync-api.us-east-1.amazonaws.com', path: '/event', region: 'us-east-1', service: 'appsync',
    credentials: { ...EXAMPLE, sessionToken: 'TOKEN' }, date: MAY_24, body: '{}', headers: { 'content-type': 'application/json' } });
  assert.match(withToken.authorization, /SignedHeaders=content-type;host;x-amz-date;x-amz-security-token,/, "Lambda's session token is signed too");
});

test('upload policies cap the file to its key, type and size, signed with the S3 key', () => {
  const f = presignPost({ bucket: 'kh-files', key: 'avatars/u1/me.jpg', contentType: 'image/jpeg', maxBytes: 5_000_000, region: 'us-east-1',
    credentials: EXAMPLE, date: MAY_24, expires: 600 });
  const policy = JSON.parse(Buffer.from(f.policy, 'base64').toString('utf8'));
  assert.equal(policy.expiration, '2013-05-24T00:10:00.000Z');
  assert.deepEqual(policy.conditions.slice(0, 4), [{ bucket: 'kh-files' }, ['content-length-range', 1, 5_000_000], { key: 'avatars/u1/me.jpg' }, { 'Content-Type': 'image/jpeg' }]);
  assert.equal(f['x-amz-signature'], createHmac('sha256', signingKey(EXAMPLE.secretAccessKey, '20130524', 'us-east-1', 's3')).update(f.policy).digest('hex'));
  assert.equal(amzDate(MAY_24), '20130524T000000Z');
  assert.equal(createHash('sha256').update('').digest('hex').length, 64);
});

// --- PostgREST requests -------------------------------------------------------------------------------------------
test("the AWS API reads the select lists and filters the app's table queries send", () => {
  assert.deepEqual(parseSelect('*, reactions(emoji, user_id), poll_options(id, label, position, poll_votes(user_id))'), [
    { star: true },
    { embed: 'reactions', items: [{ column: 'emoji' }, { column: 'user_id' }] },
    { embed: 'poll_options', items: [{ column: 'id' }, { column: 'label' }, { column: 'position' }, { embed: 'poll_votes', items: [{ column: 'user_id' }] }] },
  ]);
  assert.deepEqual(parseSelect(null), [{ star: true }]);
  assert.throws(() => parseSelect('name:first_name'), /plain columns/);
  assert.throws(() => parseSelect('id; drop table x'), /plain columns/);
  assert.deepEqual(parseCondition('status', 'not.is.null'), { column: 'status', op: 'is', value: 'null', not: true });
  assert.deepEqual(parseCondition('id', 'eq.a.b'), { column: 'id', op: 'eq', value: 'a.b', not: false }, 'dots in a value stay');
  assert.throws(() => parseCondition('tags', 'cs.{a}'), /isn't supported/);
  assert.throws(() => parseCondition('x"y', 'eq.1'), /column name/);
  assert.deepEqual(parseList('(a,"b,c",d)'), ['a', 'b,c', 'd']);
  assert.deepEqual(parseOr('(id.eq.1,slot_of.eq.1)').map((c) => [c.column, c.op, c.value]), [['id', 'eq', '1'], ['slot_of', 'eq', '1']]);
  assert.deepEqual(parseOrder('starts_on,start_time.desc.nullslast'), [{ column: 'starts_on', desc: false }, { column: 'start_time', desc: true, nulls: 'last' }]);
  assert.deepEqual(splitTop('a, b(c, d), "e,f"'), ['a', 'b(c, d)', '"e,f"']);
  assert.throws(() => splitTop('a(b'), /Unbalanced/);
});

test('functions are chosen like PostgREST chooses them among overloads', () => {
  const three = { names: ['p_title', 'p_body', 'p_sections'], modes: [], nargs: 3, ndefaults: 0 };
  const four = { names: ['p_title', 'p_body', 'p_sections', 'p_attachments'], modes: [], nargs: 4, ndefaults: 1 };
  assert.equal(choose([three, four], ['p_body', 'p_sections', 'p_title']), three, 'an exact match wins over defaults');
  assert.equal(choose([three, four], ['p_attachments', 'p_body', 'p_sections', 'p_title']), four);
  assert.equal(choose([three, four], ['p_body']), undefined, 'a required parameter missing');
  assert.equal(choose([three], ['p_title', 'p_body', 'p_sections', 'p_other']), undefined, 'an unknown argument');
  const table = { names: ['p_id', 'id', 'name'], modes: ['i', 't', 't'], nargs: 1, ndefaults: 0 };
  assert.equal(choose([table], ['p_id']), table, "a table function's output columns aren't parameters");
});

test('errors get PostgREST statuses', () => {
  assert.equal(statusFor('42501', true), 403);
  assert.equal(statusFor('42501', false), 401);
  assert.equal(statusFor('P0001', true), 400);
  assert.equal(statusFor('23505', true), 409);
  assert.equal(statusFor('57014', true), 500, 'statement timeout');
  assert.equal(statusFor('22P02', true), 400, 'bad input');
});

test('scheduled jobs come due like cron (UTC)', () => {
  const at = (s: string) => new Date(`${s}Z`);
  assert.equal(isDue('* * * * *', at('2026-12-04T10:07:00')), true);
  assert.equal(isDue('*/5 * * * *', at('2026-12-04T10:05:00')), true);
  assert.equal(isDue('*/5 * * * *', at('2026-12-04T10:07:00')), false);
  assert.equal(isDue('40 8 * * *', at('2026-12-04T08:40:00')), true);
  assert.equal(isDue('40 8 * * *', at('2026-12-04T09:40:00')), false);
  assert.equal(isDue('20 * * * *', at('2026-12-04T23:20:00')), true);
  assert.equal(isDue('0 12 * * 1-5', at('2026-12-05T12:00:00')), false, 'a Saturday');
  assert.equal(isDue('0 12 * * 1-5', at('2026-12-04T12:00:00')), true, 'a Friday');
});

// --- Sending the outbox -------------------------------------------------------------------------------------------
const TARGETS: AwsTargets = { region: 'us-east-1', credentials: () => EXAMPLE, functionPrefix: 'kh-', eventsHost: 'abc.appsync-api.us-east-1.amazonaws.com',
  userPoolId: 'us-east-1_KH', bucket: 'kh-files', now: () => MAY_24 };

test('each outbox message becomes its AWS call', () => {
  const invoke = callFor({ kind: 'invoke', target: 'send-push', body: { id: 'n1' } }, TARGETS);
  assert.deepEqual([invoke.host, invoke.path, invoke.headers?.['x-amz-invocation-type'], invoke.body],
    ['lambda.us-east-1.amazonaws.com', '/2015-03-31/functions/kh-send-push/invocations', 'Event', '{"id":"n1"}'], "the school's own Lambda, without waiting");
  const poke = callFor({ kind: 'poke', target: '/db/board-items/board-id/b1', body: {} }, TARGETS);
  assert.deepEqual(JSON.parse(poke.body!), { channel: '/db/board-items/board-id/b1', events: ['{"changed":true}'] }, 'no row data in a poke');
  const del = callFor({ kind: 'login.delete', target: 'cog-1', body: {} }, TARGETS);
  assert.deepEqual([del.headers?.['x-amz-target'], JSON.parse(del.body!)], ['AWSCognitoIdentityProviderService.AdminDeleteUser', { UserPoolId: 'us-east-1_KH', Username: 'cog-1' }]);
  const file = callFor({ kind: 'file.delete', target: 'avatars/u1/me.jpg', body: {} }, TARGETS);
  assert.deepEqual([file.method, file.host, file.path], ['DELETE', 'kh-files.s3.us-east-1.amazonaws.com', '/avatars/u1/me.jpg']);
  assert.throws(() => callFor({ kind: 'invoke', target: '../admin', body: {} }, TARGETS));
});

test('sending: one poke per channel, every push kick, failures handed back, a Cognito user already gone is done', async () => {
  const calls: string[] = [];
  const fetchStub = (async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
    calls.push(`${init.method} ${url}`);
    assert.match(init.headers.authorization, /^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\/20130524\/us-east-1\/(lambda|appsync|cognito-idp|s3)\/aws4_request/);
    if (url.includes('cognito')) return new Response('{"__type":"UserNotFoundException"}', { status: 400 });
    if (url.includes('kh-send-email')) return new Response('', { status: 500 });
    return new Response('', { status: 202 });
  }) as unknown as typeof fetch;
  const messages: OutboxMessage[] = [
    { kind: 'poke', target: '/db/notifications', body: {} }, { kind: 'poke', target: '/db/notifications', body: {} },
    { kind: 'invoke', target: 'send-push', body: { id: 'a' } }, { kind: 'invoke', target: 'send-push', body: { id: 'b' } },
    { kind: 'invoke', target: 'send-email', body: {} }, { kind: 'login.delete', target: 'cog-gone', body: {} },
  ];
  const failed = await sendOutbox(messages, { ...TARGETS, fetch: fetchStub });
  assert.deepEqual(failed, [{ kind: 'invoke', target: 'send-email', body: {} }]);
  assert.equal(calls.filter((c) => c.includes('appsync')).length, 1);
  assert.equal(calls.filter((c) => c.includes('kh-send-push')).length, 2);
});

test('the database adapter commits, rolls back, and drops a connection that broke', async () => {
  const log: string[] = [];
  let released: unknown;
  let failRollback = false;
  const client: PgClient = {
    query: async (text) => {
      log.push(text);
      if (text === 'rollback' && failRollback) throw new Error('gone');
      if (text === 'select boom') throw Object.assign(new Error('boom'), { code: 'P0001' });
      return { rows: [{ ok: 1 }] };
    },
    release: (err) => { released = err; },
  };
  const db = pgDb({ connect: async () => client });
  assert.deepEqual(await db.transaction((tx) => tx.query('select 1')), [{ ok: 1 }]);
  assert.deepEqual(log, ['begin', 'select 1', 'commit']);
  assert.equal(released, false);
  log.length = 0;
  await assert.rejects(db.transaction((tx) => tx.query('select boom')), /boom/);
  assert.deepEqual(log, ['begin', 'select boom', 'rollback']);
  failRollback = true;
  await assert.rejects(db.transaction((tx) => tx.query('select boom')));
  assert.equal(released, true, 'not handed to the next request');
});

test('live-update channels and database tokens', () => {
  assert.equal(channel('board_chat_messages', 'board_id', 'b-1'), '/db/board-chat-messages/board-id/b-1');
  assert.deepEqual(channelsFor({ table: 'posts', filter: 'group_id=eq.g1' }, 'me'), ['/db/posts/group-id/g1']);
  assert.deepEqual(channelsFor({ table: 'notifications' }, 'me'), ['/db/notifications', '/db/notifications/user-id/me']);
  assert.deepEqual(channelsFor({ table: 'carline_pickups' }, 'me'), ['/db/carline-pickups']);
  assert.throws(() => channelsFor({ table: 'posts' }, 'me'), /filter/, "a routed table can't be listened to whole");
  assert.throws(() => channelsFor({ table: 'carline_pickups', filter: 'child_id=eq.x' }, 'me'), /ROUTES/);
  const t = rdsAuthToken({ host: 'proxy.example.us-east-1.rds.amazonaws.com', port: 5432, user: 'school_api', region: 'us-east-1', credentials: EXAMPLE, date: MAY_24 });
  assert.match(t, /^proxy\.example\.us-east-1\.rds\.amazonaws\.com:5432\/\?Action=connect&DBUser=school_api&X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Frds-db%2Faws4_request&X-Amz-Date=20130524T000000Z&X-Amz-Expires=900&X-Amz-SignedHeaders=host&X-Amz-Signature=[0-9a-f]{64}$/);
});

test("every table query in the app uses only what the AWS API reads (aws/api/rest.ts)", async () => {
  const { execSync } = await import('node:child_process');
  const { readFileSync } = await import('node:fs');
  const files = execSync(`git grep -l "\\.from('" -- src app`, { encoding: 'utf8' }).trim().split('\n');
  const POSTGREST = ['select', 'insert', 'update', 'upsert', 'delete', 'eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'like', 'ilike', 'likeAllOf',
    'likeAnyOf', 'ilikeAllOf', 'ilikeAnyOf', 'is', 'isDistinct', 'in', 'notIn', 'contains', 'containedBy', 'rangeGt', 'rangeGte', 'rangeLt',
    'rangeLte', 'rangeAdjacent', 'overlaps', 'textSearch', 'match', 'imatch', 'not', 'or', 'filter', 'order', 'limit', 'range', 'single',
    'maybeSingle', 'csv', 'geojson', 'explain', 'rollback', 'returns', 'overrideTypes', 'setHeader', 'maxAffected', 'abortSignal'];
  const SUPPORTED = new Set(['select', 'insert', 'update', 'delete', 'eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'like', 'ilike', 'is', 'in', 'not',
    'or', 'order', 'limit', 'range', 'single', 'maybeSingle', 'returns', 'overrideTypes', 'abortSignal']);
  let chains = 0;
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/\.from\('([a-z_]+)'\)/g)) {
      if (/storage\s*\.?\s*$/.test(src.slice(Math.max(0, m.index - 20), m.index))) continue;
      let i = m.index + m[0].length, depth = 0, chain = '';
      for (; i < src.length; i++) {
        const c = src[i];
        if (c === '(') depth++;
        if (c === ')') { if (depth === 0) break; depth--; }
        if (depth === 0 && c === ';') break;
        if (depth === 0 && c === '\n' && !src.slice(i + 1).trimStart().startsWith('.')) break;
        chain += c;
      }
      chains++;
      // Only the chain's own calls (depth 0), not calls inside its arguments.
      let d = 0, own = '';
      for (const c of chain) { if (c === '(') d++; if (d === 0 || (d === 1 && c === '(')) own += c; if (c === ')') d--; }
      for (const [, method] of own.matchAll(/\.([a-zA-Z]+)\(/g)) {
        if (POSTGREST.includes(method)) assert.ok(SUPPORTED.has(method), `${f}: .from('${m[1]}')….${method}() isn't read by the AWS API`);
      }
      for (const [, , s] of chain.matchAll(/\.select\((['"])([^'"]*)\1/g)) assert.doesNotThrow(() => parseSelect(s), `${f}: select('${s}')`);
    }
  }
  assert.ok(chains >= 80, `the app's table queries were found (${chains})`);
});

test('a school database is migrated like on Supabase: compat first (safe to repeat), then what has not run, one at a time', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { readFileSync } = await import('node:fs');
  const { migrate, ordered, MigrationError } = await import('../aws/db/migrate');
  const pg = new PGlite();
  const db = {
    transaction: <T,>(fn: (tx: any) => Promise<T>) => pg.transaction((t) => fn({
      query: async (q: string, p?: unknown[]) => (await t.query<any>(q, p as any[])).rows,
      exec: async (q: string) => { await t.exec(q); },
    })),
  };
  const compat = readFileSync('aws/db/compat.sql', 'utf8');
  const list = ordered(
    [{ name: '2_more.sql', sql: `alter publication supabase_realtime add table public.notes;` },
      { name: '1_first.sql', sql: `create table public.notes (id int primary key, group_id uuid);` }],
    [{ name: '1_ours.sql', sql: `insert into public.notes values (1, null);` }], 'kh');
  assert.deepEqual(list.map((m) => m.name), ['1_first.sql', '2_more.sql', 'schools/kh/1_ours.sql']);
  assert.deepEqual(await migrate(db, compat, list), ['1_first.sql', '2_more.sql', 'schools/kh/1_ours.sql']);
  assert.deepEqual(await migrate(db, compat, list), [], 'nothing twice, and compat.sql runs again cleanly');
  assert.equal((await pg.query<any>(`select count(*)::int as n from pg_trigger where tgname = 'realtime_poke'`)).rows[0].n, 1, 'the new published table pokes');

  const broken = [...list, { name: '3_bad.sql', sql: `create table public.half (id int); select no_such_thing();` }, { name: '4_after.sql', sql: `select 1;` }];
  await assert.rejects(migrate(db, compat, broken), (e: unknown) => e instanceof MigrationError && e.migration === '3_bad.sql');
  assert.equal((await pg.query<any>(`select to_regclass('public.half') as t`)).rows[0].t, null, 'a failed migration leaves nothing behind');
  assert.equal((await pg.query<any>(`select count(*)::int as n from app.applied_migrations where name in ('3_bad.sql', '4_after.sql')`)).rows[0].n, 0, 'and stops there');
  await pg.close();
});
