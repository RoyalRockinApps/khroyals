/**
 * The app stores' review account (migration …_review_account.sql): its fixed code works for it alone, and someone outside
 * the school who signs in with it finds nobody but its made-up children, whatever they ask the server for.
 */
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import users from '../mock-db/comms/users.json';

const ROOT = join(__dirname, '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const db = new PGlite();
const rows = async <T = any>(q: string): Promise<T[]> => (await db.query<T>(q)).rows;
const one = async <T = any>(q: string): Promise<T> => (await rows<T>(q))[0];
const REVIEWER = '00000000-0000-4000-8000-00000000f00d', PARENT = '00000000-0000-4000-8000-00000000beef';
const id = (legacy: string) => `md5('khroyals:${legacy}')::uuid`;

async function asSuper() { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '', false)`); }
async function as(uid: string) {
  await asSuper();
  await db.exec(`select set_config('request.jwt.claim.sub', '${uid}', false), set_config('request.jwt.claims', '{"sub":"${uid}","aal":"aal1"}', false); set role authenticated`);
}
const signIn = async (email: string, code: string) => (await one(`select public.review_sign_in('${email}', '${code}') ok`)).ok;

before(async () => {
  await db.exec(read('supabase/tests/supabase_stubs.sql'));
  for (const f of readdirSync(join(ROOT, 'supabase/migrations')).filter((x) => x.endsWith('.sql')).sort()) await db.exec(read(join('supabase/migrations', f)));
  for (const u of users.users) {
    await db.query(`insert into auth.users (id, email, raw_user_meta_data) values (${id(u.id)}, $1, $2)`, [`${u.id}@demo.khroyals.test`, { first_name: u.firstName, last_name: u.lastName }]);
  }
  await db.exec(read('supabase/seed.sql'));
  // Two parents alike, one of them the review account, with the grade chats open.
  for (const [uid, email] of [[REVIEWER, 'review@school.example'], [PARENT, 'parent@school.example']]) {
    await db.exec(`insert into app.allowed_emails (email, school_role) values ('${email}', 'parent');
                   insert into auth.users (id, email, raw_user_meta_data) values ('${uid}', '${email}', '{"first_name":"Store","last_name":"Reviewer"}')`);
  }
  await db.exec(`select app.review_account_set('${REVIEWER}', '12345678', now() + interval '90 days');
    insert into guardians (guardian_id, student_id, relation) select '${PARENT}', p.id, 'father' from profiles p where p.last_name = 'Sample-Review';
    select app.roll_grade_chats();
    insert into gallery_albums (id, title, created_by) values (gen_random_uuid(), 'Field day', ${id('u-eng')});
    insert into storage.objects (bucket_id, name) values ('avatars', ${id('u-eng')} || '/me.jpg'), ('avatars', '${REVIEWER}/me.jpg')`);
});

test('the code: eight digits, that account only, until its day, and ten wrong ones stop it for an hour', async () => {
  await asSuper();
  assert.equal(await signIn('Review@school.example ', '12345678'), true);
  assert.equal(await signIn('parent@school.example', '12345678'), false, 'nobody else has one');
  for (const bad of ['123456', '1234567', '12345679', '']) assert.equal(await signIn('review@school.example', bad), false, bad);
  for (let i = 0; i < 6; i++) await signIn('review@school.example', '00000000');
  assert.equal(await signIn('review@school.example', '12345678'), false, 'locked, even with the right one');
  await db.exec(`update app.review_accounts set tries_from = now() - interval '61 minutes'`);
  assert.equal(await signIn('review@school.example', '12345678'), true);
  await db.exec(`update app.review_accounts set until = now() - interval '1 second'`);
  assert.equal(await signIn('review@school.example', '12345678'), false, 'over');
  await db.exec(`select app.review_account_set('${REVIEWER}', '87654321', now() + interval '9 days')`);
  assert.equal(await signIn('review@school.example', '12345678'), false, 'a new code replaces the old');
  assert.equal(await signIn('review@school.example', '87654321'), true);
  assert.equal((await rows(`select 1 from app.review_accounts where code_hash like '%87654321%' or salt like '%87654321%'`)).length, 0);
  // Only the server asks, and only the owner sets one up.
  for (const [f, who] of [['public.review_sign_in(text, text)', ['anon', 'authenticated']], ['app.review_account_set(uuid, text, timestamptz)', ['anon', 'authenticated', 'service_role']],
    ['app.review_account_end()', ['anon', 'authenticated', 'service_role']]] as const) {
    for (const role of who) assert.equal((await one(`select has_function_privilege('${role}', '${f}', 'execute') ok`)).ok, false, `${role} ${f}`);
  }
});

test('it is a parent without powers for good, and only of made-up children', async () => {
  await asSuper();
  const refused = (q: string, why: RegExp) => assert.rejects(db.query(q), why);
  await refused(`select app.review_account_set('${REVIEWER}', '1234', now() + interval '9 days')`, /8 digits/);
  await refused(`select app.review_account_set('${REVIEWER}', '12345678', now() + interval '400 days')`, /180 days/);
  await refused(`select app.review_account_set(${id('u-eng')}, '12345678', now() + interval '9 days')`, /without admin powers/);
  await refused(`select app.review_account_set('${PARENT}', '12345678', now() + interval '9 days')`, /real children/);
  await refused(`update profiles set school_role = 'teacher' where id = '${REVIEWER}'`, /stays a parent/);
  await refused(`update profiles set admin_tier = 'office' where id = '${REVIEWER}'`, /stays a parent/);
  await refused(`update profiles set carline_duty = true where id = '${REVIEWER}'`, /stays a parent/);
  await refused(`insert into guardians (guardian_id, student_id) values ('${REVIEWER}', ${id('u-s05')})`, /made-up children/);
});

test('whatever it reads, it finds nobody at the school; the same parent without the limit does', async () => {
  await asSuper();
  const others = await rows<{ id: string; name: string }>(`select id, first_name || ' ' || last_name as name from profiles
    where id not in ('${REVIEWER}', '${PARENT}') and last_name <> 'Sample-Review'`);
  assert.ok(others.length > 20);
  const tables = (await rows(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'v') and has_table_privilege('authenticated', c.oid, 'select') order by 1`)).map((r) => `select * from public.${r.relname}`);
  // Every read function that needs nothing said, or only things with defaults.
  const functions = (await rows(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.provolatile <> 'v' and p.pronargs = p.pronargdefaults and p.prorettype <> 'trigger'::regtype
      and has_function_privilege('authenticated', p.oid, 'execute') order by 1`)).map((r) => `select public.${r.proname}()`);
  const found = async (uid: string) => {
    await as(uid);
    const hits: string[] = [];
    for (const q of [...tables, ...functions]) {
      const got = JSON.stringify(await rows(q).catch((e) => { assert.ok(!/does not exist/.test(e.message), `${q}: ${e.message}`); return []; }));
      const who = others.filter((o) => got.includes(o.name) || got.includes(o.id));
      if (who.length) hits.push(`${q}: ${who.length}`);
    }
    return hits;
  };
  const parent = await found(PARENT);
  assert.ok(parent.length > 3 && parent.some((h) => h.includes('public.profiles')), 'the check finds people when they are there');
  assert.deepEqual(await found(REVIEWER), []);
});

test('the searches, groups, albums, files, other children\'s allergies and the grade chats are closed to it, and its family is there', async () => {
  await asSuper();
  assert.equal((await rows(`select 1 from memberships where user_id = '${REVIEWER}'`)).length, 0);
  assert.ok((await rows(`select 1 from memberships where user_id = '${PARENT}'`)).length > 0, 'the other parent is in them');
  await as(REVIEWER);
  assert.deepEqual((await rows(`select first_name from profiles order by 1`)).map((r) => r.first_name), ['Avery', 'Jordan', 'Store']);
  assert.equal((await rows('select public.my_pickup_children()')).length, 2, 'the car line works');
  for (const t of ['groups', 'posts', 'boards', 'gallery_albums', 'gallery_photos', 'market_listings', 'volunteer_opportunities', 'rosters']) {
    assert.equal((await rows(`select 1 from ${t}`)).length, 0, t);
  }
  assert.deepEqual((await rows(`select name from storage.objects`)).map((r) => r.name), [`${REVIEWER}/me.jpg`]);
  assert.deepEqual((await one(`select public.pickup_transfer_people('an') p`)).p, []);
  const g = (await as(PARENT), await one(`select id from groups where grade is null limit 1`)).id;
  await as(REVIEWER);
  await assert.rejects(db.query(`select public.create_post('${g}', 'message', 'hello')`));
  assert.ok(g);
  await db.query(`select public.join_group('${g}')`).catch(() => {});   // refused or ignored: never in
  await asSuper();
  assert.equal((await rows(`select 1 from memberships where user_id = '${REVIEWER}'`)).length, 0);
});

test('ending it stops the code and signs it out; it stays limited', async () => {
  await asSuper();
  await db.exec(`insert into auth.sessions (user_id) values ('${REVIEWER}'), ('${PARENT}')`);
  assert.equal((await one('select app.review_account_end() n')).n, 1);
  assert.equal(await signIn('review@school.example', '87654321'), false);
  assert.deepEqual((await rows('select user_id from auth.sessions')).map((r) => r.user_id), [PARENT]);
  assert.equal((await one(`select app.is_reviewer('${REVIEWER}') r`)).r, true);
});

test('the app asks about a fixed code only when 8 digits are typed, and no code or reviewer address is in the repo', () => {
  const auth = read('src/api/auth.ts');
  assert.match(auth, /if \(token\.length === 8\) \{\s*const \{ data \} = await sb\(\)\.functions\.invoke\('review-sign-in'/);
  const fn = read('supabase/functions/review-sign-in/index.ts');
  assert.ok(fn.indexOf("admin.rpc('review_sign_in'") < fn.indexOf('generateLink(') && /right !== true\) return reply\(403/.test(fn), 'the database says yes first');
  for (const f of ['scripts/review_account.mjs', '.github/workflows/review-account.yml']) assert.doesNotMatch(read(f), /appreview|@net-|@khroyals/, f);
  // The workflow's logs can be read by anyone: it's started by hand, from main, and never prints the email or code.
  const flow = read('.github/workflows/review-account.yml');
  assert.match(flow, /\non:\n {2}workflow_dispatch:\n/);
  assert.doesNotMatch(flow, /\n {2}(push|pull_request|schedule|workflow_run):|npm (ci|install|run)/);
  assert.match(flow, /if: github\.ref == 'refs\/heads\/main'[\s\S]*environment: live-khroyals/);
  const quiet = /if \(GIVEN\) console\.log\((.*)\);/.exec(read('scripts/review_account.mjs'))![1];
  assert.doesNotMatch(quiet, /EMAIL|code\}|GIVEN/);
});
