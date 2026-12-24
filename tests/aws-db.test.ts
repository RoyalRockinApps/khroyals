/**
 * The AWS backend's database (aws/db/compat.sql + the unchanged migrations) and the API's database side (aws/api),
 * in PGlite: every migration and the seed run on plain Postgres, the outbox carries pushes, emails, live updates and
 * deleted logins out only once a transaction commits, and calls through the API behave like PostgREST's.
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import users from '../mock-db/comms/users.json';
import type { Db, OutboxMessage, Tx } from '../aws/api/db';
import { handle, type Deps } from '../aws/api/handler';
import { TokenError } from '../aws/api/jwt';
import { ROUTES, channelsFor } from '../aws/api/realtime';
import { sweep } from '../aws/api/scheduler';
import { linkSignIn } from '../aws/api/cognito';
import { base32Decode, codeAt, stepAt } from '../aws/api/totp';
import { JOBS } from '../aws/db/jobs';
import { hmacHex, proofMessage, proofValue } from '../src/api/deviceProof';

const ROOT = join(__dirname, '..');
const sql = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const pg = new PGlite();
const id = (legacy: string) => `md5('khroyals:${legacy}')::uuid`;

/** PGlite as the API's Db (in Lambda it's node-postgres; see aws/api/db.ts). */
export const db: Db = {
  transaction: (fn) => pg.transaction(async (t) => fn({
    query: async (q, params) => (await t.query<any>(q, params as any[])).rows,
    exec: async (q) => { await t.exec(q); },
  } as Tx)),
};
async function one<T = any>(q: string, params: unknown[] = []): Promise<T> { return (await pg.query<any>(q, params as any[])).rows[0]; }
async function rows<T = any>(q: string, params: unknown[] = []): Promise<T[]> { return (await pg.query<any>(q, params as any[])).rows; }
async function uuidOf(legacy: string): Promise<string> { return (await one(`select ${id(legacy)} as u`)).u; }

before(async () => {
  await pg.exec(sql('aws/db/compat.sql'));
  for (const f of readdirSync(join(ROOT, 'supabase/migrations')).filter((x) => x.endsWith('.sql')).sort()) await pg.exec(sql(join('supabase/migrations', f)));
  for (const u of users.users) {
    await pg.query(`insert into auth.users (id, email, raw_user_meta_data) values (${id(u.id)}, $1, $2)`,
      [`${u.id}@demo.khroyals.test`, { first_name: u.firstName, last_name: u.lastName }]);
  }
  await pg.exec(sql('supabase/seed.sql'));
  await pg.exec(`update profiles set school_role = 'admin' where id = ${id('u-admin')};
                 select app.bootstrap_director('u-admin@demo.khroyals.test');`);
  await pg.exec(`select realtime.sync(); delete from aws.outbox;`);
});

test('every migration and the seed run on plain Postgres with the compatibility layer', async () => {
  assert.ok((await one(`select count(*)::int as n from profiles`)).n >= users.users.length);
  const published = (await one(`select count(*)::int as n from pg_publication_tables where pubname = 'supabase_realtime'`)).n;
  const poked = (await one(`select count(*)::int as n from pg_trigger where tgname = 'realtime_poke'`)).n;
  assert.ok(published > 20, 'the migrations publish their live tables');
  assert.equal(poked, published, 'every published table pokes its listeners');
  assert.equal((await one(`select realtime.sync() as n`)).n, published, 'sync can run again after every batch of migrations');
});

test('the API roles exist, and the outbox and sign-in are closed to them', async () => {
  for (const r of ['anon', 'authenticated', 'service_role']) assert.ok(await one(`select 1 as x from pg_roles where rolname = $1`, [r]), r);
  for (const [role, fn] of [['authenticated', 'aws.drain(boolean)'], ['anon', 'auth.sign_in(text,text,jsonb)'], ['authenticated', 'auth.sign_in(text,text,jsonb)'],
    ['authenticated', 'net.http_post(text,jsonb,jsonb,jsonb,integer)']]) {
    assert.equal((await one(`select has_function_privilege($1, $2, 'execute') as ok`, [role, fn])).ok, false, `${role} ${fn}`);
  }
  assert.equal((await one(`select has_function_privilege('service_role', 'aws.drain(boolean)', 'execute') as ok`)).ok, true);
  assert.equal((await one(`select has_table_privilege('authenticated', 'aws.outbox', 'select') as ok`)).ok, false);
  assert.equal((await one(`select has_table_privilege('authenticated', 'auth.users', 'select') as ok`)).ok, false);
});

test('signing in links a Cognito user to their account by email, once; a new email makes a new person waiting for approval', async () => {
  const parent = await uuidOf('u-p01');
  const email = (await one(`select email from auth.users where id = $1`, [parent])).email;
  assert.equal((await one(`select auth.sign_in('sub-parent', upper($1)) as u`, [email])).u, parent, 'the account moved from Supabase keeps its id');
  assert.equal((await one(`select cognito_sub from auth.users where id = $1`, [parent])).cognito_sub, 'sub-parent');
  assert.equal((await one(`select auth.sign_in('sub-parent', 'changed@example.test') as u`)).u, parent, 'the Cognito user decides after that');
  assert.equal((await one(`select auth.user_for('sub-parent') as u`)).u, parent);

  const fresh = (await one(`select auth.sign_in('sub-new', 'New.Person@example.test', '{"first_name":"Nora","last_name":"Newcomb"}') as u`)).u;
  const profile = await one(`select first_name, last_name, school_role from profiles where id = $1`, [fresh]);
  assert.deepEqual([profile.first_name, profile.last_name], ['Nora', 'Newcomb'], 'app.handle_new_user named them');
  assert.equal(profile.school_role, null, 'new people wait for approval');
  assert.equal((await one(`select email from auth.users where id = $1`, [fresh])).email, 'new.person@example.test');
  await assert.rejects(pg.query(`select auth.sign_in('', 'x@example.test')`));
});

test('net.http_post becomes an outbox message, sent only once its transaction commits', async () => {
  await pg.exec(`delete from aws.outbox; update app.settings set value = 'aws:' where key = 'functions_url'`);
  try {
    // A notification asks send-push to deliver it (app.kick_push).
    const drained = await db.transaction(async (tx) => {
      await tx.query(`insert into notifications (id, audience, title, body) values (${id('n-aws')}, 'everyone', 'Hello', 'From AWS')`);
      return tx.query(`select * from aws.drain()`);
    });
    const n = await uuidOf('n-aws');
    assert.deepEqual(drained.filter((m: any) => m.kind === 'invoke'), [{ kind: 'invoke', target: 'send-push', body: { id: n } }]);
    assert.ok(drained.some((m: any) => m.kind === 'poke' && m.target === '/db/notifications'), 'and pokes everyone listening');
    assert.equal((await one(`select count(*)::int as c from aws.outbox`)).c, 0, 'drained in the same transaction');

    // Rolled back: nothing goes out.
    await assert.rejects(db.transaction(async (tx) => {
      await tx.query(`insert into notifications (audience, title, body) values ('everyone', 'Never', 'sent')`);
      throw new Error('rolled back');
    }));
    assert.equal((await one(`select count(*)::int as c from aws.outbox`)).c, 0);

    // Left by a scheduled job (no API call to drain it): the scheduler takes it.
    await pg.exec(`select app.kick_email()`);
    await pg.query(`select net.http_post(url := 'aws:/send-email', body := '{}'::jsonb)`);
    const left = await db.transaction((tx) => tx.query(`select * from aws.drain()`));
    assert.deepEqual(left, [], "an API call's drain takes only its own transaction's messages");
    const swept = await db.transaction((tx) => tx.query(`select * from aws.drain(true)`));
    assert.deepEqual(swept.map((m: any) => m.target), ['send-email']);
  } finally {
    await pg.exec(`update app.settings set value = null where key = 'functions_url'; delete from aws.outbox;`);
  }
});

test('live updates: one poke per channel per transaction, routed the way the app listens', async () => {
  const board = (await one(`select id from boards order by id limit 1`)).id;
  const parent = await uuidOf('u-p01');
  const drained = await db.transaction(async (tx) => {
    for (const t of ['one', 'two', 'three']) await tx.query(`insert into board_items (board_id, kind, body) values ($1, 'note', $2)`, [board, t]);
    await tx.query(`insert into notifications (audience, title, body, user_id) values ('everyone', 'Just you', 'x', $1)`, [parent]);
    return tx.query(`select * from aws.drain()`);
  });
  const pokes = drained.filter((m: any) => m.kind === 'poke').map((m: any) => m.target);
  assert.ok(pokes.includes(`/db/notifications/user-id/${parent}`), 'a personal notification pokes only its person');
  assert.ok(!pokes.includes('/db/notifications'));
  assert.equal(new Set(pokes).size, pokes.length, 'no channel twice');
  assert.deepEqual(pokes.filter((p: string) => p.startsWith('/db/board-items')), [`/db/board-items/board-id/${board}`],
    "three new items on a board: one poke on that board's channel");
  for (const p of pokes) assert.match(p, /^\/db(\/[A-Za-z0-9-]+){1,3}$/, 'AppSync Events channel names: letters, digits and dashes');
});

test("deleting an account deletes its Cognito user too, after the delete commits", async () => {
  const u = (await one(`select auth.sign_in('sub-gone', 'gone@example.test') as u`)).u;
  const drained = await db.transaction(async (tx) => {
    await tx.query(`delete from auth.users where id = $1`, [u]);
    return tx.query(`select * from aws.drain()`);
  });
  assert.deepEqual(drained.filter((m: any) => m.kind === 'login.delete'), [{ kind: 'login.delete', target: 'sub-gone', body: {} }]);
  assert.equal(await one(`select 1 from profiles where id = $1`, [u]), undefined, "the migrations' trigger removed the profile");
});

test("every scheduled job is in the scheduler's list, as the migrations last defined it, and runs here", async () => {
  const defined = new Map<string, { schedule: string; command: string }>();
  const files = [...readdirSync(join(ROOT, 'supabase/migrations')).filter((x) => x.endsWith('.sql')).sort().map((f) => join('supabase/migrations', f))];
  for (const f of files) {
    for (const m of sql(f).matchAll(/cron\.schedule\(\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*(?:'([^']*)'|\$c\$([^$]*)\$c\$)\s*\)/g)) {
      defined.set(m[1], { schedule: m[2], command: m[3] ?? m[4] });
    }
    for (const m of sql(f).matchAll(/cron\.unschedule\(\s*'([^']+)'\s*\)/g)) defined.delete(m[1]);
  }
  assert.deepEqual(Object.fromEntries(JOBS.map((j) => [j.name, { schedule: j.schedule, command: j.command }])), Object.fromEntries(defined));
  for (const j of JOBS) await pg.exec(j.command);
  await pg.exec(`delete from aws.outbox`);
});

// --- The API, end to end (aws/api/handler.ts) ----------------------------------------------------------------------
const sent: OutboxMessage[][] = [];
let sendFails = false;
const deps: Deps = {
  db,
  // Tokens here are "x.<cognito sub>.<session>[~<auth_time>]"; jwt.ts's checks have their own tests (tests/aws-api.test.ts).
  verify: async (t) => {
    const [, sub, s] = t.split('.');
    if (sub === 'forged') throw new TokenError('Bad token signature');
    const [session, at] = s.split('~');
    return { sub, session, exp: 0, ...(at ? { authTime: Number(at) } : {}) };
  },
  files: { bucket: 'kh-files', region: 'us-east-1', credentials: () => ({ accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'secret' }) },
  send: async (m) => { sent.push(m); return sendFails ? m : []; },
  issuer: 'KH Royals',
  origins: ['https://royalrockinapps.github.io'],
};
type Call = { as?: string; session?: string; body?: unknown; query?: string; headers?: Record<string, string> };
async function api(method: string, path: string, c: Call = {}) {
  const auth = c.as ? { authorization: `Bearer x.cog-${c.as}.${c.session ?? 'sess-1'}` } : {};
  const res = await handle({ method, path, query: c.query, headers: { ...auth, ...c.headers }, body: c.body === undefined ? null : JSON.stringify(c.body) }, deps);
  return { status: res.status, body: res.body ? JSON.parse(res.body) : null, headers: res.headers };
}
let linked = false;
async function link() {
  if (linked) return;
  for (const u of ['u-admin', 'u-p01', 'u-s01', 'u-s05', 'u-vbcoach', 'u-p02']) await pg.query(`select auth.sign_in($1, $2)`, [`cog-${u}`, `${u}@demo.khroyals.test`]);
  await pg.exec(`delete from aws.outbox`);
  linked = true;
}
/** The demo id ('u-p01') behind a profile id. */
async function legacyOf(uuid: string): Promise<string> {
  const [r] = await rows(`select l from unnest($1::text[]) l where md5('khroyals:' || l)::uuid = $2`, [users.users.map((u) => u.id), uuid]);
  assert.ok(r, `a demo account for ${uuid}`);
  return r.l;
}
/** What `legacy` gets from a query run directly as them (db.test.ts's way), to compare with the API's answer. */
async function directly<T = any>(legacy: string, q: string): Promise<T[]> {
  return pg.transaction(async (t) => {
    await t.exec(`select set_config('request.jwt.claim.sub', (${id(legacy)})::text, true),
                         set_config('request.jwt.claims', json_build_object('sub', ${id(legacy)}, 'aal', 'aal1')::text, true);
                  set local role authenticated;`);
    return (await t.query<any>(q)).rows;
  });
}

test('functions answer like PostgREST: values, rows, row sets, nothing, and errors with their statuses', async () => {
  await link();
  const unread = await api('POST', '/rest/v1/rpc/my_unread_count', { as: 'u-p01', body: {} });
  assert.equal(unread.status, 200);
  assert.equal(unread.body, (await directly('u-p01', 'select my_unread_count() as n'))[0].n, 'a value');

  const groups = await api('POST', '/rest/v1/rpc/my_groups', { as: 'u-s05' });
  assert.deepEqual(groups.body.map((g: any) => g.id).sort(), (await directly('u-s05', 'select id from my_groups()')).map((g) => g.id).sort(), 'a set of rows');
  assert.ok(groups.body.length > 0 && 'name' in groups.body[0]);

  const sentFeedback = await api('POST', '/rest/v1/rpc/feedback_send', { as: 'u-s01', body: { p_kind: 'bug', p_area: 'carline', p_title: 'Map spins' } });
  assert.equal(sentFeedback.status, 200);
  assert.equal(sentFeedback.body.title, 'Map spins', 'one row: an object, defaults filled in');
  assert.equal(sentFeedback.body.details, '');
  const mine = await api('POST', '/rest/v1/rpc/feedback_list', { as: 'u-s01', body: {} });
  assert.deepEqual(mine.body.map((f: any) => f.title), ['Map spins'], 'a table function: an array of objects');

  const refused = await api('POST', '/rest/v1/rpc/feedback_send', { as: 'u-s01', body: { p_kind: 'rant', p_area: 'other', p_title: 'x' } });
  assert.equal(refused.status, 400);
  assert.equal(refused.body.code, 'P0001');
  assert.match(refused.body.message, /bug or an idea/, "the function's own message, as errorText() shows it");

  const signedOut = await api('POST', '/rest/v1/rpc/feedback_list', { body: {} });
  assert.equal(signedOut.status, 401, 'signed out');
  assert.equal(signedOut.body.code, '42501');
  const unknown = await api('POST', '/rest/v1/rpc/no_such_function', { as: 'u-p01', body: { p_x: 1 } });
  assert.deepEqual([unknown.status, unknown.body.code], [404, 'PGRST202']);
  const wrongArgs = await api('POST', '/rest/v1/rpc/feedback_send', { as: 'u-s01', body: { p_kind: 'bug' } });
  assert.equal(wrongArgs.status, 404, 'required arguments missing: no such function, as PostgREST says');
  assert.equal((await api('POST', '/rest/v1/rpc/my_unread_count', { as: 'forged' })).status, 401, 'a token that fails its checks');
  assert.equal((await api('POST', '/rest/v1/rpc/my_unread_count', { as: 'nobody' })).status, 401, 'a Cognito user not linked to an account');
});

test("table reads answer like PostgREST, embedded tables included, with RLS deciding what's seen", async () => {
  await link();
  const post = (await rows(`select p.id, p.group_id from posts p where exists (select 1 from reactions r where r.post_id = p.id)
    and (select count(*) from posts q where q.group_id = p.group_id) > 1
    and exists (select 1 from profiles o where o.school_role = 'parent' and not exists (select 1 from memberships m where m.user_id = o.id and m.group_id = p.group_id))
    order by p.id limit 1`))[0];
  assert.ok(post, "the seed has a group with several posts, one with reactions, that some parent isn't in");
  const memberLegacy = await legacyOf((await one(`select m.user_id from memberships m join profiles p on p.id = m.user_id
    where m.group_id = $1 and p.school_role is not null order by m.user_id limit 1`, [post.group_id])).user_id);
  const member = { user_id: await uuidOf(memberLegacy) };
  await pg.query(`select auth.sign_in($1, $2)`, [`cog-${memberLegacy}`, `${memberLegacy}@demo.khroyals.test`]);

  const select = '*, reactions(emoji, user_id), poll_options(id, label, position, poll_votes(user_id))';
  const feed = await api('GET', '/rest/v1/posts', { as: memberLegacy, query: new URLSearchParams({ select, group_id: `eq.${post.group_id}`, order: 'created_at.desc', limit: '50' }).toString() });
  assert.equal(feed.status, 200);
  const expected = await directly(memberLegacy, `select id from posts where group_id = '${post.group_id}' order by created_at desc limit 50`);
  assert.deepEqual(feed.body.map((p: any) => p.id), expected.map((p) => p.id), 'the same posts, in order');
  const withPost = feed.body.find((p: any) => p.id === post.id);
  assert.ok(Array.isArray(withPost.reactions) && Array.isArray(withPost.poll_options), 'one-to-many embeds are arrays');
  const reactions = await directly(memberLegacy, `select emoji, user_id from reactions where post_id = '${post.id}'`);
  assert.equal(withPost.reactions.length, reactions.length);
  assert.ok(reactions.length > 0);
  assert.deepEqual(Object.keys(withPost.reactions[0]).sort(), ['emoji', 'user_id'], 'only the columns asked for');

  const memberships = await api('GET', '/rest/v1/memberships', { as: memberLegacy,
    query: `select=group_id,notification,push_muted_until,groups(name,icon,settings)&user_id=eq.${member.user_id}` });
  assert.equal(memberships.status, 200);
  assert.ok(memberships.body.length > 0);
  assert.equal(typeof memberships.body[0].groups?.name, 'string', 'a many-to-one embed is an object');

  const outsider = await legacyOf((await one(`select p.id from profiles p where p.school_role = 'parent'
    and not exists (select 1 from memberships m where m.user_id = p.id and m.group_id = $1) order by p.id limit 1`, [post.group_id])).id);
  await pg.query(`select auth.sign_in($1, $2)`, [`cog-${outsider}`, `${outsider}@demo.khroyals.test`]);
  const theirs = await api('GET', '/rest/v1/posts', { as: outsider, query: `select=id&group_id=eq.${post.group_id}` });
  assert.equal(theirs.body.length, (await directly(outsider, `select id from posts where group_id = '${post.group_id}'`)).length,
    'RLS: the same as on Supabase for someone outside the group');

  const single = await api('GET', '/rest/v1/posts', { as: memberLegacy, query: `select=id&id=eq.${post.id}`, headers: { accept: 'application/vnd.pgrst.object+json' } });
  assert.deepEqual(single.body, { id: post.id }, 'single(): one object');
  const many = await api('GET', '/rest/v1/posts', { as: memberLegacy, query: `select=id&group_id=eq.${post.group_id}`, headers: { accept: 'application/vnd.pgrst.object+json' } });
  assert.deepEqual([many.status, many.body.code], [406, 'PGRST116'], 'single() with several rows');

  const some = (await rows(`select id from groups order by id limit 2`)).map((g) => g.id);
  const byIn = await api('GET', '/rest/v1/groups', { as: 'u-admin', query: `select=id&id=in.(${some.join(',')})&order=id` });
  assert.deepEqual(byIn.body.map((g: any) => g.id), (await directly('u-admin', `select id from groups where id in ('${some.join("','")}') order by id`)).map((g) => g.id));
  const byOr = await api('GET', '/rest/v1/groups', { as: 'u-admin', query: `select=id&or=(id.eq.${some[0]},id.eq.${some[1]})` });
  assert.equal(byOr.status, 200);
  // The app's read of critical alerts (listAlerts): active ones first however old, then the ones that ended last.
  const drills = await rows(`insert into critical_alerts (kind, title, created_at, ended_at)
    select 'weather', 'Drill ' || i, now() - interval '1 day' + i * interval '1 hour', case when i > 1 then now() - i * interval '1 minute' end
    from generate_series(1, 7) i returning id, title`);
  const alerts = await api('GET', '/rest/v1/critical_alerts', { as: 'u-admin', query: 'select=*&order=ended_at.desc.nullsfirst&limit=3' });
  assert.deepEqual(alerts.body.map((a: any) => a.title), ['Drill 1', 'Drill 2', 'Drill 3'], 'six newer ones that ended never hide the active one');
  const still = await api('GET', '/rest/v1/critical_alerts', { as: 'u-admin', query: 'select=*&ended_at=is.null' });
  assert.deepEqual(still.body.map((a: any) => a.title), ['Drill 1']);
  await rows(`delete from critical_alerts where id in ('${drills.map((d) => d.id).join("','")}') returning id`);

  assert.equal((await api('GET', '/rest/v1/groups', { as: 'u-admin', query: 'select=id&name=cs.{x}' })).status, 400, "filters the app doesn't use are refused");
  assert.equal((await api('GET', '/rest/v1/groups', { as: 'u-admin', query: 'select=nope' })).status, 400, 'an unknown column');
  assert.equal((await api('GET', '/rest/v1/no_table', { as: 'u-admin' })).status, 404);
  assert.equal((await api('GET', '/rest/v1/profiles', { query: 'select=id' })).body.length, 0, 'signed out: RLS shows nothing');
});

test('step-up MFA: admin powers need a code once per sign-in, as on Supabase', async () => {
  await link();
  const event = { title: 'Picture day (AWS)', starts_on: '2026-11-05' };
  const insert = (session: string) => api('POST', '/rest/v1/events', { as: 'u-admin', session, body: event, query: 'select=id',
    headers: { prefer: 'return=representation' } });
  assert.equal((await insert('sess-1')).status, 403, 'calendar.school is an admin power: not without the code');

  const aal1 = await api('GET', '/auth/v1/aal', { as: 'u-admin' });
  assert.deepEqual(aal1.body, { currentLevel: 'aal1', nextLevel: 'aal1' });
  const enrolled = await api('POST', '/auth/v1/factors', { as: 'u-admin', body: { friendly_name: 'KH Royals' } });
  assert.equal(enrolled.status, 200);
  assert.match(enrolled.body.totp.uri, /^otpauth:\/\/totp\/KH%20Royals%3Au-admin%40demo\.khroyals\.test\?secret=/);
  const secret = base32Decode(enrolled.body.totp.secret);
  const factor = enrolled.body.id;

  const wrong = await api('POST', `/auth/v1/factors/${factor}/verify`, { as: 'u-admin', body: { code: '000000' === codeAt(secret, stepAt(Date.now() / 1000)) ? '111111' : '000000' } });
  assert.deepEqual([wrong.status, wrong.body.message], [422, 'Invalid TOTP code entered']);
  assert.equal((await one(`select failures from auth.mfa_factors where id = $1`, [factor])).failures, 1, 'a wrong code is counted (and kept)');

  const code = codeAt(secret, stepAt(Date.now() / 1000));
  assert.deepEqual((await api('POST', `/auth/v1/factors/${factor}/verify`, { as: 'u-admin', body: { code } })).body, { aal: 'aal2' });
  assert.equal((await api('POST', `/auth/v1/factors/${factor}/verify`, { as: 'u-admin', body: { code } })).status, 422, 'the same code never twice');

  const made = await insert('sess-1');
  assert.equal(made.status, 201, 'the verified sign-in has its admin powers');
  assert.deepEqual(Object.keys(made.body[0]), ['id'], 'return=representation with select=id');
  assert.equal((await insert('sess-2')).status, 403, 'another sign-in still needs its own code');
  assert.deepEqual((await api('GET', '/auth/v1/aal', { as: 'u-admin', session: 'sess-2' })).body, { currentLevel: 'aal1', nextLevel: 'aal2' });

  const gone = await api('DELETE', '/rest/v1/events', { as: 'u-admin', query: `id=eq.${made.body[0].id}` });
  assert.equal(gone.status, 204);
  assert.equal((await rows(`select 1 from events where id = $1`, [made.body[0].id])).length, 0);
  assert.equal((await api('DELETE', '/rest/v1/events', { as: 'u-admin' })).status, 400, 'never a delete without a filter');

  assert.equal((await api('DELETE', `/auth/v1/factors/${factor}`, { as: 'u-admin', session: 'sess-2' })).status, 403, 'removing it takes a verified sign-in');
  assert.equal((await api('DELETE', `/auth/v1/factors/${factor}`, { as: 'u-admin', session: 'sess-1' })).status, 200);
  assert.equal((await insert('sess-1')).status, 403, 'without the factor, the sign-in is back to aal1');
  assert.equal((await api('GET', '/auth/v1/factors', { })).status, 401);
});

test("one sign-in per account: the API checks each request like PostgREST's pre-request", async () => {
  await link();
  const now = Math.floor(Date.now() / 1000);
  const keyA = 'a1'.repeat(32), keyB = 'b2'.repeat(32);
  const proof = (key: string, sid: string) => ({ 'x-device-proof': proofValue(now, hmacHex(key, proofMessage(sid, now))) });
  const call = (session: string, headers: Record<string, string> = {}) =>
    api('POST', '/rest/v1/rpc/my_access', { as: 'u-p02', session, body: {}, headers });
  assert.equal((await call(`one~${now - 600}`)).status, 200);
  const claimed = await api('POST', '/rest/v1/rpc/session_claim', { as: 'u-p02', session: `one~${now - 600}`, body: { p_key: keyA, p_platform: 'ios' } });
  assert.equal(claimed.status, 200);
  const bare = await call(`one~${now - 600}`);
  assert.deepEqual([bare.status, bare.body.message], [401, 'device_proof'], 'a copied token without its device');
  assert.equal((await call(`one~${now - 600}`, proof(keyA, 'one'))).status, 200);
  // Signing in on another device signs the first one out.
  assert.equal((await api('POST', '/rest/v1/rpc/session_claim', { as: 'u-p02', session: `two~${now + 5}`, body: { p_key: keyB } })).status, 200);
  const replaced = await call(`one~${now - 600}`, proof(keyA, 'one'));
  assert.deepEqual([replaced.status, replaced.body.message], [401, 'session_replaced']);
  assert.equal((await call(`two~${now + 5}`, proof(keyB, 'two'))).status, 200);
  await pg.query(`delete from app.active_sessions where user_id = ${id('u-p02')}`);
});

test("files: the bucket's policies decide uploads, links and removals; S3 follows after the commit", async () => {
  await link();
  const me = await uuidOf('u-p01');
  const other = await uuidOf('u-p02');
  sent.length = 0;
  const up = await api('POST', '/storage/v1/upload', { as: 'u-p01', body: { bucket: 'avatars', path: `${me}/me.jpg`, contentType: 'image/jpeg', size: 1234 } });
  assert.equal(up.status, 200);
  assert.equal(up.body.url, 'https://kh-files.s3.us-east-1.amazonaws.com/');
  assert.equal(up.body.fields.key, `avatars/${me}/me.jpg`);
  assert.ok(up.body.fields.policy && up.body.fields['x-amz-signature']);
  const theirs = await api('POST', '/storage/v1/upload', { as: 'u-p01', body: { bucket: 'avatars', path: `${other}/me.jpg`, contentType: 'image/jpeg', size: 1234 } });
  assert.equal(theirs.status, 403, "someone else's folder: the avatars policy refuses");
  assert.equal((await api('POST', '/storage/v1/upload', { as: 'u-p01', body: { bucket: 'avatars', path: `${me}/me.jpg`, contentType: 'image/jpeg', size: 1 } })).status, 409, 'a name already taken');
  assert.equal((await api('POST', '/storage/v1/upload', { as: 'u-p01', body: { bucket: 'avatars', path: `${me}/../x.jpg`, contentType: 'image/jpeg', size: 1 } })).status, 400);
  const notes = await one(`select file_size_limit::float8 as l from storage.buckets where id = 'absence-notes'`);
  if (notes?.l) {
    const big = await api('POST', '/storage/v1/upload', { as: 'u-p01', body: { bucket: 'absence-notes', path: `${me}/note.pdf`, contentType: 'application/pdf', size: notes.l + 1 } });
    assert.equal(big.status, 413, "over the bucket's size limit");
  }

  const links = await api('POST', '/storage/v1/sign', { as: 'u-p02', body: { bucket: 'avatars', paths: [`${me}/me.jpg`, `${me}/missing.jpg`], expiresIn: 600 } });
  assert.equal(links.status, 200);
  assert.match(links.body[0].signedUrl, /^https:\/\/kh-files\.s3\.us-east-1\.amazonaws\.com\/avatars\/[0-9a-f-]+\/me\.jpg\?X-Amz-Algorithm=/);
  assert.equal(links.body[1].signedUrl, null);
  assert.equal((await api('POST', '/storage/v1/sign', { body: { bucket: 'avatars', paths: [`${me}/me.jpg`] } })).body[0].signedUrl, null, 'signed out: no link');

  assert.deepEqual((await api('POST', '/storage/v1/remove', { as: 'u-p02', body: { bucket: 'avatars', paths: [`${me}/me.jpg`] } })).body, [], "not someone else's");
  const removed = await api('POST', '/storage/v1/remove', { as: 'u-p01', body: { bucket: 'avatars', paths: [`${me}/me.jpg`] } });
  assert.deepEqual(removed.body, [{ name: `${me}/me.jpg`, bucket_id: 'avatars' }]);
  assert.deepEqual(sent.flat().filter((m) => m.kind === 'file.delete'), [{ kind: 'file.delete', target: `avatars/${me}/me.jpg`, body: {} }]);
});

test("what couldn't be sent after the commit goes back in the outbox for the scheduler", async () => {
  await link();
  await pg.exec(`delete from aws.outbox; update app.settings set value = 'aws:' where key = 'functions_url'`);
  sendFails = true;
  try {
    const r = await api('POST', '/rest/v1/rpc/feedback_send', { as: 'u-s01', body: { p_kind: 'idea', p_area: 'calendar', p_title: 'Requeue me' } });
    assert.equal(r.status, 200, 'the call itself succeeded');
    const back = await rows(`select kind, target from aws.outbox order by id`);
    assert.ok(back.length > 0, 'the messages are back');
    assert.deepEqual(back, sent.at(-1)!.map((m) => ({ kind: m.kind, target: m.target })));
  } finally {
    sendFails = false;
    await pg.exec(`delete from aws.outbox; update app.settings set value = null where key = 'functions_url'`);
  }
  const pre = await api('OPTIONS', '/rest/v1/rpc/x', { headers: { origin: 'https://royalrockinapps.github.io' } });
  assert.equal(pre.headers['access-control-allow-origin'], 'https://royalrockinapps.github.io', 'the web app may call');
  assert.equal((await api('OPTIONS', '/rest/v1/rpc/x', { headers: { origin: 'https://evil.example' } })).headers['access-control-allow-origin'], undefined);
});

test("live updates reach every screen the app keeps live: its subscriptions match the database's routes", async () => {
  const routes = await rows(`select table_name, column_name from realtime.routes order by 1`);
  assert.deepEqual(Object.fromEntries(routes.map((r) => [r.table_name, r.column_name])), ROUTES, 'aws/api/realtime.ts and compat.sql agree');
  const published = new Set((await rows(`select tablename from pg_publication_tables where pubname = 'supabase_realtime'`)).map((r) => r.tablename));
  const src = readdirSync(join(ROOT, 'src/api')).filter((f) => f.endsWith('.ts')).map((f) => sql(join('src/api', f))).join('\n');
  const subs = [...src.matchAll(/\{\s*(?:event: '[A-Z*]+',\s*)?table: '([a-z_]+)'(?:,\s*filter: `([a-z_]+)=eq\.\$\{[^}]+\}`)?\s*\}/g)];
  assert.ok(subs.length >= 25, `the app's subscriptions were found (${subs.length})`);
  const me = await uuidOf('u-p01');
  for (const [, table, column] of subs) {
    assert.ok(published.has(table), `${table} is published`);
    const chans = channelsFor({ table, filter: column ? `${column}=eq.${me}` : undefined }, me);
    assert.ok(chans.length > 0, table);
  }
});

test('the scheduler runs the jobs due this minute, then sends the whole outbox; a failing job stops nothing', async () => {
  await pg.exec(`delete from aws.outbox; update app.settings set value = 'aws:' where key = 'functions_url'`);
  try {
    await pg.query(`select net.http_post(url := 'aws:/send-email', body := '{}'::jsonb)`);   // left by an earlier job
    const got: OutboxMessage[] = [];
    const jobs = [...JOBS, { name: 'broken', schedule: '* * * * *', command: 'select app.no_such_job()' }];
    const r = await sweep(db, new Date('2026-12-04T08:40:00Z'), async (m) => { got.push(...m); return []; }, jobs);
    assert.ok(r.ran.includes('student-roster-sync') && r.ran.includes('retry-push') && r.ran.includes('send-email'), '8:40 UTC: the nightly roster sync and the every-minute jobs');
    assert.ok(!r.ran.includes('student-alerts'), 'the hourly sweep runs at :20');
    assert.deepEqual(r.failedJobs, ['broken']);
    assert.ok(got.some((m) => m.kind === 'invoke' && m.target === 'send-email'), 'the outbox went out');
    assert.ok(got.some((m) => m.kind === 'invoke' && m.target === 'student-records' && (m.body as any).action === 'sync'), "the roster sync's kick");
    assert.equal((await one(`select count(*)::int as c from aws.outbox`)).c, 0);

    await pg.query(`select net.http_post(url := 'aws:/send-push', body := '{}'::jsonb)`);
    const failing = await sweep(db, new Date('2026-12-04T08:41:30Z'), async (m) => m, []);
    assert.deepEqual([failing.sent, failing.requeued], [0, 1], 'AWS down: kept for next minute');
    assert.equal((await one(`select count(*)::int as c from aws.outbox`)).c, 1);
  } finally {
    await pg.exec(`delete from aws.outbox; update app.settings set value = null where key = 'functions_url'`);
  }
});

test('the Cognito trigger links each sign-in (email code, Apple, Google) to its account; token refreshes are left alone', async () => {
  const event = (triggerSource: string, attrs: Record<string, string>) => ({ triggerSource, userName: attrs.sub, request: { userAttributes: attrs } });
  await linkSignIn(event('TokenGeneration_HostedAuth', { sub: 'apple-1', email: 'grace@privaterelay.appleid.com', email_verified: 'true',
    given_name: 'Grace', family_name: 'Hopper' }), db);
  const grace = (await one(`select auth.user_for('apple-1') as u`)).u;
  assert.deepEqual(await one(`select first_name, last_name, school_role from profiles where id = $1`, [grace]),
    { first_name: 'Grace', last_name: 'Hopper', school_role: null }, 'a new person, named from Apple, waiting for approval');
  await linkSignIn(event('TokenGeneration_Authentication', { sub: 'cog-u-s02', email: 'u-s02@demo.khroyals.test', email_verified: 'true' }), db);
  assert.equal((await one(`select auth.user_for('cog-u-s02') as u`)).u, await uuidOf('u-s02'), 'an existing account by its email');
  await linkSignIn(event('TokenGeneration_RefreshTokens', { sub: 'refresh-only', email: 'r@example.test' }), db);
  assert.equal((await one(`select auth.user_for('refresh-only') as u`)).u, null);
  await assert.rejects(linkSignIn(event('TokenGeneration_Authentication', { sub: 'x', email: 'x@example.test', email_verified: 'false' }), db), /Confirm/);
});
