/**
 * Runs the Supabase migrations + seed in PGlite (real Postgres compiled to
 * WASM) and checks the server-side permission rules and row-level security —
 * the same scenarios as permissions.test.ts, enforced by the database.
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import users from '../mock-db/comms/users.json';
import { accessSchema } from '../src/api/schemas';
import { notificationHref } from '../src/comms/inbox';
import { REMOVAL_REASONS } from '../src/gallery/removal';
import { groupSettingsSchema } from '../src/api/schemas';
import { hmacHex, proofMessage, proofValue } from '../src/api/deviceProof';

const ROOT = join(__dirname, '..');
const sql = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const db = new PGlite();

const id = (legacy: string) => `md5('khroyals:${legacy}')::uuid`;
const CHI = (t: string) => `'${t} America/Chicago'::timestamptz`;
/** The car line pickup spot (app.settings), as SQL arguments. */
const AT = '34.7264, -86.6177';

async function asSuper() {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '', false);`);
}
/** Act as a demo person; `mfa` = session verified with an authenticator app (aal2). */
async function as(legacy: string, mfa = false) {
  await asSuper();
  await db.exec(`select set_config('request.jwt.claim.sub', ${id(legacy)}::text, false),
                        set_config('request.jwt.claims', json_build_object('sub', ${id(legacy)}, 'aal', '${mfa ? 'aal2' : 'aal1'}')::text, false);
                 set role authenticated;`);
}
async function one<T = any>(q: string): Promise<T> { return (await db.query<any>(q)).rows[0]; }
async function rows<T = any>(q: string): Promise<T[]> { return (await db.query<any>(q)).rows; }
async function can(legacy: string, group: string, action: string, at = '2026-10-14 15:00') {
  await asSuper();
  return (await one(`select app.can(${id(group)}, '${action}', ${id(legacy)}, ${CHI(at)}) as d`)).d as { allowed: boolean; needsApproval?: boolean; reason?: string };
}
async function rejects(q: string, re: RegExp) {
  await assert.rejects(db.query(q), (e: any) => re.test(e.message));
}
/**
 * Runs a test that needs a school day in the coming week as if no break were on: the No School days from today to a
 * week out move ten years ahead while it runs and come back after (Christmas break, Spring break).
 */
async function outsideBreaks(f: () => Promise<void>) {
  await asSuper();
  const moved = (await rows(`update events set starts_on = starts_on + 3650, ends_on = ends_on + 3650
    where group_id is null and category in ('No School', 'Teacher In-Service', 'E-Learning')
      and starts_on <= app.school_today() + 8 and coalesce(ends_on, starts_on) >= app.school_today() returning id`)).map((r) => r.id);
  try { await f(); } finally {
    await asSuper();
    if (moved.length) await db.query(`update events set starts_on = starts_on - 3650, ends_on = ends_on - 3650 where id = any ($1::uuid[])`, [moved]);
  }
}

before(async () => {
  await db.exec(sql('supabase/tests/supabase_stubs.sql'));
  for (const f of readdirSync(join(ROOT, 'supabase/migrations')).filter((x) => x.endsWith('.sql')).sort()) await db.exec(sql(join('supabase/migrations', f)));
  for (const u of users.users) {
    await db.query(`insert into auth.users (id, email, raw_user_meta_data) values (${id(u.id)}, $1, $2)`,
      [`${u.id}@demo.khroyals.test`, { first_name: u.firstName, last_name: u.lastName }]);
  }
  await db.exec(sql('supabase/seed.sql'));
  // Test admins (the public seed gives demo accounts no admin powers).
  await db.exec(`update profiles set school_role = 'admin' where id in (${id('u-admin')}, ${id('u-ap')});
                 select app.bootstrap_director('u-admin@demo.khroyals.test');
                 update profiles set admin_tier = 'administrator' where id = ${id('u-ap')};`);
  // Every notification the tests send is logged with who it reached (the last test checks them all).
  await db.exec(sql('supabase/tests/notification_log.sql'));
});

test('grade restrictions retain Kindergarten and reject empty or invalid audiences', async () => {
  await as('u-eng');
  const settings = JSON.stringify((await one(`select settings from groups where id = ${id('g-eng-p3')}`)).settings).replace(/'/g, "''");
  const create = (rules: string) => `select id from create_group('Kindergarten test', '', 'K', '#00239C', 'class', '${settings}'::jsonb, '${rules}'::jsonb)`;
  const group = await one(create('[{"grades":[0],"assignAs":"member"}]'));
  await asSuper();
  assert.deepEqual((await one(`select grades from assignment_rules where group_id = '${group.id}'`)).grades, [0]);
  assert.equal((await rows(`select p.grade from memberships m join profiles p on p.id = m.user_id where m.group_id = '${group.id}' and m.source = 'rule'`))
    .every((p) => p.grade === 0), true);
  await db.exec(`delete from groups where id = '${group.id}'`);
  await as('u-eng');
  for (const grades of ['[]', '[13]', '[-4]', '[0.5]', '["0"]', 'null']) {
    await assert.rejects(db.query(create(`[{"grades":${grades},"assignAs":"member"}]`)));
  }
});

test('push delivery claims recover after interruption and only retry unprocessed devices', async () => {
  await asSuper();
  await db.exec(`update notifications set status = 'sent' where status in ('queued', 'sending');
    insert into notifications (id, audience, title, body) values (${id('push-retry')}, 'everyone', 'Test', 'Retry');
    update notifications set push_remaining = array['a', 'b'] where id = ${id('push-retry')};
    set role service_role;`);
  const first = await one('select * from push_claim()');
  assert.equal(first.id, (await one(`select ${id('push-retry')} as id`)).id);
  assert.equal(await one('select * from push_claim()'), undefined, 'a live claim cannot be taken twice');
  assert.equal((await one(`select push_progress('${first.id}', '${first.push_claim_id}', array['a'], 1) as ok`)).ok, true);
  await db.exec(`select push_release('${first.id}', '${first.push_claim_id}', 'offline');`);
  assert.equal((await one(`select status from notifications where id = '${first.id}'`)).status, 'queued');
  await db.exec(`update notifications set push_retry_after = now() - interval '1 second' where id = '${first.id}'`);
  const second = await one('select * from push_claim()');
  assert.deepEqual(second.push_remaining, ['b']);
  assert.equal(second.sent_count, 1);
  await db.exec(`update notifications set push_claim_until = now() - interval '1 second' where id = '${first.id}'`);
  const third = await one('select * from push_claim()');
  assert.notEqual(third.push_claim_id, second.push_claim_id);
  assert.equal((await one(`select push_progress('${first.id}', '${second.push_claim_id}', array['b'], 1) as ok`)).ok, false, 'stale workers cannot checkpoint');
  await db.exec(`select push_progress('${first.id}', '${third.push_claim_id}', array['b'], 1);
    select push_release('${first.id}', '${third.push_claim_id}');`);
  const final = await one(`select status, sent_count from notifications where id = '${first.id}'`);
  assert.deepEqual(final, { status: 'sent', sent_count: 2 });
  await as('u-p01');
  await rejects('select * from push_claim()', /permission denied/);
  await asSuper();
});

test('seed: rule sync builds memberships from the roster', async () => {
  const n = await one(`select count(*)::int as n from memberships where source = 'rule'`);
  assert.ok(n.n > 50);
  // Guardians follow students: parent of a 10th grader is a member of the Class of 2029 parents Q&A.
  assert.equal((await one(`select role from memberships where group_id = ${id('g-c2029-parents')} and user_id = ${id('u-p01')}`)).role, 'member');
  assert.equal(await one(`select 1 from memberships where group_id = ${id('g-c2029-parents')} and user_id = ${id('u-p07')}`), undefined);
  // Manual owner preserved.
  assert.equal((await one(`select role from memberships where group_id = ${id('g-c2029-parents')} and user_id = ${id('u-ap')}`)).role, 'owner');
});

test('broadcast: subscribers read and react, cannot post or comment', async () => {
  assert.equal((await can('u-s01', 'g-announce', 'viewContent')).allowed, true);
  assert.equal((await can('u-s01', 'g-announce', 'react')).allowed, true);
  assert.equal((await can('u-s01', 'g-announce', 'post')).allowed, false);
  assert.equal((await can('u-s01', 'g-announce', 'comment')).allowed, false);
  assert.equal((await can('u-libr', 'g-announce', 'post')).allowed, true);
});

test('Q&A: questions held for approval; only moderators answer', async () => {
  const d = await can('u-p01', 'g-c2029-parents', 'askQuestion');
  assert.deepEqual([d.allowed, d.needsApproval], [true, true]);
  assert.equal((await can('u-p01', 'g-c2029-parents', 'answerQuestion')).allowed, false);
  assert.equal((await can('u-couns', 'g-c2029-parents', 'answerQuestion')).allowed, true);
});

test('lockdown, quiet hours, silence and mute', async () => {
  assert.match((await can('u-s01', 'g-homecoming', 'post')).reason!, /Paused/);
  assert.equal((await can('u-ap', 'g-homecoming', 'post')).allowed, true);
  assert.equal((await can('u-s01', 'g-eng-p3', 'post', '2026-10-14 22:30')).allowed, false);
  assert.equal((await can('u-s01', 'g-eng-p3', 'post', '2026-10-14 15:00')).allowed, true);
  assert.equal((await can('u-s08', 'g-eng-p3', 'post')).allowed, false);
  assert.equal((await can('u-s08', 'g-eng-p3', 'react')).allowed, true);
  assert.equal((await can('u-s03', 'g-vb', 'post', '2026-10-15 14:00')).allowed, false);
  assert.equal((await can('u-s03', 'g-vb', 'post', '2026-10-15 16:00')).allowed, true);
});

test('private and hidden groups; admins act as owners', async () => {
  assert.equal((await can('u-p01', 'g-faculty', 'viewContent')).allowed, false);
  assert.equal((await can('u-s01', 'g-robotics', 'viewContent')).allowed, false);
  await asSuper();
  assert.equal((await one(`select app.effective_role(${id('g-vb')}, ${id('u-admin')}) as r`)).r, 'owner');
  assert.equal((await one(`select app.effective_role(${id('g-vb')}, ${id('u-s07')}) as r`)).r, 'moderator');
});

test('RLS: a parent only sees groups and posts they are allowed to', async () => {
  await as('u-p01');
  const names = (await rows<{ slug: string }>('select slug from groups')).map((g) => g.slug);
  assert.ok(names.includes('g-announce'));
  assert.ok(!names.includes('g-faculty'), 'hidden staff group is invisible');
  assert.equal((await rows(`select id from posts where group_id = ${id('g-faculty')}`)).length, 0);
  assert.ok((await rows(`select id from posts where group_id = ${id('g-announce')}`)).length > 0);
  // Can't read the email directory.
  assert.equal((await rows(`select * from profile_private where id <> ${id('u-p01')}`)).length, 0);
  // Direct writes are blocked; only the API functions write.
  await rejects(`insert into posts (group_id, kind, body) values (${id('g-announce')}, 'message', 'hi')`, /permission denied/);
  await rejects(`update groups set name = 'x'`, /permission denied/);
});

test('API: posting follows the rules (approval queue, denial reasons)', async () => {
  await as('u-p01');
  const q = await one(`select status, author_id from create_post(${id('g-c2029-parents')}, 'question', 'When is picture day?', 'Pictures', true)`);
  assert.equal(q.status, 'pending');
  assert.equal(q.author_id, null, 'anonymous question hides the author');
  await rejects(`select create_post(${id('g-announce')}, 'announcement', 'Hello')`, /Only moderators/);

  await as('u-ap');
  const pending = await rows(`select id from posts where group_id = ${id('g-c2029-parents')} and status = 'pending' order by created_at`);
  assert.ok(pending.length >= 1, 'moderator sees the queue');
  const pid = pending[pending.length - 1].id;
  assert.equal((await one(`select anonymous_author('${pid}') as a`)).a !== null, true);
  await one(`select moderate_post('${pid}', 'approve')`);
  assert.equal((await one(`select status from posts where id = '${pid}'`)).status, 'published');
  assert.ok((await rows(`select * from audit_log where target_id = '${pid}'`)).length === 1);
});

test('API: slow mode and comments', async () => {
  await asSuper();
  // Posts at the real clock time, so turn off this group's quiet hours (tested separately with fixed times).
  await db.exec(`update groups set settings = jsonb_set(jsonb_set(settings, '{slowModeSeconds}', '60'), '{quietHours}', 'null') where id = ${id('g-eng-p3')}`);
  await as('u-s01');
  await one(`select create_post(${id('g-eng-p3')}, 'thread', 'First thought', 'Q')`);
  await rejects(`select create_post(${id('g-eng-p3')}, 'thread', 'Second thought', 'Q')`, /Slow mode/);
  await as('u-s01');
  const p = await one(`select id from posts where group_id = ${id('g-eng-p3')} and status = 'published' order by created_at desc limit 1`);
  await one(`select add_comment('${p.id}', 'Agree!')`);
  await as('u-p01');
  await rejects(`select add_comment('${p.id}', 'hi')`, /not found/i);
});

test('API: only staff create groups; owners edit settings; rules sync immediately', async () => {
  await as('u-s01');
  await rejects(`select create_group('X', '', '💬', null, 'class', '{}'::jsonb)`, /Only staff/);
  await as('u-eng');
  const g = await one(`select id from create_group('Period 3 Parents', '', '👪', null, 'parents',
      (select settings from groups where slug = 'g-eng-p3-parents'),
      '[{"sectionIds":["eng10-p3"],"schoolRoles":["student"],"assignAs":"subscriber","includeGuardiansAs":"member"}]'::jsonb)`);
  await asSuper();
  const role = async (u: string) => (await one(`select role from memberships where group_id = '${g.id}' and user_id = ${id(u)}`))?.role;
  assert.equal(await role('u-eng'), 'owner');
  assert.equal(await role('u-s01'), 'subscriber', 'Period 3 student added by the rule');
  assert.equal(await role('u-p01'), 'member', 'and their guardian');
  await as('u-s01');
  await rejects(`select update_group_settings('${g.id}', '{"locked":true}')`, /Only owners/);
  await as('u-eng');
  await one(`select update_group_settings('${g.id}', '{"locked":true,"lockReason":"Paused","permissions":{"comment":"members"}}')`);
  const s = (await one(`select settings from groups where id = '${g.id}'`)).settings;
  assert.equal(s.locked, true);
  assert.equal(s.permissions.comment, 'members');
  assert.equal(s.permissions.viewContent, 'subscribers', 'other permissions kept');
});

test('calendar: anyone reads the school calendar; only admins edit it; group events follow the group', async () => {
  await asSuper();
  await db.exec(`set role anon`);
  assert.ok((await rows('select id from events where group_id is null')).length >= 30);
  assert.equal((await rows('select id from events where group_id is not null')).length, 0);
  await as('u-s01');
  await rejects(`insert into events (title, starts_on) values ('Party', '2026-11-01')`, /row-level security/);
  await as('u-admin', true);
  await one(`insert into events (title, starts_on) values ('Picture day', '2026-11-05') returning id`);
  await as('u-vbcoach');
  await one(`insert into events (group_id, title, starts_on) values (${id('g-vb')}, 'Team dinner', '2026-10-30') returning id`);
  await as('u-s05');
  assert.equal((await rows(`select title from events where title = 'Team dinner'`)).length, 1, 'players see team events');
  await as('u-p02');
  assert.equal((await rows(`select title from events where title = 'Team dinner'`)).length, 0, 'non-members do not');
});

test('new accounts from Google or Apple get their names from what the provider sends', async () => {
  await asSuper();
  const signUp = async (n: number, meta: object | null) => {
    const uid = `00000000-0000-0000-0000-0000000005${String(n).padStart(2, '0')}`;
    await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [uid, `sso${n}@example.com`, meta && JSON.stringify(meta)]);
    return one(`select first_name, last_name, school_role from profiles where id = '${uid}'`);
  };
  assert.deepEqual(await signUp(1, { full_name: 'Grace Brewster Hopper', name: 'Grace Brewster Hopper', email_verified: true }),
    { first_name: 'Grace', last_name: 'Brewster Hopper', school_role: null }, 'Google: full_name, waiting for approval');
  assert.deepEqual(await signUp(2, { given_name: 'Ada', family_name: 'Lovelace' }), { first_name: 'Ada', last_name: 'Lovelace', school_role: null });
  assert.deepEqual(await signUp(3, { name: 'Cher' }), { first_name: 'Cher', last_name: '', school_role: null }, 'one name');
  assert.deepEqual(await signUp(4, {}), { first_name: '', last_name: '', school_role: null }, 'Apple sends no name in its token');
  assert.deepEqual(await signUp(5, null), { first_name: '', last_name: '', school_role: null });
  assert.deepEqual(await signUp(6, { first_name: 'New', last_name: 'Parent', full_name: 'Ignored Name' }),
    { first_name: 'New', last_name: 'Parent', school_role: null }, 'the email sign-up form still wins');
  await db.exec(`delete from auth.users where email like 'sso%@example.com'`);
});

test('admin console: approve sign-ups and manage roles', async () => {
  await asSuper();
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-0000000000aa', 'new@demo.khroyals.test', '{"first_name":"New","last_name":"Parent"}')`);
  await as('u-s01');
  await rejects(`select admin_list_people()`, /permission/);
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000aa', false), set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000aa","aal":"aal1"}', false); set role authenticated;`);
  assert.equal((await rows('select id from groups')).length, 0, 'unapproved sign-ups see nothing');
  await as('u-admin', true);
  const pending = await rows(`select * from admin_list_people() where school_role is null`);
  assert.equal(pending.length, 1);
  assert.equal(pending[0].email, 'new@demo.khroyals.test');
  await one(`select admin_update_profile('00000000-0000-0000-0000-0000000000aa', 'parent')`);
  await one(`select admin_link_guardian('00000000-0000-0000-0000-0000000000aa', ${id('u-s03')}, true, 'father')`);
  await asSuper();
  const vbFamily = await one(`select role from memberships where group_id = ${id('g-vb-parents')} and user_id = '00000000-0000-0000-0000-0000000000aa'`);
  assert.ok(vbFamily, 'linking a guardian adds them to their student\'s family groups');
});

test('admin tiers: one director; admin powers need an authenticator-verified session', async () => {
  await asSuper();
  assert.equal((await one(`select admin_tier from profiles where id = ${id('u-admin')}`)).admin_tier, 'director');
  await rejects(`update profiles set admin_tier = null where id = ${id('u-admin')}`, /at least one director/);

  await as('u-admin');  // signed in with email only
  await rejects(`select * from admin_list_people()`, /MFA_REQUIRED/);
  assert.equal((await rows(`select id from groups where slug = 'g-faculty'`)).length, 1, 'admins are members of the staff lounge');
  assert.equal((await one(`select my_access() as a`)).a.mfaRequired, true);
  await as('u-admin', true);
  assert.ok((await rows(`select * from admin_list_people()`)).length >= 25);
  assert.equal((await one(`select my_access() as a`)).a.permissions.includes('admins.manage'), true);
});

test('admin tiers: director grants tiers and permissions; others cannot', async () => {
  await as('u-ap', true);  // administrator
  await rejects(`select admin_set_access(${id('u-libr')}, 'office')`, /permission/);
  await one(`select admin_update_profile(${id('u-s02')}, 'student', 11)`);  // administrators manage roles/grades
  await rejects(`select admin_update_profile(${id('u-admin')}, 'teacher')`, /permission/);

  await as('u-admin', true);
  await one(`select admin_set_access(${id('u-libr')}, 'office')`);
  await rejects(`select admin_set_access(${id('u-s01')}, 'office')`, /never students/);
  await rejects(`select admin_set_access(${id('u-eng')}, 'director')`, /Make director/);
  await rejects(`select admin_set_access(${id('u-eng')}, null, array['admins.manage'])`, /can't be granted/);
  await one(`select admin_set_access(${id('u-eng')}, null, array['calendar.school'])`);  // a teacher runs the school calendar

  await as('u-eng', true);
  await one(`insert into events (title, starts_on) values ('Spirit week', '2026-11-09') returning id`);
  await as('u-libr', true);  // office tier
  await rejects(`select admin_update_profile(${id('u-s03')}, 'teacher')`, /permission/);
  assert.ok((await rows(`select * from audit_log`)).length > 0, 'office staff read the activity log');
});

test('admin tiers: the director role can be transferred', async () => {
  await as('u-admin', true);
  await rejects(`select admin_update_profile(${id('u-admin')}, 'teacher')`, /Transfer the director/);
  await one(`select transfer_director(${id('u-ap')})`);
  await asSuper();
  const tiers = await rows(`select id, admin_tier from profiles where admin_tier is not null order by admin_tier`);
  assert.equal(tiers.filter((t) => t.admin_tier === 'director').length, 1);
  assert.equal((await one(`select admin_tier from profiles where id = ${id('u-ap')}`)).admin_tier, 'director');
  assert.equal((await one(`select admin_tier from profiles where id = ${id('u-admin')}`)).admin_tier, 'administrator');
  await as('u-ap', true);
  await one(`select transfer_director(${id('u-admin')})`);  // hand it back for the other tests
});

test('push: new posts queue a notification for members, not the author or non-members', async () => {
  await as('u-vbcoach');
  const vb = id('g-vb');
  const post = await one(`select id from create_post(${vb}, 'message', 'Practice moved to 4pm')`);
  await asSuper();
  const n = await one(`select * from notifications where post_id = '${post.id}'`);
  assert.ok(n, 'notification queued');
  assert.match(n.body, /Practice moved/);
  await db.exec(`insert into push_tokens values ('ExponentPushToken[s05]', ${id('u-s05')}, 'android'),
                 ('ExponentPushToken[coach]', ${id('u-vbcoach')}, 'ios'), ('ExponentPushToken[p02]', ${id('u-p02')}, 'android')`);
  const targets = (await rows(`select user_id from app.push_targets('${n.id}')`)).map((r) => r.user_id);
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u;
  assert.ok(targets.includes(await uid('u-s05')), 'teammate gets it');
  assert.ok(!targets.includes(await uid('u-vbcoach')), 'author does not');
  assert.ok(!targets.includes(await uid('u-p02')), 'non-member does not');
  await db.exec(`update memberships set notification = 'none' where group_id = ${vb} and user_id = ${id('u-s05')}`);
  assert.equal((await rows(`select 1 from app.push_targets('${n.id}')`)).length, 0, 'muted notifications respected');

  await as('u-s01');
  await rejects(`select send_notification('Hi', 'everyone', 'everyone')`, /permission/);
  await rejects(`select * from app.push_targets('${n.id}')`, /permission denied/);
  await as('u-admin', true);
  const blast = await one(`select * from send_notification('Snow day', 'School is closed tomorrow.', 'roles', null, array['parent'])`);
  await asSuper();
  const parents = await rows(`select distinct user_id from app.push_targets('${blast.id}')`);
  assert.equal(parents.length, 1, 'only the parent with a registered device');
});

test('inbox: my_notifications lists only what was sent to me', async () => {
  // Uses the volleyball post and the parent "Snow day" blast from the push test.
  const inbox = async (who: string, mfa = false) => {
    await as(who, mfa);
    return (await rows(`select body from my_notifications()`)).map((n) => n.body).join('\n');
  };
  const vb = id('g-vb');
  assert.match(await inbox('u-p02'), /School is closed/, 'parents get the parent blast');
  assert.doesNotMatch(await inbox('u-p02'), /Practice moved/, 'non-members miss group posts');
  assert.doesNotMatch(await inbox('u-s05'), /Practice moved/, 'a muted group stays out of the inbox');
  await asSuper();
  await db.exec(`update memberships set notification = 'all' where group_id = ${vb} and user_id = ${id('u-s05')}`);
  assert.match(await inbox('u-s05'), /Practice moved/, 'teammates get the group post');
  assert.doesNotMatch(await inbox('u-s05'), /School is closed/, 'students miss the parent blast');

  // The table shows authors their own posts and push.send admins everything; the inbox doesn't.
  await as('u-vbcoach');
  assert.ok((await rows(`select 1 from notifications where body like '%Practice moved%'`)).length > 0);
  assert.doesNotMatch(await inbox('u-vbcoach'), /Practice moved/, 'no notification for your own post');
  assert.doesNotMatch(await inbox('u-admin', true), /School is closed/, 'senders see it in the portal history, not their inbox');

  await asSuper();
  await db.exec(`set role anon`);
  await rejects(`select * from my_notifications()`, /permission denied/);
  await asSuper();
  await db.exec(`update memberships set notification = 'none' where group_id = ${vb} and user_id = ${id('u-s05')}`);
});

test('car line: parents announce from the pickup spot; staff see the line and confirm pickups', async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const [ava, eng] = [await uid('u-s01'), await uid('u-eng')];
  const today = async (who: string) => { await as(who); return rows(`select * from carline_today()`); };
  // Open the line for today so this doesn't depend on when the tests run.
  await asSuper();
  await db.exec(`update app.settings set value = app.school_today()::text where key = 'carline_open_on'`);

  // Rosa Reyes (u-p01) is Ava's (u-s01) parent. She has to be at school (the pickup spot is AT).
  await as('u-p01');
  await rejects(`select * from carline_announce(null, null, null)`, /Turn on location/);
  await rejects(`select * from carline_announce(null, 34.80, -86.6177)`, /about 5\.1 miles from the pickup spot/);
  await rejects(`select * from carline_check_in()`, /Update KH Royals/);
  const [checkin] = await rows(`select * from carline_announce(null, ${AT})`);
  assert.equal(checkin.student_id, ava);
  assert.equal(checkin.status, 'waiting');
  assert.ok(checkin.distance_m <= 1);
  assert.equal((await rows(`select * from carline_announce(array[${id('u-s01')}], ${AT})`)).length, 1, 'announcing twice keeps one place in line');
  await rejects(`select * from carline_announce(array[${id('u-s02')}], ${AT})`, /own children/);
  await rejects(`insert into carline_pickups (student_id) values (${id('u-s02')})`, /permission denied/);
  // 100 m away is inside the 150 m radius.
  await as('u-p02');
  assert.equal((await rows(`select * from carline_announce(null, 34.7273, -86.6177, 10)`)).length, 1);
  await one(`select carline_cancel(id) from carline_pickups where guardian_id = ${id('u-p02')} and status = 'waiting'`);
  await as('u-s01');
  await rejects(`select * from carline_announce(null, ${AT})`, /Only parents/);

  // Other parents see only their own; every staff member sees the line and can confirm.
  assert.equal((await today('u-p02')).filter((r) => r.status === 'waiting').length, 0);
  assert.deepEqual((await today('u-sci')).filter((r) => r.status === 'waiting').map((r) => r.student_id), [ava]);
  await as('u-s05');
  await rejects(`select carline_confirm('${checkin.id}')`, /staff/);
  await as('u-sci');
  const board = (await one(`select carline_board() as b`)).b;
  assert.equal(board.find((b: any) => b.id === checkin.id).name.startsWith('Ava'), true);
  assert.match(board.find((b: any) => b.id === checkin.id).number, /^\d+$/, 'the board shows the pickup number');
  assert.deepEqual((await today('u-eng')).filter((r) => r.status === 'waiting').map((r) => r.student_id), [ava]);
  await as('u-eng');
  const done = await one(`select * from carline_confirm('${checkin.id}')`);
  assert.equal(done.status, 'picked_up');
  assert.equal(done.picked_up_by, eng);
  await rejects(`select carline_confirm('${checkin.id}')`, /isn't waiting/);
  assert.equal((await today('u-p01'))[0].status, 'picked_up', 'the parent sees the pickup');

  // Staff can undo a mis-tap; parents can cancel, but only for their own children.
  await as('u-eng');
  assert.equal((await one(`select * from carline_reopen('${checkin.id}')`)).status, 'waiting');
  await as('u-p02');
  await rejects(`select carline_cancel('${checkin.id}')`, /can't be cancelled/);
  await as('u-p01');
  await one(`select carline_cancel('${checkin.id}')`);
  assert.equal((await today('u-eng')).filter((r) => r.status === 'waiting').length, 0);

  // The line starts fresh each day.
  await asSuper();
  await db.exec(`insert into carline_pickups (student_id, day) values (${id('u-s01')}, app.school_today() - 1)`);
  assert.equal((await today('u-p01')).length, 1, "only today's check-in");
  // A screen left open overnight can't confirm yesterday's (nor email the parents about it); today's still works.
  const old = await one(`select id from carline_pickups where student_id = ${id('u-s01')} and day = app.school_today() - 1`);
  await as('u-eng');
  await rejects(`select carline_confirm('${old.id}')`, /another day/);
  await asSuper();
  assert.deepEqual(await one(`select status, picked_up_at from carline_pickups where id = '${old.id}'`), { status: 'waiting', picked_up_at: null });
  assert.equal((await rows(`select 1 from app.email_queue where pickup_id = '${old.id}'`)).length, 0);
  await as('u-p01');
  const [again] = await rows(`select * from carline_announce(array[${id('u-s01')}], ${AT})`);
  await as('u-eng');
  assert.equal((await one(`select * from carline_confirm('${again.id}')`)).status, 'picked_up');
  await one(`select carline_reopen('${again.id}')`);
  await as('u-p01');
  await one(`select carline_cancel('${again.id}')`);

  await asSuper();
  await db.exec(`set role anon`);
  await rejects(`select * from carline_today()`, /permission denied/);
  await asSuper();
  await db.exec(`update app.settings set value = null where key = 'carline_open_on'`);
});

test('the car line on a TV: a code typed by car line staff opens today\'s board on that screen only, and nothing else, until the line is over', async () => {
  const anon = async () => { await asSuper(); await db.exec(`select set_config('request.jwt.claims', '{"role":"anon"}', false)`); await db.exec('set role anon'); };
  const start = async () => { await anon(); return (await one(`select carline_screen_start() as s`)).s as { key: string; code: string }; };
  const view = async (key: string) => { await anon(); return (await one(`select carline_screen_view('${key}') as v`)).v; };
  await asSuper();
  await db.exec(`update app.settings set value = app.school_today()::text where key = 'carline_open_on'`);
  await as('u-p01');
  const [car] = await rows(`select * from carline_announce(array[${id('u-s01')}], ${AT})`);

  const tv = await start();
  assert.match(tv.code, /^\d{6}$/);
  assert.deepEqual(await view(tv.key), { state: 'waiting' }, 'a code alone shows nothing');
  assert.deepEqual(await view('nope'), { state: 'ended' });
  await rejects(`select carline_screens()`, /permission denied/);
  await rejects(`select carline_board()`, /permission denied/);
  await rejects(`select * from app.carline_screens`, /permission denied/);
  await rejects(`select app.carline_board_rows()`, /permission denied/);

  // Only car line leads and the office pair one.
  await asSuper();
  await db.exec(`update profiles set carline_duty = false where id = ${id('u-sci')}`);
  for (const who of ['u-p01', 'u-sci', 'u-s05']) {
    await as(who);
    await rejects(`select carline_screen_pair('${tv.code}')`, /Only car line leads and the office/);
    await rejects(`select carline_screens()`, /Only car line leads and the office/);
  }
  await asSuper();
  await db.exec(`update profiles set carline_duty = true where id = ${id('u-sci')}`);
  await as('u-sci');
  const wrong = tv.code === '123456' ? '654321' : '123456';
  await rejects(`select carline_screen_pair('${wrong}')`, /No screen is showing that code/);
  const list = (await one(`select carline_screen_pair('${tv.code.slice(0, 3)} ${tv.code.slice(3)}', ' Front office ') as l`)).l;
  assert.deepEqual(list.map((x: any) => x.name), ['Front office']);
  await rejects(`select carline_screen_pair('${tv.code}')`, /No screen is showing that code/);

  const shown = await view(tv.key);
  assert.equal(shown.state, 'on');
  assert.ok(shown.left > 0 && shown.left <= 25 * 3600);
  const row = shown.board.find((b: any) => b.id === car.id);
  assert.match(row.name, /^Ava/);
  for (const k of ['studentId', 'distanceM', 'pickedUpBy']) assert.ok(!(k in row), k);
  assert.deepEqual(Object.keys(shown.config).sort(), ['end', 'festive', 'line', 'start'], 'never where the school is');
  assert.deepEqual(Object.keys(shown).sort(), ['board', 'breaks', 'coming', 'config', 'left', 'state']);
  await asSuper();
  assert.equal((await rows(`select 1 from audit_log where action = 'carline.screen_paired'`)).length, 1, 'logged');

  // Staff end it, and it's over at once. Another screen isn't.
  const second = await start();
  await as('u-sci');
  await one(`select carline_screen_pair('${second.code}') as l`);
  await one(`select carline_screen_end('${list[0].id}') as l`);
  assert.deepEqual((await one(`select carline_screens() as l`)).l.map((x: any) => x.name), ['TV']);
  assert.deepEqual(await view(tv.key), { state: 'ended' });
  assert.equal((await view(second.key)).state, 'on');

  // It ends with the day, even while the line is open again the next.
  await asSuper();
  await db.exec(`update app.carline_screens set day = day - 1 where ended_at is null and paired_at is not null`);
  assert.deepEqual(await view(second.key), { state: 'ended' });

  // When the line closes: up while cars wait, an hour at most; ten minutes on a day without a line.
  await asSuper();
  await db.exec(`update app.settings set value = null where key = 'carline_open_on'`);
  const until = async (paired: string, now: string) => (await one(`select to_char(app.carline_screen_until('${paired}', '${now}') at time zone 'America/Chicago', 'Dy HH24:MI') as t`)).t;
  const day = (await one(`select app.school_today()::text as d`)).d;
  const ends = (await one(`select app.setting('carline_end') as t`)).t;
  const at = async (t: string) => (await one(`select (('${day} ${t}')::timestamp at time zone 'America/Chicago')::text as t`)).t;
  const late = await one(`select ('${ends}'::time + interval '20 minutes')::text as t, ('${ends}'::time + interval '70 minutes')::text as over`);
  const hour = (await one(`select to_char('${day}'::date + '${ends}'::time + interval '1 hour', 'Dy HH24:MI') as t`)).t;
  const morning = await at('08:00'), tried = (await one(`select to_char('${day}'::date + interval '8 hours 10 minutes', 'Dy HH24:MI') as t`)).t;
  assert.equal(await until(morning, await at(late.t)), hour, 'a car is still waiting');
  assert.equal(await until(morning, await at(late.over)), tried, 'never more than an hour');
  await db.exec(`update carline_pickups set status = 'cancelled' where id = '${car.id}'`);
  assert.equal(await until(morning, await at(late.t)), tried, 'nobody waiting: over when it closes');

  // A code nobody types runs out, and a flood of them is refused.
  const idle = await start();
  await asSuper();
  await db.exec(`update app.carline_screens set code_expires = now() - interval '1 second' where paired_at is null`);
  assert.deepEqual(await view(idle.key), { state: 'ended' });
  await as('u-sci');
  await rejects(`select carline_screen_pair('${idle.code}')`, /No screen is showing that code/);
  await anon();
  for (let i = 0; i < 50; i++) await one(`select carline_screen_start()`);
  await rejects(`select carline_screen_start()`, /Too many screens/);
  await asSuper();
  await db.exec(`delete from app.carline_screens`);
  await db.exec(`update profiles set carline_duty = false where id = ${id('u-sci')}`);
});

test("car line board: says whose birthday it is today, never the date", async () => {
  const ava = id('u-s01');
  await asSuper();
  const avaId = (await one(`select ${ava} as u`)).u;
  await db.exec(`update app.settings set value = app.school_today()::text where key = 'carline_open_on'`);
  const birthday = (b: string) => db.exec(`insert into student_details (student_id, birthday) values (${ava}, ${b})
    on conflict (student_id) do update set birthday = excluded.birthday`);
  const avaOnBoard = async () => {
    await as('u-sci');
    return (await one(`select carline_board() as b`)).b.find((r: any) => r.studentId === avaId && r.status === 'waiting');
  };
  await as('u-p01');
  await rows(`select * from carline_announce(array[${ava}], ${AT})`);

  await asSuper();
  await birthday(`(app.school_today() - interval '9 years')::date`);
  const row = await avaOnBoard();
  assert.equal(row.birthday, true, 'nine years ago today');
  assert.equal(Object.values(row).some((v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)), false, 'no birth date on the board');
  await asSuper();
  await birthday(`(app.school_today() - interval '9 years')::date + 1`);
  assert.equal((await avaOnBoard()).birthday, false, 'tomorrow');
  await asSuper();
  await db.exec(`update student_details set birthday = null where student_id = ${ava}`);
  assert.equal((await avaOnBoard()).birthday, false, 'no birthday on file');

  // Leap-day birthdays are celebrated on Feb 28 when there's no Feb 29.
  const on = async (b: string, day: string) => (await one(`select app.is_birthday('${b}', '${day}') as y`)).y;
  assert.equal(await on('2016-02-29', '2027-02-28'), true);
  assert.equal(await on('2016-02-29', '2028-02-28'), false);
  assert.equal(await on('2016-02-29', '2028-02-29'), true);
  assert.equal(await on('2016-03-01', '2027-02-28'), false);

  await asSuper();
  await db.exec(`delete from student_details where student_id = ${ava}`);
  await db.exec(`delete from carline_pickups where student_id = ${ava} and day = app.school_today()`);
  await db.exec(`update app.settings set value = null where key = 'carline_open_on'`);
});

test("car line: \"I'm on my way\" tells staff when someone will arrive, never where they are", async () => {
  const ava = id('u-s01');
  const avaId = (await one(`select ${ava} as u`)).u;
  const keys = ['carline_open_on', 'carline_days', 'carline_start', 'carline_end', 'carline_first_day', 'carline_last_day'];
  await asSuper();
  const saved = await rows(`select key, value from app.settings where key = any (array['${keys.join("','")}'])`);
  await db.exec(`update app.settings set value = app.school_today()::text where key = 'carline_open_on'`);
  const mine = async () => (await one(`select carline_on_way_mine() as w`)).w;
  const coming = async () => { await as('u-sci'); return (await one(`select carline_coming() as c`)).c; };
  const minutesTo = (iso: string) => Math.round((Date.parse(iso) - Date.now()) / 60_000);

  // Rosa (u-p01) is on her way for Ava: only the time goes to the server.
  await as('u-p01');
  const said = (await one(`select carline_on_my_way(null, now() + interval '12 minutes', 'maps') as w`)).w;
  assert.equal(said.length, 1);
  assert.deepEqual([said[0].studentId, said[0].mine, said[0].source], [avaId, true, 'maps']);
  assert.ok(Math.abs(minutesTo(said[0].eta) - 12) <= 1);
  assert.equal((await rows(`select * from carline_pickups where student_id = ${ava} and day = app.school_today() and status = 'waiting'`)).length, 0,
    "it isn't a check-in");
  const cols = (await rows(`select column_name from information_schema.columns where table_name = 'carline_on_way'`)).map((c) => c.column_name);
  assert.equal(cols.some((c) => /lat|lng|lon|accuracy|distance|location/.test(c)), false, 'no location is kept');

  // Staff see it, soonest first, with the pickup number; parents of other children see nothing.
  const row = (await coming()).find((r: any) => r.studentId === avaId);
  assert.match(row.number, /^\d+$/);
  assert.match(row.driver, /Rosa/);
  assert.equal((await rows(`select * from carline_on_way`)).length, 1, 'staff read the table too (live updates)');
  await as('u-p02');
  await rejects(`select carline_coming()`, /school staff/);
  assert.equal((await rows(`select * from carline_on_way`)).length, 0);
  assert.deepEqual(await mine(), []);
  await rejects(`select carline_on_my_way(array[${ava}], now() + interval '5 minutes', 'maps')`, /children you pick up/);
  await rejects(`insert into carline_on_way (student_id, driver_id, eta, source) values (${ava}, ${id('u-p02')}, now(), 'maps')`, /permission denied/);
  await as('u-s01');
  await rejects(`select carline_on_my_way(null, now() + interval '5 minutes', 'maps')`, /Only parents and pickup people/);

  // Saying it again updates the time (one entry); a time already gone counts as now; nonsense is refused.
  await as('u-p01');
  await rejects(`select carline_on_my_way(null, now() + interval '5 minutes', 'gps')`, /Unknown arrival time/);
  await rejects(`select carline_on_my_way(null, null, 'maps')`, /When will you get there/);
  await rejects(`select carline_on_my_way(null, now() + interval '4 hours', 'estimate')`, /more than 3 hours/);
  const later = (await one(`select carline_on_my_way(null, now() + interval '8 minutes', 'estimate') as w`)).w;
  assert.deepEqual([later.length, later[0].source], [1, 'estimate']);
  assert.ok(Math.abs(minutesTo(later[0].eta) - 8) <= 1);
  const late = (await one(`select carline_on_my_way(null, now() - interval '5 minutes', 'estimate') as w`)).w;
  assert.ok(minutesTo(late[0].eta) >= -1, 'never in the past');

  // Checking in clears it; children already in line are left out.
  const [inLine] = await rows(`select * from carline_announce(array[${ava}], ${AT})`);
  assert.deepEqual(await mine(), []);
  assert.equal((await coming()).some((r: any) => r.studentId === avaId), false);
  await as('u-p01');
  assert.deepEqual((await one(`select carline_on_my_way(null, now() + interval '5 minutes', 'maps') as w`)).w, []);

  // Cancelling takes it back; half an hour after its time it drops off the board.
  await one(`select carline_cancel('${inLine.id}')`);
  assert.equal((await one(`select carline_on_my_way(null, now() + interval '5 minutes', 'maps') as w`)).w.length, 1);
  await one(`select carline_on_my_way_cancel()`);
  assert.deepEqual(await mine(), []);
  await one(`select carline_on_my_way(array[${ava}], now() + interval '5 minutes', 'maps')`);
  await asSuper();
  await db.exec(`update carline_on_way set eta = now() - interval '31 minutes' where student_id = ${ava}`);
  assert.equal((await coming()).some((r: any) => r.studentId === avaId), false, 'gone half an hour after its time');

  // From an hour before the line opens until it closes.
  await asSuper();
  await db.exec(`update app.settings set value = '8' where key = 'carline_days';
                 update app.settings set value = null where key = 'carline_open_on'`);
  await as('u-p01');
  await rejects(`select carline_on_my_way(null, now() + interval '5 minutes', 'maps')`, /closed right now/);
  // Before it opens (a stand-in window, so this doesn't depend on when the tests run).
  const opens = async (mins: number) => {
    await asSuper();
    await db.exec(`drop function if exists app.carline_window(timestamptz);
      create function app.carline_window(now_ts timestamptz default now()) returns jsonb language sql stable as
        $w$ select jsonb_build_object('state', 'early', 'opensAt', now_ts + interval '${mins} minutes') $w$`);
    await as('u-p01');
  };
  await asSuper();
  await db.exec(`alter function app.carline_window(timestamptz) rename to carline_window_real`);
  await opens(90);
  await rejects(`select carline_on_my_way(null, now() + interval '20 minutes', 'maps')`, /from \d{1,2}:\d{2} [AP]M, an hour before the car line opens/);
  await opens(40);
  assert.equal((await one(`select carline_on_my_way(null, now() + interval '20 minutes', 'maps') as w`)).w.length, 1);
  await asSuper();
  await db.exec(`drop function app.carline_window(timestamptz); alter function app.carline_window_real(timestamptz) rename to carline_window`);

  await asSuper();
  for (const s of saved) await db.query(`update app.settings set value = $1 where key = $2`, [s.value, s.key]);
  await db.exec(`delete from carline_on_way; delete from carline_pickups where student_id = ${ava} and day = app.school_today()`);
});

test('car line leads: the office names them; they set the spot, radius, hours and numbers', async () => {
  const set = `select carline_set_config(34.7300, -86.6200, 200, '14:30', '15:30')`;
  await as('u-s01');
  await rejects(`select admin_set_carline_duty(${id('u-sci')}, true)`, /permission/);
  await as('u-sci');
  await rejects(set, /car line leads and the office/);
  await rejects(`select set_pickup_number(${id('u-s01')}, '7')`, /office or a car line lead/);
  await as('u-admin', true);
  await rejects(`select admin_set_carline_duty(${id('u-p02')}, true)`, /Only staff/);
  await one(`select admin_set_carline_duty(${id('u-sci')}, true)`);
  assert.equal((await one(`select carline_duty from admin_list_people() where id = ${id('u-sci')}`)).carline_duty, true);
  await as('u-sci');
  const cfg = (await one(`${set} as c`)).c;
  assert.equal(cfg.radius, 200);
  assert.equal(cfg.canEdit, true);
  await rejects(`select carline_set_config(34.73, -86.62, 5, '14:30', '15:30')`, /between 20 and 3,000/);
  await rejects(`select carline_set_config(34.73, -86.62, 200, '16:00', '15:00')`, /pickup hours/);
  assert.equal((await one(`select carline_open_now(true) as c`)).c.line.state, 'open');
  assert.equal((await one(`select carline_open_now(false) as c`)).c.line.openedNow ?? false, false);
  await one(`select set_pickup_number(${id('u-s01')}, '7a')`);
  assert.equal((await one(`select number from pickup_numbers where student_id = ${id('u-s01')}`)).number, '7A');
  await rejects(`select set_pickup_number(${id('u-s01')}, 'way too long!')`, /1–8 letters/);
  // Put things back for the other tests.
  await one(`select carline_set_config(34.7264, -86.6177, 150, '14:45', '15:30')`);
  await as('u-admin', true);
  await one(`select admin_set_carline_duty(${id('u-sci')}, false)`);
  await as('u-sci');
  await rejects(set, /car line leads and the office/);
});

test("car line board's festive touches: leads and the office switch them for every screen", async () => {
  const festive = async (who: string) => { await as(who); return (await one(`select carline_config() as c`)).c.festive; };
  assert.deepEqual(await festive('u-sci'), { enabled: true, off: [] }, 'all on to start');
  await rejects(`select carline_set_festive(false, '{}')`, /car line leads and the office/);
  await as('u-p01');
  await rejects(`select carline_set_festive(false, '{}')`, /car line leads and the office/);

  await as('u-admin', true);
  await one(`select admin_set_carline_duty(${id('u-sci')}, true)`);
  await as('u-sci');
  const cfg = (await one(`select carline_set_festive(true, array['easter', 'valentines', 'easter']) as c`)).c;
  assert.deepEqual(cfg.festive, { enabled: true, off: ['easter', 'valentines'] }, 'sorted, no repeats');
  await rejects(`select carline_set_festive(true, array['halloween'])`, /Unknown festive touch: halloween/);
  assert.deepEqual(await festive('u-eng'), { enabled: true, off: ['easter', 'valentines'] }, 'every screen gets the same choice');
  assert.deepEqual(await festive('u-p01'), { enabled: true, off: ['easter', 'valentines'] });
  await as('u-sci');
  await one(`select carline_set_festive(false, null)`);
  assert.deepEqual(await festive('u-sci'), { enabled: false, off: [] });
  await asSuper();
  assert.ok((await rows(`select 1 from audit_log where action = 'carline.festive'`)).length >= 2, 'logged');

  // Put things back for the other tests.
  await as('u-sci');
  await one(`select carline_set_festive(true, '{}')`);
  await as('u-admin', true);
  await one(`select admin_set_carline_duty(${id('u-sci')}, false)`);
});

test('pickup numbers: every student gets one; only staff and their parents can see it', async () => {
  await asSuper();
  assert.equal((await one(`select count(*)::int n from profiles p where school_role = 'student'
                           and not exists (select 1 from pickup_numbers n where n.student_id = p.id)`)).n, 0, 'all students numbered');
  await as('u-p01');
  const mine = await rows(`select * from pickup_numbers`);
  assert.ok(mine.length >= 1);
  assert.ok((await rows(`select 1 from pickup_numbers where student_id = ${id('u-s02')}`)).length === 0, "not other families' numbers");
  await as('u-s01');
  assert.equal((await rows(`select * from pickup_numbers`)).length, 0, 'students see none');
  await as('u-sci');
  assert.ok((await rows(`select * from pickup_numbers`)).length > 5, 'staff see all');
  await as('u-admin', true);
  const kid = (await one(`select admin_create_student('Noah', 'Park', 1) as id`)).id;
  assert.ok((await one(`select number from pickup_numbers where student_id = '${kid}'`)).number, 'new students get a number');
});

test('car line auto check-in: only during pickup hours on school days', async () => {
  await asSuper();
  const at = async (t: string) => (await one(`select app.carline_window(${CHI(t)}) as w`)).w;
  assert.equal((await at('2026-10-14 15:00')).state, 'open', 'a Wednesday at 3:00');
  const early = await at('2026-10-14 14:30');
  assert.equal(early.state, 'early');
  assert.equal(new Date(early.opensAt).getTime(), new Date('2026-10-14T14:45:00-05:00').getTime(), 'opens at 2:45 Central');
  assert.equal((await at('2026-10-14 15:31')).state, 'closed');
  assert.equal((await at('2026-10-17 15:00')).state, 'closed', 'Saturday');
  assert.equal((await at('2026-11-11 15:00')).state, 'closed', "Veteran's Day (No School)");
  assert.equal((await at('2026-07-15 15:00')).state, 'closed', 'summer');

  // Open the line all day, every day, so the rest doesn't depend on when the tests run.
  await db.exec(`update app.settings set value = '00:00' where key = 'carline_start';
                 update app.settings set value = '24:00' where key = 'carline_end';
                 update app.settings set value = '1,2,3,4,5,6,7' where key = 'carline_days';
                 update app.settings set value = null where key in ('carline_first_day', 'carline_last_day');
                 update events set category = 'Academic' where group_id is null
                   and category in ('No School', 'Teacher In-Service', 'E-Learning')
                   and app.school_today() between starts_on and coalesce(ends_on, starts_on);`);

  // Wei Chen (u-p02) is Liam's (u-s02) parent and hasn't used the car line today.
  await as('u-p02');
  assert.equal((await one(`select carline_config() as c`)).c.radius, 150);
  await rejects(`select carline_arrived(35.0, -86.6)`, /from the pickup spot/);
  const first = (await one(`select carline_arrived(${AT}) as r`)).r;
  assert.equal(first.state, 'open');
  assert.deepEqual(first.names, ['Liam']);
  assert.deepEqual((await one(`select carline_arrived(${AT}) as r`)).r.checkedIn, [], 'arriving again adds nobody');
  assert.equal((await rows(`select via from carline_today() where status = 'waiting'`))[0].via, 'arrival');
  await as('u-eng');
  await one(`select carline_confirm('${first.checkedIn[0]}')`);
  await as('u-p02');
  assert.deepEqual((await one(`select carline_arrived(${AT}) as r`)).r.checkedIn, [], 'not again once picked up');

  await asSuper();
  await db.exec(`set role anon`);
  await rejects(`select carline_arrived(${AT})`, /permission denied/);
  await rejects(`select carline_config()`, /permission denied/);
});

test('marketplace: dibs and offers line up; the seller counters, picks a buyer and confirms', async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const [rosa, wei, dana] = [await uid('u-p01'), await uid('u-p02'), await uid('u-p03')];
  const mine = async (listing: string) => rows(`select body from my_notifications() where data->>'listingId' = '${listing}'`);

  const accept = `select market_accept_terms((market_terms()->>'version')::int)`;
  await as('u-s01');
  await rejects(`select * from market_post('Bike', '', 5000, 1, 'good')`, /parents and staff/);
  await rejects(accept, /parents and staff/);

  // Everyone accepts the terms first.
  await as('u-p01');
  assert.equal((await one(`select market_terms() as t`)).t.accepted, false);
  assert.match((await one(`select market_terms() as t`)).t.text, /uniforms and other school-related items/);
  await rejects(`select * from market_post('Polos', '', 1500, 3, 'good')`, /Accept the Marketplace terms/);
  await rejects(`select market_accept_terms(99)`, /terms have changed/);
  await one(accept);
  assert.equal((await one(`select market_terms() as t`)).t.accepted, true);

  // Rosa (u-p01) sells three polos.
  const post = await one(`select * from market_post('Polo shirts, size M', 'Navy', 1500, 3, 'like_new', '${rosa}/polos.jpg')`);
  assert.equal(post.status, 'open');
  await rejects(`select * from market_post('x', '', 100, 1, 'good', '${wei}/x.jpg')`, /isn't yours/);
  await rejects(`insert into market_listings (seller_id, title, price_cents, condition) values ('${rosa}', 'x', 1, 'good')`, /permission denied/);
  await rejects(`select * from market_dibs('${post.id}')`, /your own post/);
  await as('u-s01');
  assert.equal((await rows(`select 1 from market_listings`)).length, 0, 'students see no posts');

  // Wei (u-p02) calls dibs first, then Dana (u-p03) offers $10. Nobody sees posts before accepting the terms.
  await as('u-p02');
  assert.equal((await rows(`select 1 from market_listings`)).length, 0);
  await rejects(`select * from market_dibs('${post.id}')`, /Accept the Marketplace terms/);
  await one(accept);
  for (const p of ['u-p03', 'u-p04']) { await as(p); await one(accept); }
  await as('u-p02');
  const dibs = await one(`select * from market_dibs('${post.id}')`);
  assert.equal(dibs.status, 'agreed');
  assert.equal(dibs.agreed_cents, 1500);
  await rejects(`select * from market_dibs('${post.id}')`, /already in line/);
  await as('u-p03');
  const offer = await one(`select * from market_offer('${post.id}', 1000, 'Would you take $10?')`);
  assert.equal(offer.status, 'offered');
  assert.equal((await rows(`select 1 from market_responses`)).length, 1, 'buyers only see their own line');

  // Rosa sees both lines in the order they came in, and was told about each.
  await as('u-p01');
  assert.deepEqual((await rows(`select kind from market_responses where listing_id = '${post.id}' order by created_at`)).map((r) => r.kind), ['dibs', 'offer']);
  const told = (await mine(post.id)).map((n) => n.body).join('\n');
  assert.match(told, /Wei C\. called dibs at \$15\.00/);
  assert.match(told, /Dana B\. offered \$10\.00/);
  await as('u-p02');
  await rejects(`select * from market_answer_offer('${offer.id}', true)`, /Only the seller/);
  await as('u-p01');
  await rejects(`select * from market_select('${offer.id}')`, /Agree on a price/);
  assert.equal((await one(`select * from market_answer_offer('${offer.id}', false, 1200)`)).status, 'countered');
  await as('u-p03');
  assert.match((await mine(post.id))[0].body, /countered at \$12\.00/);
  assert.equal((await one(`select * from market_answer_counter('${offer.id}', true)`)).agreed_cents, 1200);

  // Rosa picks Dana's line and confirms: the sale is pending and the line is closed.
  await as('u-p01');
  const sale = await one(`select * from market_select('${offer.id}')`);
  assert.equal(sale.status, 'pending');
  assert.equal(sale.buyer_id, dana);
  assert.equal(sale.sale_cents, 1200);
  await as('u-p04');
  await rejects(`select * from market_dibs('${post.id}')`, /isn't available/);
  await rejects(`select market_cancel_sale('${post.id}')`, /no pending sale of yours/);

  // Dana backs out, so the post reopens; someone else joins and leaves the line.
  await as('u-p03');
  await one(`select market_cancel_sale('${post.id}')`);
  await as('u-p04');
  const late = await one(`select * from market_dibs('${post.id}')`);
  await one(`select market_withdraw('${late.id}')`);
  await rejects(`select market_withdraw('${late.id}')`, /Nothing to withdraw/);

  // Rosa goes with Wei's dibs and marks it sold; only the two of them still see it.
  await as('u-p01');
  await one(`select * from market_select('${dibs.id}')`);
  await as('u-p02');
  assert.match((await mine(post.id))[0].body, /chose you at \$15\.00/);
  await rejects(`select market_complete('${post.id}')`, /no pending sale/);
  await as('u-p01');
  await one(`select market_complete('${post.id}')`);
  await as('u-p04');
  assert.equal((await rows(`select 1 from market_listings where id = '${post.id}'`)).length, 0, 'sold posts drop out');
  await as('u-p02');
  assert.equal((await one(`select status from market_listings where id = '${post.id}'`)).status, 'sold');

  // Sellers take down their own posts; admins can take down anyone's.
  const extra = await one(`select * from market_post('Lunchbox', '', 300, 1, 'fair')`);
  await as('u-p01');
  await rejects(`select market_remove('${extra.id}')`, /Only the seller/);
  await as('u-admin', true);
  await one(`select market_remove('${extra.id}')`);
  await as('u-p02');
  assert.equal((await one(`select status from market_listings where id = '${extra.id}'`)).status, 'removed');
  assert.match((await mine(extra.id))[0].body, /removed your Marketplace post because it isn't a uniform or school-related item/);

  await asSuper();
  await db.exec(`set role anon`);
  await rejects(`select * from market_listings`, /permission denied/);
});

test('marketplace photos: parents and staff upload only into their own folder', async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const [rosa, wei, ava] = [await uid('u-p01'), await uid('u-p02'), await uid('u-s01')];
  const put = (who: string, path: string) => `insert into storage.objects (bucket_id, name, owner) values ('marketplace', '${path}', '${who}')`;
  await as('u-p01');
  await db.exec(put(rosa, `${rosa}/polos.jpg`));
  await rejects(put(rosa, `${wei}/sneaky.jpg`), /row-level security/);
  await as('u-s01');
  await rejects(put(ava, `${ava}/bike.jpg`), /row-level security/);
  assert.equal((await rows(`select 1 from storage.objects where bucket_id = 'marketplace'`)).length, 0, "students can't see photos");
  await as('u-p02');
  assert.equal((await rows(`select 1 from storage.objects where bucket_id = 'marketplace'`)).length, 1);
});

test('volunteers: leaders post, parents and staff say yes until it fills, chat, drop out and get told about deletions', async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const [rosa, luis] = [await uid('u-p01'), await uid('u-p05')];
  const told = async (who: string, opp: string) => {
    await as(who);
    return (await rows(`select body from my_notifications() where data->>'opportunityId' = '${opp}'`)).map((n) => n.body).join('\n');
  };
  const post = `select * from volunteer_post('Book fair helpers', 'Set up tables and run the register.', app.school_today() + 7, null, '15:00', '17:00', 'Library', 2)`;

  // Only Volunteer Leaders post; the office makes parents or staff leaders (the seed made the demo Teacher one).
  await as('u-p05');
  await rejects(post, /Only Volunteer Leaders/);
  await as('u-admin', true);
  await rejects(`select admin_set_volunteer_lead(${id('u-s01')}, true)`, /parents or staff/);
  await one(`select admin_set_volunteer_lead(${id('u-p05')}, true)`);
  assert.equal((await one(`select volunteer_lead from admin_list_people() where id = ${id('u-eng')}`)).volunteer_lead, true);

  // Luis (u-p05) posts an opportunity with two spots.
  await as('u-p05');
  const opp = await one(post);
  await rejects(`select volunteer_say_yes('${opp.id}')`, /leading this one/);
  await as('u-s01');
  assert.equal((await rows(`select 1 from volunteer_opportunities`)).length, 0, 'students see nothing');
  await rejects(`select volunteer_say_yes('${opp.id}')`, /parents and staff/);

  // Rosa and Wei say yes; then it's full.
  await as('u-p01');
  await one(`select volunteer_say_yes('${opp.id}')`);
  await rejects(`select volunteer_say_yes('${opp.id}')`, /already said yes/);
  await as('u-p02');
  await one(`select volunteer_say_yes('${opp.id}')`);
  await as('u-p03');
  await rejects(`select volunteer_say_yes('${opp.id}')`, /All spots are filled/);
  assert.match(await told('u-p05', opp.id), /2 of 2 spots filled/);

  // Everyone sees who signed up; only the volunteers and the leader see or write the chat.
  await as('u-p03');
  assert.equal((await rows(`select 1 from volunteer_signups where opportunity_id = '${opp.id}'`)).length, 2);
  await rejects(`select * from volunteer_send('${opp.id}', 'Can I help?')`, /Say Yes! to join/);
  await as('u-p01');
  await one(`select * from volunteer_send('${opp.id}', 'I can bring a cash box.')`);
  await as('u-p05');
  await one(`select * from volunteer_send('${opp.id}', 'Thanks! Doors open at 2:45.')`);
  await as('u-p02');
  assert.deepEqual((await rows(`select author_id from volunteer_messages where opportunity_id = '${opp.id}' order by created_at`)).map((m) => m.author_id), [rosa, luis]);
  await as('u-p03');
  assert.equal((await rows(`select 1 from volunteer_messages`)).length, 0, 'not in the chat');
  await rejects(`insert into volunteer_signups values ('${opp.id}', ${id('u-p03')})`, /permission denied/);

  // Wei drops out (the leader is told), which frees a spot for Dana.
  await as('u-p02');
  await one(`select volunteer_withdraw('${opp.id}')`);
  await rejects(`select volunteer_withdraw('${opp.id}')`, /not signed up/);
  assert.match(await told('u-p05', opp.id), /Wei C\. removed themselves from Book fair helpers/);
  await as('u-p03');
  await one(`select volunteer_say_yes('${opp.id}')`);

  // Only the leader deletes, with a reason that reaches every volunteer.
  await as('u-p01');
  await rejects(`select volunteer_delete('${opp.id}', 'nah')`, /Only the leader/);
  await as('u-p05');
  await rejects(`select volunteer_delete('${opp.id}', '  ')`, /Say why/);
  await one(`select volunteer_delete('${opp.id}', 'The book fair moved to spring.')`);
  assert.match(await told('u-p01', opp.id), /cancelled this volunteer opportunity: The book fair moved to spring\./);
  assert.match(await told('u-p03', opp.id), /moved to spring/);
  await as('u-p01');
  assert.equal((await one(`select delete_reason from volunteer_opportunities where id = '${opp.id}'`)).delete_reason, 'The book fair moved to spring.');
  await rejects(`select * from volunteer_send('${opp.id}', 'Oh no')`, /was deleted/);
  await as('u-p04');
  assert.equal((await rows(`select 1 from volunteer_opportunities where id = '${opp.id}'`)).length, 0, 'gone for everyone else');

  // Past opportunities don't take sign-ups.
  await asSuper();
  const past = await one(`insert into volunteer_opportunities (lead_id, title, starts_on) values ('${luis}', 'Field day', app.school_today() - 3) returning id`);
  await as('u-p01');
  await rejects(`select volunteer_say_yes('${past.id}')`, /is over/);

  await asSuper();
  await db.exec(`set role anon`);
  await rejects(`select * from volunteer_opportunities`, /permission denied/);
});

test('volunteer item requests: leaders ask for things, people pledge up to what is needed, change or take back pledges', async () => {
  const told = async (who: string, opp: string) => {
    await as(who);
    return (await rows(`select title || ' ' || body as t from my_notifications() where data->>'opportunityId' = '${opp}'`)).map((n) => n.t).join('\n');
  };
  const request = (item: string, quantity: string) =>
    `select * from volunteer_post('Classroom tissues', 'For every homeroom.', app.school_today() + 5, null, null, null, 'Front office', 3, 'items', ${item}, ${quantity})`;
  const pledged = async (opp: string) => Number((await one(`select coalesce(sum(quantity), 0) as n from volunteer_signups where opportunity_id = '${opp}'`)).n);

  // The demo Teacher (a Volunteer Leader in the seed) asks for 24 boxes; a request has no spots.
  await as('u-eng');
  await rejects(request(`'  '`, '24'), /Say what you need/);
  await rejects(request(`'boxes of tissues'`, 'null'), /how many you need/);
  const req = await one(request(`'boxes of tissues'`, '24'));
  assert.deepEqual([req.kind, req.item, req.quantity, req.spots], ['items', 'boxes of tissues', 24, null]);
  await rejects(`select volunteer_pledge('${req.id}', 2)`, /leading this one/);

  // Rosa pledges 10, then changes it to 12; it's one pledge, not two.
  await as('u-p01');
  await rejects(`select volunteer_say_yes('${req.id}')`, /how many you'll bring/);
  await rejects(`select volunteer_pledge('${req.id}', 0)`, /how many you'll bring/);
  await one(`select volunteer_pledge('${req.id}', 10)`);
  await one(`select volunteer_pledge('${req.id}', 12)`);
  assert.equal(await pledged(req.id), 12);
  assert.equal((await rows(`select 1 from volunteer_signups where opportunity_id = '${req.id}'`)).length, 1);

  // Wei can't pledge more than is still needed; then it's all pledged.
  await as('u-p02');
  await rejects(`select volunteer_pledge('${req.id}', 13)`, /Only 12 more needed/);
  await one(`select volunteer_pledge('${req.id}', 12)`);
  await as('u-p03');
  await rejects(`select volunteer_pledge('${req.id}', 1)`, /Everything's been pledged/);
  const leader = await told('u-eng', req.id);
  assert.match(leader, /will bring 10 boxes of tissues for Classroom tissues · 10 of 24 pledged/);
  assert.match(leader, /changed their pledge to 12/);
  assert.match(leader, /24 of 24 pledged/);

  // People who pledged get the chat.
  await as('u-p02');
  await one(`select * from volunteer_send('${req.id}', 'Dropping mine off Monday.')`);

  // Rosa takes hers back (the leader is told), which frees 12 for Dana.
  await as('u-p01');
  await one(`select volunteer_withdraw('${req.id}')`);
  assert.match(await told('u-eng', req.id), /won't bring the 12 boxes of tissues for Classroom tissues/);
  await as('u-p03');
  await one(`select volunteer_pledge('${req.id}', 5)`);
  assert.equal(await pledged(req.id), 17);

  // Opportunities for people's time don't take pledges, and a request needs its item and quantity.
  await as('u-eng');
  const help = await one(`select * from volunteer_post('Field day helpers', '', app.school_today() + 5)`);
  assert.equal(help.kind, 'help');
  await as('u-p01');
  await rejects(`select volunteer_pledge('${help.id}', 2)`, /takes sign-ups, not items/);
  await asSuper();
  await rejects(`insert into volunteer_opportunities (lead_id, title, starts_on, kind) values (${id('u-eng')}, 'Pens', app.school_today(), 'items')`,
    /volunteer_items_shape/);
});

test('volunteer invites: leaders invite people, who Say Yes! or Deny; invite-only drafts stay private and go without a reason', async () => {
  const told = async (who: string, opp: string) => {
    await as(who);
    return (await rows(`select title || ' | ' || body as t from my_notifications() where data->>'opportunityId' = '${opp}'`)).map((n) => n.t).join('\n');
  };
  const inviteOf = async (opp: string, who: string) =>
    (await one(`select status from volunteer_invites where opportunity_id = '${opp}' and user_id = ${id(who)}`))?.status;

  // Luis (a Volunteer Leader since the first volunteer test) posts an opportunity only for people he invites. Item
  // requests always go to everyone.
  await as('u-p05');
  const draft = await one(`select * from volunteer_post('Science fair judge', 'Judge the 5th grade projects.', app.school_today() + 10,
    null, '09:00', '11:00', 'Gym', 1, 'help', null, null, null, true)`);
  assert.equal(draft.invite_only, true);
  await rejects(`select * from volunteer_post('Snacks', '', app.school_today() + 3, null, null, null, null, null, 'items', 'boxes', 3, null, true)`,
    /Item requests go to everyone/);

  // Nobody else sees it, or can say yes to it, invite people to it or look for people to invite.
  await as('u-p01');
  assert.equal((await rows(`select 1 from volunteer_opportunities where id = '${draft.id}'`)).length, 0, 'a draft is private');
  await rejects(`select volunteer_say_yes('${draft.id}')`, /by invitation only/);
  await rejects(`select volunteer_invite('${draft.id}', array[${id('u-p02')}])`, /Only its leader/);
  await rejects(`select * from volunteer_invite_people('${draft.id}', 'wei')`, /Only its leader/);

  // Luis finds people by name (names and roles only). Students, himself and more people than the spots are refused,
  // and a refused invite tells nobody.
  await as('u-p05');
  const found = await rows(`select * from volunteer_invite_people('${draft.id}', 'wei')`);
  assert.ok(found.some((p) => p.name === 'Wei Chen' && p.invite === null && p.signed_up === false));
  assert.deepEqual(Object.keys(found[0]).sort(), ['id', 'invite', 'name', 'school_role', 'signed_up']);
  assert.equal((await rows(`select 1 from volunteer_invite_people('${draft.id}', 'ava reyes')`)).length, 0, "students can't volunteer");
  await rejects(`select volunteer_invite('${draft.id}', array[${id('u-s01')}])`, /can't volunteer/);
  await rejects(`select volunteer_invite('${draft.id}', array[${id('u-p05')}])`, /You lead this one/);
  await rejects(`select volunteer_invite('${draft.id}', array[${id('u-p02')}, ${id('u-p03')}])`, /more people than the 1 spot/);
  assert.equal(await told('u-p03', draft.id), '', 'a refused invite sends nothing');
  await as('u-p05');
  assert.equal((await one(`select volunteer_invite('${draft.id}', array[${id('u-p02')}], 'You did a great job last year!') as n`)).n, 1);
  await rejects(`select volunteer_invite('${draft.id}', array[${id('u-p02')}])`, /already invited/);

  // Wei is told and sees the draft; she can't take part in its chat until she says yes. She denies: the draft is gone
  // for her, and Luis is told he can invite someone else or delete it.
  assert.match(await told('u-p02', draft.id), /^✉️ Luis O\. invited you to volunteer \| Science fair judge on \w+, \w+ \d+\. "You did a great job last year!"$/);
  await as('u-p02');
  assert.equal((await rows(`select 1 from volunteer_opportunities where id = '${draft.id}'`)).length, 1);
  await rejects(`select * from volunteer_send('${draft.id}', 'Hi!')`, /Say Yes! to join/);
  await one(`select volunteer_invite_answer('${draft.id}', false)`);
  await rejects(`select volunteer_invite_answer('${draft.id}', true)`, /already said no/);
  assert.equal((await rows(`select 1 from volunteer_opportunities where id = '${draft.id}'`)).length, 0, 'gone once she said no');
  assert.match(await told('u-p05', draft.id), /Wei C\. can't help with Science fair judge \| Invite someone else, or delete the draft\./);
  await as('u-p05');
  assert.equal(await inviteOf(draft.id, 'u-p02'), 'declined');

  // Luis invites Dana instead; she says yes, so she's signed up (in her My sign-ups) and he's told and sees it.
  await one(`select volunteer_invite('${draft.id}', array[${id('u-p03')}])`);
  assert.deepEqual(await rows(`select name, invite from volunteer_invite_people('${draft.id}', '') where invite is not null order by name`),
    [{ name: 'Dana Brooks', invite: 'pending' }, { name: 'Wei Chen', invite: 'declined' }]);
  await as('u-p03');
  await one(`select volunteer_invite_answer('${draft.id}', true)`);
  assert.equal((await rows(`select 1 from volunteer_signups where opportunity_id = '${draft.id}' and user_id = ${id('u-p03')}`)).length, 1);
  assert.match(await told('u-p05', draft.id), /Dana B\. said yes \| Science fair judge · 1 of 1 spots filled\./);
  await as('u-p05');
  assert.equal(await inviteOf(draft.id, 'u-p03'), 'accepted');
  // Still private: others don't see it, or who's in it.
  await as('u-p01');
  assert.equal((await rows(`select 1 from volunteer_signups where opportunity_id = '${draft.id}'`)).length, 0);

  // Removing herself counts as a no again (Luis is told), so the spot is his to fill.
  await as('u-p03');
  await one(`select volunteer_withdraw('${draft.id}')`);
  await as('u-p05');
  assert.equal(await inviteOf(draft.id, 'u-p03'), 'declined');

  // An invite still waiting can be called off (the person is told), and asked again.
  await one(`select volunteer_invite('${draft.id}', array[${id('u-p04')}])`);
  await one(`select volunteer_invite_cancel('${draft.id}', ${id('u-p04')})`);
  await rejects(`select volunteer_invite_cancel('${draft.id}', ${id('u-p04')})`, /isn't waiting/);
  assert.match(await told('u-p04', draft.id), /called off the invite to Science fair judge/);
  await as('u-p04');
  await rejects(`select volunteer_invite_answer('${draft.id}', true)`, /called off/);
  await as('u-p05');
  await one(`select volunteer_invite('${draft.id}', array[${id('u-p04')}])`);

  // Nobody has said yes, so the draft is deleted without a reason; whoever is still invited is told.
  await one(`select volunteer_delete('${draft.id}', '')`);
  assert.match(await told('u-p04', draft.id), /Invite called off: Science fair judge \| Luis O\. doesn't need help with Science fair judge anymore\./);
  await as('u-p05');
  assert.equal(await inviteOf(draft.id, 'u-p04'), 'cancelled');

  // On an opportunity everyone sees, an invite holds its spot; saying yes the usual way answers it.
  const open = await one(`select * from volunteer_post('Car wash crew', 'Wash and dry.', app.school_today() + 4, null, null, null, 'Front lot', 2)`);
  await one(`select volunteer_invite('${open.id}', array[${id('u-p06')}])`);
  await as('u-p07');
  await one(`select volunteer_say_yes('${open.id}')`);
  await as('u-p08');
  await rejects(`select volunteer_say_yes('${open.id}')`, /held for people who were invited/);
  await as('u-p06');
  await one(`select volunteer_say_yes('${open.id}')`);
  await as('u-p05');
  assert.equal(await inviteOf(open.id, 'u-p06'), 'accepted');
  // With volunteers, deleting still needs the reason they're sent.
  await rejects(`select volunteer_delete('${open.id}', '')`, /Say why/);
  // Item requests take no invites.
  const items = await one(`select * from volunteer_post('Paper towels', '', app.school_today() + 4, null, null, null, null, null, 'items', 'rolls', 6)`);
  await rejects(`select volunteer_invite('${items.id}', array[${id('u-p06')}])`, /Item requests go to everyone/);
  // Clients can't write invites themselves.
  await rejects(`insert into volunteer_invites (opportunity_id, user_id) values ('${open.id}', ${id('u-p08')})`, /permission denied/);

  await asSuper();
  await db.exec(`delete from volunteer_opportunities where id in ('${draft.id}', '${open.id}', '${items.id}')`);
});

test('students: Ask the Teacher and assignments, with teachers from class rosters', async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const [ava, jen] = [await uid('u-s01'), await uid('u-eng')];
  const told = async (key: string, value: string) =>
    (await rows(`select title || ' ' || body as t from my_notifications() where data->>'${key}' = '${value}'`)).map((n) => n.t).join('\n');

  // Ava (u-s01) is in English 10 – Period 3, taught by Jennifer (u-eng). Jessica (u-sci) leads a club, not a class.
  await as('u-s01');
  assert.deepEqual((await rows(`select * from my_teachers()`)).map((t) => [t.teacher_id, t.classes, t.thread_id]),
    [[jen, 'English 10 – Period 3', null]]);
  await rejects(`select * from teacher_send('${ava}', ${id('u-sci')}, 'Hi')`, /teachers of your classes/);
  await rejects(`select * from teacher_send('${ava}', '${jen}', '   ')`, /Write a message first/);
  await one(`select * from teacher_send('${ava}', '${jen}', 'Is the essay due Friday?')`);
  const thread = (await one(`select teacher_thread_for('${ava}', '${jen}') as t`)).t as string;

  // Jennifer is told, sees it unread, and answers (which reads it).
  await as('u-eng');
  assert.match(await told('teacherThreadId', thread), /Is the essay due Friday\?/);
  assert.deepEqual((await rows(`select student_id, unread from teacher_conversations()`)).map((c) => [c.student_id, c.unread]), [[ava, true]]);
  assert.ok((await rows(`select student_id from my_class_students()`)).some((s) => s.student_id === ava));
  await one(`select * from teacher_send('${ava}', '${jen}', 'Yes, by 3:00.')`);
  assert.equal((await one(`select unread from teacher_conversations()`)).unread, false);
  await rejects(`select * from teacher_send(${id('u-s05')}, '${jen}', 'Hello')`, /students in your classes/);

  // Ava sees the answer as unread until she opens the conversation.
  await as('u-s01');
  assert.equal((await one(`select unread from my_teachers()`)).unread, true);
  await one(`select teacher_thread_read('${thread}')`);
  assert.equal((await one(`select unread from my_teachers()`)).unread, false);
  const t = (await one(`select teacher_thread('${thread}') as t`)).t;
  assert.deepEqual([t.canWrite, t.messages.length, t.teacherName], [true, 2, 'Jennifer Taylor']);

  // Rosa (Ava's mother) reads it but can't write; another parent and another student see nothing.
  await as('u-p01');
  assert.equal((await one(`select teacher_thread('${thread}') as t`)).t.canWrite, false);
  assert.equal((await rows(`select 1 from teacher_conversations('${ava}')`)).length, 1);
  await rejects(`select * from teacher_send('${ava}', '${jen}', 'Thanks!')`, /Only the student and the teacher/);
  await as('u-p02');
  assert.equal((await one(`select teacher_thread('${thread}') as t`)).t, null);
  assert.equal((await rows(`select 1 from teacher_messages`)).length, 0);
  await as('u-s02');
  assert.equal((await rows(`select 1 from teacher_threads`)).length, 0);
  await rejects(`insert into teacher_messages (thread_id, body) values ('${thread}', 'sneaky')`, /permission denied/);

  // Admins with messages.review read every conversation, once verified with their authenticator app.
  await as('u-ap');
  assert.equal((await rows(`select 1 from teacher_conversations()`)).length, 0);
  await as('u-ap', true);
  assert.equal((await rows(`select 1 from teacher_conversations()`)).length, 1);
  assert.ok((await rows(`select key from permission_catalog()`)).some((p) => p.key === 'messages.review'));

  // Assignments: only a class's teacher assigns to it (a club isn't a class), and its students are told.
  await as('u-sci');
  await rejects(`select * from assignment_add('Lab report', '', null, 'eng10-p3')`, /classes you teach/);
  await rejects(`select * from assignment_add('Lab report', '', null, 'club-03')`, /classes you teach/);
  await as('u-eng');
  assert.deepEqual((await rows(`select id, students from my_sections()`)).map((s) => [s.id, Number(s.students)]), [['eng10-p3', 5]]);
  const essay = await one(`select * from assignment_add('Persuasive essay', 'Two pages.', app.school_today() + 3, 'eng10-p3')`);
  await rejects(`select * from assignment_add('My list', '', null, null)`, /for students/);

  // Ava sees it, adds her own, and checks the essay off; only she sees that.
  await as('u-s01');
  assert.match(await told('assignmentId', essay.id), /English 10 – Period 3 Persuasive essay · due/);
  const mine = await one(`select * from assignment_add('Read chapter 4', '', app.school_today() + 1)`);
  assert.deepEqual((await rows(`select title from assignments order by title`)).map((a) => a.title), ['Persuasive essay', 'Read chapter 4']);
  await one(`select assignment_check('${essay.id}', true)`);
  await one(`select assignment_check('${essay.id}', true)`);
  assert.equal((await rows(`select 1 from assignment_done`)).length, 1);
  await as('u-s02');
  assert.deepEqual((await rows(`select title from assignments`)).map((a) => a.title), ['Persuasive essay'], "not Ava's own");
  assert.equal((await rows(`select 1 from assignment_done`)).length, 0);
  await as('u-s05');
  assert.equal((await rows(`select 1 from assignments`)).length, 0, 'not in the class');
  await rejects(`select assignment_check('${essay.id}', true)`, /isn't yours/);

  // Rosa (Ava's mother) sees what Ava's teachers assigned, but not Ava's own list or what she's done.
  await as('u-p01');
  assert.deepEqual((await rows(`select * from child_assignments()`)).map((a) => [a.student_id, a.class_name, a.title]),
    [[ava, 'English 10 – Period 3', 'Persuasive essay']]);
  assert.equal((await rows(`select * from child_assignments(app.school_today() + 4)`)).length, 0, 'only the days asked for');
  assert.equal((await rows(`select 1 from assignments`)).length, 0);
  assert.equal((await rows(`select 1 from assignment_done`)).length, 0);
  await as('u-p05');
  assert.equal((await rows(`select * from child_assignments()`)).length, 0, 'her child is not in the class');
  await as('u-eng');
  assert.deepEqual((await rows(`select title from assignments`)).map((a) => a.title), ['Persuasive essay']);
  assert.equal((await rows(`select 1 from assignment_done`)).length, 0, "teachers don't see who's done");
  await rejects(`select assignment_delete('${mine.id}')`, /Only whoever added/);
  await one(`select assignment_delete('${essay.id}')`);
  await as('u-s01');
  assert.deepEqual((await rows(`select title from assignments`)).map((a) => a.title), ['Read chapter 4']);

  // Classes in the admin portal: the office sets a section's teacher and students.
  await as('u-eng');
  await rejects(`select * from admin_list_sections()`, /permission|MFA/);
  await as('u-ap', true);
  await one(`select admin_set_roster('bio9-p1', 'section', 'Biology – Period 1', ${id('u-sci')})`);
  await one(`select admin_roster_member('bio9-p1', ${id('u-s05')}, true)`);
  const bio = (await rows(`select * from admin_list_sections()`)).find((s) => s.id === 'bio9-p1');
  assert.deepEqual([bio.lead_name, Number(bio.students)], ['Jessica Allen', 1]);
  assert.equal((await rows(`select * from admin_section_students('bio9-p1')`)).length, 1);
  await as('u-s05');
  assert.deepEqual((await rows(`select teacher_name from my_teachers()`)).map((x) => x.teacher_name), ['Jessica Allen']);
  await as('u-ap', true);
  await one(`select admin_delete_roster('bio9-p1')`);
  await as('u-s05');
  assert.equal((await rows(`select 1 from my_teachers()`)).length, 0);
});

test("Ask the Teacher for parents: a child's parents and teacher write to each other; the child doesn't see it", async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const jen = await uid('u-eng');
  const told = async (thread: string) =>
    (await rows(`select title || ' | ' || body as t from my_notifications() where data->>'familyThreadId' = '${thread}' order by created_at`)).map((n) => n.t);
  // Their own family, so other tests' counts don't change (taken out at the end): Eli (a student with a login, in English
  // 10 with Jennifer) and his parents Dana and Sam; his grandmother June, a Family account the office linked for pickup.
  // Noah, also in the class, has no login (his father Tom is in the app); Mia has no parent in the app yet.
  const people = ['u-pk-eli', 'u-pk-dana', 'u-pk-sam', 'u-pk-june', 'u-pk-noah', 'u-pk-tom', 'u-pk-mia'];
  await asSuper();
  await db.exec(`insert into profiles (id, first_name, last_name, school_role, grade, managed) values
      (${id('u-pk-eli')}, 'Eli', 'Brooks', 'student', 10, false), (${id('u-pk-dana')}, 'Dana', 'Brooks', 'parent', null, false),
      (${id('u-pk-sam')}, 'Sam', 'Brooks', 'parent', null, false), (${id('u-pk-june')}, 'June', 'Brooks', 'family', null, false),
      (${id('u-pk-noah')}, 'Noah', 'Lane', 'student', 10, true), (${id('u-pk-tom')}, 'Tom', 'Lane', 'parent', null, false),
      (${id('u-pk-mia')}, 'Mia', 'Ortiz', 'student', 10, true);
    insert into guardians (guardian_id, student_id, relation) values (${id('u-pk-dana')}, ${id('u-pk-eli')}, 'mother'),
      (${id('u-pk-sam')}, ${id('u-pk-eli')}, 'father'), (${id('u-pk-tom')}, ${id('u-pk-noah')}, 'father');
    insert into family_pickups (family_id, student_id) values (${id('u-pk-june')}, ${id('u-pk-eli')});
    insert into roster_members (roster_id, profile_id) values ('eng10-p3', ${id('u-pk-eli')}), ('eng10-p3', ${id('u-pk-noah')}), ('eng10-p3', ${id('u-pk-mia')});`);
  const [eli, noah, mia] = [await uid('u-pk-eli'), await uid('u-pk-noah'), await uid('u-pk-mia')];

  // Dana writes to Eli's teacher (only his: Jessica teaches him no class).
  await as('u-pk-dana');
  assert.ok((await one(`select parent_note_teachers() as t`)).t.find((c: any) => c.studentId === eli).teachers.some((t: any) => t.id === jen));
  await rejects(`select family_send('${eli}', ${id('u-sci')}, 'Hello')`, /teachers of your child's classes/);
  await rejects(`select family_send('${eli}', '${jen}', '  ')`, /Write a message first/);
  const thread = (await one(`select family_send('${eli}', '${jen}', 'Could Eli get his essay back before Friday?') as t`)).t as string;
  assert.equal((await one(`select family_thread_for('${eli}', '${jen}') as t`)).t, thread);

  // Jennifer is told who it's about, sees it waiting (Needs you today too), and answers.
  await as('u-eng');
  assert.deepEqual(await told(thread), ['✉️ Dana B. · about Eli | Could Eli get his essay back before Friday?']);
  const conv = await one(`select * from family_conversations()`);
  assert.deepEqual([conv.student_id, conv.parents, conv.unread, conv.last_from_teacher], [eli, 'Dana Brooks and Sam Brooks', true, false]);
  assert.equal((await one(`select staff_today() as t`)).t.parentMessages, 1);
  await one(`select family_send('${eli}', '${jen}', 'Yes, I''ll hand it back Thursday.')`);
  assert.equal((await one(`select unread from family_conversations()`)).unread, false);
  assert.equal((await one(`select staff_today() as t`)).t.parentMessages, 0);

  // Sam is in it too: told about both messages, with his own read mark.
  await as('u-pk-sam');
  assert.equal((await told(thread)).length, 2);
  assert.equal((await one(`select unread from family_conversations()`)).unread, true);
  await one(`select family_thread_read('${thread}')`);
  assert.equal((await one(`select unread from family_conversations()`)).unread, false);
  const t = (await one(`select family_thread('${thread}') as t`)).t;
  assert.deepEqual([t.canWrite, t.teacherName, t.messages.map((m: any) => [m.authorName, m.fromTeacher])],
    [true, 'Jennifer Taylor', [['Dana Brooks', false], ['Jennifer Taylor', true]]]);
  await one(`select family_send('${eli}', '${jen}', 'Thank you!')`);
  await as('u-pk-dana');
  assert.equal((await one(`select unread from family_conversations()`)).unread, true, "Sam's read isn't Dana's");

  // Eli isn't in it, nor are other parents or his grandmother (a Family account); nobody writes to the tables.
  for (const who of ['u-pk-eli', 'u-p02', 'u-pk-june']) {
    await as(who);
    assert.equal((await one(`select family_thread('${thread}') as t`)).t, null, who);
    assert.equal((await rows(`select 1 from family_messages`)).length, 0, who);
    assert.equal((await rows(`select 1 from family_conversations('${eli}')`)).length, 0, who);
    await rejects(`select family_send('${eli}', '${jen}', 'Hi')`, /Only the child's parents and the teacher/);
  }
  await rejects(`insert into family_messages (thread_id, body) values ('${thread}', 'sneaky')`, /permission denied/);
  // A child's own conversation with the teacher stays theirs (their parents still only read it).
  await as('u-p01');
  await rejects(`select * from teacher_send(${id('u-s01')}, '${jen}', 'Hi')`, /Only the student and the teacher/);

  // Jennifer starts one with the parents of a student without a login; not with a class she doesn't teach, nor
  // where no parent is in the app yet.
  await as('u-eng');
  const contacts = (await rows(`select student_id from family_contacts()`)).map((c) => c.student_id);
  assert.ok(contacts.includes(eli) && contacts.includes(noah) && !contacts.includes(mia));
  await rejects(`select family_send(${id('u-s05')}, '${jen}', 'Hello')`, /families of the students in your classes/);
  await rejects(`select family_send('${mia}', '${jen}', 'Hello')`, /parents aren't in the app yet/);
  const noahs = (await one(`select family_send('${noah}', '${jen}', 'Noah did great on his presentation today.') as t`)).t as string;
  await as('u-pk-tom');
  assert.deepEqual(await told(noahs), ['✉️ Jennifer T. · about Noah | Noah did great on his presentation today.']);
  assert.deepEqual((await rows(`select student_id, last_from_teacher from family_conversations()`)).map((c) => [c.student_id, c.last_from_teacher]),
    [[noah, true]]);

  // Admins with messages.review read every one once verified, without writing.
  await as('u-ap');
  assert.equal((await rows(`select 1 from family_conversations()`)).length, 0);
  await as('u-ap', true);
  assert.equal((await rows(`select 1 from family_conversations()`)).length, 2);
  assert.equal((await one(`select family_thread('${thread}') as t`)).t.canWrite, false);

  // Out they go, conversations and all.
  await asSuper();
  await db.exec(`delete from profiles where id in (${people.map(id).join(', ')})`);
  assert.equal((await rows(`select 1 from family_threads`)).length, 0);
});

test('ask the school: private questions, routed by the office, answered by staff, with follow-ups', async () => {
  const told = async (who: string, q: string, mfa = false) => {
    await as(who, mfa);
    return (await rows(`select title, body from my_notifications() where data->>'questionId' = '${q}'`)).map((n) => `${n.title} | ${n.body}`).join('\n');
  };

  // Rosa (u-p01) asks; routers (the director and administrators) are told.
  await as('u-p01');
  const q = await one(`select * from ask_school('Uniforms', 'Spirit shirts on Fridays?', 'Can students wear spirit shirts on Fridays?')`);
  assert.equal(q.status, 'new');
  assert.match(await told('u-admin', q.id), /New question: Spirit shirts on Fridays\? \| Rosa R\. · Uniforms/);

  // Only the asker, the assignee and (verified) routers see it.
  await as('u-p02');
  assert.equal((await rows(`select 1 from school_questions where id = '${q.id}'`)).length, 0);
  await rejects(`select * from question_reply('${q.id}', 'me too')`, /Only the person who asked/);
  await as('u-admin');
  assert.equal((await rows(`select 1 from school_questions where id = '${q.id}'`)).length, 0, 'routing needs the authenticator code');
  await rejects(`select * from question_assign('${q.id}', ${id('u-eng')})`, /MFA_REQUIRED/);
  await as('u-admin', true);
  assert.equal((await rows(`select 1 from school_question_messages where question_id = '${q.id}'`)).length, 1);
  await rejects(`select * from question_assign('${q.id}', ${id('u-p02')})`, /faculty or staff/);
  assert.equal((await one(`select * from question_assign('${q.id}', ${id('u-eng')})`)).status, 'assigned');
  assert.match(await told('u-eng', q.id), /Question for you: Spirit shirts on Fridays\?/);

  // The teacher answers; Rosa sees it and follows up, which starts the clock again.
  await as('u-sci');
  assert.equal((await rows(`select 1 from school_questions where id = '${q.id}'`)).length, 0, 'other teachers don\'t see it');
  await as('u-eng');
  await one(`select * from question_reply('${q.id}', 'Yes, every Friday.')`);
  const answered = await one(`select status, waiting_since from school_questions where id = '${q.id}'`);
  assert.deepEqual([answered.status, answered.waiting_since], ['answered', null]);
  assert.match(await told('u-p01', q.id), /The school answered: Spirit shirts on Fridays\? \| Jennifer T\.: Yes, every Friday\./);
  await as('u-p01');
  await one(`select * from question_reply('${q.id}', 'Even on game days?')`);
  const waiting = await one(`select status, waiting_since from school_questions where id = '${q.id}'`);
  assert.equal(waiting.status, 'assigned');
  assert.ok(waiting.waiting_since, 'waiting again');
  assert.match(await told('u-eng', q.id), /Follow-up: Spirit shirts on Fridays\? \| Rosa R\.: Even on game days\?/);

  // Closing: the asker can; someone unrelated can't. Writes only go through the functions.
  await as('u-p02');
  await rejects(`select question_close('${q.id}')`, /can't close/);
  await as('u-p01');
  await one(`select question_close('${q.id}')`);
  assert.equal((await one(`select status from school_questions where id = '${q.id}'`)).status, 'closed');
  await rejects(`insert into school_questions (asker_id, subject) values (${id('u-p01')}, 'x')`, /permission denied/);

  await asSuper();
  assert.ok((await rows(`select 1 from permission_catalog() where key = 'questions.manage'`)).length === 1);
  assert.ok((await one(`select 'questions.manage' = any (app.tier_permissions('office')) as ok`)).ok);
  await db.exec(`set role anon`);
  await rejects(`select * from school_questions`, /permission denied/);
});

test('directors: several allowed, never zero, and roles can change hands', async () => {
  await as('u-admin', true);
  await one(`select admin_set_director(${id('u-ap')}, true)`);
  await asSuper();
  assert.equal((await rows(`select 1 from profiles where admin_tier = 'director'`)).length, 2, 'two directors');
  await as('u-admin', true);
  await one(`select admin_set_director(${id('u-admin')}, false)`);  // step down while another director remains
  await asSuper();
  assert.equal((await one(`select admin_tier from profiles where id = ${id('u-admin')}`)).admin_tier, 'administrator');
  await as('u-ap', true);
  await rejects(`select admin_set_director(${id('u-ap')}, false)`, /at least one director/);
  await rejects(`select admin_update_profile(${id('u-ap')}, null)`, /Transfer the director|at least one director/);
  await asSuper();
  await rejects(`delete from auth.users where id = ${id('u-ap')}`, /at least one director/);  // a departing last director's account can't vanish
  await rejects(`select admin_set_director(${id('u-s01')}, true)`, /permission|staff/);
  await as('u-ap', true);
  await rejects(`select admin_set_director(${id('u-s01')}, true)`, /staff accounts/);
  await one(`select transfer_director(${id('u-admin')})`);  // hand back for the other tests
  await asSuper();
  assert.equal((await one(`select admin_tier from profiles where id = ${id('u-admin')}`)).admin_tier, 'director');
  assert.equal((await one(`select admin_tier from profiles where id = ${id('u-ap')}`)).admin_tier, 'administrator');
});

test('roles: directors create roles, assign them, and deleting removes the access', async () => {
  await as('u-ap', true);  // administrator
  await rejects(`select admin_save_role(null, 'Athletics', '', array['calendar.school'])`, /permission/);
  await as('u-admin', true);
  await rejects(`select admin_save_role(null, 'Bad', '', array['admins.manage'])`, /can't be given/);
  await rejects(`select admin_save_role('director', 'Director', '', array['push.send'])`, /can't be changed/);
  const r = await one(`select * from admin_save_role(null, 'Athletics Director', 'Runs sports', array['calendar.school', 'push.send'])`);
  assert.equal(r.id, 'athletics-director');
  await rejects(`select admin_save_role(null, 'Athletics Director', '', '{}')`, /already exists/);
  await one(`select admin_set_access(${id('u-vbcoach')}, 'athletics-director')`);
  await as('u-vbcoach', true);
  const access = (await one(`select my_access() as a`)).a;
  assert.equal(access.roleName, 'Athletics Director');
  assert.ok(access.permissions.includes('push.send'));
  await one(`insert into events (title, starts_on) values ('Homecoming game', '2026-10-30') returning id`);
  await rejects(`select * from admin_list_people()`, /permission/);
  await as('u-admin', true);
  await one(`select admin_save_role('athletics-director', 'Athletics Director', 'Runs sports', array['push.send'])`);
  await as('u-vbcoach', true);
  await rejects(`insert into events (title, starts_on) values ('Another', '2026-10-31')`, /row-level security/);
  await as('u-admin', true);
  await one(`select admin_delete_role('athletics-director')`);
  await rejects(`select admin_delete_role('director')`, /can't be deleted/);
  await asSuper();
  assert.equal((await one(`select admin_tier from profiles where id = ${id('u-vbcoach')}`)).admin_tier, null);
});

test('people list: paged, searchable, filterable', async () => {
  await as('u-admin', true);
  const page1 = await rows(`select * from admin_list_people(null, 'all', 10, 0)`);
  const page3 = await rows(`select * from admin_list_people(null, 'all', 10, 20)`);
  assert.equal(page1.length, 10);
  assert.ok(Number(page1[0].total) >= 25);
  assert.equal(page3.length, Math.min(10, Number(page1[0].total) - 20));
  assert.ok(!page1.some((p) => page3.some((q) => q.id === p.id)), 'pages don\'t overlap');
  const parents = await rows(`select * from admin_list_people(null, 'parents', 50, 0)`);
  assert.ok(parents.length >= 8 && parents.every((p) => p.school_role === 'parent'));
  const found = await rows(`select * from admin_list_people('reyes', 'all', 25, 0)`);
  assert.ok(found.length >= 1 && found.every((p) => /reyes/i.test(`${p.first_name} ${p.last_name} ${p.email}`)));
  const staff = await rows(`select * from admin_list_people(null, 'staff', 100, 0)`);
  const eng = (await one(`select ${id('u-eng')} as u`)).u;
  assert.equal(staff.find((p) => p.id === eng)?.carline_duty, true, 'duty flags come with each person');
});

test('profile settings: your own photo, name and push choices', async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const [rosa, wei] = [await uid('u-p01'), await uid('u-p02')];
  const put = (who: string, path: string) => `insert into storage.objects (bucket_id, name, owner) values ('avatars', '${path}', '${who}')`;

  // Photos: upload only into your own folder, point your profile at it, everyone approved can see it.
  await as('u-p01');
  await db.exec(put(rosa, `${rosa}/me.jpg`));
  await rejects(put(rosa, `${wei}/me.jpg`), /row-level security/);
  await one(`select set_my_avatar('${rosa}/me.jpg')`);
  await rejects(`select set_my_avatar('${wei}/me.jpg')`, /isn't yours/);
  await as('u-s01');
  assert.equal((await one(`select avatar_url from profiles where id = '${rosa}'`)).avatar_url, `${rosa}/me.jpg`);
  assert.equal((await rows(`select 1 from storage.objects where bucket_id = 'avatars'`)).length, 1);
  await rejects(`select admin_clear_avatar('${rosa}')`, /permission/);
  await as('u-admin', true);
  await one(`select admin_clear_avatar('${rosa}')`);
  assert.equal((await one(`select avatar_url from profiles where id = '${rosa}'`)).avatar_url, null);

  // Names: your own only, never blank.
  await as('u-p01');
  await rejects(`select update_my_profile(' ', 'Reyes')`, /first and last name/);
  await one(`select update_my_profile('Rosie', 'Reyes')`);
  assert.equal((await one(`select first_name from profiles where id = '${rosa}'`)).first_name, 'Rosie');
  await rejects(`update profiles set first_name = 'X' where id = '${wei}'`, /permission denied/);

  // Push settings: private, and they decide which notifications reach the phone.
  await one(`select * from update_my_settings(false, true, true)`);
  await rejects(`select * from update_my_settings(true, true, true, '21:00', null)`, /both/);
  await as('u-p02');
  assert.equal((await rows(`select * from user_settings`)).length, 0, "can't see other people's settings");
  await rejects(`insert into user_settings (user_id) values ('${wei}')`, /permission denied/);

  await asSuper();
  const wants = async (n: string, at = 'now()') => (await one(`select app.wants_push(n, '${rosa}', ${at}) as w from notifications n where id = '${n}'`)).w;
  const group = await one(`insert into notifications (audience, group_id, title, body) values ('group', ${id('g-vb')}, 'VB', 'Practice') returning id`);
  const school = await one(`insert into notifications (audience, title, body, urgent) values ('everyone', 'Closed', 'Snow day', true) returning id`);
  const market = await one(`insert into notifications (audience, user_id, title, body, data, urgent) values ('user', '${rosa}', 'Offer', 'x', '{"listingId": "1"}', true) returning id`);
  assert.equal(await wants(group.id), false, 'group pushes turned off');
  assert.equal(await wants(school.id), true, 'school announcements always push');
  assert.equal(await wants(market.id), true);
  await as('u-p01');
  await one(`select * from update_my_settings(true, false, true, '21:00', '07:00')`);
  await asSuper();
  assert.equal(await wants(market.id), false, 'marketplace pushes turned off');
  const night = `'2026-10-16 23:30:00-05'::timestamptz`, noon = `'2026-10-16 12:00:00-05'::timestamptz`;
  assert.equal(await wants(group.id, night), false, 'quiet hours (overnight window)');
  assert.equal(await wants(group.id, noon), true);
  assert.equal(await wants(school.id, night), true, 'announcements ignore quiet hours');
  await db.exec(`delete from notifications where id in ('${group.id}', '${school.id}', '${market.id}'); delete from user_settings;`);
});

test('car screen: a parent\'s car pass shows and checks in only their own children', async () => {
  // (The auto check-in test above opened the line all day, every day.)
  await as('u-s01');
  await rejects(`select create_car_pass()`, /for parents/);
  await as('u-p04');
  const pass = (await one(`select create_car_pass() as t`)).t as string;
  assert.ok(pass.length >= 64);

  await asSuper();
  await db.exec(`set role anon`);
  await rejects(`select create_car_pass()`, /permission denied/);
  await rejects(`select car_carline_status('not-a-pass')`, /sign in again/);
  const before = (await one(`select car_carline_status('${pass}') as s`)).s;
  assert.equal(before.line.state, 'open');
  assert.ok(before.children.length >= 1, 'their children');
  assert.ok(before.children.every((c: any) => c.status === 'none'));
  await rejects(`select car_carline_check_in('${pass}', 35.0, -86.6)`, /from the pickup spot/);
  // On the way: only the minutes are sent; saying it again updates the time, and it can be taken back.
  assert.equal(before.canSay, true);
  assert.ok(before.spot.lat && before.spot.lng, 'the school\'s own spot, to work out the drive in the car');
  assert.ok(before.children.every((c: any) => c.eta === null));
  await rejects(`select car_carline_on_my_way('not-a-pass', 5)`, /sign in again/);
  await rejects(`select car_carline_not_coming('not-a-pass')`, /sign in again/);
  await rejects(`select car_carline_on_my_way('${pass}', 500)`, /more than 3 hours/);
  for (const mins of [20, 8]) {
    const said = (await one(`select car_carline_on_my_way('${pass}', ${mins}) as s`)).s;
    assert.ok(said.children.every((c: any) => /^\d{1,2}:\d\d [AP]M$/.test(c.eta) && c.status === 'none'), 'not a check-in');
  }
  assert.ok((await one(`select car_carline_not_coming('${pass}') as s`)).s.children.every((c: any) => c.eta === null));
  await one(`select car_carline_on_my_way('${pass}', 8)`);
  const after = (await one(`select car_carline_check_in('${pass}', ${AT}) as s`)).s;
  assert.ok(after.children.every((c: any) => c.status === 'waiting' && c.position >= 1 && c.eta === null), 'checked in, with a place in line, and no longer on the way');

  // The pass can't be used for anything else, and its owner was the one who checked in.
  await rejects(`select * from carline_today()`, /permission denied/);
  await asSuper();
  const parent = (await one(`select ${id('u-p04')} as u`)).u;
  const rows_ = await rows(`select guardian_id from carline_pickups where day = app.school_today() and guardian_id = '${parent}'`);
  assert.equal(rows_.length, after.children.length);
  assert.equal((await one(`select current_setting('request.jwt.claim.sub', true) as s`)).s, '', 'no leftover identity');

  // Sign-out revokes it; so does losing access.
  await db.exec(`set role anon`);
  await one(`select revoke_car_pass('${pass}')`);
  await rejects(`select car_carline_status('${pass}')`, /sign in again/);
});

test('post stats: views are counted once per person and only the author and moderators see them', async () => {
  const vb = id('g-vb');
  await as('u-vbcoach');
  const post = await one(`select id from create_post(${vb}, 'announcement', 'Uniforms are in the gym office', 'Uniform pickup')`);
  // Teammates see it (twice in a row counts once); the author's own views don't count.
  for (const who of ['u-s05', 'u-s05', 'u-vbcoach']) {
    await as(who);
    await one(`select record_post_views(array['${post.id}'::uuid])`);
  }
  await as('u-s05');
  await one(`select toggle_reaction('${post.id}', '👍')`).catch(() => null);
  await rejects(`select post_stats('${post.id}')`, /author and the group's moderators/);
  await rejects(`select * from post_views`, /permission denied/);
  // Someone outside the group can't record a view of it.
  await as('u-p02');
  await one(`select record_post_views(array['${post.id}'::uuid])`);

  await as('u-vbcoach');
  const st = (await one(`select post_stats('${post.id}') as s`)).s;
  assert.equal(st.viewers, 1, 'one person saw it');
  assert.equal(st.views, 1);
  assert.ok(st.audience >= st.viewers, 'out of the group');
  assert.equal(st.seenBy.length, 1);
  assert.equal(st.followers, 1, 'the author follows their post');
  const list = await rows(`select * from group_post_stats(${vb})`);
  assert.equal(Number(list.find((r) => r.post_id === post.id)?.viewers), 1);
  await as('u-admin', true);
  assert.equal((await one(`select post_stats('${post.id}') as s`)).s.viewers, 1, 'admins who manage groups see it too');
});

test('replies notify followers, who can unfollow; settings decide what pushes', async () => {
  const vb = id('g-vb');
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const [coach, s05] = [await uid('u-vbcoach'), await uid('u-s05')];
  // The seed gives this group student quiet hours (10 PM–6 AM); lift them so the test passes at any hour.
  await asSuper();
  const settings = (await one(`select settings from groups where id = ${vb}`)).settings;
  await db.query(`update groups set settings = settings - 'quietHours' where id = ${vb}`);
  await as('u-vbcoach');
  const post = await one(`select id from create_post(${vb}, 'message', 'Who can bring water Friday?')`);
  await as('u-s05');
  await one(`select add_comment('${post.id}', 'I can!')`);
  await asSuper();
  const toCoach = await rows(`select * from notifications where post_id = '${post.id}' and audience = 'user'`);
  assert.deepEqual(toCoach.map((n) => n.user_id), [coach], 'the author hears about the reply; the replier does not');
  assert.equal(toCoach[0].data.reply, true);
  await as('u-vbcoach');
  assert.equal((await rows(`select * from my_notifications() where post_id = '${post.id}' and audience = 'user'`)).length, 1);

  // The replier now follows too; the coach's answer reaches them, until they unfollow.
  await one(`select add_comment('${post.id}', 'Thanks!')`);
  await asSuper();
  assert.equal((await rows(`select 1 from notifications where post_id = '${post.id}' and user_id = '${s05}'`)).length, 1);
  await as('u-s05');
  await one(`select set_post_follow('${post.id}', false)`);
  await as('u-vbcoach');
  await one(`select add_comment('${post.id}', 'See you Friday')`);
  await asSuper();
  assert.equal((await rows(`select 1 from notifications where post_id = '${post.id}' and user_id = '${s05}'`)).length, 1, 'unfollowed');

  // Opening a notification is counted for its sender.
  await as('u-vbcoach');
  const mine = (await rows(`select id from my_notifications() where post_id = '${post.id}'`)).map((n) => n.id);
  await one(`select mark_notifications_opened(array[${mine.map((x) => `'${x}'::uuid`).join(',')}])`);
  assert.equal((await rows(`select * from notification_opens`)).length, mine.length);

  // Push choices: replies and non-urgent school notifications can be turned off; urgent ones can't.
  await as('u-p01');
  await one(`select * from update_my_settings(true, true, true, null, null, false, false)`);
  await as('u-admin', true);
  const normal = await one(`select * from send_notification('Spirit week', 'Wear blue Friday.', 'roles', null, array['parent'])`);
  const urgent = await one(`select * from send_notification('Closed', 'Snow day tomorrow.', 'roles', null, array['parent'], true)`);
  const counts = await rows(`select * from notification_open_counts(array['${normal.id}'::uuid])`);
  assert.equal(Number(counts[0].opened), 0);
  await asSuper();
  const rosa = await uid('u-p01');
  const wants = async (n: string) => (await one(`select app.wants_push(n, '${rosa}') as w from notifications n where id = '${n}'`)).w;
  assert.equal(await wants(normal.id), false, 'school notifications turned off');
  assert.equal(await wants(urgent.id), true, 'urgent ones still come through');
  assert.equal(await wants(toCoach[0].id), false, 'replies turned off');
  await db.exec(`delete from user_settings`);
  await db.query(`update groups set settings = $1 where id = ${vb}`, [settings]);
});

test('inbox: delete one notification or clear them all (only for yourself)', async () => {
  await as('u-admin', true);
  const a = await one(`select * from send_notification('Picture day', 'Smile!', 'roles', null, array['parent'])`);
  const b = await one(`select * from send_notification('Book fair', 'Next week.', 'roles', null, array['parent'])`);
  const inbox = async (who: string) => { await as(who); return (await rows(`select id from my_notifications()`)).map((n) => n.id); };
  assert.ok((await inbox('u-p05')).includes(a.id));
  await as('u-p05');
  await one(`select dismiss_notifications(array['${a.id}'::uuid])`);
  assert.ok(!(await inbox('u-p05')).includes(a.id), 'deleted for them');
  assert.ok((await inbox('u-p05')).includes(b.id));
  assert.ok((await inbox('u-p06')).includes(a.id), 'still there for everyone else');
  await as('u-p05');
  assert.ok((await one(`select clear_my_notifications() as n`)).n >= 1);
  assert.equal((await inbox('u-p05')).length, 0, 'cleared');
  await rejects(`select * from notification_dismissals`, /permission denied/);
  await as('u-admin', true);
  assert.equal((await rows(`select 1 from notifications where id in ('${a.id}', '${b.id}')`)).length, 2, 'the sender\'s history keeps them');
});

test('marketplace: sellers delete posts at any stage, and people in line are told', async () => {
  const told = async (who: string, listing: string) => {
    await as(who);
    return (await rows(`select body from my_notifications() where data->>'listingId' = '${listing}'`)).map((n) => n.body).join('\n');
  };
  // (Rosa, Wei and Dana accepted the terms in the marketplace test.)
  await as('u-p01');
  const open = await one(`select * from market_post('Backpack', '', 800, 1, 'good')`);
  const pending = await one(`select * from market_post('Blazer', '', 2500, 1, 'good')`);
  const sold = await one(`select * from market_post('Tie', '', 500, 1, 'new')`);
  await as('u-p03');
  await one(`select * from market_dibs('${open.id}')`);
  await as('u-p02');
  const line = await one(`select * from market_dibs('${pending.id}')`);
  await one(`select * from market_dibs('${sold.id}')`);
  await as('u-p01');
  await one(`select market_select('${line.id}')`);
  const soldLine = (await one(`select id from market_responses where listing_id = '${sold.id}'`)).id;
  await one(`select market_select('${soldLine}')`);
  await one(`select market_complete('${sold.id}')`);

  for (const l of [open, pending, sold]) await one(`select market_remove('${l.id}')`);
  assert.deepEqual((await rows(`select status from market_listings where id in ('${open.id}', '${pending.id}', '${sold.id}')`)).map((r) => r.status),
    ['removed', 'removed', 'removed']);
  await rejects(`select market_remove('${open.id}')`, /No such post/);
  assert.match(await told('u-p03', open.id), /took this post down/);
  assert.match(await told('u-p02', pending.id), /sale is off/);
  assert.doesNotMatch(await told('u-p02', sold.id), /No longer available|took this post down/, 'a finished sale needs no notice');
});

test('children: the office adds them, parents ask for more, grades move up each year', async () => {
  // Grades follow the graduation year; the school year starts July 1.
  await asSuper();
  const g = async (classOf: number, day: string) => (await one(`select app.grade_for_class(${classOf}, '${day}') as g`)).g;
  assert.equal(await g(2030, '2026-10-17'), 9, 'Class of 2030 is in 9th grade in 2026–27');
  assert.equal(await g(2030, '2027-06-30'), 9, 'same school year until July');
  assert.equal(await g(2030, '2027-07-01'), 10, 'moves up on July 1');
  assert.equal((await one(`select app.grade_label(-3) as l`)).l, 'K2');

  // The office adds a child with no login and links a parent (a teacher can be a parent too).
  await as('u-p05');
  await rejects(`select admin_create_student('Ella', 'Kim', 2)`, /permission/);
  await as('u-admin', true);
  const ella = (await one(`select admin_create_student('Ella', 'Kim', 2, '2018-04-02', ${id('u-p05')}, 'mother') as id`)).id;
  await one(`select admin_link_guardian(${id('u-eng')}, '${ella}', true, 'father')`);
  await rejects(`select admin_link_guardian(${id('u-s01')}, '${ella}')`, /approved adults/);
  await rejects(`select admin_link_guardian(${id('u-p05')}, ${id('u-p06')})`, /must be students/);
  const row = await one(`select * from profiles where id = '${ella}'`);
  assert.equal(row.managed, true);
  assert.equal(row.school_role, 'student');
  assert.equal(row.grade, 2);
  assert.ok(row.class_of > 2030, 'class year stored');
  assert.equal((await one(`select count(*)::int n from admin_list_students('ella kim')`)).n, 1);

  // Parents see their child and edit photo, bio, birthday and allergies directly.
  await as('u-p05');
  const kid = (await one(`select my_children() as k`)).k.find((k: any) => k.id === ella);
  assert.equal(kid.firstName, 'Ella');
  assert.equal(kid.gradeLabel, '2nd');
  assert.equal(kid.parents.length, 2);
  await one(`select update_child_details('${ella}', '2018-04-02', 'Loves art', 'Peanuts', '')`);
  await one(`select set_child_photo('${ella}', 'children/${ella}/me.jpg')`);
  // Another child's folder: change the first character (to one it isn't already).
  const other = ella.replace(/^./, (c: string) => (c === '0' ? '1' : '0'));
  await rejects(`select set_child_photo('${ella}', 'children/${other}/x.jpg')`, /isn't in this child's folder/);
  // Other parents can't see the details or change anything.
  await as('u-p06');
  assert.equal((await rows(`select * from student_details`)).length, 0);
  await rejects(`select update_child_details('${ella}', null, '', '', '')`, /Only this child's parents/);
  await rejects(`insert into storage.objects (bucket_id, name, owner) values ('avatars', 'children/${ella}/x.jpg', ${id('u-p06')})`, /row-level security/);
  // Staff can read allergies.
  await as('u-sci');
  assert.equal((await one(`select allergies from student_details where student_id = '${ella}'`)).allergies, 'Peanuts');

  // Parents ask; the office approves or declines, and they're told.
  await as('u-p06');
  await rejects(`select request_child_edit('${ella}', 'Ella', 'Kim', 3)`, /Only this child's parents/);
  const add = await one(`select * from request_child('Max', 'Ortiz', -1, null, 'Starting in January', 'mother')`);
  await as('u-p05');
  const edit = await one(`select * from request_child_edit('${ella}', 'Ella', 'Kim-Lee', 2)`);
  await as('u-s01');
  await rejects(`select request_child('X', 'Y', 1)`, /approved parents/);
  await as('u-admin', true);
  const queue = (await one(`select admin_family_requests() as q`)).q;
  assert.deepEqual(queue.map((r: any) => r.kind).sort(), ['add_child', 'edit_child']);
  const max = (await one(`select admin_decide_family_request('${add.id}', true) as id`)).id;
  await one(`select admin_decide_family_request('${edit.id}', false, null, 'Please call the office.')`);
  await rejects(`select admin_decide_family_request('${add.id}', true)`, /already handled/);
  await as('u-p06');
  const theirs = (await one(`select my_children() as k`)).k;
  assert.ok(theirs.some((k: any) => k.id === max && k.gradeLabel === 'K4'));
  assert.ok((await rows(`select body from my_notifications() where data ? 'children'`)).length >= 1);
  await as('u-p05');
  assert.match((await rows(`select body from my_notifications() where data ? 'children'`)).map((n) => n.body).join(), /call the office/);
  assert.equal((await one(`select last_name from profiles where id = '${ella}'`)).last_name, 'Kim', 'declined edits change nothing');

  // Children without a login can be removed; accounts can't be removed this way.
  await as('u-admin', true);
  await rejects(`select admin_delete_student(${id('u-s01')})`, /without their own login/);
  await one(`select admin_delete_student('${max}')`);
  assert.equal((await rows(`select 1 from profiles where id = '${max}'`)).length, 0);
});

test('sports: managers add sports, coaches run seasons and sign-ups, and everyone involved hears about the schedule', async () => {
  const told = async (who: string, sport: string) => {
    await as(who);
    return (await rows(`select title, body from my_notifications() where data->>'sportId' = '${sport}' order by created_at`))
      .map((n) => `${n.title} | ${n.body}`).join('\n');
  };
  const at = (days: number) => `date_trunc('day', now()) + interval '${days} days 16 hours'`;  // the same in every statement
  await asSuper();
  await db.exec(`update profiles set grade = 10 where id = ${id('u-s02')}`);  // Liam, whatever earlier tests set

  // Sports managers (authenticator-verified) add sports and coaches; teachers can't.
  await as('u-vbcoach');
  await rejects(`select * from sport_save(null, 'Volleyball', '🏐', '')`, /permission/);
  await as('u-admin');
  await rejects(`select * from sport_save(null, 'Volleyball', '🏐', '')`, /MFA_REQUIRED/);
  await as('u-admin', true);
  const vb = await one(`select * from sport_save(null, 'Volleyball', '🏐', 'Grades 6–12')`);
  await rejects(`select * from sport_save(null, 'Volleyball', '🏐', '')`, /already an activity called Volleyball/);
  await one(`select sport_set_coach('${vb.id}', ${id('u-vbcoach')}, true)`);
  await rejects(`select sport_set_coach('${vb.id}', ${id('u-p01')}, true)`, /faculty and staff/);

  // Rosa follows; then the coach (no authenticator code needed) opens a season and followers are told, once.
  await as('u-p01');
  await one(`select sport_follow('${vb.id}', true)`);
  await as('u-vbcoach');
  const season = await one(`select * from season_save(null, '${vb.id}', 'Fall 2026', app.school_today() - 10, app.school_today() + 40,
    app.school_today() - 1, app.school_today() + 5, 6, 12, 'Practice Mon–Thu 3:30', 'https://www.khroyals.com/s/2026-Volleyball-Season.pdf')`);
  assert.match(await told('u-p01', vb.id), /🏐 Volleyball: sign-ups are open \| Fall 2026 · sign up by /);
  await asSuper();
  assert.equal((await one(`select app.announce_sport_signups() as n`)).n, 0, 'announced only once');
  await as('u-vbcoach');
  const varsity = await one(`select * from season_save(null, '${vb.id}', 'Varsity', app.school_today(), app.school_today() + 40,
    app.school_today(), app.school_today() + 5, 11, 12)`);
  const closed = await one(`select * from season_save(null, '${vb.id}', 'Summer camp', app.school_today() - 90, app.school_today() - 60,
    app.school_today() - 120, app.school_today() - 100)`);
  await rejects(`select * from season_save(null, '${vb.id}', 'Bad', app.school_today(), app.school_today() - 1)`, /end on or after it starts/);

  // Parents sign up their own children, within the grades and the window; the coach is told.
  await as('u-p02');
  await rejects(`select * from sport_register('${season.id}', ${id('u-s01')})`, /own children/);
  await rejects(`select * from sport_register('${varsity.id}', ${id('u-s02')})`, /Varsity is for 11th–12th grade/);
  await rejects(`select * from sport_register('${closed.id}', ${id('u-s02')})`, /aren't open/);
  const liam = await one(`select * from sport_register('${season.id}', ${id('u-s02')}, 'Played club ball')`);
  assert.equal(liam.status, 'pending');
  await rejects(`select * from sport_register('${season.id}', ${id('u-s02')})`, /already signed up/);
  assert.match(await told('u-vbcoach', vb.id), /🏐 Volleyball: new sign-up \| Liam Chen for Fall 2026 \(from Wei C\.\)/);

  // Other families can't see it; another teacher can't decide; the coach approves and Wei is told.
  await as('u-p01');
  assert.equal((await rows(`select 1 from sport_registrations where id = '${liam.id}'`)).length, 0);
  await as('u-sci');
  await rejects(`select * from sport_decide('${liam.id}', true)`, /permission/);
  await as('u-vbcoach');
  assert.equal((await one(`select * from sport_decide('${liam.id}', true, 'Welcome!')`)).status, 'registered');
  assert.match(await told('u-p02', vb.id), /🏐 Volleyball: Liam is registered \| Fall 2026 · Welcome!/);

  // Involved: Wei and Liam through the registration, Rosa by following; Priya isn't.
  await as('u-p02');
  assert.deepEqual(await rows(`select following, registered from my_sports()`), [{ following: false, registered: true }]);
  await as('u-s02');
  assert.deepEqual(await rows(`select following, registered from my_sports()`), [{ following: false, registered: true }]);
  await as('u-p01');
  assert.deepEqual(await rows(`select following, registered from my_sports()`), [{ following: true, registered: false }]);
  await as('u-p07');
  assert.equal((await rows(`select * from my_sports()`)).length, 0);

  // A game added, moved and cancelled: everyone involved hears; the coach who changed it doesn't.
  await as('u-vbcoach');
  const game = await one(`select * from sport_event_save(null, '${season.id}', 'game', 'vs. Westminster', ${at(2)}, null, 'KH Gym', true)`);
  await one(`select * from sport_event_save('${game.id}', null, 'game', 'vs. Westminster', ${at(2)}, null, 'KH Gym', true, 'Wear white')`);
  await one(`select * from sport_event_save('${game.id}', null, 'game', 'vs. Westminster', ${at(3)}, null, 'KH Gym', true, 'Wear white')`);
  await one(`select * from sport_event_cancel('${game.id}')`);
  for (const who of ['u-p01', 'u-p02', 'u-s02']) {
    const heard = await told(who, vb.id);
    assert.match(heard, /🏐 Volleyball: new game \| vs\. Westminster · .+ · KH Gym/, who);
    assert.match(heard, /🏐 Volleyball: game changed/, who);
    assert.match(heard, /🏐 Volleyball: cancelled/, who);
    assert.equal((heard.match(/game changed/g) ?? []).length, 1, 'a notes-only edit is quiet');
  }
  assert.doesNotMatch(await told('u-vbcoach', vb.id), /new game/);
  assert.equal(await told('u-p07', vb.id), '');

  // Their schedule lists it; Priya's is empty.
  await as('u-p02');
  assert.deepEqual(await rows(`select title, cancelled from my_sport_schedule()`), [{ title: 'vs. Westminster', cancelled: true }]);
  await as('u-p07');
  assert.equal((await rows(`select * from my_sport_schedule()`)).length, 0);

  // Withdrawing a registered child tells the coach; unfollowing ends Rosa's involvement.
  await as('u-p02');
  await one(`select sport_withdraw('${liam.id}')`);
  assert.match(await told('u-vbcoach', vb.id), /sign-up withdrawn \| Liam Chen · Fall 2026/);
  await as('u-p01');
  await one(`select sport_follow('${vb.id}', false)`);
  assert.equal((await rows(`select * from my_sports()`)).length, 0);

  // Everyone, signed out too, sees sports and schedules; sign-ups and follows stay private; writes only via functions.
  await rejects(`insert into sport_follows (sport_id, user_id) values ('${vb.id}', ${id('u-p01')})`, /permission denied/);
  await asSuper();
  assert.ok('sports.manage' === (await one(`select key from permission_catalog() where key = 'sports.manage'`)).key);
  assert.ok((await one(`select 'sports.manage' = any (app.tier_permissions('administrator')) as ok`)).ok);
  assert.ok(!(await one(`select 'sports.manage' = any (app.tier_permissions('office')) as ok`)).ok);
  await db.exec(`set role anon`);
  assert.equal((await rows(`select 1 from sports`)).length, 1);
  assert.equal((await rows(`select 1 from sport_events`)).length, 1);
  await rejects(`select * from sport_registrations`, /permission denied/);
  await rejects(`select * from sport_follows`, /permission denied/);
});

test('activities: sports, theater, music, art and clubs, each with its own kinds of schedule items', async () => {
  await as('u-admin', true);
  const musical = await one(`select * from sport_save(null, 'Spring Musical', '🎭', 'Auditions in January', 'theater')`);
  assert.equal(musical.category, 'theater');
  assert.equal((await one(`select * from sport_save(null, 'Robotics', '🤖', '')`)).category, 'sports', 'sports unless chosen');
  await rejects(`select * from sport_save(null, 'Chess', '♟️', '', 'games')`, /Pick Sports, Theater, Music, Art or Clubs/);
  const moved = await one(`select * from sport_save((select id from sports where name = 'Robotics'), 'Robotics', '🤖', 'Team 4021', 'clubs')`);
  assert.equal(moved.category, 'clubs');

  const season = await one(`select * from season_save(null, '${musical.id}', '2027 season', app.school_today(), app.school_today() + 90)`);
  for (const kind of ['audition', 'rehearsal', 'performance']) {
    const e = await one(`select * from sport_event_save(null, '${season.id}', '${kind}', 'Beauty and the Beast', now() + interval '5 days')`);
    assert.equal(e.kind, kind);
  }
  await rejects(`select * from sport_event_save(null, '${season.id}', 'recital', 'Nope', now())`, /isn't a kind of schedule item/);
  await rejects(`select * from sport_event_save(null, '${season.id}', 'rehearsal', 'Late', now(), now() - interval '1 hour')`, /end time must be after/);
  await rejects(`select * from season_save(null, '${musical.id}', repeat('x', 81), app.school_today(), app.school_today())`, /up to 80 characters/);
  await rejects(`select * from season_save(null, '${musical.id}', 'Odd', app.school_today(), app.school_today(), app.school_today(), null)`, /both an opening and a closing date/);

  await asSuper();
  assert.equal((await one(`select label from permission_catalog() where key = 'sports.manage'`)).label, 'Manage activities');
  await db.exec(`set role anon`);
  assert.ok((await rows(`select category from sports where category = 'theater'`)).length >= 1, 'anyone sees categories');
});

test('family accounts: pick up linked children, volunteer and follow activities; no groups, child details, Marketplace or questions', async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const [gran, ava] = [await uid('u-gran'), await uid('u-s01')];
  await asSuper();
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ('${gran}', 'gran@demo.khroyals.test', $1)`,
    [{ first_name: 'June', last_name: 'Reyes' }]);
  await db.exec(`update app.settings set value = app.school_today()::text where key = 'carline_open_on'`);

  // The office approves her as Family and links her to Ava. It's a pickup link, not a parent link.
  await as('u-admin', true);
  await one(`select admin_update_profile('${gran}', 'family')`);
  await one(`select admin_link_guardian('${gran}', '${ava}')`);
  assert.equal((await rows(`select id from admin_list_people(null, 'family')`)).map((p) => p.id).join(), gran);
  const listed = (await one(`select parents from admin_list_students('June')`)).parents;
  assert.ok(listed.some((a: any) => a.id === gran && a.family === true), 'the Students tab shows her as family');
  await rejects(`select admin_set_access('${gran}', null, array['push.send'])`, /Family accounts/);
  await rejects(`select admin_set_volunteer_lead('${gran}', true)`, /parents or staff/);
  await asSuper();
  assert.equal(await one(`select 1 from guardians where guardian_id = '${gran}'`), undefined);

  // Car line: only Ava, from the pickup spot, with her pickup number but none of her private details.
  await as('u-gran');
  const kids = (await one(`select my_children() as k`)).k;
  assert.deepEqual(kids.map((k: any) => k.id), [ava]);
  assert.ok(kids[0].pickupNumber, 'her pickup number');
  assert.equal(kids[0].allergies, undefined, 'no allergies or medical notes');
  assert.equal((await rows(`select * from pickup_numbers`)).length, 1);
  await rejects(`select * from carline_announce(array[${id('u-s02')}], ${AT})`, /own children/);
  const [pickup] = await rows(`select * from carline_announce(null, ${AT})`);
  assert.equal(pickup.student_id, ava);
  assert.ok((await rows(`select * from carline_today()`)).every((r) => r.student_id === ava), 'she sees only Ava in the line');
  await one(`select carline_cancel('${pickup.id}')`);
  assert.ok(((await one(`select create_car_pass() as t`)).t as string).length >= 64, 'the car screen works for her too');

  // No Royals Connect, student details, Marketplace, family requests or Ask the School.
  assert.equal((await rows(`select id from groups`)).length, 0);
  assert.equal((await can('u-gran', 'g-announce', 'viewContent')).allowed, false);
  await as('u-gran');
  await rejects(`select join_group(${id('g-announce')})`, /Family accounts/);
  assert.equal((await rows(`select * from student_details`)).length, 0);
  assert.equal((await rows(`select * from child_assignments()`)).length, 0);
  assert.equal((await rows(`select * from market_listings`)).length, 0);
  await rejects(`select * from request_child('New', 'Kid', 3)`, /Only approved parents and staff/);
  await rejects(`select * from ask_school('Other', 'Bus times', 'When does the bus leave?')`, /Family accounts/);
  await asSuper();
  await rejects(`insert into memberships (group_id, user_id, role, source) values (${id('g-announce')}, '${gran}', 'member', 'self')`, /Family accounts/);
  assert.equal(await one(`select 1 from app.rule_targets(${id('g-announce')}) where user_id = '${gran}'`), undefined);

  // Activities: she can follow, but only parents sign children up.
  const vb = await one(`select id from sports where name = 'Volleyball'`);
  const season = await one(`select id from sport_seasons where sport_id = '${vb.id}' limit 1`);
  await as('u-gran');
  await one(`select sport_follow('${vb.id}', true)`);
  assert.equal((await rows(`select * from my_sports()`)).some((s: any) => s.sport_id === vb.id || s.sportId === vb.id), true);
  await rejects(`select * from sport_register('${season.id}', '${ava}')`, /own children/);

  // Volunteer: she says yes and joins that opportunity's chat.
  await as('u-p05');
  const opp = await one(`select * from volunteer_post('Field day helpers', 'Run a station.', app.school_today() + 7, null, '09:00', '11:00', 'Field', 5)`);
  await as('u-gran');
  await one(`select volunteer_say_yes('${opp.id}')`);
  await one(`select * from volunteer_send('${opp.id}', 'Happy to run the ring toss.')`);
  assert.equal((await rows(`select body from volunteer_messages where opportunity_id = '${opp.id}'`)).length, 1);

  // Changing her role takes the pickup links away; approving her as a parent doesn't make her Ava's parent.
  await as('u-admin', true);
  await one(`select admin_update_profile('${gran}', 'parent')`);
  await asSuper();
  assert.equal(await one(`select 1 from family_pickups where family_id = '${gran}'`), undefined);
  await as('u-gran');
  assert.deepEqual((await one(`select my_children() as k`)).k, []);
});

test('car line vehicles: your own, the last one used is the default, and staff see it on the board', async () => {
  const rosa = id('u-p01');
  await as('u-s01');
  await rejects(`select * from vehicle_save(null, 'Honda', 'suv', 'silver')`, /adults who pick children up/);
  await as('u-p01');
  await rejects(`select * from vehicle_save(null, '  ', 'suv', 'silver')`, /make/);
  await rejects(`select * from vehicle_save(null, 'Honda', 'spaceship', 'silver')`, /vehicle type/);
  await rejects(`select * from vehicle_save(null, 'Honda', 'suv', 'plaid')`, /vehicle color/);
  const suv = await one(`select * from vehicle_save(null, ' Honda ', 'suv', 'silver')`);
  const truck = await one(`select * from vehicle_save(null, 'Ford', 'truck', 'red')`);
  assert.equal(suv.make, 'Honda');
  assert.equal((await rows(`select * from vehicles`)).length, 2);

  // Only you see and change your vehicles, or arrive in them.
  await as('u-p02');
  assert.equal((await rows(`select * from vehicles`)).length, 0);
  await rejects(`select vehicle_delete('${suv.id}')`, /isn't one of yours/);
  await rejects(`select * from vehicle_save('${suv.id}', 'Kia', 'van', 'blue')`, /isn't one of yours/);
  await rejects(`select * from carline_announce(null, ${AT}, null, '${suv.id}')`, /isn't one of yours/);

  // Rosa arrives in the truck: staff see it next to Ava's number, and it becomes her default.
  await asSuper();
  await db.exec(`update app.settings set value = app.school_today()::text where key = 'carline_open_on';
                 update carline_pickups set status = 'cancelled' where day = app.school_today() and status = 'waiting';`);
  await as('u-p01');
  const [first] = await rows(`select * from carline_announce(null, ${AT}, null, '${truck.id}')`);
  assert.equal(first.vehicle.label, 'Red Ford Truck');
  await as('u-sci');
  const onBoard = (await one(`select carline_board() as b`)).b.find((b: any) => b.id === first.id);
  assert.deepEqual([onBoard.vehicle, onBoard.vehicleColor, onBoard.vehicleKind], ['Red Ford Truck', 'red', 'truck']);
  await as('u-p01');
  const [again] = await rows(`select * from carline_announce(null, ${AT})`);
  assert.deepEqual([again.id, again.vehicle.label], [first.id, 'Red Ford Truck'], 'no choice: the last one used');
  const [switched] = await rows(`select * from carline_announce(null, ${AT}, null, '${suv.id}')`);
  assert.deepEqual([switched.id, switched.vehicle.label], [first.id, 'Silver Honda SUV'], 'same place in line, new vehicle');

  // Choosing today's vehicle (the button under Check In) while in line: staff see it, same place in line.
  // Someone else's vehicle is refused and changes nothing. (PGlite's clock ticks in milliseconds, so wait
  // one to keep "last used" in order.)
  await new Promise((r) => setTimeout(r, 5));
  await as('u-p02');
  await rejects(`select vehicle_use('${truck.id}')`, /isn't one of yours/);
  await as('u-p01');
  await one(`select vehicle_use('${truck.id}')`);
  await as('u-sci');
  const moved = (await one(`select carline_board() as b`)).b.find((b: any) => b.id === first.id);
  assert.deepEqual([moved.status, moved.vehicle], ['waiting', 'Red Ford Truck']);

  // It's also the default; the car screen then arrives in it.
  await as('u-p01');
  await one(`select carline_cancel('${first.id}')`);
  const pass = (await one(`select create_car_pass() as t`)).t as string;
  await asSuper();
  assert.equal((await one(`select (app.pickup_vehicle(null, ${rosa})).make as m`)).m, 'Ford');
  await db.exec(`set role anon`);
  await one(`select car_carline_check_in('${pass}', ${AT}) as s`);
  await asSuper();
  const waiting = `select vehicle->>'label' as l from carline_pickups where guardian_id = ${rosa} and day = app.school_today() and status = 'waiting'`;
  assert.equal((await one(waiting)).l, 'Red Ford Truck');

  // Deleting a vehicle doesn't change what the line recorded.
  await as('u-p01');
  await one(`select vehicle_delete('${truck.id}')`);
  assert.deepEqual((await rows(`select make from vehicles`)).map((v) => v.make), ['Honda']);
  await asSuper();
  assert.equal((await one(waiting)).l, 'Red Ford Truck');
});

test('critical alerts: admins send them to every teacher and staff member, who answer safe or need help', async () => {
  const sci = (await one(`select ${id('u-sci')} as u`)).u as string;
  const send = `select * from critical_alert_send('threat', 'Lockdown: active threat', 'Lock your door and keep students out of sight.')`;
  // Only admins with "Send critical alerts", in an authenticator-verified session.
  await as('u-sci');
  await rejects(send, /permission/);
  await as('u-admin');
  await rejects(send, /MFA_REQUIRED/);
  await as('u-admin', true);
  await rejects(`select * from critical_alert_send('drill', 'Lockdown')`, /what kind/);
  await rejects(`select * from critical_alert_send('threat', '   ')`, /title/);
  const alert = await one(send);

  // It goes to teachers and staff and always pushes, even in quiet hours with school news off.
  await asSuper();
  const n = await one(`select * from notifications where data->>'alertId' = '${alert.id}'`);
  assert.deepEqual(n.roles, ['admin', 'teacher', 'staff']);
  assert.equal(n.data.level, 'time-sensitive', 'until Apple grants Critical Alerts');
  const forWho = async (who: string) => (await one(`select app.notification_for(n, ${id(who)}) as y from notifications n where id = '${n.id}'`)).y;
  assert.equal(await forWho('u-sci'), true);
  assert.equal(await forWho('u-p01'), false);
  assert.equal(await forWho('u-s01'), false);
  await db.exec(`insert into user_settings (user_id, push_school, quiet_start, quiet_end) values ('${sci}', false, '00:00', '23:59')
                 on conflict (user_id) do update set push_school = false, quiet_start = '00:00', quiet_end = '23:59'`);
  assert.equal((await one(`select app.wants_push(n, '${sci}') as y from notifications n where id = '${n.id}'`)).y, true);

  // Parents and students can't see or answer it.
  for (const who of ['u-p01', 'u-s01']) {
    await as(who);
    assert.equal((await rows(`select * from critical_alerts`)).length, 0, who);
    await rejects(`select * from critical_alert_respond('${alert.id}', 'safe')`, /teachers and staff/);
  }

  // A teacher is safe; another needs help, and the senders are told right away.
  await as('u-sci');
  assert.equal((await rows(`select * from critical_alerts where id = '${alert.id}'`)).length, 1);
  assert.ok((await rows(`select data from my_notifications()`)).some((x) => x.data?.alertId === alert.id));
  await one(`select * from critical_alert_respond('${alert.id}', 'safe')`);
  await as('u-eng');
  await rejects(`select * from critical_alert_respond('${alert.id}', 'maybe')`, /safe or I need help/);
  await one(`select * from critical_alert_respond('${alert.id}', 'help', 'Room 12, a student is hurt')`);
  assert.equal((await rows(`select * from critical_alert_responses`)).length, 1, 'staff see only their own answer');
  await as('u-sci');
  await rejects(`select critical_alert_status('${alert.id}')`, /permission/);
  await as('u-admin', true);
  const status = (await one(`select critical_alert_status('${alert.id}') as s`)).s as any[];
  assert.deepEqual([status[0].status, status[0].note], ['help', 'Room 12, a student is hurt'], 'help first');
  assert.equal(status.find((p) => p.id === sci).status, 'safe');
  assert.ok(status.some((p) => p.status === 'none'), 'and who hasn\'t answered');
  assert.ok(status.every((p) => ['admin', 'teacher', 'staff'].includes(p.role)));
  assert.ok((await rows(`select title from my_notifications()`)).some((x) => /needs help/.test(x.title)));

  // All clear: everyone hears it, and answers close.
  await one(`select * from critical_alert_end('${alert.id}', 'Police have cleared the building.')`);
  await rejects(`select * from critical_alert_end('${alert.id}')`, /already ended/);
  await as('u-sci');
  await rejects(`select * from critical_alert_respond('${alert.id}', 'safe')`, /has ended/);
  assert.equal((await one(`select body from my_notifications() where title like '✅ All clear%' limit 1`)).body, 'Police have cleared the building.');

  // The Office role sends them too; once Apple approves, pushes ring as Critical Alerts.
  await asSuper();
  assert.ok((await one(`select permissions from admin_roles where id = 'office'`)).permissions.includes('alerts.send'));
  await db.exec(`update app.settings set value = 'on' where key = 'critical_alerts'`);
  assert.equal((await one(`select app.alert_level() as l`)).l, 'critical');
  await db.exec(`update app.settings set value = 'off' where key = 'critical_alerts'`);
});

test('critical alerts: answering on a second device changes the one answer, never adds another', async () => {
  await as('u-admin', true);
  const alert = await one(`select * from critical_alert_send('weather', 'Tornado warning', 'Go to your shelter area.')`);
  const mine = async () => rows(`select status, note from critical_alert_responses where alert_id = '${alert.id}'`);
  // Their phone says safe; then their laptop, which hadn't caught up yet, says they need help: one answer, the latest.
  await as('u-sci');
  await one(`select * from critical_alert_respond('${alert.id}', 'safe')`);
  await one(`select * from critical_alert_respond('${alert.id}', 'help', 'Stuck in the gym')`);
  assert.deepEqual(await mine(), [{ status: 'help', note: 'Stuck in the gym' }]);
  await one(`select * from critical_alert_respond('${alert.id}', 'safe')`);
  assert.deepEqual(await mine(), [{ status: 'safe', note: null }], 'safe again clears the note');
  await as('u-admin', true);
  const roll = (await one(`select critical_alert_status('${alert.id}') as s`)).s as any[];
  assert.equal(roll.filter((p) => p.id === (roll.find((x) => x.status === 'safe')?.id)).length, 1, 'once on the roll call');
  await one(`select * from critical_alert_end('${alert.id}')`);
});

test('critical alerts: senders see how many staff phones are set up to get one with the app closed', async () => {
  await as('u-sci');
  await rejects(`select alert_reach()`, /permission/);
  await as('u-admin');
  await rejects(`select alert_reach()`, /MFA_REQUIRED/);
  await asSuper();
  const people = Number((await one(`select count(*) as n from app.alert_staff()`)).n);
  const reach = async () => { await as('u-admin', true); const r = (await one(`select alert_reach() as r`)).r; await asSuper(); return r; };
  const before = await reach();
  assert.equal(before.people, people - 1, 'everyone else an alert goes to');
  // A teacher with two phones counts once; a parent's phone doesn't count (alerts aren't theirs).
  await db.exec(`delete from push_tokens where user_id = ${id('u-sci')}`);
  const without = await reach();
  await db.exec(`insert into push_tokens (token, user_id, platform) values ('ExponentPushToken[reach-1]', ${id('u-sci')}, 'ios'),
    ('ExponentPushToken[reach-2]', ${id('u-sci')}, 'android'), ('ExponentPushToken[reach-p]', ${id('u-p01')}, 'ios')`);
  assert.deepEqual(await reach(), { people: people - 1, phones: without.phones + 1, broken: [] });
  // The sender's own phone never gets the push, so it never counts.
  await db.exec(`insert into push_tokens (token, user_id, platform) values ('ExponentPushToken[reach-me]', ${id('u-admin')}, 'ios')`);
  assert.deepEqual(await reach(), { people: people - 1, phones: without.phones + 1, broken: [] });
  // Notifications turned off on a phone: it stops counting, by its sign-in. Another sign-in's phone stays.
  await db.exec(`update push_tokens set session_id = case token when 'ExponentPushToken[reach-1]' then 'here' else 'there' end where user_id = ${id('u-sci')}`);
  const left = async () => (await db.query(`select token from push_tokens where token like 'ExponentPushToken[reach-%' order by 1`)).rows.map((r: any) => r.token.slice(18, -1));
  const drop = async (session: string | null) => {
    await as('u-sci');
    await db.exec(`select set_config('request.jwt.claims', (current_setting('request.jwt.claims')::jsonb || jsonb_build_object('session_id', ${session ? `'${session}'` : 'null'}))::text, false)`);
    await db.exec(`select push_tokens_drop()`);
    await asSuper();
  };
  await drop(null);
  assert.deepEqual(await left(), ['reach-1', 'reach-2', 'reach-me', 'reach-p']);
  await drop('here');
  assert.deepEqual(await left(), ['reach-2', 'reach-me', 'reach-p']);
  assert.equal((await reach()).phones, without.phones + 1);
  await drop('there');
  assert.deepEqual(await left(), ['reach-me', 'reach-p']);
  assert.equal((await reach()).phones, without.phones);
  assert.ok(without.phones <= people);
  await db.exec(`delete from push_tokens where token like 'ExponentPushToken[reach-%'`);
});

test('critical alerts: how far the push got is on the roll call, apart from the answers', async () => {
  await asSuper();
  await db.exec('begin');
  try {
    await db.exec(`update notifications set status = 'sent' where status in ('queued', 'sending'); delete from push_tokens; delete from app.push_receipts`);
    const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
    const [sci, eng, vb, me] = await Promise.all(['u-sci', 'u-eng', 'u-vbcoach', 'u-admin'].map(uid));
    const phone = (token: string, u: string, platform = 'ios') => db.exec(`insert into push_tokens (token, user_id, platform, updated_at) values ('${token}', '${u}', '${platform}', now() - interval '1 day')`);
    await phone('sci', sci); await phone('eng', eng, 'android'); await phone('eng-old', eng); await phone('me', me);
    await db.exec(`insert into notifications (audience, title, body) values ('everyone', 'Earlier news', 'x')`);
    await as('u-admin', true);
    const alert = await one(`select * from critical_alert_send('weather', 'Tornado warning', 'Shelter now.')`);
    const roll = async () => {
      await as('u-admin', true);
      const r = (await one(`select critical_alert_status('${alert.id}') as s`)).s as any[];
      await asSuper();
      return Object.fromEntries([['sci', sci], ['eng', eng], ['vb', vb], ['me', me]].map(([k, u]) => [k, r.find((p) => p.id === u)?.phone]));
    };
    assert.deepEqual(await roll(), { sci: 'waiting', eng: 'waiting', vb: 'none', me: null }, 'queued: no phone is no phone, and the sender has none coming');

    // It goes before news that was queued first. Expo takes two and refuses the old phone outright.
    let n = await one('select * from push_claim()');
    assert.equal(n.data.alertId, alert.id, 'the alert goes first');
    assert.deepEqual([...n.push_remaining].sort(), ['eng', 'eng-old', 'sci']);
    const progress = (results: { token: string; ticket?: string; error?: string }[], sent: number, error = 'null') => one(`select push_progress('${n.id}', '${n.push_claim_id}',
      array[${results.map((r) => `'${r.token}'`)}], ${sent}, ${error}, '${JSON.stringify(results)}') as ok`);
    assert.equal((await progress([{ token: 'sci', ticket: 't-sci' }, { token: 'eng', ticket: 't-eng' }, { token: 'eng-old', error: 'DeviceNotRegistered' }], 2)).ok, true);
    await db.exec(`select push_release('${n.id}', '${n.push_claim_id}')`);
    assert.deepEqual(await roll(), { sci: 'waiting', eng: 'waiting', vb: 'none', me: null }, 'taken by Expo is not yet sent');

    // Receipts are asked for soon, and one with no answer is asked for again; each is claimed once at a time.
    const due = async () => (await rows<{ t: string }>('select push_receipts_claim() as t')).map((r) => r.t).sort();
    assert.deepEqual(await due(), [], 'not in the first seconds');
    const later = () => db.exec(`update app.push_receipts set check_at = now() where status = 'waiting'`);
    await later();
    assert.deepEqual(await due(), ['t-eng', 't-sci']);
    assert.deepEqual(await due(), []);
    assert.ok((await one(`select max(check_at) < now() + interval '1 minute' as soon from app.push_receipts where status = 'waiting'`)).soon);
    const save = (results: object[]) => one(`select push_receipts_save('${JSON.stringify(results)}') as n`);
    assert.equal((await save([{ ticket: 't-sci', error: null }, { ticket: 't-eng', error: 'MessageRateExceeded' }, { ticket: 'made-up', error: null }])).n, 2);
    assert.deepEqual(await roll(), { sci: 'passed', eng: 'waiting', vb: 'none', me: null }, 'a passing failure is tried again');
    assert.equal((await save([{ ticket: 't-sci', error: 'DeviceNotRegistered' }])).n, 0, 'settled once');
    assert.equal((await one(`select count(*)::int as c from push_tokens where token = 'sci'`)).c, 1);
    assert.equal((await one(`select count(*)::int as c from app.push_receipts where status <> 'waiting' and token is not null`)).c, 0, 'the phone is forgotten once its answer is in');

    // Tried again: only that phone. This time Apple says the app is gone from it.
    await db.exec(`update notifications set push_retry_after = now() where id = '${n.id}'`);
    n = await one('select * from push_claim()');
    assert.deepEqual([n.data.alertId, n.push_remaining, n.sent_count], [alert.id, ['eng'], 1]);
    await progress([{ token: 'eng', ticket: 't-eng-2' }], 1);
    await db.exec(`select push_release('${n.id}', '${n.push_claim_id}')`);
    await db.exec(`update app.push_receipts set sent_at = now() - interval '5 seconds' where ticket_id = 't-eng-2'`);
    await save([{ ticket: 't-eng-2', error: 'DeviceNotRegistered' }]);
    assert.equal((await one(`select count(*)::int as c from push_tokens where token = 'eng'`)).c, 0, 'the phone stops counting');
    assert.deepEqual(await roll(), { sci: 'passed', eng: 'failed', vb: 'none', me: null });
    assert.equal((await one(`select sent_count from notifications where id = '${n.id}'`)).sent_count, 1);

    // Registered again since that push went out: an old answer never takes the phone away.
    await phone('back', vb);
    await db.exec(`insert into app.push_receipts (ticket_id, notification_id, user_id, platform, token, alert, sent_at, check_at) values
      ('t-back', '${n.id}', '${vb}', 'ios', 'back', true, now() - interval '2 days', now()), ('t-lost', '${n.id}', '${vb}', 'ios', 'back', true, now() - interval '24 hours', now())`);
    await db.exec(`update push_tokens set updated_at = now() where token = 'back'`);
    await save([{ ticket: 't-back', error: 'DeviceNotRegistered' }]);
    assert.equal((await one(`select count(*)::int as c from push_tokens where token = 'back'`)).c, 1);
    // No word within a day: nobody will ever say.
    await due();
    assert.deepEqual(await one(`select status, token from app.push_receipts where ticket_id = 't-lost'`), { status: 'unknown', token: null });
    assert.equal((await roll()).vb, 'unknown');

    // Over: a push that failed isn't sent again after the all clear.
    await as('u-admin', true);
    await one(`select * from critical_alert_end('${alert.id}')`);
    await asSuper();
    await db.exec(`insert into app.push_receipts (ticket_id, notification_id, user_id, platform, token, alert, check_at) values ('t-over', '${n.id}', '${sci}', 'ios', 'sci', true, now())`);
    await save([{ ticket: 't-over', error: 'MessageRateExceeded' }]);
    assert.equal((await one(`select status from notifications where id = '${n.id}'`)).status, 'sent');

    for (const q of ['select push_receipts_claim()', `select push_receipts_save('[]')`, 'select * from app.push_receipts', `select * from app.alert_phones('${alert.id}')`]) {
      await db.exec('savepoint s'); await as('u-admin', true); await rejects(q, /permission denied/); await db.exec('rollback to savepoint s');
    }
  } finally {
    await db.exec('rollback');
    await asSuper();
  }
});

test("pushes: a refused push key is told to the people who can fix it once a day, and those phones stop counting", async () => {
  await asSuper();
  await db.exec('begin');
  try {
    await db.exec(`update notifications set status = 'sent' where status in ('queued', 'sending'); delete from push_tokens; delete from app.push_receipts;
      insert into push_tokens (token, user_id, platform) values ('i-1', ${id('u-sci')}, 'ios'), ('i-2', ${id('u-eng')}, 'ios'), ('a-1', ${id('u-vbcoach')}, 'android')`);
    const reach = async () => { await as('u-admin', true); const r = (await one(`select alert_reach() as r`)).r; await asSuper(); return [r.phones, r.broken]; };
    const told = async () => (await rows(`select title from notifications where data ? 'systemTrouble' order by title`)).map((r) => r.title);
    const news = (await one(`insert into notifications (audience, title, body) values ('everyone', 'News', 'x') returning id`)).id;
    const push = (ticket: string, platform: string, ago: string) => db.exec(`insert into app.push_receipts (ticket_id, notification_id, platform, sent_at, check_at)
      values ('${ticket}', '${news}', '${platform}', now() - interval '${ago}', now())`);
    const save = (ticket: string, error: string | null) => one(`select push_receipts_save('${JSON.stringify([{ ticket, error }])}')`);
    assert.deepEqual(await reach(), [3, []]);

    // One phone with another school's build, while others get theirs: nothing's broken.
    await push('ok', 'android', '20 minutes'); await push('odd', 'android', '20 minutes');
    await save('ok', null); await save('odd', 'MismatchSenderId');
    assert.deepEqual(await reach(), [3, []]);
    assert.deepEqual(await told(), []);

    // Apple refuses them all: iPhones stop counting, and IT, administrators and directors hear once.
    await push('was-ok', 'ios', '3 days'); await save('was-ok', null);
    for (const t of ['x', 'y']) { await push(t, 'ios', '20 minutes'); await save(t, 'InvalidCredentials'); }
    assert.deepEqual(await reach(), [1, ['ios']]);
    const holders = Number((await one(`select count(*) n from app.permission_holders('feedback.triage')`)).n);
    assert.ok(holders > 0);
    assert.deepEqual(await told(), Array(holders).fill("⚠️ Notifications aren't reaching iPhones"));

    // Fixed: the next push that goes through counts them again.
    await push('fixed', 'ios', '0 minutes'); await save('fixed', null);
    assert.deepEqual(await reach(), [3, []]);
  } finally {
    await db.exec('rollback');
    await asSuper();
  }
  // Once a day per kind of trouble; another kind is told apart.
  const told = async () => Number((await one(`select count(*) n from notifications where data ? 'systemTrouble'`)).n);
  await one(`select app.tell_system_trouble('push-ios', '⚠️ Notifications aren''t reaching iPhones', 'The key needs replacing.')`);
  const once = await told();
  assert.ok(once > 0);
  await one(`select app.tell_system_trouble('push-ios', 'Again', 'x')`);
  assert.equal(await told(), once);
  await one(`select app.tell_system_trouble('push-android', '⚠️ Notifications aren''t reaching Android phones', 'x')`);
  assert.equal(await told(), 2 * once);
});

test("teachers see their students' activities and keep a calendar of their own", async () => {
  // `h` o'clock school time, `days` from today.
  const at = (days: number, h = 16) => `((app.school_today() + ${days})::timestamp + interval '${h} hours') at time zone 'America/Chicago'`;
  const ava = (await one(`select ${id('u-s01')} as u`)).u as string;
  // A soccer team with a coach, and Ava (in Jennifer's English 10 – Period 3) registered.
  await as('u-admin', true);
  const team = await one(`select * from sport_save(null, 'Girls Soccer', '⚽', 'Fall soccer', 'sports')`);
  await one(`select sport_set_coach('${team.id}', ${id('u-vbcoach')}, true)`);
  await as('u-vbcoach');
  const season = await one(`select * from season_save(null, '${team.id}', 'Fall 2026', app.school_today() - 1, app.school_today() + 40,
    app.school_today() - 1, app.school_today() + 5)`);
  await as('u-p01');
  const reg = await one(`select * from sport_register('${season.id}', '${ava}')`);
  await as('u-vbcoach');
  await one(`select * from sport_decide('${reg.id}', true)`);
  const game = await one(`select * from sport_event_save(null, '${season.id}', 'game', 'vs. Westminster', ${at(2)}, ${at(2, 18)}, 'Royals Field')`);
  const later = await one(`select * from sport_event_save(null, '${season.id}', 'game', 'vs. Randolph', ${at(80)})`);

  // Jennifer sees Ava's game (not ones past the days asked for); the coach, a parent and Ava see no class students.
  await as('u-eng');
  const mine = await rows(`select * from student_events() where sport_id = '${team.id}'`);
  assert.deepEqual(mine.map((e) => [e.id, e.students, e.planned]), [[game.id, [{ id: ava, name: 'Ava Reyes' }], false]]);
  assert.equal((await rows(`select 1 from student_events(app.school_today(), app.school_today() + 90) where id = '${later.id}'`)).length, 1);
  for (const who of ['u-vbcoach', 'u-p01', 'u-s01']) {
    await as(who);
    assert.equal((await rows(`select 1 from student_events() where sport_id = '${team.id}'`)).length, 0, who);
  }

  // Only staff keep a calendar.
  await as('u-p01');
  await rejects(`select * from personal_event_save(null, 'Dentist', app.school_today())`, /teachers and staff/);
  await rejects(`select student_event_plan('${game.id}', true)`, /teachers and staff/);
  await rejects(`insert into personal_events (owner_id, title, starts_on) values (${id('u-p01')}, 'x', app.school_today())`, /permission denied/);

  // Jennifer puts the game on her calendar and tells Ava: Ava and her mother hear, once.
  await as('u-eng');
  assert.equal((await one(`select student_event_plan('${game.id}', true, true) as n`)).n, 1);
  assert.equal((await one(`select student_event_plan('${game.id}', true, true) as n`)).n, 0, 'already on it: nobody told twice');
  assert.equal((await one(`select planned from student_events() where id = '${game.id}'`)).planned, true);
  for (const who of ['u-s01', 'u-p01']) {
    await as(who);
    const told = await rows(`select title, body from my_notifications() where data->>'sportId' = '${team.id}' and title like '📣%'`);
    assert.deepEqual(told.map((n) => n.title), ['📣 Jennifer Taylor is coming!'], who);
    assert.match(told[0].body, /⚽ Girls Soccer · vs\. Westminster · /);
  }
  await as('u-p02');
  assert.equal((await rows(`select 1 from my_notifications() where title like '📣%'`)).length, 0);

  // Her own events sit beside it, in order; times are checked.
  await as('u-eng');
  await rejects(`select * from personal_event_save(null, '  ', app.school_today() + 2)`, /title/);
  await rejects(`select * from personal_event_save(null, 'Meeting', app.school_today() + 2, '15:00', '14:00')`, /after the start/);
  await rejects(`select * from personal_event_save(null, 'Meeting', app.school_today() + 2, null, '14:00')`, /after the start/);
  const mtg = await one(`select * from personal_event_save(null, 'Faculty meeting', app.school_today() + 2, '07:30', '08:15', 'Library')`);
  await one(`select * from personal_event_save(null, 'Grades due', app.school_today() + 2)`);
  const cal = await rows(`select * from my_calendar()`);
  assert.deepEqual(cal.map((c) => [c.title, c.start_time, c.end_time, c.location]), [
    ['Grades due', null, null, null],
    ['Faculty meeting', '07:30', '08:15', 'Library'],
    ['⚽ Girls Soccer · vs. Westminster', '16:00', '18:00', 'Royals Field'],
  ]);
  const gameRow = cal.find((c) => c.sport_event_id === game.id);
  await rejects(`select * from personal_event_save('${gameRow.id}', 'Renamed', app.school_today())`, /your own events/);

  // Nobody else sees it.
  await as('u-sci');
  assert.equal((await rows(`select * from my_calendar()`)).length, 0);
  assert.equal((await rows(`select * from personal_events`)).length, 0);
  await rejects(`select personal_event_delete('${mtg.id}')`, /isn't on your calendar/);
  await rejects(`select * from personal_event_save('${mtg.id}', 'Mine now', app.school_today())`, /your own events/);

  // The game follows the schedule: moved and cancelled.
  await as('u-vbcoach');
  await one(`select * from sport_event_save('${game.id}', '${season.id}', 'game', 'vs. Westminster', ${at(3, 17)}, null, 'Gym')`);
  await one(`select * from sport_event_cancel('${game.id}', true)`);
  await as('u-eng');
  const moved = (await rows(`select * from my_calendar()`)).find((c) => c.sport_event_id === game.id);
  assert.deepEqual([moved.start_time, moved.end_time, moved.location, moved.cancelled], ['17:00', null, 'Gym', true]);
  await rejects(`select student_event_plan('${game.id}', true)`, /cancelled/);

  // Taking it off, and removing her own.
  await one(`select student_event_plan('${game.id}', false)`);
  await one(`select personal_event_delete('${mtg.id}')`);
  assert.deepEqual((await rows(`select title from my_calendar()`)).map((c) => c.title), ['Grades due']);
  await asSuper();
  await db.exec(`delete from personal_events; delete from sports where id = '${team.id}'`);
});

test('feedback: anyone approved reports bugs and ideas; triage (the IT role) replies, sets status and plans workshops', async () => {
  const told = async (fid: string) => (await rows(`select title, body from my_notifications() where data->>'feedbackId' = '${fid}'`));
  // Lisa (u-libr) is given the IT role; she needs her authenticator app like any admin.
  await asSuper();
  await db.exec(`update profiles set admin_tier = 'it' where id = ${id('u-libr')}`);
  assert.ok((await rows(`select 1 from permission_catalog() where key = 'feedback.triage'`)).length === 1);
  assert.ok((await one(`select 'feedback.triage' = any (app.tier_permissions('director')) as ok`)).ok);

  // A student sends a bug; checks on what they send.
  await as('u-s01');
  await rejects(`select * from feedback_send('rant', 'other', 'x')`, /bug or an idea/);
  await rejects(`select * from feedback_send('bug', 'other', '  ')`, /short title/);
  await rejects(`select * from feedback_send('bug', 'moon', 'x')`, /feedback_area_check/);
  const bug = await one(`select * from feedback_send('bug', 'carline', 'Map spins', 'It keeps spinning on my phone.', 'ios 27.0 · app 0.1.0')`);
  assert.deepEqual([bug.status, bug.area, bug.device], ['new', 'carline', 'ios 27.0 · app 0.1.0']);
  await rejects(`insert into feedback (author_id, kind, title) values (${id('u-s01')}, 'bug', 'x')`, /permission denied/);
  await as('u-p01');
  const idea = await one(`select * from feedback_send('idea', 'calendar', 'Add to my phone calendar')`);

  // Each sees only their own; triage needs the permission and a verified session.
  assert.deepEqual((await rows(`select title from feedback_list()`)).map((f) => f.title), ['Add to my phone calendar']);
  assert.equal((await rows(`select 1 from feedback`)).length, 1);
  await rejects(`select * from feedback_triage('${bug.id}', 'planned')`, /permission/);
  await as('u-libr');
  assert.equal((await rows(`select 1 from feedback_list()`)).length, 0, 'not without the authenticator');
  await rejects(`select * from feedback_triage('${bug.id}', 'planned')`, /MFA_REQUIRED/);
  await as('u-libr', true);
  assert.match((await told(bug.id)).map((n) => n.title).join(), /🐞 Bug report: Map spins/);
  const list = await rows(`select * from feedback_list()`);
  assert.deepEqual(list.map((f) => [f.title, f.author_role]), [['Add to my phone calendar', 'parent'], ['Map spins', 'student']]);

  // A workshop; the bug goes into it, with a reply, and the student hears.
  await rejects(`select * from feedback_workshop_save(null, ' ')`, /title/);
  const ws = await one(`select * from feedback_workshop_save(null, 'Debugging maps', 'Find out why the map spins.', app.school_today() + 7)`);
  await rejects(`select * from feedback_triage('${bug.id}', 'maybe')`, /Choose a status/);
  await rejects(`select * from feedback_triage('${bug.id}', 'planned', 'urgent')`, /low, medium or high/);
  await one(`select * from feedback_triage('${bug.id}', 'planned', 'high', 'Thanks! Students will look at it.', '${ws.id}')`);
  await one(`select * from feedback_triage('${bug.id}', 'planned', 'medium', 'Thanks! Students will look at it.', '${ws.id}')`);
  assert.equal((await one(`select workshop_title from feedback_list() where id = '${bug.id}'`)).workshop_title, 'Debugging maps');
  await as('u-s01');
  const notes = await told(bug.id);
  assert.deepEqual(notes.map((n) => n.body), ['Planned · Thanks! Students will look at it.'], 'a priority change alone tells no one');
  const mine = await one(`select * from feedback_list()`);
  assert.deepEqual([mine.status, mine.reply, mine.priority], ['planned', 'Thanks! Students will look at it.', 'medium']);
  assert.equal((await rows(`select 1 from feedback_workshops`)).length, 0, 'workshops are for triage');
  await rejects(`select * from feedback_workshop_save(null, 'Mine')`, /permission/);

  // Deleting the workshop keeps the feedback.
  await as('u-libr', true);
  await one(`select feedback_workshop_delete('${ws.id}')`);
  assert.equal((await one(`select workshop_id from feedback where id = '${bug.id}'`)).workshop_id, null);
  await asSuper();
  await db.exec(`delete from feedback where id in ('${bug.id}', '${idea.id}'); update profiles set admin_tier = null where id = ${id('u-libr')}`);
});

test('activity events: addresses, team photos, and families answer "Are you going?" for coaches to see', async () => {
  const at = (days: number) => `date_trunc('day', now()) + interval '${days} days 16 hours'`;
  const ava = (await one(`select ${id('u-s01')} as u`)).u as string;
  // A club with a coach, an open season, and Ava (Rosa's daughter) registered.
  await as('u-admin', true);
  const club = await one(`select * from sport_save(null, 'Science Olympiad', '🔬', 'Build and compete', 'clubs')`);
  await one(`select sport_set_coach('${club.id}', ${id('u-vbcoach')}, true)`);
  await as('u-vbcoach');
  const season = await one(`select * from season_save(null, '${club.id}', 'Fall 2026', app.school_today() - 1, app.school_today() + 40,
    app.school_today() - 1, app.school_today() + 5)`);
  await as('u-p01');
  const reg = await one(`select * from sport_register('${season.id}', '${ava}')`);
  await as('u-vbcoach');
  await one(`select * from sport_decide('${reg.id}', true)`);

  // Schedule items carry an address under the venue, and families see it in their schedule.
  await rejects(`select * from sport_event_save(null, '${season.id}', 'meeting', 'Build night', ${at(2)}, null, 'STEM Lab', null, '', repeat('x', 201))`, /200 characters/);
  const ev = await one(`select * from sport_event_save(null, '${season.id}', 'meeting', 'Build night', ${at(2)}, null,
    'Mark Russell Recreation Center', null, '', '429 Taylor Road, Huntsville, AL 35763')`);
  assert.equal(ev.address, '429 Taylor Road, Huntsville, AL 35763');
  await as('u-p01');
  assert.equal((await rows(`select address from my_sport_schedule() where id = '${ev.id}'`))[0].address, '429 Taylor Road, Huntsville, AL 35763');

  // Rosa answers for Ava; Ava can answer for herself; nobody else can, and only registered kids count.
  await rejects(`select sport_rsvp('${ev.id}', ${id('u-s02')}, 'going')`, /own children/);
  await rejects(`select sport_rsvp('${ev.id}', '${ava}', 'maybe')`, /Going or Not going/);
  await one(`select sport_rsvp('${ev.id}', '${ava}', 'going')`);
  assert.deepEqual((await rows(`select status from sport_event_rsvps`)).map((r) => r.status), ['going']);
  await as('u-s01');
  await one(`select sport_rsvp('${ev.id}', '${ava}', 'not_going')`);
  await as('u-p02');
  await rejects(`select sport_rsvp('${ev.id}', '${ava}', 'going')`, /own children/);
  assert.equal((await rows(`select * from sport_event_rsvps`)).length, 0, 'other families see nothing');
  await rejects(`select sport_rsvp('${ev.id}', ${id('u-s02')}, 'going')`, /registered participants/);
  assert.equal((await rows(`select * from sport_event_attendance(array['${ev.id}']::uuid[])`)).length, 0, 'only leaders see attendance');

  // The coach sees everyone registered with their answer.
  await as('u-vbcoach');
  const att = await rows(`select * from sport_event_attendance(array['${ev.id}']::uuid[])`);
  assert.deepEqual(att.map((a) => [a.student_id, a.status]), [[ava, 'not_going']]);

  // Cancelled items take no answers; clearing an answer works.
  await one(`select * from sport_event_cancel('${ev.id}', true)`);
  await as('u-p01');
  await rejects(`select sport_rsvp('${ev.id}', '${ava}', 'going')`, /cancelled/);
  await as('u-vbcoach');
  await one(`select * from sport_event_cancel('${ev.id}', false)`);
  await as('u-p01');
  await one(`select sport_rsvp('${ev.id}', '${ava}', null)`);
  assert.equal((await rows(`select * from sport_event_rsvps`)).length, 0);

  // Team photo: the coach uploads into the activity's folder; parents can't.
  const path = `sports/${club.id}/team.jpg`;
  await rejects(`insert into storage.objects (bucket_id, name) values ('avatars', '${path}')`, /row-level security/);
  await rejects(`select set_sport_photo('${club.id}', '${path}')`, /coaches or directors/);
  await as('u-vbcoach');
  await one(`insert into storage.objects (bucket_id, name) values ('avatars', '${path}') returning id`);
  await rejects(`select set_sport_photo('${club.id}', 'sports/${ava}/x.jpg')`, /this activity's folder/);
  await one(`select set_sport_photo('${club.id}', '${path}')`);
  await as('u-p01');
  assert.equal((await one(`select photo_path from sports where id = '${club.id}'`)).photo_path, path);
  assert.equal((await rows(`select name from storage.objects where name = '${path}'`)).length, 1, 'approved accounts see team photos');
});

test('every public table grants its access explicitly (Supabase stops auto-granting new tables)', async () => {
  // Tables the app never reads directly; their data goes through functions.
  const PRIVATE = new Set(['post_views', 'notification_dismissals', 'sis_alerts_sent', 'safety_reports', 'sis_students', 'content_reports', 'mfa_resets']);
  await asSuper();
  const tables = (await rows(`select table_name from information_schema.tables
                              where table_schema = 'public' and table_type = 'BASE TABLE'`)).map((r) => r.table_name as string);
  const grants = await rows(`select table_name, grantee from information_schema.role_table_grants
                             where table_schema = 'public' and privilege_type = 'SELECT'`);
  const has = (t: string, role: string) => grants.some((g) => g.table_name === t && g.grantee === role);
  const missing = tables.flatMap((t) => [
    ...(has(t, 'service_role') ? [] : [`${t}: service_role`]),
    ...(PRIVATE.has(t) || has(t, 'authenticated') ? [] : [`${t}: authenticated`]),
  ]);
  assert.deepEqual(missing, [], 'add "grant select on public.<table> to authenticated" (and service_role) in the migration that creates it');
});

test('security: nothing is open to signed-out visitors, writable by clients or runnable without its safeguards by accident', async () => {
  await asSuper();
  // Functions anyone can run signed out (the stubs grant new functions to anon like Supabase does, so a
  // migration that forgets "revoke ... from public, anon" shows up here). Each is safe on purpose.
  const ANON = [
    'calendar_event',         // one school-calendar or activity event, already public
    'calendar_feed_events',   // a calendar app's subscription: the link's key is the only way in
    'car_carline_check_in',   // Android Auto: the car pass is the key
    'car_carline_not_coming',
    'car_carline_on_my_way',
    'car_carline_status',
    'carline_screen_start',   // a TV asks for a code to show; it opens nothing until car line staff type it
    'carline_screen_view',    // the TV's own key: today's board, while its pairing lasts
    'revoke_car_pass',
    'school_app_name',        // the app's name
  ];
  const anon = (await rows(`select distinct p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                            where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute') order by 1`))
    .map((r) => r.proname as string);
  assert.deepEqual(anon, ANON, 'revoke the new function from public, anon (or add it here if signed-out visitors must run it)');

  // Every function that runs with the owner's rights pins its search_path, so nobody can plant a look-alike table or function.
  assert.deepEqual(await rows(`select n.nspname || '.' || p.proname as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app') and p.prosecdef
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')`), [],
    'add "set search_path = public" to these security definer functions');

  // Row-level security on every table, and clients write only through functions (except group calendar events).
  assert.deepEqual(await rows(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity`), [], 'enable row level security');
  assert.deepEqual(await rows(`select distinct table_name, grantee from information_schema.role_table_grants
    where table_schema = 'public' and grantee in ('anon', 'authenticated') and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
    order by 1, 2`), [{ table_name: 'events', grantee: 'authenticated' }], 'writes go through security definer functions');

  // Functions that hand out limited places lock the row they count from, so two people at the same moment can't both take the last one.
  const LOCKED = ['lunch_visit_book', 'volunteer_say_yes', 'volunteer_pledge', 'ticket_order_start', 'ticket_order_complete', 'lock_ticket_types'];
  const src = await rows(`select proname, prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                          where n.nspname in ('public', 'app') and proname = any ('{${LOCKED.join(',')},ticket_admit}')`);
  assert.deepEqual(src.map((r) => r.proname).sort(), [...LOCKED, 'ticket_admit'].sort());
  const body = (name: string) => src.find((r) => r.proname === name)!.prosrc as string;
  for (const name of LOCKED) assert.match(body(name), /for update/, `${name} must lock with "for update" before counting places`);
  // Whoever hands out an event's seats waits for the same lock, before looking at any order.
  for (const name of ['ticket_order_start', 'ticket_order_complete']) {
    assert.ok(body(name).indexOf('app.lock_ticket_types') < body(name).search(/update ticket_orders|for update/), name);
  }
  // A ticket is used by the write itself: whoever writes second finds it used, however close together they scanned.
  assert.match(body('ticket_admit'), /update tickets set admitted_at = now\(\)[^;]*where id = k\.id and admitted_at is null and refund_id is null;\s*if not found/);

  // No views in public: a view skips the row-level security of the tables under it.
  assert.deepEqual(await rows(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('v', 'm')
      and not coalesce('security_invoker=true' = any(c.reloptions), false)`), [], 'make the view security_invoker, or use a function');
});

test('critical alert answers carry the location of staff who agreed, placed on the Wi-Fi map for the senders', async () => {
  const [eng, sci] = [(await one(`select ${id('u-eng')} as u`)).u as string, (await one(`select ${id('u-sci')} as u`)).u as string];
  // The map: alerts.map holders (directors here) keep it; nobody else can.
  await as('u-eng');
  await rejects(`select * from wifi_ap_save('3c:84:6a:00:00:10', 'Room 112')`, /permission/);
  await rejects(`select alert_location_consent(null)`, /yes or no/);
  await one(`select alert_location_consent(true)`);
  await as('u-sci');
  await one(`select alert_location_consent(false)`);
  await as('u-p01');
  await rejects(`select alert_location_consent(true)`, /teachers and staff/);
  await as('u-admin', true);
  await rejects(`select * from wifi_ap_save('not-a-mac', 'Room 112')`, /isn't a MAC address/);
  const ap = await one(`select * from wifi_ap_save('3C-84-6A-00-00-10', 'Room 112', 'Main building', '1st floor')`);
  assert.equal(ap.bssid, '3c:84:6a:00:00:10');
  await rejects(`select wifi_ap_import('[{"bssid":"3c846a000020","place":"Gym"},{"bssid":"zz","place":"Library"}]')`, /Line 2/);
  assert.equal((await rows(`select 1 from wifi_access_points where place = 'Gym'`)).length, 0, 'a bad line saves nothing');
  assert.equal((await one(`select wifi_ap_import('[{"bssid":"3c846a000020","place":"Gym"},{"bssid":"3c:84:6a:00:01:30","place":"Library","floor":"2nd floor"}]') as n`)).n, 2);
  await one(`select * from wifi_ap_save('3c:84:6a:00:00:21', 'Gymnasium', '', '', '', '3c:84:6a:00:00:20')`);
  assert.deepEqual((await rows(`select bssid, place from wifi_access_points order by bssid`)).map((r) => [r.bssid, r.place]),
    [['3c:84:6a:00:00:10', 'Room 112'], ['3c:84:6a:00:00:21', 'Gymnasium'], ['3c:84:6a:00:01:30', 'Library']]);
  await as('u-eng');
  assert.equal((await rows(`select 1 from wifi_access_points`)).length, 0, 'staff without the map or alerts see none');

  // An alert: Jennifer answers and her phone sends where it is; Jessica said no, so hers isn't kept.
  await as('u-admin', true);
  const alert = await one(`select * from critical_alert_send('weather', 'Tornado warning', 'Go to your shelter area.')`);
  await as('u-eng');
  await rejects(`select critical_alert_share_location('${alert.id}', 34.72, -86.61)`, /Answer the alert first/);
  await one(`select * from critical_alert_respond('${alert.id}', 'help', 'Two students hurt')`);
  await rejects(`select critical_alert_share_location('${alert.id}', 34.72, null)`, /both latitude and longitude/);
  await one(`select critical_alert_share_location('${alert.id}', 34.7264, -86.6177, 12, now(), '3C:84:6A:00:00:1A', 'KH-Staff')`);
  await as('u-sci');
  await one(`select * from critical_alert_respond('${alert.id}', 'safe')`);
  await one(`select critical_alert_share_location('${alert.id}', 34.7, -86.6, 5, now(), '3c:84:6a:00:01:30')`);
  assert.deepEqual(await one(`select lat, bssid, location_error from critical_alert_responses where alert_id = '${alert.id}' and user_id = '${sci}'`),
    { lat: null, bssid: null, location_error: 'no_consent' });
  await as('u-p02');
  assert.equal((await rows(`select 1 from critical_alert_responses where alert_id = '${alert.id}'`)).length, 0);

  // The senders see it, with the place from the map (this BSSID is another radio of Room 112's access point).
  await as('u-admin', true);
  const roll = (await one(`select critical_alert_status('${alert.id}') as r`)).r as any[];
  const jen = roll.find((r) => r.id === eng);
  assert.deepEqual([jen.status, jen.lat, jen.lng, jen.accuracy, jen.bssid, jen.ssid, jen.consent],
    ['help', 34.7264, -86.6177, 12, '3c:84:6a:00:00:1a', 'KH-Staff', true]);
  assert.deepEqual(jen.place, { place: 'Room 112', building: 'Main building', floor: '1st floor', approx: true });
  assert.deepEqual([roll.find((r) => r.id === sci).locationError, roll.find((r) => r.id === sci).consent], ['no_consent', false]);
  await one(`select * from wifi_ap_save('3c:84:6a:00:00:1a', 'Room 112', 'Main building', '1st floor')`);
  assert.equal((await one(`select critical_alert_status('${alert.id}') as r`)).r.find((r: any) => r.id === eng).place.approx, false);

  // No fix: the reason is kept. Locations are erased once the alert has been over long enough.
  await as('u-eng');
  await one(`select critical_alert_share_location('${alert.id}', null, null, null, null, null, null, 'denied')`);
  assert.equal((await one(`select location_error from critical_alert_responses where alert_id = '${alert.id}' and user_id = '${eng}'`)).location_error, 'denied');
  await one(`select critical_alert_share_location('${alert.id}', 34.7264, -86.6177, 12)`);
  await as('u-admin', true);
  await one(`select * from critical_alert_end('${alert.id}', 'All clear.')`);
  await asSuper();
  assert.equal((await one(`select app.purge_alert_locations() as n`)).n, 0, 'kept for alert_location_days after the all clear');
  await db.exec(`update critical_alerts set ended_at = now() - interval '31 days' where id = '${alert.id}'`);
  assert.equal((await one(`select app.purge_alert_locations() as n`)).n, 1);
  assert.equal((await one(`select lat from critical_alert_responses where alert_id = '${alert.id}' and user_id = '${eng}'`)).lat, null);
  await db.exec(`delete from wifi_access_points; delete from location_consents`);
});

test('car line pickups email every parent who picked the child up; an undo cancels the email', async () => {
  await asSuper();
  await db.exec(`update app.settings set value = app.school_today()::text where key = 'carline_open_on';
                 delete from carline_pickups where student_id = ${id('u-s01')} and day = app.school_today();
                 insert into guardians values (${id('u-p05')}, ${id('u-s01')}) on conflict do nothing;
                 update profile_private set email = 'u-p05@demo.khroyals.test' where id = ${id('u-p05')}`);
  await as('u-p01');
  const [p] = await rows(`select * from carline_announce(array[${id('u-s01')}], ${AT})`);
  await as('u-eng');
  await one(`select carline_confirm('${p.id}')`);

  await asSuper();
  const mail = await rows(`select * from app.email_queue where pickup_id = '${p.id}' order by to_email`);
  assert.deepEqual(mail.map((m) => m.to_email), ['u-p01@demo.khroyals.test', 'u-p05@demo.khroyals.test'], 'every parent');
  assert.match(mail[0].subject, /^Ava was picked up at \d{1,2}:\d{2} (AM|PM)$/);
  assert.match(mail[0].body, /Picked up by: Ros\w+ Reyes \(parent\)\nVehicle: \w+/);
  assert.match(mail[0].body, /Released by: .+ \(school staff\)/);
  assert.match(mail[0].body, /Pickup number: \w+/);
  assert.match(mail[0].body, /call the school office/);
  assert.ok(mail.every((m) => m.status === 'queued' && new Date(m.send_after) > new Date()), 'waits a minute');
  // The other parent hears in the app too; the one who picked up doesn't need to.
  await as('u-p05');
  assert.match((await rows(`select body from my_notifications() where data->>'pickupId' = '${p.id}'`))[0].body, /picked up at .* by Ros\w+ Reyes/);
  await as('u-p01');
  assert.equal((await rows(`select 1 from my_notifications() where data->>'pickupId' = '${p.id}'`)).length, 0);

  // A mis-tap undone within the minute never emails anyone.
  await as('u-eng');
  await one(`select carline_reopen('${p.id}')`);
  await asSuper();
  assert.deepEqual((await rows(`select distinct status from app.email_queue where pickup_id = '${p.id}'`)).map((r) => r.status), ['cancelled']);

  // Only the sender function (service role) can claim emails.
  await as('u-admin', true);
  await rejects(`select * from email_claim()`, /permission denied/);
  await asSuper();
  await db.exec(`update app.email_queue set status = 'queued', send_after = now() where pickup_id = '${p.id}'`);
  const claimed = await rows(`select * from email_claim()`);
  assert.equal(claimed.length, 2);
  assert.match(claimed[0].sender, /Car Line <noreply@/);
  assert.equal((await rows(`select * from email_claim()`)).length, 0, 'claimed once');
  await one(`select email_done('${claimed[0].id}')`);
  await one(`select email_done('${claimed[1].id}', 'bounced', '${claimed[1].claim}', true)`);
  assert.deepEqual((await rows(`select status from app.email_queue where pickup_id = '${p.id}' order by status`)).map((r) => r.status), ['failed', 'sent']);
  await db.exec(`delete from guardians where guardian_id = ${id('u-p05')} and student_id = ${id('u-s01')};
                 update app.settings set value = null where key = 'carline_open_on'`);
});

test('emails: a try cut short or refused for now goes again under the same id, an undone pickup never does, and giving up is told', async () => {
  await asSuper();
  await db.exec('begin');
  try {
    await db.exec(`update app.email_queue set status = 'cancelled' where status in ('queued', 'sending'); delete from notifications where data ? 'systemTrouble'`);
    const queue = async (pickup = 'null') => (await one(`insert into app.email_queue (to_email, subject, body, pickup_id) values ('fam@demo.khroyals.test', 'Hi', 'Body', ${pickup}) returning id`)).id as string;
    const claim = async () => rows<any>('select * from email_claim()');
    const row = (i: string) => one(`select status, attempts, error, send_after > now() as later, extract(epoch from send_after - now())::int as wait from app.email_queue where id = '${i}'`);
    const cutShort = () => db.exec(`update app.email_queue set claim_until = now() - interval '1 second' where status = 'sending'`);
    const dueNow = () => db.exec(`update app.email_queue set send_after = now() where status = 'queued'`);
    const told = async () => Number((await one(`select count(*) n from notifications where data->>'systemTrouble' = 'email'`)).n);

    // Stopped before or after Resend took it: nobody knows which, so the same message (the same id, sender and words) goes again.
    const a = await queue();
    const [first] = await claim();
    assert.deepEqual(await claim(), [], 'one run at a time');
    await db.exec(`update app.settings set value = 'Someone else <x@demo.khroyals.test>' where key = 'email_from'`);
    await cutShort();
    const [second] = await claim();
    assert.deepEqual([second.id, second.sender, second.body], [a, first.sender, first.body]);
    // The first run's late failure doesn't undo the second's; its late success counts, since it did go out.
    assert.equal((await one(`select email_done('${a}', 'timed out', '${first.claim}') as ok`)).ok, false);
    assert.equal((await row(a)).status, 'sending');
    assert.equal((await one(`select email_done('${a}', null, '${first.claim}') as ok`)).ok, true);
    await cutShort();
    assert.deepEqual(await claim(), []);
    assert.equal((await row(a)).status, 'sent');

    // Refused for now: later and later, ten tries at most, then it's told once, without the address.
    const b = await queue(), waits: number[] = [];
    for (let i = 1; i <= 10; i++) {
      const [m] = await claim();
      assert.equal(m?.id, b, `try ${i}`);
      assert.equal((await one(`select email_done('${b}', '503 busy, says fam@demo.khroyals.test', '${m.claim}') as ok`)).ok, true);
      const now = await row(b);
      if (i < 10) { assert.deepEqual([now.status, now.attempts, now.later], ['queued', i, true]); waits.push(now.wait); }
      await dueNow();
    }
    assert.deepEqual([(await row(b)).status, (await row(b)).attempts], ['failed', 10]);
    assert.ok(waits.every((w, i) => !i || w > waits[i - 1]) && waits.reduce((x, y) => x + y) < 23 * 3600, 'inside the day Resend remembers an id');
    assert.deepEqual(await claim(), []);
    assert.ok(await told() > 0);
    const notice = await one(`select body from notifications where data->>'systemTrouble' = 'email' limit 1`);
    assert.match(notice.body, /503 busy/);
    assert.doesNotMatch(notice.body, /@/);

    // Refused for good: once. And one a day old is never sent again, in case the first try did arrive.
    const c = await queue();
    const [m] = await claim();
    await one(`select email_done('${c}', '422 no such address', '${m.claim}', true)`);
    assert.equal((await row(c)).status, 'failed');
    const d = await queue();
    await claim(); await cutShort();
    await db.exec(`update app.email_queue set first_try = now() - interval '24 hours' where id = '${d}'`);
    assert.deepEqual(await claim(), []);
    assert.equal((await row(d)).status, 'failed');

    // A pickup undone while its email is on the way: a try that fails isn't repeated.
    await db.exec(`update app.settings set value = app.school_today()::text where key = 'carline_open_on'; delete from carline_pickups where student_id = ${id('u-s01')} and day = app.school_today()`);
    await as('u-p01');
    const [p] = await rows(`select * from carline_announce(array[${id('u-s01')}], ${AT})`);
    await as('u-eng');
    await one(`select carline_confirm('${p.id}')`);
    await asSuper();
    await dueNow();
    const going = await claim();
    assert.ok(going.length > 0);
    await as('u-eng');
    await one(`select carline_reopen('${p.id}')`);
    await asSuper();
    for (const x of going) assert.equal((await one(`select email_done('${x.id}', '503', '${x.claim}') as ok`)).ok, true, 'nothing left to write down');
    await dueNow(); await cutShort();
    assert.deepEqual(await claim(), []);
    // Confirmed again: one new email each, with the new time.
    await as('u-eng');
    await one(`select carline_confirm('${p.id}')`);
    await asSuper();
    await dueNow();
    assert.equal((await claim()).length, going.length);
  } finally {
    await db.exec('rollback');
    await asSuper();
  }
});

test('emails: the every-minute wake-up also comes for one that was cut short', async () => {
  await asSuper();
  await db.exec('begin');
  try {
    await db.exec(`update app.email_queue set status = 'cancelled' where status in ('queued', 'sending'); update app.settings set value = 'https://x.test' where key = 'functions_url';
      create temp table woken (url text); create schema net; create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000)
      returns bigint language sql as 'insert into woken values (url); select 1::bigint'`);
    const wakes = async () => { await db.exec('delete from woken; select app.kick_email()'); return (await rows('select url from woken')).map((r) => r.url); };
    const mail = (await one(`insert into app.email_queue (to_email, subject, body) values ('x@demo.khroyals.test', 'Hi', 'Body') returning id`)).id;
    assert.deepEqual(await wakes(), ['https://x.test/send-email']);
    await rows('select * from email_claim()');
    assert.deepEqual(await wakes(), [], 'being sent');
    await db.exec(`update app.email_queue set claim_until = now() - interval '1 second' where id = '${mail}'`);
    assert.deepEqual(await wakes(), ['https://x.test/send-email']);
  } finally {
    await db.exec('rollback');
    await asSuper();
  }
});

test('parents: at most two per child, one mother and one father', async () => {
  await as('u-admin', true);
  await one(`select admin_set_parent_relation(${id('u-p04')}, ${id('u-s04')}, 'mother')`);
  await rejects(`select admin_link_guardian(${id('u-p08')}, ${id('u-s04')})`, /mother or father/);
  await rejects(`select admin_link_guardian(${id('u-p08')}, ${id('u-s04')}, true, 'mother')`, /already has a mother \(Sun/);
  await one(`select admin_link_guardian(${id('u-p08')}, ${id('u-s04')}, true, 'father')`);
  await rejects(`select admin_link_guardian(${id('u-p07')}, ${id('u-s04')}, true, 'father')`, /already has two parents/);
  await one(`select admin_link_guardian(${id('u-p08')}, ${id('u-s04')}, false)`);
  await rejects(`select admin_set_parent_relation(${id('u-p08')}, ${id('u-s04')}, 'father')`, /isn't linked/);
  await as('u-p04');
  const ppl = (await one(`select child_pickup_people(${id('u-s04')}) as p`)).p;
  assert.deepEqual(ppl.parents.map((p: any) => p.relation), ['mother']);
});

test('approved pickup people: parents add an account by email, for a day or longer, and can remove them', async () => {
  const sun = id('u-s04');
  await asSuper();
  await db.exec(`update app.settings set value = app.school_today()::text where key = 'carline_open_on';
                 delete from carline_pickups where student_id = ${sun}`);
  const priya = (await one(`select ${id('u-p07')} as u`)).u;

  // Only the child's parents (or the office) choose, and only people with an account.
  await as('u-p02');
  await rejects(`select add_pickup_person(${sun}, 'u-p07@demo.khroyals.test', 'carpool')`, /Only this child's parents/);
  await as('u-p04');
  await rejects(`select add_pickup_person(${sun}, 'nobody@example.com', 'carpool')`, /No Royals Connect account/);
  await rejects(`select add_pickup_person(${sun}, 'u-s01@demo.khroyals.test', 'sibling')`, /Students can't/);
  await rejects(`select add_pickup_person(${sun}, 'u-p04@demo.khroyals.test', 'other')`, /already a parent/);

  // Before: Priya can't announce Sun.
  await as('u-p07');
  await rejects(`select * from carline_announce(array[${sun}], ${AT})`, /own children|pick up/);

  // Today only.
  await as('u-p04');
  const added = (await one(`select add_pickup_person(${sun}, 'U-P07@demo.khroyals.test', 'carpool', app.school_today(), app.school_today()) as a`)).a;
  assert.match(added.name, /Priya/);
  await as('u-p07');
  const sunId = (await one(`select ${sun} as u`)).u;
  assert.ok((await rows(`select x as id from my_pickup_children() x`)).some((r) => r.id === sunId), 'Priya can pick Sun up today');
  assert.match((await rows(`select body from my_notifications() where data->>'carline' = 'pickup-added'`))[0].body, /Sun \w+ added you to pick up \w+ from the car line on/);
  await rejects(`select child_pickup_people(${sun})`, /Only this child's parents/);
  const [p] = await rows(`select * from carline_announce(array[${sun}], ${AT})`);
  assert.equal(p.guardian_id, priya, 'Priya announced Sun');

  // The pickup email says who and how they're related.
  await as('u-eng');
  await one(`select carline_confirm('${p.id}')`);
  await asSuper();
  assert.match((await one(`select body from app.email_queue where pickup_id = '${p.id}'`)).body, /Picked up by: Priya \w+ \(carpool\)/);

  // Removed: no more pickups. Future dates don't count yet.
  await as('u-p04');
  const list = (await one(`select child_pickup_people(${sun}) as p`)).p.approved;
  assert.equal(list.length, 1);
  assert.equal(list[0].active, true);
  await one(`select remove_pickup_person('${list[0].id}')`);
  await one(`select add_pickup_person(${sun}, 'u-p07@demo.khroyals.test', 'grandparent', app.school_today() + 1, null)`);
  await as('u-p07');
  assert.equal((await rows(`select * from my_pickup_children() x where x = ${sun}`)).length, 0, 'starts tomorrow');
  await rejects(`select * from carline_announce(array[${sun}], ${AT})`, /own children|pick up/);
  await rejects(`insert into pickup_authorizations (student_id, person_id, relationship) values (${sun}, '${priya}', 'other')`, /permission denied/);

  await asSuper();
  await db.exec(`delete from pickup_authorizations; update app.settings set value = null where key = 'carline_open_on'`);
});

test('pickup transfers: a parent hands pickup to an approved account for a day; they accept or decline', async () => {
  const noah = id('u-s04');
  await asSuper();
  await db.exec(`update app.settings set value = app.school_today()::text where key = 'carline_open_on';
                 delete from carline_pickups where student_id = ${noah}`);
  const [sun, priya, noahId] = Object.values(await one(`select ${id('u-p04')} as a, ${id('u-p07')} as b, ${noah} as c`));
  const told = async (re: RegExp) =>
    (await rows(`select title from my_notifications() where data->>'carline' = 'transfer'`)).some((n) => re.test(n.title));

  // Parents find people by name: approved adults only (never students, never themselves), and only their names.
  await as('u-p04');
  const found = (await one(`select pickup_transfer_people('priya sha') as p`)).p;
  assert.deepEqual(found, [{ id: priya, name: 'Priya Shah' }]);
  assert.deepEqual((await one(`select pickup_transfer_people('noah kim') as p`)).p, [], 'never students');
  assert.deepEqual((await one(`select pickup_transfer_people('sun kim') as p`)).p, [], 'never yourself');
  assert.deepEqual((await one(`select pickup_transfer_people('p') as p`)).p, [], 'two letters at least');
  await as('u-s01');
  await rejects(`select pickup_transfer_people('priya')`, /Only parents/);

  // Only the child's parents ask, only of an approved adult, and only for today or ahead.
  await as('u-p02');
  await rejects(`select pickup_transfer(array[${noah}], '${priya}')`, /Only a child's parents/);
  await as('u-p04');
  await rejects(`select pickup_transfer(array[${noah}], ${id('u-s01')})`, /approved Royals Connect account/);
  await rejects(`select pickup_transfer(array[${noah}], '${sun}')`, /approved Royals Connect account/);
  await rejects(`select pickup_transfer(array[${noah}], '${priya}', app.school_today() - 1)`, /today or a day ahead/);
  const ask = (await one(`select pickup_transfer(array[${noah}], '${priya}') as r`)).r;
  await rejects(`select pickup_transfer(array[${noah}], ${id('u-p02')})`, /already handed/);

  // Priya is asked; until she accepts, Noah isn't hers to pick up.
  await as('u-p07');
  assert.ok(await told(/Can you pick up Noah\?/));
  const asked = (await one(`select my_pickup_transfers() as t`)).t.asked;
  assert.deepEqual([asked.length, asked[0].requestId, asked[0].status, asked[0].children[0].studentId], [1, ask, 'pending', noahId]);
  await rejects(`select * from carline_announce(array[${noah}], ${AT})`, /own children|pick up/);

  // She declines and Sun hears. Sun asks again; only Priya can answer, and this time she accepts.
  await one(`select pickup_transfer_answer('${ask}', false)`);
  await rejects(`select pickup_transfer_answer('${ask}', true)`, /isn't waiting/);
  await as('u-p04');
  assert.ok(await told(/Priya Shah can't pick up Noah/));
  const again = (await one(`select pickup_transfer(array[${noah}], '${priya}') as r`)).r;
  await as('u-p02');
  await rejects(`select pickup_transfer_answer('${again}', true)`, /isn't waiting/);
  await as('u-p07');
  await one(`select pickup_transfer_answer('${again}', true)`);
  assert.ok((await rows(`select x as id from my_pickup_children() x`)).some((r) => r.id === noahId), 'Noah is in her car line today');
  await as('u-p04');
  assert.ok(await told(/Priya Shah will pick up Noah/));

  // Now only Priya checks Noah in: Sun's check-in skips him.
  const handed = (await one(`select my_pickup_transfers() as t`)).t.children.find((k: any) => k.status === 'accepted');
  assert.deepEqual([handed.child, handed.to, handed.from], ['Noah', 'Priya Shah', 'Sun Kim']);
  assert.deepEqual(await rows(`select * from carline_announce(array[${noah}], ${AT})`), []);
  assert.deepEqual((await one(`select carline_on_my_way(array[${noah}], now() + interval '9 minutes', 'maps') as w`)).w, [],
    'nor is Sun on the way for him');
  await as('u-p07');
  const [hers] = await rows(`select * from carline_announce(array[${noah}], ${AT})`);
  assert.equal(hers.guardian_id, priya);

  // Sun calls it off: Priya's check-in for Noah goes with it and she hears; Sun can check him in again.
  await as('u-p04');
  await one(`select pickup_transfer_cancel('${handed.id}')`);
  await rejects(`select pickup_transfer_cancel('${handed.id}')`, /can't be changed/);
  await asSuper();
  assert.equal((await one(`select status from carline_pickups where id = '${hers.id}'`)).status, 'cancelled');
  await as('u-p07');
  assert.equal((await rows(`select x from my_pickup_children() x where x = ${noah}`)).length, 0);
  assert.ok(await told(/Pickup of Noah called off/));
  await as('u-p04');
  const [mine] = await rows(`select * from carline_announce(array[${noah}], ${AT})`);
  assert.equal(mine.guardian_id, sun);

  // A parent checking in while an ask waits for an answer calls the ask off.
  await one(`select carline_cancel('${mine.id}')`);
  const third = (await one(`select pickup_transfer(array[${noah}], '${priya}') as r`)).r;
  await rows(`select * from carline_announce(array[${noah}], ${AT})`);
  await asSuper();
  assert.equal((await one(`select status from pickup_transfers where request_id = '${third}'`)).status, 'cancelled');

  // A day ahead: accepted, but not hers until then; she can still say she can't make it, and Sun hears.
  await as('u-p04');
  const later = (await one(`select pickup_transfer(array[${noah}], '${priya}', app.school_today() + 1) as r`)).r;
  await as('u-p07');
  await one(`select pickup_transfer_answer('${later}', true)`);
  assert.equal((await rows(`select x from my_pickup_children() x where x = ${noah}`)).length, 0, 'not until that day');
  const ahead = (await one(`select my_pickup_transfers() as t`)).t.asked;
  assert.deepEqual(ahead.map((a: any) => [a.requestId, a.status]), [[later, 'accepted']]);
  await one(`select pickup_transfer_cancel('${ahead[0].children[0].id}')`);
  await as('u-p04');
  assert.ok(await told(/Priya Shah can't pick up Noah/));
  assert.deepEqual((await one(`select my_pickup_transfers() as t`)).t.children.filter((k: any) => k.status !== 'declined'), []);
  await rejects(`insert into pickup_transfers (request_id, student_id, to_id, day) values (gen_random_uuid(), ${noah}, '${priya}', app.school_today())`,
    /permission denied/);

  await asSuper();
  await db.exec(`delete from pickup_transfers; delete from carline_pickups where student_id = ${noah};
                 update app.settings set value = null where key = 'carline_open_on'`);
});

test('duplicate children: the same child is never added twice; likely matches are caught; twins are not', async () => {
  await asSuper();
  const score = async (a: string, b: string) =>
    (await one(`select app.child_match_score(${a}, ${b}) as s`)).s as number;
  assert.ok(await score(`'Matthew', 'Kim-Lee', '2017-03-04', 3`, `'Matt', 'Kim', '2017-03-04'::date, 3`) >= 6, 'nickname + hyphenated name + birthday');
  assert.ok(await score(`'José', 'Ortiz', null, 2`, `'jose', 'ORTIZ', null, 2`) >= 6, 'accents and case');
  assert.ok(await score(`'Ava', 'Kim', '2017-03-04', 3`, `'Mia', 'Kim', '2017-03-04'::date, 3`) < 6, 'twins are different children');
  assert.ok(await score(`'Ava', 'Kim', '2017-03-04', 3`, `'Ava', 'Kim', '2015-01-01'::date, 5`) < 4, 'same name, different child');

  // The office can't create the same child twice.
  await as('u-admin', true);
  const lily = (await one(`select admin_create_student('Lily', 'Chen-Park', 1, '2019-05-06') as id`)).id;
  await rejects(`select admin_create_student('lily', 'Chen Park', 1, '2019-05-06', null, null, true)`, /already a student/);
  await rejects(`select admin_create_student('Lilly', 'Chen-Park', 1)`, /looks like Lily Chen-Park/);
  const similar = (await one(`select admin_similar_students('Lilly', 'Chen-Park', null, 1) as s`)).s;
  assert.equal(similar[0].id, lily);
  assert.equal(similar[0].strong, true);
  // Twins: same birthday, different first name, no warning.
  await one(`select admin_create_student('Rose', 'Chen-Park', 1, '2019-05-06')`);
  // Editing into a duplicate is refused too.
  const rose = (await one(`select id from profiles where first_name = 'Rose' and last_name = 'Chen-Park'`)).id;
  await rejects(`select admin_update_student('${rose}', 'Lily', 'Chen-Park', 1)`, /already a student/);

  // Two parents ask for the same child: the office sees the match and links instead of creating.
  await as('u-p06');
  await one(`select * from request_child('Lily', 'Chen-Park', 1, null, null, 'mother')`);
  await rejects(`select * from request_child('lily', 'Chen-Park', 1, null, null, 'mother')`, /already asked/);
  await as('u-p08');
  await one(`select * from request_child('Lilly', 'Chenpark', 1, '2019-05-06', null, 'father')`);
  await as('u-admin', true);
  const reqs = (await one(`select admin_family_requests() as q`)).q.filter((r: any) => /Chen/i.test(r.details.lastName));
  assert.equal(reqs.length, 2);
  assert.ok(reqs.every((r: any) => r.matches[0]?.id === lily), 'both point at the existing student');
  assert.ok(reqs.every((r: any) => r.similarRequests.length === 1), 'and at each other');
  await rejects(`select admin_decide_family_request('${reqs[1].id}', true)`, /looks like Lily Chen-Park/);
  for (const r of reqs) await one(`select admin_decide_family_request('${r.id}', true, '${lily}')`);
  const parents = (await one(`select child_pickup_people('${lily}') as p`)).p.parents;
  assert.deepEqual(parents.map((p: any) => p.relation).sort(), ['father', 'mother'], 'one record, both parents');
  assert.equal((await one(`select count(*)::int n from profiles where app.norm_name(last_name) = 'chenpark' and app.norm_name(first_name) like 'lil%'`)).n, 1);

  // A parent can't re-add a child already linked to them.
  await as('u-p06');
  await rejects(`select * from request_child('Lily', 'Chen-Park', 1, null, null, 'mother')`, /already linked to your account/);
});

test('forms: teachers, coaches and the office send them; parents sign for each child; senders see who has', async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const ava = await uid('u-s01');
  const told = async (who: string, form: string) => {
    await as(who);
    return (await rows(`select title || ' | ' || body as t from my_notifications() where data->>'formId' = '${form}' order by created_at`)).map((n) => n.t);
  };
  const questions = JSON.stringify([
    { kind: 'yes_no', prompt: 'May your child ride the bus?', required: true },
    { kind: 'text', prompt: 'Allergies or medicines?' },
    { kind: 'choice', prompt: 'Can you chaperone?', options: ['Yes', 'No', 'Maybe', 'No '] },
  ]);
  const send = (audience: string, target: string, q = questions, due = 'app.school_today() + 5', link = "'https://www.example.org/zoo.pdf'") =>
    `select * from form_send('Zoo field trip', 'We leave at 9 and are back by 2.', ${link}, ${due}, '${audience}', ${target}, '${q}'::jsonb)`;
  const section = `'eng10-p3', null, null`;

  // Only faculty and staff send, a teacher only to the classes they lead, and only the office to grades or the school.
  await as('u-p01');
  await rejects(send('section', section), /Faculty and staff send forms/);
  await as('u-sci');
  await rejects(send('section', section), /classes you teach/);
  await as('u-eng');
  await rejects(send('grades', `null, null, array[10]`), /permission/);
  await rejects(send('school', `null, null, null`), /permission/);
  await rejects(send('section', section, JSON.stringify(Array.from({ length: 11 }, () => ({ kind: 'text', prompt: 'Hi?' })))), /up to 10 questions/);
  await rejects(send('section', section, JSON.stringify([{ kind: 'choice', prompt: 'Pick', options: ['Only one'] }])), /2 to 10 choices/);
  await rejects(send('section', section, questions, 'app.school_today() - 1'), /due date from today on/);
  await rejects(send('section', section, questions, 'app.school_today() + 5', "'http://example.org'"), /https/);

  // Jennifer sends to her class: its five students, each question checked and numbered; each parent is told once.
  const trip = await one(send('section', section));
  assert.deepEqual(trip.questions.map((q: any) => [q.id, q.kind, q.required]), [['q1', 'yes_no', true], ['q2', 'text', false], ['q3', 'choice', false]]);
  assert.deepEqual(trip.questions[2].options, ['Yes', 'No', 'Maybe']);
  await asSuper();
  assert.equal(Number((await one(`select count(*) as n from form_recipients where form_id = '${trip.id}'`)).n), 5);
  assert.deepEqual(await told('u-p01', trip.id), [`📝 Zoo field trip | Please read and sign by ${(await one(`select to_char(app.school_today() + 5, 'Dy, Mon FMDD') as d`)).d}.`]);
  assert.deepEqual(await told('u-p05', trip.id), [], 'her child is not in the class');
  assert.deepEqual(await told('u-gran', trip.id), [], 'Family accounts are not parents');

  // Rosa sees it for Ava; parents of other children and Family accounts see nothing.
  await as('u-p01');
  const mine = (await one(`select my_forms() as f`)).f;
  assert.deepEqual(mine.map((f: any) => [f.title, f.sentTo, f.author, f.children.map((c: any) => [c.name, c.response])]),
    [['Zoo field trip', 'English 10 – Period 3', 'Jennifer Taylor', [['Ava', null]]]]);
  for (const who of ['u-p05', 'u-gran']) {
    await as(who);
    assert.deepEqual((await one(`select my_forms() as f`)).f, [], who);
    assert.equal((await rows(`select 1 from forms`)).length, 0, who);
  }
  // Ava reads the form sent for her in her read-only Folder: only whether her parents have answered, and she can't remove it.
  await as('u-s01');
  assert.deepEqual((await one(`select my_forms() as f`)).f.map((f: any) => [f.title, f.readOnly, f.removedAt, f.children]),
    [['Zoo field trip', true, null, [{ studentId: ava, name: 'Ava', response: null, payment: null, answeredAt: null }]]]);
  assert.equal((await rows(`select 1 from forms`)).length, 1, 'the form itself');
  assert.equal((await rows(`select 1 from form_recipients`)).length, 1, 'her own row only');
  await rejects(`select form_remove('${trip.id}')`, /isn't in your folder/);

  // Rosa signs for Ava: required answers, valid choices and a typed name; only for her own child.
  await as('u-p01');
  const sign = (student: string, agree: boolean, answers: object, name = 'Rosa Reyes') =>
    `select * from form_sign('${trip.id}', '${student}', ${agree}, '${JSON.stringify(answers)}'::jsonb, '${name}')`;
  await rejects(sign(ava, true, { q2: 'None' }), /Please answer "May your child ride the bus\?"/);
  await rejects(sign(ava, true, { q1: 'maybe' }), /yes or no/);
  await rejects(sign(ava, true, { q1: 'yes', q3: 'Sometimes' }), /Pick one of the choices/);
  await rejects(sign(ava, true, { q1: 'yes' }, ' '), /Type your full name/);
  await rejects(sign(await uid('u-s05'), true, { q1: 'yes' }), /Only a parent of a student/);
  assert.equal((await one(sign(ava, false, {}))).agreed, false, 'declining needs no answers');
  const signed = await one(sign(ava, true, { q1: 'yes', q3: 'Maybe', extra: 'dropped' }));
  assert.deepEqual([signed.agreed, signed.answers, signed.signature], [true, { q1: 'yes', q3: 'Maybe' }, 'Rosa Reyes'], 'signing again replaces it');
  await rejects(`insert into form_responses (form_id, student_id, agreed, signature) values ('${trip.id}', '${ava}', true, 'x')`, /permission denied/);
  // Ava sees that it was answered, never the answers, signature or payment, and can't sign it herself.
  await as('u-s01');
  const forAva = (await one(`select my_forms() as f`)).f[0].children[0];
  assert.ok(forAva.answeredAt, 'answered');
  assert.deepEqual([forAva.response, forAva.payment], [null, null]);
  assert.equal((await rows(`select 1 from form_responses`)).length, 0);
  await rejects(sign(ava, true, { q1: 'yes' }, 'Ava Reyes'), /Only a parent of a student/);
  await as('u-gran');
  await rejects(sign(ava, true, { q1: 'yes' }, 'June Reyes'), /Only a parent of a student/);

  // Jennifer sees who has signed; another teacher sees nothing.
  await as('u-eng');
  const status = (await one(`select form_status('${trip.id}') as s`)).s;
  assert.equal(status.students.length, 5);
  const avaRow = status.students.find((s: any) => s.studentId === ava);
  assert.deepEqual([avaRow.response.agreed, avaRow.hasParent], [true, true]);
  assert.match(avaRow.response.signedBy, / Reyes$/, "Rosa's name (an earlier test renamed her)");
  assert.equal(status.students.filter((s: any) => !s.response).length, 4);
  assert.deepEqual((await one(`select sent_forms() as f`)).f.map((f: any) => [f.title, f.students, f.agreed, f.declined]), [['Zoo field trip', 5, 1, 0]]);
  await as('u-sci');
  assert.equal((await one(`select form_status('${trip.id}') as s`)).s, null);
  assert.deepEqual((await one(`select sent_forms() as f`)).f, []);
  await rejects(`select form_remind('${trip.id}')`, /Only whoever sent/);

  // A reminder goes to the parents still to sign (not Rosa), at most once an hour.
  await asSuper();
  const waiting = Number((await one(`select count(distinct g.guardian_id) as n from form_recipients r join guardians g on g.student_id = r.student_id
    where r.form_id = '${trip.id}' and r.student_id <> '${ava}' and not app.is_family(g.guardian_id)`)).n);
  assert.ok(waiting >= 4);
  await as('u-eng');
  assert.equal((await one(`select form_remind('${trip.id}') as n`)).n, waiting);
  await rejects(`select form_remind('${trip.id}')`, /less than an hour ago/);
  assert.equal((await told('u-p01', trip.id)).length, 1);
  assert.match((await told('u-p02', trip.id)).at(-1)!, /^📝 Reminder: Zoo field trip/);

  // Closing stops signatures; only the sender closes.
  await as('u-sci');
  await rejects(`select form_close('${trip.id}')`, /Only whoever sent/);
  await as('u-eng');
  await one(`select form_close('${trip.id}')`);
  await as('u-p01');
  await rejects(sign(ava, false, {}), /closed/);

  // The office (forms.send, authenticator-verified) sends to grades and sees every form.
  await asSuper();
  await db.exec(`update profiles set grade = 10 where id = ${id('u-s02')}`);
  const tenth = Number((await one(`select count(*) as n from profiles where school_role = 'student' and grade = 10`)).n);
  await as('u-ap');
  await rejects(send('grades', `null, null, array[10]`), /MFA_REQUIRED/);
  await as('u-ap', true);
  const handbook = await one(send('grades', `null, null, array[10]`, '[]'));
  await asSuper();
  assert.equal(Number((await one(`select count(*) as n from form_recipients where form_id = '${handbook.id}'`)).n), tenth);
  await as('u-ap', true);
  assert.deepEqual((await one(`select sent_forms() as f`)).f.map((f: any) => f.sentTo).sort(), ['10th grade', 'English 10 – Period 3']);
  assert.equal((await one(`select form_status('${trip.id}') as s`)).s.students.length, 5);

  // A coach sends a release to the students registered for their activity season.
  await as('u-admin', true);
  const robotics = await one(`select * from sport_save(null, 'Robotics Club', '🤖', '', 'clubs')`);
  await one(`select sport_set_coach('${robotics.id}', ${id('u-vbcoach')}, true)`);
  await as('u-vbcoach');
  const season = await one(`select * from season_save(null, '${robotics.id}', 'Fall 2026', app.school_today() - 1, app.school_today() + 40,
    app.school_today() - 1, app.school_today() + 5, null, null)`);
  await as('u-p01');
  const reg = await one(`select * from sport_register('${season.id}', '${ava}')`);
  await as('u-vbcoach');
  await one(`select * from sport_decide('${reg.id}', true)`);
  const release = await one(send('season', `null, '${season.id}', null`, '[]'));
  await asSuper();
  assert.deepEqual((await rows(`select student_id from form_recipients where form_id = '${release.id}'`)).map((r) => r.student_id), [ava]);
  await as('u-eng');
  await rejects(send('season', `null, '${season.id}', null`, '[]'), /activities you coach or direct/);
  await as('u-p01');
  const forms = (await one(`select my_forms() as f`)).f.map((f: any) => `${f.sentTo}: ${f.status}`);
  assert.ok(forms.includes('English 10 – Period 3: closed') && forms.includes('Robotics Club · Fall 2026: open'), forms.join('; '));
});

test('form fees: the sender records who paid, how and where it was handed in; parents see their own', async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const ava = await uid('u-s01');
  const send = (fee: string) => `select * from form_send('Science museum', 'Bus and admission.', null, app.school_today() + 7, 'section',
    'eng10-p3', null, null, '[]'::jsonb, ${fee})`;
  const pay = (form: string, student: string, cents: number, method: string, where: string, on = 'app.school_today()', note = '') =>
    `select * from form_record_payment('${form}', '${student}', ${cents}, '${method}', '${where}', ${on}, '${note}')`;

  await as('u-eng');
  await rejects(send('0'), /fee in dollars/);
  const museum = await one(send('2500'));
  assert.equal(museum.fee_cents, 2500);
  const free = await one(send('null'));

  // Only the sender records payments, for students the form went to, with how, where and when.
  for (const who of ['u-p01', 'u-sci']) {
    await as(who);
    await rejects(pay(museum.id, ava, 2500, 'cash', 'Front office'), /Only whoever sent/);
  }
  await as('u-eng');
  await rejects(pay(free.id, ava, 2500, 'cash', 'Front office'), /no fee/);
  await rejects(pay(museum.id, await uid('u-s05'), 2500, 'cash', 'Front office'), /didn't go to that student/);
  await rejects(pay(museum.id, ava, 0, 'cash', 'Front office'), /amount paid/);
  await rejects(pay(museum.id, ava, 2500, 'venmo', 'Front office'), /how it was paid/);
  await rejects(pay(museum.id, ava, 2500, 'cash', ' '), /where it was handed in/);
  await rejects(pay(museum.id, ava, 2500, 'cash', 'Front office', 'app.school_today() + 1'), /future/);
  const cash = await one(pay(museum.id, ava, 2500, 'cash', 'Front office'));
  assert.deepEqual([cash.method, cash.delivered_to, cash.amount_cents], ['cash', 'Front office', 2500]);

  // Rosa is told once; correcting it to a check doesn't tell her again.
  const told = async () => {
    await as('u-p01');
    return (await rows(`select title || ' | ' || body as t from my_notifications() where data->>'formId' = '${museum.id}' and title like '💵%'`)).map((n) => n.t);
  };
  assert.deepEqual(await told(), ['💵 Science museum | Payment received for Ava: $25.00 (cash).']);
  await as('u-eng');
  await one(pay(museum.id, ava, 2500, 'check', 'Mrs. Taylor', 'app.school_today()', 'Check #1042'));
  assert.equal((await told()).length, 1);

  // Rosa sees Ava's payment (not the sender's note); the sender sees everything and the totals.
  await as('u-p01');
  const mine = (await one(`select my_forms() as f`)).f.find((f: any) => f.id === museum.id);
  assert.equal(mine.feeCents, 2500);
  assert.deepEqual(mine.children[0].payment, { amountCents: 2500, method: 'check', deliveredTo: 'Mrs. Taylor', receivedOn: mine.children[0].payment.receivedOn });
  await as('u-eng');
  const row = (await one(`select form_status('${museum.id}') as s`)).s.students.find((x: any) => x.studentId === ava);
  assert.deepEqual([row.payment.method, row.payment.note, row.payment.recordedBy], ['check', 'Check #1042', 'Jennifer Taylor']);
  const sent = (await one(`select sent_forms() as f`)).f.find((f: any) => f.id === museum.id);
  assert.deepEqual([sent.paid, sent.collectedCents], [1, 2500]);

  // Other families see no payments; nobody writes them directly; a mistake can be removed.
  await as('u-p05');
  assert.equal((await rows(`select 1 from form_payments`)).length, 0);
  await rejects(`insert into form_payments (form_id, student_id, amount_cents, method, delivered_to, received_on)
    values ('${museum.id}', '${ava}', 1, 'cash', 'x', current_date)`, /permission denied/);
  await as('u-eng');
  await one(`select form_clear_payment('${museum.id}', '${ava}')`);
  assert.equal((await one(`select form_status('${museum.id}') as s`)).s.students.find((x: any) => x.studentId === ava).payment, null);
});

test("my_access: isDirector is always true or false, and every reply passes the app's check", async () => {
  for (const [who, mfa, director] of [['u-p01', false, false], ['u-eng', false, false], ['u-ap', true, false], ['u-admin', true, true]] as const) {
    await as(who, mfa);
    const a = (await one(`select my_access() as a`)).a;
    assert.equal(a.isDirector, director, `${who}: a boolean, not null`);
    assert.doesNotThrow(() => accessSchema.parse(a), who);
  }
});

test('deleting accounts: nobody deletes someone else\'s account from the app', async () => {
  await asSuper();
  assert.ok(!(await one(`select 'people.delete' = any (app.tier_permissions('director')) as ok`)).ok, 'not a director power');
  assert.equal((await rows(`select 1 from permission_catalog() where key = 'people.delete'`)).length, 0, 'not in the list');
  assert.equal((await rows(`select 1 from admin_roles where 'people.delete' = any (permissions)`)).length, 0);
  // Directors, in an authenticator-verified session, can't either: the function isn't theirs to call.
  await as('u-admin', true);
  await rejects(`select admin_delete_user(${id('u-p06')})`, /permission denied/);
  await rejects(`select admin_set_access(${id('u-p01')}, null, array['people.delete'])`, /can't be granted/);
  await asSuper();
  assert.equal((await rows(`select 1 from profiles where id = ${id('u-p06')}`)).length, 1, 'still there');
});

test('people & access: a parent holds an admin role (IT), keeps it as a parent, and admin_person shows one person', async () => {
  await as('u-admin', true);
  await one(`select admin_set_access(${id('u-p01')}, 'it', '{}')`);
  await as('u-p01', true);
  assert.ok((await one(`select 'feedback.triage' = any (app.permissions()) as ok`)).ok, 'IT powers as a parent');
  await as('u-admin', true);
  await one(`select admin_update_profile(${id('u-p01')}, 'parent', null)`);
  assert.equal((await one(`select admin_tier from profiles where id = ${id('u-p01')}`)).admin_tier, 'it', 'kept');
  const p = (await one(`select admin_person(${id('u-p01')}) as p`)).p;
  assert.equal(p.adminTier, 'it');
  assert.ok(Array.isArray(p.children) && Array.isArray(p.coaches) && Array.isArray(p.parents));
  // Never students or Family accounts; the whitelist allows a parent with an admin role too.
  const kid = (await one(`select student_id from guardians limit 1`)).student_id;
  await rejects(`select admin_set_access('${kid}', 'it', '{}')`, /never students/);
  await one(`select allowed_email_save('it.parent@example.com', 'It', 'Parent', 'parent', 'it')`);
  await rejects(`select allowed_email_save('fam@example.com', 'F', 'A', 'family', 'it')`, /Only faculty, staff and parents/);
  await as('u-p02', true);
  await rejects(`select admin_person(${id('u-p01')})`, /permission/);
  await as('u-admin', true);
  await one(`select admin_set_access(${id('u-p01')}, null, '{}')`);
  await one(`select allowed_email_remove('it.parent@example.com')`);
});

test('app admin: every director permission, an Admin account, counts as a director, given only from the database', async () => {
  await asSuper();
  const perms = async (r: string) => (await one(`select permissions from admin_roles where id = '${r}'`)).permissions.slice().sort();
  assert.deepEqual(await perms('app_admin'), await perms('director'), 'a new permission goes to both');
  // Never in the app, even by a director.
  await as('u-admin', true);
  await rejects(`select admin_set_access(${id('u-p01')}, 'app_admin', '{}')`, /from the database/);
  await rejects(`select allowed_email_save('aa@example.com', 'A', 'A', 'admin', 'app_admin')`, /from the database/);

  await asSuper();
  await db.exec('begin');
  try {
    // A parent given it becomes an Admin account with everything, and keeps their children.
    const kids = (await rows(`select 1 from guardians where guardian_id = ${id('u-p01')}`)).length;
    await db.exec(`update profiles set admin_tier = 'app_admin' where id = ${id('u-p01')}`);
    assert.equal((await one(`select school_role from profiles where id = ${id('u-p01')}`)).school_role, 'admin');
    assert.equal((await rows(`select 1 from guardians where guardian_id = ${id('u-p01')}`)).length, kids);
    await as('u-p01', true);
    assert.ok((await one(`select app.is_director() and app.has_permission('admins.manage') and app.is_staff() as ok`)).ok);
    assert.equal((await one(`select my_access() as a`)).a.roleName, 'App Admin');
    await as('u-p01');
    assert.ok(!(await one(`select app.has_permission('people.view') as ok`)).ok, 'still needs the authenticator');

    // The only director may become App Admin; the last App Admin or director can't be removed.
    await asSuper();
    await db.exec(`update profiles set admin_tier = null where admin_tier = 'director' and id <> ${id('u-admin')};
                   update profiles set admin_tier = 'app_admin' where id = ${id('u-admin')};
                   update profiles set admin_tier = null where id = ${id('u-p01')}`);
    await rejects(`update profiles set admin_tier = null where id = ${id('u-admin')}`, /at least one director/);
  } finally {
    await db.exec('rollback');
    await asSuper();
  }
});

test('critical alerts: the roll call leaves out staff without a login', async () => {
  await asSuper();
  await db.exec(`insert into profiles (id, first_name, last_name, school_role, managed)
    values ('aaaaaaaa-0000-4000-8000-000000000035', 'No', 'Login', 'teacher', true)`);
  await as('u-admin', true);
  const alert = await one(`select * from critical_alert_send('weather', 'Severe weather: shelter in place', 'Move to the hallways.')`);
  const roll = (await one(`select critical_alert_status('${alert.id}') as s`)).s as { id: string; role: string }[];
  assert.ok(roll.length > 0 && roll.every((r) => ['admin', 'teacher', 'staff'].includes(r.role)));
  assert.ok(!roll.some((r) => r.id === 'aaaaaaaa-0000-4000-8000-000000000035'), 'no login, never asked');
  assert.ok(roll.some((r) => r.role === 'teacher'), 'teachers with a login still are');
  await one(`select critical_alert_end('${alert.id}', 'All clear.')`);
  await asSuper();
  await db.exec(`delete from profiles where id = 'aaaaaaaa-0000-4000-8000-000000000035'`);
});

test('dress-up days: everyone reads them; only school calendar editors add, change and remove them', async () => {
  await db.exec(`set role anon`);
  const week = await rows(`select title, grade_from, grade_to from dress_days where week = 'Spirit Week' order by on_date, title`);
  assert.deepEqual(week.map((d) => d.title),
    ['Mismatch Monday', 'Team Tuesday', 'Western Wednesday', 'Character Day', 'Twinning Thursday', 'Royal Fun Friday']);
  assert.deepEqual([week[3].grade_from, week[3].grade_to], [-3, 5], 'Character Day is K2–5th');
  await rejects(`select dress_day_save(null, 'x', '2026-11-02', 'x')`, /permission denied/);

  await as('u-p01');
  await rejects(`select dress_day_save(null, 'Spirit Week', '2026-11-02', 'Pajama Day')`, /permission/);
  await rejects(`insert into dress_days (on_date, title) values ('2026-11-02', 'x')`, /permission denied/);
  await as('u-ap');
  await rejects(`select dress_day_save(null, null, '2026-11-02', 'Pajama Day')`, /MFA_REQUIRED/);

  await as('u-ap', true);
  await rejects(`select dress_day_save(null, null, '2026-11-02', ' ')`, /Give the day a name/);
  await rejects(`select dress_day_save(null, null, '2026-11-02', 'Pajama Day', '', 3, null)`, /both the first and last grade/);
  const id = (await one(`select dress_day_save(null, 'Cozy Week', '2026-11-02', 'Pajama Day', 'Pajamas!', 0, 5) as id`)).id;
  await one(`select dress_day_save('${id}', 'Cozy Week', '2026-11-03', 'Pajama Day', 'Comfy pajamas', 0, 5)`);
  assert.deepEqual(await one(`select on_date::text as d, details from dress_days where id = '${id}'`), { d: '2026-11-03', details: 'Comfy pajamas' });
  await one(`select dress_day_delete('${id}')`);
  assert.equal((await rows(`select 1 from dress_days where id = '${id}'`)).length, 0);
  await asSuper();
  assert.equal((await rows(`select 1 from audit_log where action like 'dress_day.%' and target_id = '${id}'`)).length, 3);
});

test('Royal News: everyone reads the archive; push.send holders add and remove issues', async () => {
  await db.exec(`set role anon`);
  const first = await one(`select title, sent_on::text as d, jsonb_array_length(blocks) as n from newsletters order by sent_on desc limit 1`);
  assert.deepEqual([first.title, first.d], ['Royals News', '2026-10-23']);
  assert.ok(first.n > 5);

  const blocks = `'[{"kind":"heading","text":"Welcome back"}]'::jsonb`;
  await as('u-p01');
  await rejects(`select newsletter_save('https://app.smore.com/n/abc12', 'Royals News', '2026-08-10', ${blocks})`, /permission/);
  await rejects(`insert into newsletters (title, sent_on, source_url, blocks) values ('x', current_date, 'https://app.smore.com/n/x', '[]')`, /permission denied/);
  await as('u-ap', true);
  await rejects(`select newsletter_save('https://evil.com/n/abc12', 'x', '2026-08-10', ${blocks})`, /Smore link/);
  await rejects(`select newsletter_save('https://app.smore.com/n/abc12', 'x', '2026-08-10', '[]')`, /nothing in it/);
  const id = (await one(`select newsletter_save('https://app.smore.com/n/abc12', 'Royals News', '2026-08-10', ${blocks}) as id`)).id;
  const again = (await one(`select newsletter_save('https://app.smore.com/n/abc12', 'Royals News', '2026-08-11', ${blocks}) as id`)).id;
  assert.equal(again, id, 'adding the same link again refreshes that issue');
  assert.equal((await one(`select sent_on::text as d from newsletters where id = '${id}'`)).d, '2026-08-11');
  await one(`select newsletter_delete('${id}')`);
  assert.equal((await rows(`select 1 from newsletters where id = '${id}'`)).length, 0);
});

test('student logins: parents (or the office) give a child a login with their email; it keeps the child\'s profile', async () => {
  await as('u-admin', true);
  const kid = (await one(`select admin_create_student('Winry', 'Logan', 1, '2019-03-03', ${id('u-p03')}, 'mother') as id`)).id;
  await asSuper();
  const linked = (await rows(`select 1 from guardians where student_id = '${kid}'`)).length;

  // Only the child's parents or the office (with the authenticator); never with an email already in use.
  await as('u-p02');
  await rejects(`select student_login_request('${kid}', 'winry@example.com')`, /permission/);
  await as('u-p03');
  await rejects(`select student_login_request('${kid}', 'not an email')`, /email address Winry/);
  await rejects(`select student_login_request('${kid}', 'U-P01@demo.khroyals.test')`, /already has a KH Royals account/);
  await rejects(`select student_login_request(${id('u-p01')}, 'x@example.com')`, /permission/);
  const req = (await one(`select student_login_request('${kid}', ' Winry@Example.com ') as r`)).r;
  assert.deepEqual([req.email, req.firstName], ['winry@example.com', 'Winry']);
  assert.equal((await one(`select student_login_status('${kid}') as s`)).s.hasLogin, false);

  // The student-login function creates the login with the child's id: the same profile, now with a login.
  await asSuper();
  await db.exec(`insert into auth.users (id, email) values ('${kid}', 'winry@example.com')`);
  const p = await one(`select first_name, school_role, managed, grade from profiles where id = '${kid}'`);
  assert.deepEqual([p.first_name, p.school_role, p.managed, p.grade], ['Winry', 'student', false, 1]);
  assert.equal((await rows(`select 1 from guardians where student_id = '${kid}'`)).length, linked, 'still linked to the parents');
  assert.equal((await one(`select email from profile_private where id = '${kid}'`)).email, 'winry@example.com');
  assert.match((await one(`select body from app.email_queue where to_email = 'winry@example.com'`)).body, /Hi Winry,[\s\S]*6-digit code/);
  await as('u-p03');
  assert.equal((await one(`select student_login_status('${kid}') as s`)).s.hasLogin, true);
  await rejects(`select student_login_request('${kid}', 'other@example.com')`, /already has a login/);
  await as('u-p02');
  assert.equal((await one(`select student_login_status('${kid}') as s`)).s, null, 'other parents see nothing');

  // Taking it away: no more login, but Winry stays on the roster with her parents.
  await as('u-p03');
  await one(`select student_login_remove('${kid}')`);
  await asSuper();
  assert.equal((await rows(`select 1 from auth.users where id = '${kid}'`)).length, 0);
  assert.equal((await one(`select managed from profiles where id = '${kid}'`)).managed, true);
  assert.equal((await rows(`select 1 from guardians where student_id = '${kid}'`)).length, linked);

  // The office can do it too (with the authenticator).
  await as('u-ap');
  await rejects(`select student_login_request('${kid}', 'winry2@example.com')`, /MFA_REQUIRED/);
  await as('u-ap', true);
  assert.equal((await one(`select student_login_request('${kid}', 'winry2@example.com') as r`)).r.email, 'winry2@example.com');
});

test('photo gallery: staff post albums everyone approved can see; only the poster, album creator or gallery.manage remove', async () => {
  await asSuper();
  const events = (await one(`select id from gallery_categories where name = 'Events'`)).id;
  await as('u-eng');
  const album = (await one(`select gallery_album_save(null, 'Fall Fest 2026', 'Bounce houses and face painting', '2026-10-30', false, '${events}') as id`)).id;
  const me = (await one(`select auth.uid()::text as u`)).u;
  assert.equal((await one(`select gallery_add_photos('${album}', '[{"path":"${me}/a.jpg","width":1600,"height":1200,"caption":"Dunk tank"},{"path":"${me}/b.jpg","width":1200,"height":1600}]') as n`)).n, 2);
  await rejects(`select gallery_add_photos('${album}', '[{"path":"someone-else/c.jpg","width":1,"height":1}]')`, /own folder/);
  await rejects(`select gallery_album_save(null, 'x', '', null, true, '${events}')`, /permission/);  // telling everyone needs push.send

  // Everyone approved sees it: parents, students, family; not people still waiting for approval.
  for (const u of ['u-p01', 'u-s01']) {
    await as(u);
    assert.equal((await rows(`select 1 from gallery_photos where album_id = '${album}'`)).length, 2, u);
    await rejects(`select gallery_album_save(null, 'Mine', '', null, false, '${events}')`, /Only staff/);
  }
  await rejects(`insert into gallery_albums (title) values ('x')`, /permission denied/);

  // Another teacher removes someone's photo only with a reason, and not the album; the poster removes their own;
  // gallery.manage removes the album.
  await as('u-sci');
  const photo = (await one(`select id from gallery_photos where album_id = '${album}' and caption = 'Dunk tank'`)).id;
  await rejects(`select gallery_photo_delete('${photo}')`, /Choose why/);
  await rejects(`select gallery_album_delete('${album}')`, /albums you started/);
  await as('u-eng');
  assert.equal((await one(`select gallery_photo_delete('${photo}') as p`)).p, `${me}/a.jpg`);
  await as('u-ap', true);
  const news = (await one(`select gallery_album_save('${album}', 'Fall Fest 2026', 'Updated', '2026-10-30', true, '${events}') as id`)).id;
  assert.equal(news, album);
  await asSuper();
  assert.equal((await one(`select data->>'albumId' as a from notifications where data ? 'albumId' order by created_at desc limit 1`)).a, album);
  await as('u-ap', true);
  assert.deepEqual((await one(`select gallery_album_delete('${album}') as p`)).p, [`${me}/b.jpg`]);
  assert.equal((await rows(`select 1 from gallery_albums where id = '${album}'`)).length, 0);
});

test('photo gallery: categories, and staff-only albums hidden (files too) until shown to everyone', async () => {
  await asSuper();
  const sports = (await one(`select id from gallery_categories where name = 'Sports'`)).id;
  await as('u-eng');
  await rejects(`select gallery_album_save(null, 'Volleyball', '', '2026-10-20')`, /Pick a category/);
  const album = (await one(`select gallery_album_save(null, 'Volleyball senior night', '', '2026-10-20', false, '${sports}', 'staff') as id`)).id;
  const me = (await one(`select auth.uid()::text as u`)).u;
  await one(`select gallery_add_photos('${album}', '[{"path":"${me}/v.jpg","width":10,"height":10,"caption":"Final point"}]')`);
  await asSuper();
  await db.exec(`insert into storage.objects (bucket_id, name, owner) values ('gallery', '${me}/v.jpg', '${me}'), ('gallery', '${me}/v_t.jpg', '${me}')`);

  // Staff only: other staff see it; parents and students see nothing, not even the files.
  await as('u-sci');
  assert.equal((await rows(`select 1 from gallery_photos where album_id = '${album}'`)).length, 1);
  for (const u of ['u-p01', 'u-s01']) {
    await as(u);
    assert.equal((await rows(`select 1 from gallery_albums where id = '${album}'`)).length, 0, u);
    assert.equal((await rows(`select 1 from gallery_photos where album_id = '${album}'`)).length, 0, u);
    assert.equal((await rows(`select 1 from storage.objects where bucket_id = 'gallery' and name like '${me}/v%'`)).length, 0, u);
  }
  await as('u-ap', true);
  await rejects(`select gallery_album_save('${album}', 'Volleyball senior night', '', '2026-10-20', true, '${sports}', 'staff')`, /before letting everyone know/);

  // Shown to everyone: parents see the album, the photo and both files.
  await as('u-eng');
  await one(`select gallery_album_save('${album}', 'Volleyball senior night', '', '2026-10-20', false, '${sports}', 'everyone')`);
  await as('u-p01');
  assert.equal((await rows(`select 1 from gallery_photos where album_id = '${album}' and caption ilike '%final%'`)).length, 1);
  assert.equal((await rows(`select 1 from storage.objects where bucket_id = 'gallery' and name like '${me}/v%'`)).length, 2);
  assert.ok((await rows(`select name from gallery_categories`)).length >= 8);

  // Categories: only gallery.manage adds or removes; removing one moves its albums.
  await rejects(`select gallery_category_save(null, 'Robotics')`, /permission/);
  await as('u-eng');
  await rejects(`select gallery_category_save(null, 'Robotics')`, /permission/);
  await as('u-ap', true);
  const robotics = (await one(`select gallery_category_save(null, 'Robotics', '🤖') as id`)).id;
  await rejects(`select gallery_category_save(null, 'robotics')`, /already/);
  await one(`select gallery_album_save('${album}', 'Volleyball senior night', '', '2026-10-20', false, '${robotics}', 'everyone')`);
  await rejects(`select gallery_category_delete('${robotics}', '${robotics}')`, /move to/);
  await one(`select gallery_category_delete('${robotics}', '${sports}')`);
  assert.equal((await one(`select category_id from gallery_albums where id = '${album}'`)).category_id, sports);
  await one(`select gallery_album_delete('${album}')`);
});

test('school check-in and check-out: the office records them, only to someone on the pickup list; parents hear', async () => {
  await asSuper();
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const [ava, rosa, other] = [await uid('u-s01'), await uid('u-p01'), await uid('u-p02')];
  const told = async () => { await asSuper(); return rows(`select title, body from notifications where user_id = '${rosa}' and data ? 'schoolCheckId' order by created_at`); };
  assert.ok((await rows(`select 1 from permission_catalog() where key = 'checkin.manage'`)).length === 1);
  for (const role of ['director', 'administrator', 'office']) {
    assert.ok((await one(`select permissions from admin_roles where id = '${role}'`)).permissions.includes('checkin.manage'), role);
  }

  await as('u-sci');
  await rejects(`select school_check('${ava}', 'in', null, 'late')`, /permission/);
  await as('u-admin');
  await rejects(`select school_check('${ava}', 'in', null, 'late')`, /MFA_REQUIRED/);
  await as('u-admin', true);
  await rejects(`select school_check('${rosa}', 'in')`, /Choose a student/);
  await rejects(`select school_check('${ava}', 'sideways')`, /check in or check out/);
  await one(`select school_check('${ava}', 'in', null, 'late') as id`);
  await rejects(`select school_check('${ava}', 'out')`, /Choose who is taking/);
  await rejects(`select school_check('${ava}', 'out', '${other}', 'appointment')`, /isn't on .*pickup list/);
  const out = (await one(`select school_check('${ava}', 'out', '${rosa}', 'appointment', 'Dentist') as id`)).id;

  const notes = await told();
  assert.equal(notes.length, 2);
  assert.match(notes[0].title, /checked in at school/);
  assert.match(notes[0].body, /Late arrival/);
  assert.match(notes[1].title, /checked out of school/);
  assert.match(notes[1].body, /with .* · Appointment/);

  await as('u-admin', true);
  const found = (await one(`select checkin_students('${(await one(`select first_name from profiles where id = '${ava}'`)).first_name}') as s`)).s;
  assert.equal(found.find((s: any) => s.id === ava).status, 'out', 'where Ava stands today');
  const today = (await one(`select checkin_today() as t`)).t;
  assert.deepEqual(today.slice(0, 2).map((c: any) => c.kind), ['out', 'in'], 'newest first');
  assert.equal(today[0].note, 'Dentist');

  // Parents see their own child's; nobody else does.
  await as('u-p01');
  assert.equal((await rows(`select 1 from school_checks where student_id = '${ava}'`)).length, 2);
  await as('u-p02');
  assert.equal((await rows(`select 1 from school_checks`)).length, 0);
  await rejects(`select checkin_today()`, /permission/);

  // An approved pickup person for today may take her; a mis-tap can be undone, today only.
  await asSuper();
  await db.exec(`insert into pickup_authorizations (student_id, person_id, relationship) values ('${ava}', '${other}', 'family_friend')`);
  await as('u-admin', true);
  const withFriend = (await one(`select school_check('${ava}', 'out', '${other}', 'family') as id`)).id;
  await one(`select school_check_undo('${withFriend}')`);
  await rejects(`select school_check_undo('${withFriend}')`, /Only today's/);
  await asSuper();
  await db.exec(`update school_checks set day = day - 1 where id = '${out}'`);
  await as('u-admin', true);
  await rejects(`select school_check_undo('${out}')`, /Only today's/);

  await asSuper();
  await db.exec(`delete from pickup_authorizations where student_id = '${ava}' and person_id = '${other}';
    delete from school_checks; delete from notifications where data ? 'schoolCheckId' or data ? 'classAttendance'`);
});

test('the display where children line up: in line, on the way or not yet, and only the ones still to be picked up', async () => {
  await asSuper();
  await db.exec('begin');
  try {
    const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
    const [ava, liv] = [await uid('u-s01'), await uid('u-s02')];
    await db.exec(`update app.settings set value = app.school_today()::text where key = 'carline_open_on';
      delete from carline_pickups where day = app.school_today(); delete from carline_on_way; delete from class_attendance where day = app.school_today();
      delete from school_checks where day = app.school_today(); delete from checkout_lists; delete from dismissals where day = app.school_today();
      delete from extended_care; delete from absence_reports; delete from sport_registrations`);
    const { id: sec } = await one(`select r.id from rosters r join roster_members m on m.roster_id = r.id where r.kind = 'section' and m.profile_id = '${ava}' limit 1`);
    const { grade } = await one(`select grade from profiles where id = '${ava}'`);
    const inside = async (args = `'${sec}'`) => { await as('u-sci'); return (await one(`select carline_inside(${args}) as r`)).r as any[]; };
    const state = async () => (await inside()).find((r) => r.id === ava)?.state;
    const refused = async (q: string, re: RegExp) => { await db.exec('savepoint s'); await assert.rejects(rows(q), re); await db.exec('rollback to savepoint s'); };

    // Staff only, for a class or some grades: never everyone at once by leaving both out.
    for (const who of ['u-p01', 'u-s01']) { await as(who); await refused(`select carline_inside('${sec}')`, /for school staff/); }
    await as('u-sci');
    await refused('select carline_inside()', /Choose a class/);
    await refused(`select carline_inside('${sec}', array[3])`, /Choose a class/);
    await asSuper();
    const inClass = (await one(`select count(*)::int as n from roster_members m join profiles p on p.id = m.profile_id where m.roster_id = '${sec}' and p.school_role = 'student'`)).n;
    const all = await inside();
    assert.equal(all.length, inClass);
    assert.ok(all.every((r) => r.state === 'none'));
    assert.deepEqual(Object.keys(all[0]).sort(), ['eta', 'grade', 'id', 'name', 'number', 'since', 'state'], 'never who is coming, or in what');
    const byGrade = await inside(`null, array[${grade}]`);
    assert.ok(byGrade.some((r) => r.id === ava) && byGrade.every((r) => r.grade === grade));

    // Not yet, on the way, in line, and gone once picked up (back if that was a mistake).
    await as('u-p01');
    await one(`select carline_on_my_way(null, now() + interval '6 minutes', 'estimate')`);
    assert.equal(await state(), 'coming');
    await as('u-p01');
    const pickup = (await one(`select id from carline_announce(null, ${AT})`)).id;
    assert.equal(await state(), 'line');
    await one(`select carline_confirm('${pickup}')`);
    assert.equal(await state(), undefined);
    await one(`select carline_reopen('${pickup}')`);
    assert.equal(await state(), 'line');

    // Absent, or staying for extended care: left out, unless their car comes anyway.
    await asSuper();
    await db.exec(`delete from carline_pickups where student_id = '${ava}';
      insert into class_attendance (section_id, student_id, day, status) values ('${sec}', '${ava}', app.school_today(), 'absent')`);
    assert.equal(await state(), undefined);
    await asSuper();
    await db.exec(`delete from class_attendance where student_id = '${ava}';
      alter table extended_care drop constraint extended_care_weekdays_check;   -- so this runs on a weekend too
      insert into extended_care (student_id, weekdays) values ('${ava}', array[1,2,3,4,5,6,7])`);
    assert.equal(await state(), undefined);
    await as('u-p01');
    await one(`select carline_on_my_way(null, now() + interval '6 minutes', 'estimate')`);
    assert.equal(await state(), 'coming');
    assert.equal((await inside()).some((r) => r.id === liv), all.some((r) => r.id === liv));
  } finally {
    await db.exec('rollback');
    await asSuper();
  }
});

test('who takes a child: pickup codes, the office\'s mark no release gets around, and the record', async () => {
  await asSuper();
  await db.exec('begin');
  try {
    const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
    const [ava, liv, rosa, other, eng, sci] = [await uid('u-s01'), await uid('u-s02'), await uid('u-p01'), await uid('u-p02'), await uid('u-eng'), await uid('u-sci')];
    await db.exec('delete from carline_pickups where day = app.school_today(); delete from checkout_lists');   // nobody is being released yet
    await db.exec(`update app.settings set value = app.school_today()::text where key = 'carline_open_on'`);
    const refused = async (q: string, re: RegExp) => { await db.exec('savepoint s'); await assert.rejects(rows(q), re); await db.exec('rollback to savepoint s'); };
    const code = async (who: string) => { await as(who); return (await one('select pickup_code() as c')).c.code as string; };
    const check = async (kid: string, how: string, x: { code?: string; person?: string }) =>
      (await one(`select release_check('${kid}', '${how}', ${x.code ? `'${x.code}'` : 'null'}, ${x.person ? `'${x.person}'` : 'null'}) as r`)).r;
    const record = async () => { await as('u-admin', true); return (await one(`select pickup_record('${ava}') as r`)).r; };
    const mark = async (note: string) => { await as('u-admin', true); await one(`select pickup_flag_set('${ava}', '${note}')`); };

    // The code: only with a child to pick up, the same for a few minutes, then a new one; nobody reads the tables.
    for (const who of ['u-s01', 'u-sci']) { await as(who); await refused('select pickup_code()', /no children to pick up/); }
    const first = await code('u-p01');
    assert.match(first, /^[0-9A-F]{8}$/);
    assert.equal(await code('u-p01'), first);
    await asSuper();
    await db.exec(`update app.pickup_codes set expires_at = now() + interval '4 minutes'`);
    const mine = await code('u-p01');
    assert.notEqual(mine, first);
    const theirs = await code('u-p02');
    for (const t of ['pickup_codes', 'pickup_flags', 'release_checks']) await refused(`select * from app.${t}`, /permission denied/);

    // Only the office marks a child, and only while releasing them does staff read it; the family never does.
    await as('u-sci');
    await refused(`select pickup_flag_set('${ava}', 'x')`, /Only the office/);
    await refused(`select pickup_record('${ava}')`, /Only the office/);
    await as('u-admin');
    await refused(`select pickup_flag_set('${ava}', 'x')`, /Only the office/);   // without the authenticator
    await mark('Only the mother. Call the office before anyone else.');
    await as('u-sci');
    assert.deepEqual((await one('select pickup_flags() as f')).f, [], 'Ava isn\'t being released');
    await refused(`select release_check('${ava}', 'code', '${mine}')`, /Only staff releasing/);

    // The car line: refused without a check (an older app gets why), and a wrong or unknown person never counts as one.
    await as('u-p01');
    const pickup = (await one(`select id from carline_announce(null, ${AT})`)).id;
    assert.deepEqual((await one('select pickup_flags() as f')).f, []);
    await refused(`select release_check('${ava}', 'code', '${mine}')`, /Only staff releasing/);
    await as('u-sci');
    assert.deepEqual((await one('select pickup_flags() as f')).f, [{ studentId: ava, note: 'Only the mother. Call the office before anyone else.' }]);
    assert.ok(!JSON.stringify((await one('select carline_board() as b')).b).includes('Only the mother'), 'never on the board');
    await refused(`select carline_confirm('${pickup}')`, /check who is taking Ava/);
    assert.match((await check(ava, 'code', { code: '00000000' })).message, /isn't a pickup code/);
    assert.match((await check(ava, 'code', { code: first })).message, /isn't a pickup code/, 'one that was replaced');
    assert.match((await check(ava, 'code', { code: theirs })).message, /isn't on Ava.*call the office/);
    assert.equal((await check(ava, 'photo_id', { person: other })).ok, false);
    await refused(`select release_check('${ava}', 'photo_id')`, /Choose who is taking/);
    await refused(`select release_check('${ava}', 'because', null, '${rosa}')`, /Say how/);
    await refused(`select carline_confirm('${pickup}')`, /check who is taking/);
    assert.deepEqual((await one(`select checkout_people('${ava}') as p`)).p.map((p: any) => p.id), [rosa]);
    // Someone else's check isn't yours, and neither is an old one.
    await as('u-eng');
    assert.equal((await check(ava, 'code', { code: `pickup-${mine.toLowerCase()}` })).person.name, (await one(`select app.checkin_name('${rosa}') as n`)).n);
    await as('u-sci');
    await refused(`select carline_confirm('${pickup}')`, /check who is taking/);
    await check(ava, 'know', { person: rosa });
    await asSuper();
    await db.exec(`update app.release_checks set checked_at = now() - interval '11 minutes' where checked_by = '${sci}'`);
    await as('u-sci');
    await refused(`select carline_confirm('${pickup}')`, /check who is taking/);
    assert.equal((await check(ava, 'code', { code: `PICKUP-${mine}` })).ok, true);
    await one(`select carline_confirm('${pickup}')`);
    // Taken back and released again: a new check.
    await one(`select carline_reopen('${pickup}')`);
    await refused(`select carline_confirm('${pickup}')`, /check who is taking/);
    await check(ava, 'photo_id', { person: rosa });
    await one(`select carline_confirm('${pickup}')`);

    // A check-out list and the office's desk go by the same rule, and only for the person who was checked.
    await as('u-eng');
    const zoo = (await one(`select checkout_list_save('Zoo field trip', app.school_today(), array['${ava}', '${liv}']::uuid[]) as id`)).id;
    await asSuper();
    await db.exec(`delete from app.release_checks where checked_by = '${eng}'`);
    await as('u-eng');
    await refused(`select checkout_release('${zoo}', '${ava}', '${rosa}')`, /check who is taking/);
    await one(`select checkout_release('${zoo}', '${liv}', '${other}')`);   // not marked: as before
    await check(ava, 'code', { code: mine });
    await one(`select checkout_release('${zoo}', '${ava}', '${rosa}')`);
    await as('u-admin', true);
    await refused(`select school_check('${ava}', 'out', '${rosa}', 'appointment')`, /check who is taking/);
    await one(`select school_check('${ava}', 'in', null, 'late')`);
    await check(ava, 'know', { person: rosa });
    await one(`select school_check('${ava}', 'out', '${rosa}', 'appointment')`);

    // The record: every release, who took them, how it was checked; the note never goes in the activity log.
    const r = await record();
    assert.equal(r.flag.note, 'Only the mother. Call the office before anyone else.');
    const today = r.releases.slice(0, 3);
    assert.deepEqual(today.map((x: any) => `${x.place} ${x.how}`).sort(), ['carline photo_id', 'event code', 'office know']);
    assert.ok(today.every((x: any) => x.person && x.by));
    await asSuper();
    assert.equal((await rows(`select 1 from audit_log where detail::text ilike '%Only the mother%'`)).length, 0);
    assert.equal((await one(`select count(*)::int as n from audit_log where action = 'release.not_on_list' and target_id = '${ava}'`)).n, 2);
    // Going home marks need no adult, so for a marked child only the office gives them, or takes them back; the rest of the class goes on.
    const sec = 'eng10-p3', home = (who: string[], how: string | null) => `select dismissal_mark('${sec}', array[${who.map((w) => `'${w}'`)}]::uuid[], ${how ? `'${how}'` : 'null'})`;
    const gone = async () => { await asSuper(); return (await rows(`select student_id, how from dismissals where day = app.school_today() and student_id in ('${ava}', '${liv}')`)); };
    await db.exec(`delete from dismissals where day = app.school_today()`);
    await as('u-eng');
    await refused(home([ava], 'walked'), /office marks when Ava/);
    await refused(home([liv, ava], 'bus'), /office marks when Ava/);
    assert.deepEqual(await gone(), [], 'nobody on that list was marked');
    await as('u-eng');
    await one(home([liv], 'bus'));
    await as('u-admin');
    await refused(home([ava], 'walked'), /Only the class's teacher/);   // without the authenticator
    await as('u-admin', true);
    await one(home([ava], 'drove'));
    assert.equal((await gone()).length, 2);
    await as('u-eng');
    await refused(home([ava], null), /office marks when Ava/);
    await as('u-admin', true);
    await one(home([ava], null));
    assert.deepEqual(await gone(), [{ student_id: liv, how: 'bus' }]);
    // The mark comes off, and releases go as before.
    await mark('');
    await as('u-eng');
    await one(home([ava], 'walked'));
    await as('u-sci');
    await one(`select carline_reopen('${pickup}')`);
    await one(`select carline_confirm('${pickup}')`);
    assert.equal((await record()).flag, null);

    // Whoever took over today's pickup is on the list for it too.
    await asSuper();
    await db.exec(`insert into pickup_transfers (request_id, student_id, from_id, to_id, day, status) values (gen_random_uuid(), '${ava}', '${rosa}', '${other}', app.school_today(), 'accepted')`);
    await as('u-eng');
    assert.deepEqual((await check(ava, 'code', { code: theirs })).person.relation, 'transfer');
  } finally {
    await asSuper();
    await db.exec('rollback');
  }
});

test('event check-out: teachers and coaches release each child only to someone on their pickup list', async () => {
  await asSuper();
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const [ava, liv, rosa, other, eng] = [await uid('u-s01'), await uid('u-s02'), await uid('u-p01'), await uid('u-p02'), await uid('u-eng')];

  // A teacher's own list, from the sections they lead.
  await as('u-p01');
  await rejects(`select checkout_list_save('Zoo', app.school_today(), array['${ava}']::uuid[])`, /teachers and staff/);
  await as('u-sci');
  await rejects(`select checkout_list_save('Zoo', app.school_today(), array['${ava}']::uuid[])`, /isn't in a class you lead/);
  await as('u-eng');
  await rejects(`select checkout_list_save('Zoo', app.school_today() - 1, array['${ava}']::uuid[])`, /today or a day coming up/);
  assert.ok((await one(`select checkout_my_students() as s`)).s.some((s: any) => s.id === ava), 'their section\'s students');
  const zoo = (await one(`select checkout_list_save('Zoo field trip', app.school_today(), array['${ava}', '${liv}']::uuid[]) as id`)).id;
  let list = (await one(`select checkout_list('${zoo}') as l`)).l;
  assert.equal(list.students.length, 2);
  assert.equal(list.canDelete, true);

  // The release sheet shows the child's pickup list; anyone else is refused.
  const people = (await one(`select checkout_people('${ava}') as p`)).p;
  assert.deepEqual(people.map((p: any) => p.id), [rosa]);
  await rejects(`select checkout_release('${zoo}', '${ava}', '${other}')`, /isn't on .*pickup list/);
  await one(`select checkout_release('${zoo}', '${ava}', '${rosa}')`);
  list = (await one(`select checkout_list('${zoo}') as l`)).l;
  assert.deepEqual(list.students.map((s: any) => s.id), [liv, ava], 'still waiting first');
  assert.ok(list.students[1].releasedTo && list.students[1].releasedAt);
  const lists = (await one(`select checkout_my_lists() as l`)).l;
  assert.deepEqual(lists.filter((l: any) => l.id === zoo).map((l: any) => [l.students, l.released]), [[2, 1]]);
  await asSuper();
  assert.match((await one(`select title from notifications where user_id = '${rosa}' and data ? 'checkoutListId'`)).title, /checked out of Zoo field trip/);

  // Other teachers can't see or run it; parents see their own child's row.
  await as('u-sci');
  await rejects(`select checkout_list('${zoo}')`, /Only the people running/);
  await rejects(`select checkout_release('${zoo}', '${liv}', '${other}')`, /Only the people running/);
  await asSuper();
  await db.exec(`update carline_pickups set status = 'cancelled' where student_id = '${ava}' and status = 'waiting'`);   // in the car line, any staff member could
  await as('u-sci');
  await rejects(`select checkout_people('${ava}')`, /Only the office/);
  await as('u-p01');
  assert.equal((await rows(`select 1 from checkout_releases where student_id = '${ava}'`)).length, 1);
  assert.equal((await rows(`select 1 from checkout_list_students where student_id = '${liv}'`)).length, 0);
  await as('u-eng');
  await one(`select checkout_unrelease('${zoo}', '${ava}')`);
  assert.equal((await one(`select checkout_list('${zoo}') as l`)).l.students.every((s: any) => !s.releasedTo), true);

  // An Activities event: its coaches get a list of the registered students.
  await asSuper();
  const sport = (await one(`insert into sports (name) values ('Chess club') returning id`)).id;
  const season = (await one(`insert into sport_seasons (sport_id, name, starts_on, ends_on) values ('${sport}', 'Fall', app.school_today() - 30, app.school_today() + 30) returning id`)).id;
  const event = (await one(`insert into sport_events (season_id, title, starts_at) values ('${season}', 'Tournament', now() + interval '2 hours') returning id`)).id;
  await db.exec(`insert into sport_registrations (season_id, student_id, status) values ('${season}', '${ava}', 'registered'), ('${season}', '${liv}', 'pending')`);
  await as('u-eng');
  await rejects(`select checkout_list_for_event('${event}')`, /coaches and directors/);
  await asSuper();
  await db.exec(`insert into sport_coaches (sport_id, user_id) values ('${sport}', '${eng}')`);
  await as('u-eng');
  assert.ok((await one(`select checkout_event_options() as e`)).e.some((e: any) => e.id === event && !e.listId));
  const chess = (await one(`select checkout_list_for_event('${event}') as id`)).id;
  assert.equal((await one(`select checkout_list_for_event('${event}') as id`)).id, chess, 'one list per event');
  const roster = (await one(`select checkout_list('${chess}') as l`)).l;
  assert.deepEqual(roster.students.map((s: any) => s.id), [ava], 'registered students only');
  assert.match(roster.title, /Chess club: Tournament/);

  await one(`select checkout_list_delete('${zoo}')`);
  await asSuper();
  await db.exec(`delete from checkout_lists; delete from sports where id = '${sport}'; delete from notifications where data ? 'checkoutListId'`);
});

test("class attendance: teachers take their sections' roll and see the office's check-ins; the office sees every class", async () => {
  await asSuper();
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const [ava, liv, s03, rosa, eng] = [await uid('u-s01'), await uid('u-s02'), await uid('u-s03'), await uid('u-p01'), await uid('u-eng')];
  const sec = 'eng10-p3';
  const mark = (ids: string[], status: string | null, day = 'app.school_today()') =>
    `select class_attendance_mark('${sec}', ${day}, array[${ids.map((x) => `'${x}'`).join(', ')}]::uuid[], ${status ? `'${status}'` : 'null'})`;
  let roll: any;
  const load = async () => { roll = (await one(`select class_attendance_roll('${sec}') as r`)).r; };
  const st = (sid: string) => roll.students.find((s: any) => s.id === sid);

  // Only the section's teacher (and the office) take its roll.
  await as('u-p01');
  await rejects(mark([ava], 'present'), /Only the class's teacher/);
  await rejects(`select class_attendance_roll('${sec}')`, /Only the class's teacher/);
  await as('u-sci');
  await rejects(mark([ava], 'present'), /Only the class's teacher/);
  assert.deepEqual((await one(`select my_class_attendance() as c`)).c, [], 'leads no section');
  await as('u-eng');
  let mine = (await one(`select my_class_attendance() as c`)).c;
  assert.equal(mine.length, 1);
  assert.equal(mine[0].unmarked, mine[0].students, 'nobody marked yet');
  assert.equal(mine[0].takenAt, null);
  await rejects(mark([rosa], 'present'), /isn't in this class/);
  await rejects(mark([eng], 'present'), /isn't in this class/);
  await rejects(mark([ava], 'here'), /present, late or absent/);
  await rejects(mark([ava], 'present', 'app.school_today() + 1'), /ahead of the day/);
  await rejects(mark([ava], 'present', 'app.school_today() - 15'), /last two weeks/);
  await one(mark([ava, liv, ava], 'present'));
  await one(mark([s03], 'absent'));
  await one(mark([liv], 'late'));
  await load();
  assert.ok(roll.canMark);
  assert.ok(!roll.students.some((s: any) => s.id === eng), 'students only, not the teacher');
  assert.deepEqual([st(ava).state, st(liv).state, st(s03).state], ['present', 'late', 'absent']);
  assert.equal(st(ava).markedBy, 'Jennifer Taylor');

  // The office checks one in late and another out early; the teacher hears about both, and the roll follows.
  await as('u-admin', true);
  await one(`select school_check('${s03}', 'in', null, 'appointment')`);
  await one(`select school_check('${ava}', 'out', '${rosa}', 'illness')`);
  await asSuper();
  const told = await rows(`select title, body, data from notifications where user_id = '${eng}' and data ? 'classAttendance' order by created_at`);
  assert.equal(told.length, 2);
  assert.match(told[0].title, /arrived late/);
  assert.match(told[1].title, /left early/);
  assert.match(told[1].body, /with .* · Sick/);
  assert.equal(told[0].data.classAttendance, sec);
  await as('u-eng');
  await load();
  assert.equal(st(s03).state, 'late', "the office's late check-in counts over Absent");
  assert.equal(st(s03).mark, 'absent');
  assert.equal(st(ava).left, true);
  assert.deepEqual([st(ava).checks[0].kind, st(ava).checks[0].reason], ['out', 'illness']);
  mine = (await one(`select my_class_attendance() as c`)).c;
  assert.deepEqual([mine[0].present, mine[0].late, mine[0].absent, mine[0].left], [1, 2, 0, 1]);
  assert.ok(mine[0].takenAt);
  await one(mark([liv], null));
  await load();
  assert.equal(st(liv).state, null, 'cleared');
  assert.equal((await one(`select class_attendance_roll('${sec}', app.school_today() - 20) as r`)).r.canMark, false, 'older days are read-only');

  // Parents see their own child's marks; nobody else does, and only the office sees every class.
  await as('u-p01');
  assert.deepEqual((await rows(`select status from class_attendance`)).map((r) => r.status), ['present']);
  await as('u-p05');
  assert.equal((await rows(`select 1 from class_attendance`)).length, 0);
  await rejects(`select attendance_overview()`, /permission/);
  await as('u-admin');
  await rejects(`select attendance_overview()`, /MFA_REQUIRED/);
  await as('u-admin', true);
  const all = (await one(`select attendance_overview() as o`)).o;
  assert.ok(all.some((c: any) => c.id === sec && c.teacher === 'Jennifer Taylor' && c.absent === 0));
  // The office takes roll for a teacher who's out.
  await one(mark([liv], 'present'));

  await asSuper();
  await db.exec(`delete from class_attendance; delete from school_checks;
    delete from notifications where data ? 'classAttendance' or data ? 'schoolCheckId'`);
});

test('substitutes: closed by default; the class teacher or the office schedules them; class tools only while on duty', async () => {
  await asSuper();
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const [ava, eng] = [await uid('u-s01'), await uid('u-eng')];
  const sub = await uid('u-sub');
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ('${sub}', 'u-sub@demo.khroyals.test', '{"first_name":"Sam","last_name":"Sub"}')`);
  const sec = 'eng10-p3';
  const save = (o: { who?: string; from?: string; to?: string; start?: string; end?: string; plans?: string; id?: string } = {}) =>
    `select sub_schedule_save(${o.id ? `'${o.id}'` : 'null'}, '${o.who ?? sub}', array['${sec}'], ${o.from ?? 'app.school_today()'}, ${o.to ?? o.from ?? 'app.school_today()'},
      '${o.start ?? '00:00'}', '${o.end ?? '23:59:59'}', '${o.plans ?? 'Read chapter 4 aloud; quiz is in the top drawer.'}') as id`;
  const told = async (u: string, key: string) => { await asSuper(); return rows(`select title, body from notifications where user_id = '${u}' and data ? '${key}' order by created_at`); };

  // The office makes them a Substitute (Change roles); they never hold admin powers and leave every group.
  await as('u-admin', true);
  await one(`select admin_update_profile('${sub}', 'substitute')`);
  await rejects(`select admin_set_access('${sub}', null, array['push.send'])`, /substitutes/);
  assert.ok((await rows(`select 1 from permission_catalog() where key = 'subs.manage'`)).length === 1);
  for (const role of ['director', 'administrator', 'office']) {
    assert.ok((await one(`select permissions from admin_roles where id = '${role}'`)).permissions.includes('subs.manage'), role);
  }

  // Closed by default.
  await as('u-sub');
  assert.equal((await rows(`select id from groups`)).length, 0, 'no groups');
  assert.equal((await rows(`select id from rosters`)).length, 0, 'no class list');
  assert.equal((await rows(`select 1 from roster_members`)).length, 0, 'no rosters');
  await rejects(`select join_group(${id('g-announce')})`, /Substitute accounts/);
  await rejects(`select ask_school('Other', 'Hello', 'A question')`, /Substitute accounts/);
  await rejects(`select request_child('Pat', 'Doe', 3, null, null, 'mother')`, /Only approved parents and staff/);
  assert.deepEqual((await one(`select my_class_attendance() as c`)).c, []);
  assert.deepEqual((await one(`select my_sub_days() as d`)).d, []);
  await rejects(`select class_attendance_roll('${sec}')`, /Only the class's teacher/);
  await rejects(`select carline_board()`, /school staff/);
  await rejects(`select sub_options()`, /teachers and the office/);

  // Only the class's teacher (or the office) schedules a sub for it.
  await as('u-sci');
  await rejects(save(), /permission/);
  await as('u-p01');
  await rejects(save(), /permission/);
  await as('u-eng');
  const opts = (await one(`select sub_options() as o`)).o;
  assert.deepEqual(opts.classes.map((c: any) => c.id), [sec]);
  assert.equal(opts.people[0].id, sub, 'substitutes first');
  assert.ok(!opts.people.some((p: any) => p.role === 'parent' || p.id === eng));
  await rejects(save({ who: await uid('u-p01') }), /Choose a substitute/);
  await rejects(save({ who: eng }), /already teaches/);
  await rejects(save({ from: 'app.school_today() + 2', to: 'app.school_today() + 1' }), /last day can't be before/);
  await rejects(save({ from: 'app.school_today() - 2', to: 'app.school_today() - 1' }), /today or a day coming up/);
  await rejects(save({ start: '15:00', end: '08:00' }), /end time must be after/);
  const later = (await one(save({ from: 'app.school_today() + 3', to: 'app.school_today() + 4', start: '07:30', end: '15:30' }))).id;

  // Before the day: when and which class, but not the plans or the class itself.
  await as('u-sub');
  let days = (await one(`select my_sub_days() as d`)).d;
  assert.equal(days.length, 1);
  assert.deepEqual([days[0].onDuty, days[0].plans, days[0].classes[0].id, days[0].startTime], [false, null, sec, '07:30']);
  await rejects(`select class_attendance_roll('${sec}')`, /Only the class's teacher/);
  assert.match((await told(sub, 'subDays'))[0].title, /You're subbing: English 10/);

  // On duty today: the class's roll (today's only), the plans, today's check-out lists, the car line board and alerts.
  await as('u-eng');
  const today = (await one(save())).id;
  await as('u-sub');
  days = (await one(`select my_sub_days() as d`)).d;
  const now = days.find((d: any) => d.id === today);
  assert.equal(now.onDuty, true);
  assert.match(now.plans, /chapter 4/);
  assert.deepEqual((await one(`select my_class_attendance() as c`)).c.map((c: any) => c.id), [sec]);
  assert.equal((await one(`select class_attendance_roll('${sec}') as r`)).r.canMark, true);
  await one(`select class_attendance_mark('${sec}', app.school_today(), array['${ava}']::uuid[], 'present')`);
  await rejects(`select class_attendance_mark('${sec}', app.school_today() - 1, array['${ava}']::uuid[], 'absent')`, /today's roll only/);
  await rejects(`select class_attendance_roll('${sec}', app.school_today() - 1)`, /today's roll only/);
  assert.equal((await one(`select class_attendance_roll('${sec}') as r`)).r.otherDays, false);
  assert.ok((await one(`select checkout_my_students() as s`)).s.some((s: any) => s.id === ava));
  await rejects(`select checkout_list_save('Library', app.school_today() + 1, array['${ava}']::uuid[])`, /today only/);
  const walk = (await one(`select checkout_list_save('Library walk', app.school_today(), array['${ava}']::uuid[]) as id`)).id;
  assert.ok((await one(`select checkout_my_lists() as l`)).l.some((l: any) => l.id === walk));
  assert.ok(Array.isArray((await one(`select carline_board() as b`)).b));
  assert.deepEqual((await one(`select sub_schedule_list() as l`)).l, [], 'the sub never sees the schedule itself');

  await as('u-admin', true);
  await one(`select school_check('${ava}', 'in', null, 'appointment')`);
  const alert = (await one(`select id from critical_alert_send('other', 'Drill', '')`)).id;
  assert.equal((await told(sub, 'classAttendance')).length, 1, "the office's check-ins reach the sub on duty");
  assert.equal((await told(sub, 'alertId')).length, 1, 'and so do critical alerts');
  await as('u-sub');
  assert.equal((await rows(`select 1 from critical_alerts where id = '${alert}'`)).length, 1);
  await one(`select critical_alert_respond('${alert}', 'safe')`);
  await as('u-admin', true);
  const onRoll = async () => { await as('u-admin', true); return (await one(`select critical_alert_status('${alert}') as s`)).s.find((p: any) => p.id === sub); };
  assert.deepEqual([(await onRoll()).status, (await onRoll()).offDuty], ['safe', false], 'on the roll call');

  // The shift ends with the alert still on: their call for help stays with the senders, and they still lose the alert itself.
  await as('u-sub');
  await one(`select critical_alert_respond('${alert}', 'help', 'Room 12, a student is hurt')`);
  await asSuper();
  const duty = await one(`select starts_on::text as d1, ends_on::text as d2 from sub_assignments where id = '${today}'`);
  await db.exec(`update sub_assignments set starts_on = app.school_today() - 1, ends_on = app.school_today() - 1 where id = '${today}';
    update critical_alerts set created_at = ((app.school_today() - 1) + time '12:00') at time zone 'America/Chicago' where id = '${alert}'`);
  const waiting = await onRoll();
  assert.deepEqual([waiting?.status, waiting?.note, waiting?.offDuty], ['help', 'Room 12, a student is hurt', true]);
  await as('u-sub');
  assert.equal((await rows(`select 1 from critical_alerts where id = '${alert}'`)).length, 0, 'off duty: the alert is out of reach');
  await rejects(`select critical_alert_respond('${alert}', 'safe')`, /teachers and staff/);
  await rejects(`select critical_alert_status('${alert}')`, /permission/);
  // Someone on duty when it went out who never answered still has to be found.
  await asSuper();
  const answer = await one(`delete from critical_alert_responses where alert_id = '${alert}' and user_id = '${sub}' returning status, note`);
  assert.deepEqual([(await onRoll())?.status, (await onRoll())?.offDuty], ['none', true]);
  // Not on duty when it went out, and no answer: never asked, so not on the list. With an answer (their shift began later), they are.
  await asSuper();
  await db.exec(`update critical_alerts set created_at = created_at - interval '3 days' where id = '${alert}'`);
  assert.equal(await onRoll(), undefined);
  await asSuper();
  await db.exec(`insert into critical_alert_responses (alert_id, user_id, status, note) values ('${alert}', '${sub}', '${answer.status}', '${answer.note}')`);
  assert.equal((await onRoll())?.status, 'help');
  await asSuper();
  await db.exec(`update sub_assignments set starts_on = '${duty.d1}', ends_on = '${duty.d2}' where id = '${today}'; update critical_alerts set created_at = now() where id = '${alert}'`);
  await as('u-admin', true);
  await one(`select critical_alert_end('${alert}')`);

  // Off duty again: nothing of the class.
  await asSuper();
  await db.exec(`update sub_assignments set starts_on = app.school_today() - 1, ends_on = app.school_today() - 1 where id = '${today}'`);
  await as('u-sub');
  assert.deepEqual((await one(`select my_class_attendance() as c`)).c, []);
  await rejects(`select class_attendance_roll('${sec}')`, /Only the class's teacher/);
  await rejects(`select checkout_list('${walk}')`, /Only the people running/);
  assert.equal((await rows(`select 1 from checkout_lists`)).length, 0);
  assert.equal((await rows(`select 1 from critical_alerts`)).length, 0);
  await rejects(`select carline_board()`, /school staff/);
  days = (await one(`select my_sub_days() as d`)).d;
  assert.deepEqual(days.map((d: any) => [d.id, d.plans]), [[later, null]]);

  // Only during its hours.
  await asSuper();
  assert.equal((await one(`select app.duty_now('2026-11-02', '2026-11-03', '07:30', '15:30', '2026-11-03 08:00 America/Chicago') as x`)).x, true);
  assert.equal((await one(`select app.duty_now('2026-11-02', '2026-11-03', '07:30', '15:30', '2026-11-03 15:30 America/Chicago') as x`)).x, false);
  assert.equal((await one(`select app.duty_now('2026-11-02', '2026-11-03', '07:30', '15:30', '2026-11-04 08:00 America/Chicago') as x`)).x, false);

  // The office schedules for any class (behind the authenticator); the teacher hears and sees it, other teachers don't.
  await as('u-admin');
  await rejects(save({ from: 'app.school_today() + 5' }), /MFA_REQUIRED/);
  await as('u-admin', true);
  await one(save({ from: 'app.school_today() + 5' }));
  assert.match((await told(eng, 'subSchedule'))[0].title, /Sub scheduled: Sam Sub/);
  await as('u-eng');
  assert.equal((await one(`select sub_schedule_list() as l`)).l.length, 2);
  await as('u-sci');
  assert.deepEqual((await one(`select sub_schedule_list() as l`)).l, []);
  await rejects(`select sub_schedule_delete('${later}')`, /Only the class's teacher or the office/);
  await as('u-eng');
  await one(save({ id: later, from: 'app.school_today() + 3', plans: 'New plans.' }));
  await one(`select sub_schedule_delete('${later}')`);
  const subNotes = (await told(sub, 'subDays')).map((n) => n.title);
  assert.ok(subNotes.some((t) => /Your sub day changed/.test(t)) && subNotes.some((t) => /Sub day cancelled/.test(t)));

  await asSuper();
  await db.exec(`delete from sub_assignments; delete from checkout_lists; delete from class_attendance; delete from school_checks;
    delete from critical_alerts; delete from notifications where user_id in ('${sub}', '${eng}') or data ? 'alertId' or data ? 'schoolCheckId';
    delete from auth.users where id = '${sub}'`);
});

test('event tickets: leaders sell them, parents and staff buy through Stripe, and each paid ticket admits once', async () => {
  await asSuper();
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const [eng, rosa] = [await uid('u-eng'), await uid('u-p01')];
  const sport = (await one(`insert into sports (name, category) values ('Fall Play', 'theater') returning id`)).id;
  const season = (await one(`insert into sport_seasons (sport_id, name, starts_on, ends_on) values ('${sport}', 'Fall', app.school_today() - 30, app.school_today() + 30) returning id`)).id;
  const show = (await one(`insert into sport_events (season_id, kind, title, starts_at) values ('${season}', 'performance', 'Opening night', now() + interval '3 days') returning id`)).id;
  const save = (on: boolean, types: object[], closes = 'null') => `select ticket_event_save('${show}', ${on}, ${closes}, '${JSON.stringify(types)}'::jsonb)`;
  const asService = async () => { await asSuper(); await db.exec('set role service_role'); };

  // Only the activity's leaders sell its tickets.
  await as('u-eng');
  await rejects(save(true, [{ name: 'Adult', priceCents: 1000 }]), /coaches and directors/);
  await asSuper();
  await db.exec(`insert into sport_coaches (sport_id, user_id) values ('${sport}', '${eng}')`);
  await as('u-eng');
  await rejects(save(true, []), /at least one kind/);
  await rejects(save(true, [{ name: 'Adult', priceCents: -5 }]), /from free to/);
  await rejects(save(true, [{ name: 'Adult', priceCents: 1000 }], `now() + interval '9 days'`), /by the time the event ends/);
  await one(save(true, [{ name: 'Adult', priceCents: 1000, capacity: 3 }, { name: 'Student', priceCents: 500 }]));
  let ev = (await one(`select ticket_event('${show}') as e`)).e;
  assert.equal(ev.leader, true);
  assert.deepEqual(ev.types.map((t: any) => [t.name, t.priceCents, t.left]), [['Adult', 1000, 3], ['Student', 500, null]]);
  const [adult, student] = ev.types.map((t: any) => t.id);
  const start = (a: number, s: number) => `select ticket_order_start('${show}', '[{"typeId":"${adult}","quantity":${a}},{"typeId":"${student}","quantity":${s}}]'::jsonb) as o`;

  // Students don't buy; parents see it on sale, and a hold counts against the limit.
  await as('u-s01');
  await rejects(start(1, 0), /parents, staff and family/);
  await as('u-p01');
  assert.ok((await one(`select tickets_on_sale() as t`)).t.some((t: any) => t.eventId === show && t.fromCents === 500));
  await rejects(start(4, 0), /Only 3 Adult tickets left/);
  await rejects(start(0, 0), /Choose how many/);
  await rejects(start(1000000, 0), /tickets at a time/);   // refused before a million rows are made
  const order = (await one(start(2, 1))).o;
  assert.deepEqual([order.totalCents, order.free, order.title, order.email], [2500, false, 'Fall Play: Opening night', 'u-p01@demo.khroyals.test']);
  await as('u-p02');
  await rejects(start(2, 0), /Only 1 Adult ticket left/);

  // Not paid yet: nothing to show, and only the service role (Stripe's webhook) marks it paid.
  await as('u-p01');
  assert.deepEqual((await one(`select my_tickets() as t`)).t, []);
  assert.equal((await one(`select ticket_order_status('${order.orderId}') as s`)).s.status, 'pending');
  await rejects(`select ticket_order_paid('${order.orderId}', 'cs_test', 'pi_test')`, /permission denied/);
  await asService();
  await one(`select ticket_order_checkout('${order.orderId}', 'cs_test_1', now() + interval '30 minutes')`);
  await one(`select ticket_order_paid('${order.orderId}', 'cs_test_1', 'pi_test_1')`);
  await one(`select ticket_order_paid('${order.orderId}', 'cs_test_1', 'pi_test_1')`);
  await asSuper();
  assert.equal((await rows(`select 1 from notifications where user_id = '${rosa}' and data->>'ticketOrderId' = '${order.orderId}'`)).length, 1, 'told once');

  await as('u-p01');
  const mine = (await one(`select my_tickets() as t`)).t;
  assert.equal(mine.length, 3);
  assert.equal(new Set(mine.map((t: any) => t.code)).size, 3);
  assert.equal((await one(`select ticket_for_wallet('${mine[0].id}') as w`)).w.title, 'Fall Play: Opening night');
  await rejects(`select ticket_pass('${mine[0].id}')`, /permission denied/);
  await as('u-p02');
  await rejects(`select ticket_for_wallet('${mine[0].id}')`, /isn't yours/);
  assert.equal((await rows(`select 1 from tickets`)).length, 0);

  // At the door: the leaders scan, and each ticket admits once.
  await rejects(`select ticket_admit('${show}', '${mine[0].code}')`, /coaches and directors/);
  await as('u-eng');
  const first = (await one(`select ticket_admit('${show}', 'KHT-${mine[0].code.toUpperCase()}') as r`)).r;
  assert.deepEqual([first.ok, first.type, first.admitted, first.sold], [true, mine[0].type, 1, 3]);
  assert.match((await one(`select ticket_admit('${show}', '${mine[0].code}') as r`)).r.message, /Already used/);
  assert.match((await one(`select ticket_admit('${show}', 'abc')`)).ticket_admit.message, /Not a KH Royals ticket/);
  const typed = (await one(`select ticket_admit('${show}', '${mine[1].code.slice(0, 8).toUpperCase()}') as r`)).r;
  assert.deepEqual([typed.ok, typed.admitted], [true, 2], 'the short code typed at the door');
  ev = (await one(`select ticket_event('${show}') as e`)).e;
  assert.deepEqual([ev.types[0].sold, ev.takingsCents], [2, 2500]);
  assert.equal((await one(`select ticket_sales('${show}') as s`)).s[0].tickets, '2 Adult, 1 Student');
  await rejects(save(true, [{ id: adult, name: 'Adult', priceCents: 1000, capacity: 1 }, { id: student, name: 'Student', priceCents: 500 }]), /has 2 sold already/);

  // An expired checkout lets its hold go; free tickets are issued at once.
  await as('u-p02');
  const held = (await one(start(1, 0))).o;
  await asService();
  await one(`select ticket_order_expired('${held.orderId}')`);
  await as('u-eng');
  await one(save(true, [{ id: adult, name: 'Adult', priceCents: 1000, capacity: 3 }, { id: student, name: 'Student', priceCents: 500 }, { name: 'Under 5', priceCents: 0 }]));
  const under5 = (await one(`select ticket_event('${show}') as e`)).e.types[2].id;
  await as('u-p02');
  assert.equal((await one(`select ticket_order_status('${held.orderId}') as s`)).s.status, 'cancelled');
  const free = (await one(`select ticket_order_start('${show}', '[{"typeId":"${under5}","quantity":2}]'::jsonb) as o`)).o;
  assert.equal(free.free, true);
  assert.equal((await one(`select my_tickets() as t`)).t.length, 2);

  // A refund, and one the bank sends back days later: the buyer and the leaders hear.
  await as('u-eng');
  await one(`select ticket_refund_start('${free.orderId}')`);
  await as('u-p02');
  assert.deepEqual((await one(`select my_tickets() as t`)).t, []);
  const again = (await one(`select ticket_order_start('${show}', '[{"typeId":"${student}","quantity":1}]'::jsonb) as o`)).o;
  await asService();
  await one(`select ticket_order_paid('${again.orderId}', 'cs_again', 'pi_again')`);
  await as('u-eng');
  const back = (await one(`select ticket_refund_start('${again.orderId}') as r`)).r;
  await asService();
  await one(`select ticket_refund_sent('${back}', 're_again')`);
  await one(`select ticket_refund_failed('${back}', 'expired_or_canceled_card')`);

  // A kind with tickets sold stays; off sale, nothing more is sold.
  await as('u-eng');
  await rejects(save(true, [{ id: adult, name: 'Adult', priceCents: 1000, capacity: 3 }]), /has tickets sold, so it can't be removed/);
  await one(save(false, [{ id: adult, name: 'Adult', priceCents: 1000, capacity: 3 }, { id: student, name: 'Student', priceCents: 500 },
    { id: under5, name: 'Under 5', priceCents: 0 }]));
  await as('u-p01');
  assert.ok(!(await one(`select tickets_on_sale() as t`)).t.some((t: any) => t.eventId === show));
  await rejects(start(1, 0), /aren't on sale/);

  await asSuper();
  await db.exec(`delete from ticket_orders where event_id = '${show}'; delete from sports where id = '${sport}';
    delete from notifications where data ? 'ticketOrderId'`);
});

test('event tickets: leaders refund some, an order, or a cancelled event; each once, and never a ticket that still works', async () => {
  await asSuper();
  await db.exec('begin');
  try {
    const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
    const [eng, rosa] = [await uid('u-eng'), await uid('u-p01')];
    await db.exec(`delete from notifications where data ? 'ticketOrderId'`);
    const sport = (await one(`insert into sports (name, category) values ('Fall Play', 'theater') returning id`)).id;
    const season = (await one(`insert into sport_seasons (sport_id, name, starts_on, ends_on) values ('${sport}', 'Fall', app.school_today() - 30, app.school_today() + 30) returning id`)).id;
    const show = (await one(`insert into sport_events (season_id, kind, title, starts_at) values ('${season}', 'performance', 'Opening night', now() + interval '3 days') returning id`)).id;
    await db.exec(`insert into sport_coaches (sport_id, user_id) values ('${sport}', '${eng}'); insert into ticketed_events (event_id, on_sale) values ('${show}', true)`);
    const seat = (await one(`insert into ticket_types (event_id, name, price_cents, capacity, position) values ('${show}', 'Seat', 750, 3, 0) returning id`)).id;
    const lap = (await one(`insert into ticket_types (event_id, name, price_cents, position) values ('${show}', 'Under 5', 0, 1) returning id`)).id;
    const service = async (q: string) => { await asSuper(); await db.exec('set local role service_role'); const r = await rows(q); await db.exec('reset role'); return r; };
    const refused = async (q: () => Promise<unknown>, re: RegExp) => { await db.exec('savepoint s'); await assert.rejects(q(), re); await db.exec('rollback to savepoint s'); };
    const buy = async (who: string, seats: number, laps = 0) => {
      await as(who);
      const o = (await one(`select ticket_order_start('${show}', '[{"typeId":"${seat}","quantity":${seats}},{"typeId":"${lap}","quantity":${laps}}]') as o`)).o;
      if (!o.free) await service(`select ticket_order_paid('${o.orderId}', 'cs_${o.orderId}', 'pi_${o.orderId}')`);
      return o.orderId as string;
    };
    const mine = async (who = 'u-p01') => { await as(who); return (await one('select my_tickets() as t')).t as any[]; };
    const event = async () => { await as('u-eng'); return (await one(`select ticket_event('${show}') as e`)).e; };
    const sale = async (o: string) => { await as('u-eng'); return (await one(`select ticket_sales('${show}') as s`)).s.find((x: any) => x.id === o); };
    const ask = async (o: string, tickets: string[] | null) => { await as('u-eng'); return (await one(`select ticket_refund_start('${o}', ${tickets ? `array[${tickets.map((t) => `'${t}'`)}]::uuid[]` : 'null'}) as r`)).r as string; };
    const due = (ids: string[] | null = null) => service(`select * from ticket_refunds_due(${ids ? `array[${ids.map((x) => `'${x}'`)}]::uuid[]` : 'null'})`);
    const heard = async (o: string) => { await asSuper(); return (await rows(`select title, body from notifications where data->>'ticketOrderId' = '${o}' order by created_at, title`)).filter((r) => !/Your tickets/.test(r.title)); };
    const late = () => asSuper().then(() => db.exec(`update app.ticket_refunds set tried_at = now() - interval '5 minutes' where status = 'asked'`));

    const a = await buy('u-p01', 2, 1);
    const [t1, t2] = (await mine()).filter((t) => t.type === 'Seat');
    // Only its leaders, and only through the function's own calls.
    for (const who of ['u-p01', 'u-p02', 'u-sci']) { await as(who); await refused(() => one(`select ticket_refund_start('${a}')`), /coaches and directors/); }
    await as('u-eng', true);
    await refused(() => one(`select * from ticket_refunds_due()`), /permission denied/);
    await refused(() => one(`select ticket_refund_sent('${a}', 'x')`), /permission denied/);
    await refused(() => one(`select * from app.ticket_refunds`), /permission denied/);
    await refused(() => ask(a, [t1.id, a]), /refunded already/);

    // One of two seats: it stops working at once, its seat is held until the money is on its way.
    const r1 = await ask(a, [t1.id]);
    await refused(() => ask(a, [t1.id]), /refunded already/);
    assert.equal((await one(`select ticket_admit('${show}', '${t1.code}') as r`)).r.message, 'This ticket was refunded.');
    assert.deepEqual((await mine()).map((t) => t.id).includes(t1.id), false);
    await refused(() => one(`select ticket_for_wallet('${t1.id}')`), /isn't yours/);
    assert.equal((await event()).types[0].left, 1, 'held');
    assert.deepEqual(await heard(a), []);
    assert.deepEqual((await due([r1])).map((d) => [d.payment, d.amount_cents, d.again]), [[`pi_${a}`, 750, false]]);
    assert.deepEqual(await due(), [], 'not again for a couple of minutes');
    await late();
    assert.deepEqual((await due()).map((d) => [d.refund_id, d.again]), [[r1, true]], 'and then it looks in Stripe first');
    for (let i = 0; i < 2; i++) await service(`select ticket_refund_sent('${r1}', 're_1')`);
    assert.deepEqual((await heard(a)).map((n) => n.title), ['💳 Refund: Fall Play: Opening night'], 'told once');
    assert.match((await heard(a))[0].body, /^\$7\.50 for 1 ticket is on its way back .* The ticket no longer works\.$/);
    let ev = await event();
    assert.deepEqual([ev.types[0].left, ev.types[0].sold, ev.takingsCents], [2, 1, 750]);
    let row = await sale(a);
    assert.deepEqual([row.count, row.refundedCents, row.refundTrouble, row.items.map((x: any) => x.refund)], [2, 750, null, row.items.map((x: any) => (x.id === t1.id ? 'sent' : null))]);
    // Its own webhook, and an old payment one, change nothing for the rest of the order.
    await service(`select ticket_order_paid('${a}', 'cs_${a}', 'pi_${a}')`);
    assert.equal((await mine()).length, 2);

    // Stripe says no: the ticket is good again, and the list says why.
    const r2 = await ask(a, [t2.id]);
    await service(`select ticket_refund_refused('${r2}', 'Insufficient funds')`);
    assert.equal((await mine()).filter((t) => t.type === 'Seat').length, 1);
    row = await sale(a);
    assert.deepEqual([row.refundTrouble, row.refundedCents], ['Insufficient funds', 750]);
    // Then it works; the free ticket in the order stays good, also when Stripe says the payment is all back.
    const r3 = await ask(a, [t2.id]);
    await service(`select ticket_refund_sent('${r3}', 're_3')`);
    await service(`select ticket_refunded_outside('pi_${a}')`);
    assert.deepEqual((await mine()).map((t) => t.type), ['Under 5']);
    // The free one is called off without any money: nothing for Stripe to do, and the order is over for good.
    assert.equal(await ask(a, null), null);
    assert.deepEqual(await due(), []);
    assert.ok((await heard(a)).some((n) => n.title.startsWith('🎟️ Tickets cancelled')));
    await service(`select ticket_order_paid('${a}', 'cs_${a}', 'pi_${a}')`);
    assert.deepEqual(await mine(), []);
    await refused(() => ask(a, null), /nothing to refund/);
    // Days later the bank sends one back: its leaders are told, the ticket stays cancelled.
    await service(`select ticket_refund_failed('${r3}', 'lost_or_stolen_card')`);
    await asSuper();
    assert.match((await one(`select body from notifications where user_id = '${eng}' and data->>'ticketSalesEvent' = '${show}' and title like '💳 Refund came back%'`)).body, /\$7\.50 back to .*find another way/);

    // Two refunds of one order under way: one going out doesn't close the order while the other may still be refused.
    const two = await buy('u-p01', 2), [s1, s2] = await mine();
    const [x1, x2] = [await ask(two, [s1.id]), await ask(two, [s2.id])];
    await service(`select ticket_refund_sent('${x1}', 're_x1')`);
    await service(`select ticket_refund_refused('${x2}', 'No')`);
    assert.deepEqual((await mine()).map((t) => t.id), [s2.id]);
    await service(`select ticket_refund_sent('${await ask(two, null)}', 're_x2')`);
    assert.deepEqual(await mine(), []);

    // A payment refunded in Stripe's own dashboard takes its tickets with it.
    const b = await buy('u-p02', 1, 1);
    await service(`select ticket_refunded_outside('pi_${b}')`);
    assert.deepEqual(await mine('u-p02'), []);
    assert.equal((await sale(b)).refundedCents, 750);

    // The whole event: only once it's cancelled, every order once, what's refunded already left alone.
    const c = await buy('u-p01', 2), d = await buy('u-p02', 0, 2);
    const [c1] = await mine();
    const early = await ask(c, [c1.id]);
    await as('u-eng');
    await refused(() => one(`select sport_event_delete('${show}')`), /Cancel it instead, then refund/);
    await refused(() => one(`select ticket_refund_event('${show}')`), /Cancel the event first/);
    await asSuper();
    await db.exec(`update sport_events set cancelled = true where id = '${show}'`);
    await as('u-p01');
    await refused(() => one(`select ticket_refund_event('${show}')`), /coaches and directors/);
    await as('u-eng');
    const all = (await one(`select ticket_refund_event('${show}') as r`)).r as string[];
    assert.equal(all.length, 1, 'the free order needs no payment back');
    assert.deepEqual((await one(`select ticket_refund_event('${show}') as r`)).r, []);
    assert.deepEqual((await due([...all, early])).map((x) => x.amount_cents), [750, 750]);
    await service(`select ticket_refund_sent('${all[0]}', 're_c')`);
    await service(`select ticket_refund_sent('${early}', 're_e')`);
    assert.deepEqual([(await mine()).length, (await mine('u-p02')).length, (await event()).takingsCents], [0, 0, 0]);
    assert.equal((await heard(d)).length, 1);
    await asSuper();
    assert.deepEqual((await rows(`select distinct status from ticket_orders where event_id = '${show}'`)).map((x) => x.status), ['refunded']);
    await as('u-eng');
    await one(`select sport_event_delete('${show}')`);   // everyone has their money, so it can go; the orders stay
    await asSuper();
    assert.equal((await one(`select count(*)::int as n from ticket_orders where event_id is null and status = 'refunded'`)).n, 5);
    assert.ok(rosa);
  } finally {
    await asSuper();
    await db.exec('rollback');
  }
});

test('event tickets: seats wait for the payment page to close, and a payment that comes too late never takes someone else\'s', async () => {
  await asSuper();
  await db.exec('begin');
  try {
    const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
    const [eng, rosa] = [await uid('u-eng'), await uid('u-p01')];
    await db.exec(`delete from notifications where data ? 'ticketOrderId'`);
    const sport = (await one(`insert into sports (name, category) values ('Fall Play', 'theater') returning id`)).id;
    const season = (await one(`insert into sport_seasons (sport_id, name, starts_on, ends_on) values ('${sport}', 'Fall', app.school_today() - 30, app.school_today() + 30) returning id`)).id;
    const show = (await one(`insert into sport_events (season_id, kind, title, starts_at) values ('${season}', 'performance', 'Opening night', now() + interval '3 days') returning id`)).id;
    await db.exec(`insert into sport_coaches (sport_id, user_id) values ('${sport}', '${eng}'); insert into ticketed_events (event_id, on_sale) values ('${show}', true)`);
    const seat = (await one(`insert into ticket_types (event_id, name, price_cents, capacity) values ('${show}', 'Seat', 750, 1) returning id`)).id;
    const lawn = (await one(`insert into ticket_types (event_id, name, price_cents) values ('${show}', 'Lawn', 500) returning id`)).id;
    const service = async (q: string) => { await asSuper(); await db.exec('set local role service_role'); const r = await rows(q); await db.exec('reset role'); return r; };
    const start = (type = seat, n = 1) => one(`select ticket_order_start('${show}', '[{"typeId":"${type}","quantity":${n}}]') as o`).then((r) => r.o.orderId as string);
    const opens = async (o: string, session: string) => (await service(`select ticket_order_checkout('${o}', '${session}', now() + interval '31 minutes') as ok`))[0].ok;
    const refused = async (q: () => Promise<unknown>, re: RegExp) => { await db.exec('savepoint s'); await assert.rejects(q(), re); await db.exec('rollback to savepoint s'); };
    const status = async (o: string, who = 'u-p01') => { await as(who); return (await one(`select ticket_order_status('${o}') as s`)).s.status; };
    const pastTime = async (o: string) => { await asSuper(); await db.exec(`update ticket_orders set expires_at = now() - interval '10 minutes' where id = '${o}'`); };
    const unsettled = async (o = 'null') => (await service(`select session from ticket_orders_unsettled(${o})`)).map((r) => r.session).sort();
    const heard = async (o: string) => { await asSuper(); return (await rows(`select title from notifications where data->>'ticketOrderId' = '${o}'`)).map((r) => r.title); };

    // Time runs out before the page was ever saved: nobody had the link, so the seat is free again.
    await as('u-p01');
    const never = await start();
    await pastTime(never);
    assert.equal(await status(never), 'cancelled');

    // Rosa opens a payment page and its time passes without a word from Stripe: the seat stays Rosa's until Stripe answers.
    const a = await start();
    assert.equal(await opens(a, 'cs_a'), true);
    assert.equal(await opens(a, 'cs_other'), false, 'one page per order');
    assert.deepEqual(await unsettled(), [], 'still in time');
    await pastTime(a);
    assert.equal(await status(a), 'pending', 'not cancelled before anyone knows');
    await as('u-p02');
    await refused(() => start(), /Only 0 Seat tickets left/);
    assert.deepEqual(await unsettled(), ['cs_a']);
    assert.deepEqual(await unsettled(), [], 'asked, and not again for a few minutes');
    assert.deepEqual(await unsettled(`'${a}'`), ['cs_a'], 'unless its buyer is waiting');

    // Leaving asks for the page to be closed; the seat isn't free before that. Only the buyer can.
    await as('u-p02');
    await one(`select ticket_order_cancel('${a}')`);
    assert.deepEqual((await one(`select ticket_orders_let_go('${show}') as ids`)).ids, []);
    await as('u-p01');
    await one(`select ticket_order_cancel('${a}')`);
    assert.equal(await status(a), 'pending');
    assert.deepEqual((await one(`select ticket_orders_let_go('${show}') as ids`)).ids, [a]);
    await service(`select ticket_order_expired('${a}')`);
    await service(`select ticket_order_expired('${a}')`);
    assert.equal(await status(a), 'cancelled');

    // Someone else buys the last seat, then Rosa's payment turns up after all: no ticket, and everyone who has to know does.
    await as('u-p02');
    const b = await start();
    await opens(b, 'cs_b');
    await service(`select ticket_order_paid('${b}', 'cs_b', 'pi_b')`);
    for (let i = 0; i < 2; i++) await service(`select ticket_order_paid('${a}', 'cs_a', 'pi_a')`);
    assert.deepEqual([await status(a), await status(b, 'u-p02')], ['refund', 'paid']);
    assert.deepEqual(await heard(a), ['🎟️ Sold out: Fall Play: Opening night'], 'told once');
    const leaders = await rows(`select user_id, body from notifications where data->>'ticketSalesEvent' = '${show}'`);
    assert.ok(leaders.some((r) => r.user_id === eng) && leaders.every((r) => r.user_id !== rosa && /\$7\.50 for 1 ticket .*refund it in Sell tickets/.test(r.body)));
    assert.equal(new Set(leaders.map((r) => r.user_id)).size, leaders.length);
    assert.equal((await one(`select count(*)::int as n from audit_log where action = 'tickets.refund_due' and target_id = '${a}'`)).n, 1);
    await as('u-p01');
    assert.deepEqual((await one('select my_tickets() as t')).t, []);
    await as('u-eng');
    const sales = (await one(`select ticket_sales('${show}') as s`)).s;
    assert.deepEqual(sales.map((x: any) => [x.id, x.refundDue]).sort(), [[a, true], [b, false]].sort());
    const ev = (await one(`select ticket_event('${show}') as e`)).e;
    assert.deepEqual([ev.types[0].sold, ev.types[0].left, ev.takingsCents], [1, 0, 750], 'never more seats than there are');
    await asSuper();
    const code = (await one(`select code from tickets where order_id = '${a}'`)).code;
    await as('u-eng');
    assert.match((await one(`select ticket_admit('${show}', '${code}') as r`)).r.message, /wasn't paid for/);

    // Late, but the seats are still free (or there's no limit): they're Rosa's.
    await as('u-p01');
    const late = await start(lawn, 2);
    await opens(late, 'cs_late');
    await service(`select ticket_order_expired('${late}')`);
    await service(`select ticket_order_paid('${late}', 'cs_late', 'pi_late')`);
    assert.equal(await status(late), 'paid');
    assert.deepEqual(await heard(late), ['🎟️ Your tickets: Fall Play: Opening night']);
    await service(`select ticket_order_expired('${late}')`);
    assert.equal(await status(late), 'paid', 'an old closing never undoes a payment');

    // Let go while its payment page was being made: the page isn't handed out.
    await as('u-p01');
    const first = await start(lawn), second = await start(lawn);
    assert.equal(await opens(first, 'cs_first'), false);
    assert.equal(await opens(second, 'cs_second'), true);
    await as('u-p01', true);
    await refused(() => one(`select ticket_order_checkout('${second}', 'x', now())`), /permission denied/);
    await refused(() => one('select * from ticket_orders_unsettled()'), /permission denied/);
  } finally {
    await db.exec('rollback');
    await asSuper();
  }
});

test('volunteer events: leaders group opportunities under an event like Harvest Fest', async () => {
  const save = (args: string) => `select volunteer_event_save(${args}) as id`;
  await as('u-p01');
  await rejects(save(`null, 'Harvest Fest', '', app.school_today() + 10`), /Only Volunteer Leaders/);
  await as('u-eng');
  await rejects(save(`null, '  ', '', app.school_today() + 10`), /Give the event a name/);
  await rejects(save(`null, 'Harvest Fest', '', app.school_today() + 10, app.school_today() + 9`), /end on or after/);
  const fest = (await one(save(`null, 'Harvest Fest', 'Our fall festival.', app.school_today() + 10, null, 'Front lawn'`))).id;
  const water = (await one(`select id from volunteer_post('Bring bottled water', '', app.school_today() + 9, null, null, null, null, null,
    'items', 'cases of water', 6, '${fest}')`)).id;
  const setup = (await one(`select id from volunteer_post('Set up the day of', 'Tables and tents.', app.school_today() + 10, null, '07:00', '09:00', 'Front lawn', 8)`)).id;
  await one(`select volunteer_set_event('${setup}', '${fest}')`);

  // Parents see the event and the opportunities inside it.
  await as('u-p01');
  assert.equal((await one(`select title from volunteer_events where id = '${fest}'`)).title, 'Harvest Fest');
  assert.deepEqual((await rows(`select title from volunteer_opportunities where event_id = '${fest}' order by title`)).map((o) => o.title),
    ['Bring bottled water', 'Set up the day of']);
  await rejects(`select volunteer_set_event('${setup}', null)`, /only move opportunities you lead/);
  await rejects(save(`'${fest}', 'Fall Fest', '', app.school_today() + 10`), /Only Volunteer Leaders/);

  // Only its leader changes or removes it; removing keeps the opportunities, on their own.
  await asSuper();
  await db.exec(`update profiles set volunteer_lead = true where id = ${id('u-sci')}`);
  await as('u-sci');
  await rejects(save(`'${fest}', 'Fall Fest', '', app.school_today() + 10`), /only change events you started/);
  await rejects(`select volunteer_event_delete('${fest}')`, /only remove events you started/);
  await as('u-eng');
  assert.equal((await one(save(`'${fest}', 'Harvest Fest 2026', 'Our fall festival.', app.school_today() + 10, app.school_today() + 11, 'Front lawn'`))).id, fest);
  await one(`select volunteer_event_delete('${fest}')`);
  assert.equal((await rows(`select 1 from volunteer_opportunities where event_id = '${fest}'`)).length, 0);
  assert.equal((await rows(`select 1 from volunteer_opportunities where id in ('${water}', '${setup}') and status = 'open'`)).length, 2);
  await rejects(`select volunteer_set_event('${setup}', '${fest}')`, /isn't open anymore/);
  await as('u-p01');
  assert.equal((await rows(`select 1 from volunteer_events where id = '${fest}'`)).length, 0, 'removed events are hidden');

  await asSuper();
  await db.exec(`update profiles set volunteer_lead = false where id = ${id('u-sci')};
    delete from volunteer_opportunities where id in ('${water}', '${setup}'); delete from volunteer_events`);
});

test("volunteer events: the event's leader puts its opportunities in order", async () => {
  await as('u-eng');
  const fest = (await one(`select volunteer_event_save(null, 'Harvest Fest', '', app.school_today() + 10) as id`)).id;
  const post = async (title: string, days: number) =>
    (await one(`select id from volunteer_post('${title}', '', app.school_today() + ${days}, p_event => '${fest}')`)).id;
  const water = await post('Bring bottled water', 9);
  const setup = await post('Set up the day of', 10);
  const booths = await post('Run the game booths', 10);
  const order = async () => (await rows(`select title from volunteer_opportunities where event_id = '${fest}'
    order by position nulls last, starts_on, title`)).map((o) => o.title);

  // Most important first; one left out of the list (added since) follows.
  await one(`select volunteer_event_reorder('${fest}', array['${booths}', '${water}']::uuid[])`);
  assert.deepEqual(await order(), ['Run the game booths', 'Bring bottled water', 'Set up the day of']);
  await one(`select volunteer_event_reorder('${fest}', array['${setup}', '${booths}', '${water}']::uuid[])`);
  assert.deepEqual(await order(), ['Set up the day of', 'Run the game booths', 'Bring bottled water']);

  // Only the event's leader: not parents, and not another Volunteer Leader.
  await as('u-p01');
  await rejects(`select volunteer_event_reorder('${fest}', array['${water}']::uuid[])`, /Only the event's leader/);
  await asSuper();
  await db.exec(`update profiles set volunteer_lead = true where id = ${id('u-sci')}`);
  await as('u-sci');
  await rejects(`select volunteer_event_reorder('${fest}', array['${water}']::uuid[])`, /Only the event's leader/);

  // Moving one out of the event drops its place.
  await as('u-eng');
  await one(`select volunteer_set_event('${setup}', null)`);
  assert.equal((await one(`select position from volunteer_opportunities where id = '${setup}'`)).position, null);
  assert.deepEqual(await order(), ['Run the game booths', 'Bring bottled water']);

  await asSuper();
  await db.exec(`update profiles set volunteer_lead = false where id = ${id('u-sci')};
    delete from volunteer_opportunities where id in ('${water}', '${setup}', '${booths}'); delete from volunteer_events`);
});

test('volunteer check-in: volunteers scan the QR code to check in and out, leaders mark who came, and Volunteer Leaders and directors see the hours', async () => {
  await asSuper();
  await db.exec(`delete from volunteer_opportunities; delete from volunteer_events`);
  const [jen, rosa, wei, dana, sun, mark8, priya] = ['u-eng', 'u-p01', 'u-p02', 'u-p03', 'u-p04', 'u-p08', 'u-p07'];
  const scan = (code: string, done = false) => `select volunteer_scan('${code}', ${done}) as r`;
  const codeOf = async (args: string) => (await one(`select volunteer_check_in_code(${args}) as c`)).c as string;
  const mark = (o: string, who: string, day: string, status: string | null, minutes?: number) =>
    `select volunteer_mark('${o}', ${id(who)}, ${day}, ${status ? `'${status}'` : 'null'}, ${minutes ?? 'null'})`;
  const att = (o: string, who: string, day = 'app.school_today()') => one(`select status, minutes, marked_by from volunteer_attendance
    where opportunity_id = '${o}' and user_id = ${id(who)} and day = ${day}`);
  const today = 'app.school_today()';

  // Today, with no times: its leader shows the QR code, and volunteers who said yes scan it any time today.
  await as(jen);
  const shelving = (await one(`select id from volunteer_post('Library shelving', 'Reshelve the returns.', ${today}, null, null, null, 'Library', 5)`)).id;
  const code = await codeOf(`'${shelving}'`);
  assert.equal(await codeOf(`'${shelving}'`), code, 'the same code each time');
  await as(rosa);
  await rejects(`select volunteer_check_in_code('${shelving}')`, /Only its leaders/);
  await rejects(scan(`VOL-${code}`), /isn't for anything you said yes to/);
  await one(`select volunteer_say_yes('${shelving}')`);
  await rejects(scan('VOL-12'), /isn't a volunteer check-in code/);
  await rejects(scan('VOL-0123456789abcdef'), /isn't for anything you said yes to/);
  assert.deepEqual((await one(scan(`VOL-${code}`))).r, { action: 'in', opportunityId: shelving, title: 'Library shelving' });
  assert.equal((await att(shelving, rosa)).status, 'here');
  // Scanning again asks whether she's done; only confirming checks her out. The short code under the QR works too.
  assert.equal((await one(scan(`VOL-${code}`))).r.action, 'confirm');
  assert.equal((await att(shelving, rosa)).status, 'here');
  assert.deepEqual((await one(scan(code.slice(0, 8).toUpperCase(), true))).r, { action: 'out', opportunityId: shelving, title: 'Library shelving', minutes: 0 });
  await rejects(scan(`VOL-${code}`), /already checked out today/);
  assert.deepEqual(await att(shelving, rosa), { status: 'done', minutes: 0, marked_by: (await one(`select ${id(rosa)} as u`)).u });
  // Only she and the leader see it, and nobody writes it directly.
  await as(wei);
  assert.equal((await rows(`select 1 from volunteer_attendance`)).length, 0);
  await rejects(`insert into volunteer_attendance (opportunity_id, user_id, day, status) values ('${shelving}', ${id(wei)}, ${today}, 'no_show')`,
    /permission denied/);
  await as(jen);
  assert.equal((await rows(`select 1 from volunteer_attendance where opportunity_id = '${shelving}'`)).length, 1);
  // A new code replaces the old one (a lost printout, say).
  const fresh = (await one(`select volunteer_check_in_code('${shelving}', null, true) as c`)).c;
  assert.notEqual(fresh, code);
  await as(wei);
  await one(`select volunteer_say_yes('${shelving}')`);
  await rejects(scan(`VOL-${code}`), /isn't for anything you said yes to/);

  // One code for a whole event: it checks people in to whichever of its opportunities they said yes to is open now.
  await as(jen);
  const fair = (await one(`select volunteer_event_save(null, 'Spring Fair', '', ${today}) as id`)).id;
  const tickets = (await one(`select id from volunteer_post('Ticket table', '', ${today}, null, null, null, 'Gate', 3, 'help', null, null, '${fair}')`)).id;
  const cleanup = (await one(`select id from volunteer_post('Cleanup crew', '', ${today} + 1, null, null, null, 'Field', 3, 'help', null, null, '${fair}')`)).id;
  const fairCode = await codeOf(`null, '${fair}'`);
  await as(priya);
  await rejects(`select volunteer_check_in_code(null, '${fair}')`, /Only its leaders/);
  await rejects(scan(`VOL-${fairCode}`), /isn't for anything you said yes to/);
  for (const o of [cleanup, tickets]) await one(`select volunteer_say_yes('${o}')`);
  assert.equal((await one(scan(`VOL-${fairCode}`))).r.opportunityId, tickets, "today's, not tomorrow's");
  assert.equal((await one(scan(`VOL-${fairCode}`))).r.action, 'confirm');
  assert.equal((await one(scan(`VOL-${fairCode}`, true))).r.opportunityId, tickets);
  await rejects(scan(`VOL-${fairCode}`), /already checked out today/);

  // With times, check-in opens an hour before it starts and closes when it ends, on its days only.
  await as(jen);
  const ushers = (await one(`select id from volunteer_post('Concert ushers', '', ${today}, null, '15:00', '17:00', 'Gym', 4)`)).id;
  const open = async (day: string, at: string) => (await one(`select app.volunteer_check_in_open(o, app.school_moment(${day}, '${at}')) as ok
    from volunteer_opportunities o where id = '${ushers}'`)).ok;
  assert.deepEqual([await open(today, '13:59'), await open(today, '14:00'), await open(today, '16:59'), await open(today, '17:00'),
    await open(`${today} + 1`, '15:00')], [false, true, true, false, false]);
  // Item requests have no check-in.
  const cookies = (await one(`select id from volunteer_post('Cookies', '', ${today}, null, null, null, null, null, 'items', 'dozen cookies', 4)`)).id;
  await rejects(`select volunteer_check_in_code('${cookies}')`, /has no check-in/);
  await as(wei);
  await one(`select volunteer_pledge('${cookies}', 1)`);

  // The leader checks someone in and out on the day.
  await as(jen);
  await one(mark(shelving, wei, today, 'here'));
  assert.equal((await att(shelving, wei)).status, 'here');
  await one(mark(shelving, wei, today, 'done'));
  assert.equal((await att(shelving, wei)).status, 'done');

  // An earlier day: only its leader (or the office) marks who came, done (its scheduled time unless corrected) or a no-show.
  await asSuper();
  const ago = `${today} - 3`;
  const wash = (await one(`insert into volunteer_opportunities (lead_id, title, starts_on, start_time, end_time, location)
    values (${id(jen)}, 'Car wash', ${ago}, '09:00', '12:00', 'Parking lot') returning id`)).id;
  await db.exec(`insert into volunteer_signups (opportunity_id, user_id)
    select '${wash}', u from unnest(array[${[rosa, wei, dana, sun, mark8].map(id).join(', ')}]) u`);
  for (const who of ['u-sci', rosa]) {
    await as(who);
    await rejects(mark(wash, rosa, ago, 'done'), /Only the leader/);
  }
  await as('u-admin');
  await rejects(mark(wash, dana, ago, 'no_show'), /Only the leader/);
  await as(jen);
  await rejects(mark(wash, 'u-p05', ago, 'done'), /haven't said yes/);
  await rejects(mark(wash, rosa, `${today} - 2`, 'done'), /one of its days/);
  await rejects(mark(wash, rosa, ago, 'here'), /on the day/);
  await rejects(mark(wash, rosa, ago, 'done', 2000), /from 0 to 24/);
  await one(mark(wash, rosa, ago, 'done'));
  assert.equal((await att(wash, rosa, ago)).minutes, 180, 'the scheduled three hours');
  await one(mark(wash, rosa, ago, 'done', 150));
  assert.equal((await att(wash, rosa, ago)).minutes, 150, 'corrected');
  await one(mark(wash, wei, ago, 'no_show'));
  await one(mark(wash, dana, ago, 'done'));
  await one(mark(wash, dana, ago, null));
  assert.equal(await att(wash, dana, ago), undefined, 'cleared');
  await as('u-admin', true);
  await one(mark(wash, dana, ago, 'no_show'));

  // Anyone still checked in overnight is checked out at the end time.
  await asSuper();
  await db.exec(`insert into volunteer_attendance (opportunity_id, user_id, day, status, checked_in_at)
    values ('${wash}', ${id(sun)}, ${ago}, 'here', app.school_moment(${ago}, '09:05'))`);
  assert.equal((await one(`select app.close_volunteer_days() as n`)).n, 1);
  assert.deepEqual(await att(wash, sun, ago), { status: 'done', minutes: 175, marked_by: null });
  assert.equal((await att(shelving, wei)).status, 'done', "today's are left alone");

  // Tomorrow: nothing to mark yet; as it starts, everyone who said yes is reminded to check in, once.
  await as(jen);
  const bake = (await one(`select id from volunteer_post('Bake sale', '', ${today} + 1, null, '10:00', '12:00', 'Gym', 6)`)).id;
  for (const who of [rosa, wei]) { await as(who); await one(`select volunteer_say_yes('${bake}')`); }
  await as(jen);
  await rejects(mark(bake, rosa, `${today} + 1`, 'done'), /once it comes/);
  await asSuper();
  const remind = (at: string) => `select app.volunteer_check_in_reminders(app.school_moment(${today} + 1, '${at}')) as n`;
  assert.equal((await one(remind('09:40'))).n, 0, 'not yet');
  assert.equal((await one(remind('09:50'))).n, 2);
  assert.equal((await one(remind('09:55'))).n, 0, 'once a day');
  await as(rosa);
  assert.deepEqual(await rows(`select title, body from my_notifications() where data->>'opportunityId' = '${bake}'`),
    [{ title: '📍 Check in: Bake sale', body: 'It starts at 10:00 AM at Gym. Scan the check-in QR code when you get there.' }]);

  // Everyone sees their own history; only Volunteer Leaders and directors see anyone else's, and the analytics.
  assert.deepEqual(await rows(`select title, status, minutes from volunteer_history(${id(rosa)}) order by day, title`), [
    { title: 'Car wash', status: 'done', minutes: 150 },
    { title: 'Library shelving', status: 'done', minutes: 0 },
    { title: 'Bake sale', status: 'coming', minutes: null },
  ]);
  await rejects(`select * from volunteer_history(${id(wei)})`, /for Volunteer Leaders and directors/);
  await rejects(`select * from volunteer_stats()`, /for Volunteer Leaders and directors/);
  // Not the rest of the office (groups.manage runs check-in, but doesn't see the analytics); a director only once verified.
  await asSuper();
  const tier = async (k: string) => (await one(`select admin_tier from profiles where id = ${id(k)}`)).admin_tier;
  const director = (await tier('u-admin')) === 'director' ? 'u-admin' : 'u-ap';
  const administrator = director === 'u-admin' ? 'u-ap' : 'u-admin';
  assert.equal(await tier(director), 'director');
  assert.notEqual(await tier(administrator), 'director');
  assert.equal((await one(`select app.has_permission('groups.manage', ${id(administrator)}) as ok`)).ok, true);
  await as(administrator, true);
  await rejects(`select * from volunteer_stats()`, /for Volunteer Leaders and directors/);
  await rejects(`select * from volunteer_history(${id(rosa)})`, /for Volunteer Leaders and directors/);
  await as(director);
  await rejects(`select * from volunteer_stats()`, /for Volunteer Leaders and directors/);
  await as(director, true);
  assert.ok((await rows(`select * from volunteer_stats()`)).length > 0);
  assert.equal((await rows(`select * from volunteer_history(${id(rosa)})`)).length, 3);
  await as(jen);
  assert.deepEqual((await rows(`select status from volunteer_history(${id(mark8)})`)).map((r) => r.status), ['missed']);
  const stats = async (args = '') => Object.fromEntries((await rows(`select * from volunteer_stats(${args})`)).map((r) => [r.user_id, r]));
  const u = Object.fromEntries(await Promise.all([jen, rosa, wei, dana, sun, mark8].map(async (w) => [w, (await one(`select ${id(w)} as u`)).u])));
  const pick = (r: any) => r && ({ shifts: r.shifts, minutes: r.minutes, no_shows: r.no_shows, unmarked: r.unmarked, led: r.led,
    recent_shifts: r.recent_shifts, recent_minutes: r.recent_minutes, upcoming: r.upcoming, busy: r.busy });
  let s = await stats();
  assert.deepEqual(pick(s[u[rosa]]), { shifts: 2, minutes: 150, no_shows: 0, unmarked: 0, led: 0, recent_shifts: 2, recent_minutes: 150, upcoming: 1, busy: false });
  assert.deepEqual(pick(s[u[wei]]), { shifts: 1, minutes: 0, no_shows: 1, unmarked: 0, led: 0, recent_shifts: 1, recent_minutes: 0, upcoming: 1, busy: false });
  assert.deepEqual(pick(s[u[dana]]), { shifts: 0, minutes: 0, no_shows: 1, unmarked: 0, led: 0, recent_shifts: 0, recent_minutes: 0, upcoming: 0, busy: false });
  assert.deepEqual(pick(s[u[sun]]), { shifts: 1, minutes: 175, no_shows: 0, unmarked: 0, led: 0, recent_shifts: 1, recent_minutes: 175, upcoming: 0, busy: false });
  assert.deepEqual(pick(s[u[mark8]]), { shifts: 0, minutes: 0, no_shows: 0, unmarked: 1, led: 0, recent_shifts: 0, recent_minutes: 0, upcoming: 0, busy: false });
  // Leading counts toward doing a lot: the car wash (3 hours), shelving and the ticket table (no times) and the ushers (2 hours);
  // tomorrow's bake sale and cleanup are coming.
  assert.deepEqual(pick(s[u[jen]]), { shifts: 0, minutes: 0, no_shows: 0, unmarked: 0, led: 4, recent_shifts: 4, recent_minutes: 300, upcoming: 2, busy: false });
  assert.equal(s[u[rosa]].school_role, 'parent');
  assert.equal(s[u[jen]].name, 'Jennifer Taylor');
  // From yesterday on: the car wash is left out, and so is anyone who only had it.
  s = await stats(`${today} - 1`);
  assert.equal(s[u[rosa]].shifts, 1);
  assert.equal(s[u[mark8]], undefined);

  // A director sets how much is a lot (not a Volunteer Leader or the rest of the office); then the busiest are flagged.
  assert.equal((await one(`select volunteer_busy_limits() as l`)).l.canEdit, false);
  await rejects(`select volunteer_set_busy_limits(2, 3)`, /Only a director/);
  await as(administrator, true);
  assert.equal((await one(`select volunteer_busy_limits() as l`)).l.canEdit, false);
  await rejects(`select volunteer_set_busy_limits(2, 3)`, /Only a director/);
  await as(director);
  await rejects(`select volunteer_set_busy_limits(2, 3)`, /MFA_REQUIRED/);
  await as(director, true);
  assert.deepEqual((await one(`select volunteer_busy_limits() as l`)).l, { hours: 12, shifts: 6, canEdit: true });
  await rejects(`select volunteer_set_busy_limits(0, 3)`, /from 1 to 200/);
  await one(`select volunteer_set_busy_limits(2, 3)`);
  s = await stats();
  assert.deepEqual(Object.values(s).filter((r: any) => r.busy).map((r: any) => r.user_id).sort(), [u[jen], u[rosa], u[sun]].sort());

  await asSuper();
  await db.exec(`delete from volunteer_opportunities; delete from volunteer_events;
    update app.settings set value = '12' where key = 'volunteer_busy_hours'; update app.settings set value = '6' where key = 'volunteer_busy_shifts'`);
});

test("photos: anyone who sees an album adds photos; staff remove anyone's with a reason, and whoever added it is told", async () => {
  await asSuper();
  const events = (await one(`select id from gallery_categories where name = 'Events'`)).id;
  await one('select app.make_grade_albums(app.school_year_end())');
  const grade = async (g: number) => (await one(`select id from gallery_albums where grade = ${g} and school_year = app.school_year_end()`)).id;
  const [ninth, tenth] = [await grade(9), await grade(10)];
  await as('u-eng');
  const album = (await one(`select gallery_album_save(null, 'Field Day', '', '2026-11-06', false, '${events}') as id`)).id;
  const staffOnly = (await one(`select gallery_album_save(null, 'Teacher lunch', '', '2026-11-06', false, '${events}', 'staff') as id`)).id;
  const me = async () => (await one(`select auth.uid()::text as u`)).u as string;
  const uidOf = async (l: string) => (await one(`select ${id(l)}::text as u`)).u as string;
  const add = async (a: string, file: string) => one(`select gallery_add_photos('${a}', '[{"path":"${await me()}/${file}","width":10,"height":10}]') as n`);

  // A parent, a student and a Family account add photos (and upload the files) to their own folder only.
  for (const u of ['u-p01', 'u-s01', 'u-gran']) {
    await as(u);
    assert.equal((await add(album, `${u}.jpg`)).n, 1, u);
  }
  await as('u-p01');
  const rosa = await me();
  await rejects(`select gallery_add_photos('${album}', '[{"path":"${await uidOf('u-p02')}/x.jpg","width":1,"height":1}]')`, /own folder/);
  await db.exec(`insert into storage.objects (bucket_id, name, owner) values ('gallery', '${rosa}/f1.jpg', '${rosa}')`);
  await rejects(`insert into storage.objects (bucket_id, name, owner) values ('gallery', '${await uidOf('u-p02')}/f1.jpg', '${rosa}')`, /row-level security/);
  await db.exec(`delete from storage.objects where name = '${rosa}/f1.jpg'`);

  // Only to albums they can see: their own grade's, not another's or a staff-only one; substitutes none.
  await as('u-p07');
  assert.equal((await add(ninth, 'ninth.jpg')).n, 1);
  await rejects(`select gallery_add_photos('${tenth}', '[{"path":"${await me()}/t.jpg","width":1,"height":1}]')`, /albums you can see/);
  await rejects(`select gallery_add_photos('${staffOnly}', '[{"path":"${await me()}/s.jpg","width":1,"height":1}]')`, /albums you can see/);
  await as('u-sub');
  await rejects(`select gallery_add_photos('${album}', '[{"path":"${await me()}/s.jpg","width":1,"height":1}]')`, /albums you can see/);

  // A parent removes their own photo, no reason needed; not someone else's.
  const photoOf = async (u: string) => {
    await asSuper();
    return (await one(`select id from gallery_photos where album_id = '${album}' and created_by = ${id(u)}`)).id as string;
  };
  const [rosasPhoto, avasPhoto] = [await photoOf('u-p01'), await photoOf('u-s01')];
  await as('u-p01');
  await rejects(`select gallery_photo_delete('${avasPhoto}')`, /photos you added/);
  assert.equal((await one(`select gallery_photo_delete('${rosasPhoto}') as p`)).p, `${rosa}/u-p01.jpg`);

  // A teacher who didn't start the album removes Ava's photo with a reason and a note; Ava is told who and why.
  await as('u-sci');
  await rejects(`select gallery_photo_delete('${avasPhoto}')`, /Choose why/);
  await rejects(`select gallery_photo_delete('${avasPhoto}', 'nope')`, /Choose why/);
  await rejects(`select gallery_photo_delete('${avasPhoto}', 'other')`, /Add a note/);
  assert.ok((await one(`select gallery_photo_delete('${avasPhoto}', 'permission', 'Please check with families before posting their children.') as p`)).p);
  await asSuper();
  const notice = await one(`select title, body, data from notifications where user_id = ${id('u-s01')} order by created_at desc limit 1`);
  assert.equal(notice.title, '📷 A photo you added was removed');
  assert.equal(notice.body, 'Jessica Allen removed it from "Field Day". Reason: Shows a student without photo permission. '
    + 'Note: Please check with families before posting their children.');
  assert.equal(notice.data.albumId, album);

  // The app and the database list the same reasons.
  assert.deepEqual(await rows(`select key, label from app.photo_removal_reasons()`), REMOVAL_REASONS.map((r) => ({ ...r })));

  // Up to 100 a day for families (staff have no limit).
  await as('u-gran');
  const gran = await me();
  const many = JSON.stringify(Array.from({ length: 99 }, (_, i) => ({ path: `${gran}/bulk-${i}.jpg`, width: 1, height: 1 })));
  assert.equal((await one(`select gallery_add_photos('${album}', '${many}') as n`)).n, 99);
  await rejects(`select gallery_add_photos('${album}', '[{"path":"${gran}/one-more.jpg","width":1,"height":1}]')`, /100 photos a day/);

  // Removing the album tells everyone else who added photos to it.
  await as('u-eng');
  await one(`select gallery_album_delete('${album}')`);
  await one(`select gallery_album_delete('${staffOnly}')`);
  await asSuper();
  assert.equal((await one(`select body from notifications where user_id = ${id('u-gran')} and data ? 'photos' order by created_at desc limit 1`)).body,
    'Jennifer Taylor removed "Field Day", with 100 photos you added.');
  await db.exec(`delete from gallery_photos where album_id = '${ninth}'`);
});

test("grade albums: only that grade's families and staff see them, and keep them; event albums are for everyone", async () => {
  await asSuper();
  const y = (await one('select app.school_year_end() as y')).y as number;
  await one(`select app.make_grade_albums(${y})`);
  const made = await rows(`select grade, title from gallery_albums where school_year = ${y} order by grade`);
  assert.deepEqual(made.map((a) => a.grade), [-3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 'K2 through 12th');
  assert.equal(made.find((a) => a.grade === 3).title, `3rd Grade ${y - 1}–${String(y).slice(2)}`);
  assert.equal(made.find((a) => a.grade === -1).title, `K4 ${y - 1}–${String(y).slice(2)}`);
  const album = async (g: number, year = y) => {
    await asSuper();
    return (await one(`select id from gallery_albums where grade = ${g} and school_year = ${year}`)).id as string;
  };
  const [ninth, tenth] = [await album(9), await album(10)];
  const sees = async (u: string, a: string, mfa = false) => {
    await as(u, mfa);
    return (await rows(`select 1 from gallery_albums where id = '${a}'`)).length === 1;
  };

  // A 9th grader's parent (and the 9th grader) see the 9th grade album, not 10th; a 10th grader's parent the other way round.
  assert.equal(await sees('u-p07', ninth), true, 'Priya Shah: Emma is in 9th');
  assert.equal(await sees('u-p07', tenth), false);
  assert.equal(await sees('u-s09', ninth), true);
  assert.equal(await sees('u-s09', tenth), false);
  assert.equal(await sees('u-p04', tenth), true, 'Sun Kim: Noah is in 10th');
  assert.equal(await sees('u-p04', ninth), false);
  assert.equal(await sees('u-p04', await album(3)), false);
  // Staff see every grade; Family accounts (June is linked to Ava, 10th) see none.
  assert.equal(await sees('u-eng', ninth), true);
  assert.equal(await sees('u-libr', await album(-3)), true);
  assert.equal(await sees('u-gran', tenth), false);

  // Photos and their files follow the album.
  await as('u-eng');
  const me = (await one(`select auth.uid()::text as u`)).u;
  await one(`select gallery_add_photos('${tenth}', '[{"path":"${me}/g10.jpg","width":10,"height":10,"caption":"Science fair"}]')`);
  await asSuper();
  await db.exec(`insert into storage.objects (bucket_id, name, owner) values ('gallery', '${me}/g10.jpg', '${me}'), ('gallery', '${me}/g10_t.jpg', '${me}')`);
  for (const [u, n] of [['u-p07', 0], ['u-p04', 1], ['u-s01', 1]] as const) {
    await as(u);
    assert.equal((await rows(`select 1 from gallery_photos where album_id = '${tenth}'`)).length, n, u);
    assert.equal((await rows(`select 1 from storage.objects where bucket_id = 'gallery' and name like '${me}/g10%'`)).length, n * 2, u);
  }

  // Joining during the year: a parent linked now gets the album at once, and keeps it after the link goes.
  await asSuper();
  await db.exec(`insert into guardians (guardian_id, student_id) values (${id('u-p02')}, ${id('u-s09')})`);
  assert.equal(await sees('u-p02', ninth), true);
  await asSuper();
  await db.exec(`delete from guardians where guardian_id = ${id('u-p02')} and student_id = ${id('u-s09')}`);
  assert.equal(await sees('u-p02', ninth), true, 'kept until it is taken off');

  // Moving up: last year's albums stay too (Emma, in 9th now, was in 8th).
  await asSuper();
  await one(`select app.make_grade_albums(${y - 1})`);
  assert.equal(await sees('u-p07', await album(8, y - 1)), true);
  assert.equal(await sees('u-p07', await album(9, y - 1)), false);

  // Taking it off your own account: it doesn't come back with the next daily run.
  await as('u-p07');
  await one(`select gallery_album_leave('${ninth}')`);
  await rejects(`select gallery_album_leave('${ninth}')`, /isn't on your account/);
  await asSuper();
  await one(`select app.make_grade_albums(${y})`);
  assert.equal(await sees('u-p07', ninth), false);
  assert.equal(await sees('u-s09', ninth), true, 'Emma keeps hers');

  // The office (gallery.manage, with the authenticator) sees who's on it and puts people on or takes them off.
  await as('u-eng');
  await rejects(`select * from gallery_album_people('${ninth}')`, /permission/);
  await as('u-ap');
  await rejects(`select * from gallery_album_people('${ninth}')`, /MFA_REQUIRED/);
  await as('u-ap', true);
  const people = await rows(`select * from gallery_album_people('${ninth}')`);
  const priya = people.find((p) => p.name === 'Priya Shah');
  assert.deepEqual([priya.removed, priya.removed_by_self], [true, true]);
  assert.equal(people.find((p) => p.name === 'Emma Shah').removed, false);
  await one(`select gallery_album_set_member('${ninth}', ${id('u-p07')}, true)`);
  assert.equal(await sees('u-p07', ninth), true);
  await as('u-ap', true);
  await one(`select gallery_album_set_member('${ninth}', ${id('u-p02')}, false)`);
  assert.equal(await sees('u-p02', ninth), false);
  await rejects(`insert into gallery_album_members (album_id, user_id) values ('${ninth}', ${id('u-p01')})`, /permission denied/);

  // News of new photos in a grade album goes to its people only.
  await as('u-ap', true);
  const grades = (await one(`select id from gallery_categories where name = 'Grades'`)).id;
  await one(`select gallery_album_save('${tenth}', '10th Grade', '', null, true, '${grades}', 'everyone')`);
  await asSuper();
  const told = (await rows(`select user_id from notifications where data->>'albumId' = '${tenth}'`)).map((n) => n.user_id);
  const [kim, shah] = [(await one(`select ${id('u-p04')} as u`)).u, (await one(`select ${id('u-p07')} as u`)).u];
  assert.ok(told.includes(kim) && !told.includes(shah) && !told.includes(null), 'only the 10th grade');

  // Leaving the school (the account deleted): their place on the album goes with it.
  const temp = (await one(`insert into profiles (first_name, last_name, school_role, grade, managed) values ('Temp', 'Kid', 'student', 10, true) returning id`)).id;
  assert.equal((await rows(`select 1 from gallery_album_members where album_id = '${tenth}' and user_id = '${temp}'`)).length, 1);
  await db.exec(`delete from profiles where id = '${temp}'`);
  assert.equal((await rows(`select 1 from gallery_album_members where user_id = '${temp}'`)).length, 0);

  // Event albums: a Volunteer Leader (a parent here) makes Harvest Fest's with the event; once per event; everyone sees it.
  await db.exec(`update profiles set volunteer_lead = true where id = ${id('u-p05')}`);
  await as('u-p05');
  const fest = (await one(`select volunteer_event_save(null, 'Harvest Fest', '', app.school_today() + 10) as id`)).id;
  const festAlbum = (await one(`select gallery_event_album(p_volunteer_event => '${fest}') as a`)).a;
  assert.equal((await one(`select gallery_event_album(p_volunteer_event => '${fest}') as a`)).a, festAlbum);
  await as('u-p01');
  await rejects(`select gallery_event_album(p_volunteer_event => '${fest}')`, /leader or staff/);
  for (const u of ['u-p01', 'u-s09', 'u-gran', 'u-eng']) assert.equal(await sees(u, festAlbum), true, u);
  await asSuper();
  assert.equal((await one(`select title from gallery_albums where id = '${festAlbum}'`)).title, 'Harvest Fest');

  // And for school calendar events: staff make them (not parents, and not for a group's calendar).
  await as('u-ap', true);
  const program = (await one(`insert into events (title, starts_on) values ('Christmas Program', '2026-12-10') returning id`)).id;
  const dinner = (await one(`insert into events (group_id, title, starts_on) values (${id('g-vb')}, 'Team dinner 2', '2026-12-11') returning id`)).id;
  await as('u-p01');
  await rejects(`select gallery_event_album(p_calendar_event => '${program}')`, /Only staff/);
  await as('u-eng');
  const programAlbum = (await one(`select gallery_event_album(p_calendar_event => '${program}') as a`)).a;
  await rejects(`select gallery_event_album(p_calendar_event => '${dinner}')`, /school calendar/);
  await rejects(`select gallery_album_set_member('${programAlbum}', ${id('u-p01')}, true)`, /permission|MFA_REQUIRED/);
  assert.equal(await sees('u-p04', programAlbum), true);

  await asSuper();
  await db.exec(`update profiles set volunteer_lead = false where id = ${id('u-p05')};
    delete from gallery_albums where id in ('${festAlbum}', '${programAlbum}'); delete from volunteer_events where id = '${fest}';
    delete from events where id in ('${program}', '${dinner}')`);
});

test("one database for every school: names come from settings, and a school's own file switches them", async () => {
  await asSuper();
  // No function names a school: they read app.brand() (Kingdom Heights' names are the defaults).
  const named = await rows(`select p.oid::regprocedure::text as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app') and p.prosrc ~ '(KH Royals|Royals Connect|Royal News|Kingdom Heights|khroyals|Wildcats|Westminster)'
      and p.proname <> 'seed_id'`);  // demo ids hash 'khroyals:<id>' in every school's project: only a fixed key
  assert.deepEqual(named.map((r) => r.f), [], 'use app.brand(...) in shared migrations; school data goes in supabase/schools/<id>/');
  assert.deepEqual(await one(`select app.brand('app_name') a, app.brand('connect_name') c, app.brand('nope') n`),
    { a: 'KH Royals', c: 'Royals Connect', n: 'nope' });

  // Westminster's file, tried inside a transaction that's rolled back.
  const dir = join(ROOT, 'supabase/schools/wca');
  await db.exec('begin');
  try {
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) await db.exec(sql(join('supabase/schools/wca', f)));
    assert.deepEqual(await one(`select app.brand('app_name') a, app.brand('school_full_name') f, app.brand('web_app') w, app.setting('email_from') e`),
      { a: 'WCA', f: 'Westminster Christian Academy', w: 'https://royalrockinapps.github.io/khroyals/wca/', e: 'WCA Car Line <noreply@wca-hsv.org>' });
    assert.match((await one(`select app.setting('market_terms') t`)).t, /^The Westminster Marketplace/);
    assert.equal((await rows(`select 1 from newsletters where source_url like '%royals-news%'`)).length, 0);
    await rejects(`select app.use_car_pass('not-a-pass')`, /^Open WCA on your phone/);
  } finally {
    await db.exec('rollback');
    await asSuper();
  }
  assert.equal((await one(`select app.brand('app_name') a`)).a, 'KH Royals');
});

test('Connect groups: members hide a group from their list; owners archive, restore and delete it', async () => {
  // Jennifer starts a group and adds Ava; Ava posts.
  await as('u-eng');
  const settings = JSON.stringify((await one(`select settings from groups where id = ${id('g-eng-p3')}`)).settings).replace(/'/g, "''");
  const g = (await one(`select id from create_group('Book club', '', '📖', '#00239C', 'club', '${settings}'::jsonb, '[]'::jsonb)`)).id as string;
  await one(`select set_membership('${g}', ${id('u-s01')}, 'member')`);
  await as('u-s01');
  await one(`select id from create_post('${g}', 'message', 'Chapter 1 thoughts')`);
  const mine = async () => (await rows(`select id from my_groups()`)).map((r) => r.id);

  // Hide: only from Ava's own list (she was put in it, so she can't leave), and back again.
  assert.ok((await mine()).includes(g));
  await one(`select group_hide('${g}', true)`);
  assert.ok(!(await mine()).includes(g));
  assert.deepEqual((await rows(`select id from my_hidden_groups()`)).map((r) => r.id), [g]);
  assert.equal((await rows(`select 1 from posts where group_id = '${g}'`)).length, 1, 'hidden, not gone: she can still open it');
  await rejects(`select group_hide(${id('g-faculty')}, true)`, /not in this group/);
  await one(`select group_hide('${g}', false)`);
  assert.ok((await mine()).includes(g));

  // Only the owner (or groups.manage) archives; an unverified admin is asked to verify.
  await rejects(`select * from group_archive('${g}', true)`, /Only the group's owners can archive it/);
  await as('u-ap');
  await rejects(`select * from group_archive('${g}', true)`, /MFA_REQUIRED/);
  await as('u-eng');
  await rejects(`select group_delete('${g}', 'Book club')`, /Archive the group first/);
  await one(`select * from group_archive('${g}', true)`);

  // Archived: gone for Ava (list, the group, its posts) and closed to new posts; still there for its owner.
  await as('u-s01');
  assert.ok(!(await mine()).includes(g));
  assert.equal((await rows(`select 1 from groups where id = '${g}'`)).length, 0);
  assert.equal((await rows(`select 1 from posts where group_id = '${g}'`)).length, 0);
  await rejects(`select * from create_post('${g}', 'message', 'Hello?')`, /archived|permission|not/i);
  await as('u-eng');
  assert.ok(!(await mine()).includes(g));
  assert.deepEqual((await rows(`select id from archived_groups()`)).map((r) => r.id), [g]);
  assert.equal((await rows(`select 1 from posts where group_id = '${g}'`)).length, 1);
  await rejects(`select * from create_post('${g}', 'message', 'Anyone?')`, /archived/);

  // Restore brings it back for everyone.
  await one(`select * from group_archive('${g}', false)`);
  await as('u-s01');
  assert.ok((await mine()).includes(g));

  // Delete: archived first, then the name typed to confirm; the school's log keeps it.
  await as('u-eng');
  await one(`select * from group_archive('${g}', true)`);
  await rejects(`select group_delete('${g}', 'book')`, /Type the group's name, Book club/);
  await one(`select group_delete('${g}', ' book CLUB ')`);
  await asSuper();
  assert.equal((await rows(`select 1 from groups where id = '${g}'`)).length, 0);
  assert.equal((await rows(`select 1 from posts where group_id = '${g}'`)).length, 0);
  assert.deepEqual(await one(`select action, detail->>'name' as name, detail->>'posts' as posts from audit_log where target_id = '${g}' and action = 'group.deleted'`),
    { action: 'group.deleted', name: 'Book club', posts: '1' });
});

test('Connect groups: a member mutes a group on their phone for a while or until they unmute it; the bell keeps it', async () => {
  // Jennifer starts a group (every message notifies) with Ava and Mia in it; they all have phones.
  await as('u-eng');
  const base = (await one(`select settings from groups where id = ${id('g-eng-p3')}`)).settings;
  const settings = JSON.stringify({ ...base, notificationDefault: 'all' }).replace(/'/g, "''");
  const g = (await one(`select id from create_group('Field trip', '', '🚌', '#00239C', 'club', '${settings}'::jsonb, '[]'::jsonb)`)).id as string;
  await one(`select set_membership('${g}', ${id('u-s01')}, 'member')`);
  await one(`select set_membership('${g}', ${id('u-s02')}, 'member')`);
  await asSuper();
  await db.exec(`insert into push_tokens (token, user_id, platform) values ('ExponentPushToken[mute-s01]', ${id('u-s01')}, 'ios'),
                 ('ExponentPushToken[mute-eng]', ${id('u-eng')}, 'ios'), ('ExponentPushToken[mute-s02]', ${id('u-s02')}, 'ios') on conflict (token) do nothing`);
  const [ava, jen] = [(await one(`select ${id('u-s01')} as u`)).u as string, (await one(`select ${id('u-eng')} as u`)).u as string];
  const post = async (who: string, body: string) => {
    await as(who);
    const p = (await one(`select id from create_post('${g}', 'message', '${body}')`)).id as string;
    await asSuper();
    return { post: p, note: (await one(`select id from notifications where post_id = '${p}' and audience = 'group'`)).id as string };
  };
  const phones = async (n: string) => (await rows(`select user_id from app.push_targets('${n}')`)).map((r) => r.user_id as string);
  const wants = async (n: string, at: string) => (await one(`select app.wants_push(n, '${ava}', ${at}) as w from notifications n where id = '${n}'`)).w;
  const bell = async (n: string) => {
    await as('u-s01');
    const there = (await rows(`select id from my_notifications()`)).some((r) => r.id === n);
    await asSuper();
    return there;
  };

  const first = (await post('u-eng', 'Bus leaves at 8')).note;
  assert.ok((await phones(first)).includes(ava), 'not muted: it reaches her phone');

  // Ava mutes it for an hour: Jennifer's messages stay off her phone but are under her bell; an hour on, they'd ring again.
  await as('u-s01');
  assert.ok((await one(`select group_mute('${g}', 60) between now() + interval '59 minutes' and now() + interval '61 minutes' as ok`)).ok);
  const quiet = await post('u-eng', 'Bring a lunch');
  assert.ok(!(await phones(quiet.note)).includes(ava), 'muted: not on her phone');
  assert.equal((await phones(quiet.note)).length, 1, 'Mia still gets it');
  assert.ok(await bell(quiet.note), 'muted: still under her bell');
  assert.equal(await wants(quiet.note, `now() + interval '61 minutes'`), true, 'the hour runs out');

  // It's hers only: what she sends still reaches Jennifer. A reply to her in the group would stay off her phone too (checked
  // on a reply-shaped copy: the test log wants every real notification to reach someone's phone).
  const hers = await post('u-s01', 'Can I bring my camera?');
  assert.ok((await phones(hers.note)).includes(jen));
  const reply = `jsonb_populate_record(n, jsonb_build_object('audience', 'user', 'user_id', '${ava}', 'data', n.data || '{"reply": true}'))`;
  assert.equal((await one(`select app.wants_push(${reply}, '${ava}') as w from notifications n where id = '${quiet.note}'`)).w, false,
    'a reply in a muted group is quiet too');
  assert.equal((await one(`select muted_until from memberships where group_id = '${g}' and user_id = '${ava}'`)).muted_until, null,
    'not the moderators\' mute: she can still post');

  // Until she turns it back on; a school announcement sent to the group's members still comes through.
  await as('u-s01');
  assert.ok((await one(`select group_mute('${g}') = 'infinity' as forever`)).forever);
  await asSuper();
  assert.equal(await wants(quiet.note, `now() + interval '1 year'`), false);
  assert.equal((await one(`select app.wants_push(jsonb_populate_record(n, '{"data": {"announcementId": "a", "groupId": "g"}}'), '${ava}') as w
    from notifications n where id = '${quiet.note}'`)).w, true, 'school announcements aren\'t muted');

  // Unmuting brings the phone back.
  await as('u-s01');
  assert.equal((await one(`select group_mute('${g}', 0) as u`)).u, null);
  await asSuper();
  assert.ok((await phones(quiet.note)).includes(ava));

  // Only members mute, and only for up to a month.
  await as('u-s01');
  await rejects(`select group_mute('${g}', -5)`, /how long/);
  await rejects(`select group_mute('${g}', 60 * 24 * 40)`, /how long/);
  await as('u-p02');
  await rejects(`select group_mute('${g}', 60)`, /not in this group/);
  await asSuper();
  await db.exec(`delete from push_tokens where token like 'ExponentPushToken[mute-%'`);
});

test('calendar subscriptions: one private link each, the right events, never a student\'s name', async () => {
  const at = (days: number, h = 16) => `((app.school_today() + ${days})::timestamp + interval '${h} hours') at time zone 'America/Chicago'`;
  const ava = (await one(`select ${id('u-s01')} as u`)).u as string;
  // An activity with Ava (Rosa's daughter, in Jennifer's class) registered, and a game.
  await as('u-admin', true);
  const club = await one(`select * from sport_save(null, 'Chess Club', '♟️', '', 'clubs')`);
  await one(`select sport_set_coach('${club.id}', ${id('u-vbcoach')}, true)`);
  await as('u-vbcoach');
  const season = await one(`select * from season_save(null, '${club.id}', 'Fall', app.school_today() - 1, app.school_today() + 40, app.school_today() - 1, app.school_today() + 5)`);
  await as('u-p01');
  const reg = await one(`select * from sport_register('${season.id}', '${ava}')`);
  await as('u-vbcoach');
  await one(`select * from sport_decide('${reg.id}', true)`);
  const match = await one(`select * from sport_event_save(null, '${season.id}', 'competition', 'Regional match', ${at(3)}, null, 'Library', null, '', '100 Main St')`);

  // Links: one each, the same until a new one is made; nothing without an approved account.
  await as('u-p01');
  const rosa = (await one(`select calendar_feed_token() t`)).t as string;
  assert.match(rosa, /^[0-9a-f]{64}$/);
  assert.equal((await one(`select calendar_feed_token() t`)).t, rosa);
  await as('u-eng');
  const jen = (await one(`select calendar_feed_token() t`)).t as string;
  await one(`select * from personal_event_save(null, 'Faculty meeting', app.school_today() + 1, '07:30', '08:15', 'Library')`);
  await one(`select student_event_plan('${match.id}', true)`);

  // Calendar apps can't sign in: the key is the only way in.
  await asSuper();
  await db.exec('set role anon');
  const feed = async (t: string) => rows(`select * from calendar_feed_events('${t}')`);
  const rosaFeed = await feed(rosa);
  const jenFeed = await feed(jen);
  assert.ok(rosaFeed.some((e) => e.uid === `activity-${match.id}` && e.title === '♟️ Chess Club · Regional match' && e.location === 'Library, 100 Main St'));
  assert.ok(rosaFeed.some((e) => e.uid.startsWith('school-') && e.start_date), 'the school calendar, as all-day dates');
  assert.ok(!rosaFeed.some((e) => e.uid.startsWith('mine-')), "not Jennifer's events");
  assert.ok(jenFeed.some((e) => e.title === 'Faculty meeting' && e.location === 'Library' && e.starts_at && !e.start_date));
  assert.ok(jenFeed.some((e) => e.uid === `activity-${match.id}`), 'the game she plans to go to');
  const names = (await rows(`select first_name || ' ' || last_name n from profiles where school_role = 'student'`)).map((r) => r.n);
  for (const e of [...rosaFeed, ...jenFeed]) for (const n of names) assert.ok(!`${e.title} ${e.details ?? ''}`.includes(n), `${n} in ${e.title}`);
  assert.equal((await feed('0'.repeat(64))).length, 0);
  assert.equal((await rows(`select * from calendar_event('activity-${match.id}')`)).length, 1, 'one public event, for Add to calendar');
  await rejects(`select calendar_feed_token()`, /permission denied/);

  // A new link turns the old one off.
  await as('u-p01');
  const fresh = (await one(`select calendar_feed_token(true) t`)).t as string;
  assert.notEqual(fresh, rosa);
  await asSuper();
  assert.equal((await rows(`select * from calendar_feed_events('${rosa}')`)).length, 0);
  assert.ok((await rows(`select * from calendar_feed_events('${fresh}')`)).length > 0);
  await db.exec(`delete from sports where id = '${club.id}'; delete from personal_events where owner_id = ${id('u-eng')}`);
});

test('newsletter issues written in the app; each school\'s own data files apply to its project', async () => {
  const blocks = `'[{"kind":"text","title":"Book Fair","paragraphs":[[{"text":"Monday."}]]}]'::jsonb`;
  await as('u-eng');
  await rejects(`select newsletter_write(null, 'Royals News', app.school_today(), ${blocks})`, /permission/);
  await as('u-admin', true);
  await rejects(`select newsletter_write(null, '  ', app.school_today(), ${blocks})`, /title/);
  await rejects(`select newsletter_write(null, 'Royals News', app.school_today(), '[]'::jsonb)`, /Write something/);
  await rejects(`select newsletter_write(null, 'Royals News', app.school_today(), '[{"kind":"video"}]'::jsonb)`, /can't show/);
  const nid = (await one(`select newsletter_write(null, 'Royals News', app.school_today(), ${blocks}) id`)).id as string;
  assert.equal((await one(`select source_url from newsletters where id = '${nid}'`)).source_url, `app:${nid}`);
  await one(`select newsletter_write('${nid}', 'Royals News (fixed)', app.school_today(), ${blocks})`);
  assert.equal((await one(`select title from newsletters where id = '${nid}'`)).title, 'Royals News (fixed)');
  const smore = (await one(`select id from newsletters where source_url like 'https://app.smore.com/%' limit 1`)).id;
  await rejects(`select newsletter_write('${smore}', 'x', app.school_today(), ${blocks})`, /Only issues written in the app/);
  await as('u-p01');
  assert.equal((await one(`select title from newsletters where id = '${nid}'`)).title, 'Royals News (fixed)', 'everyone reads it');

  // Kingdom Heights' own files (its Oct 30 issue) apply cleanly, inside a rolled-back transaction.
  await asSuper();
  await db.exec('begin');
  try {
    for (const f of readdirSync(join(ROOT, 'supabase/schools/khroyals')).filter((x) => x.endsWith('.sql')).sort()) await db.exec(sql(join('supabase/schools/khroyals', f)));
    const oct30 = await one(`select title, jsonb_array_length(blocks) n from newsletters where sent_on = '2026-10-30'`);
    assert.deepEqual(oct30, { title: 'Royals News', n: 9 });
  } finally {
    await db.exec('rollback');
  }
  await db.exec(`delete from newsletters where id = '${nid}'`);
});

test('report an absence: parents tell the office and the teachers, who see it on the roll; the office marks it seen', async () => {
  const ava = (await one(`select ${id('u-s01')} as u`)).u as string;   // in Jennifer's English 10 – Period 3; Rosa's daughter
  const told = async (who: string, key = 'absenceId') => { await as(who); return (await rows(`select title, body, data from my_notifications() where data ? '${key}'`)); };

  // Only her parents report, from today on, with a time for late or early.
  await as('u-p02');
  await rejects(`select * from absence_report('${ava}', 'absent', app.school_today())`, /Only a child's parents/);
  await as('u-eng');
  await rejects(`select * from absence_report('${ava}', 'absent', app.school_today())`, /Only a child's parents/);
  await as('u-p01');
  await rejects(`select * from absence_report('${ava}', 'absent', app.school_today() - 1)`, /today or a day ahead/);
  await rejects(`select * from absence_report('${ava}', 'late', app.school_today())`, /What time/);
  await rejects(`select * from absence_report('${ava}', 'absent', app.school_today(), app.school_today() + 40)`, /30 days/);
  await rejects(`select * from absence_report('${ava}', 'gone', app.school_today())`, /absent, late or leaving early/);
  const sick = await one(`select * from absence_report('${ava}', 'absent', app.school_today(), app.school_today() + 1, null, 'sick', 'Fever since last night')`);
  const late = await one(`select * from absence_report('${ava}', 'late', app.school_today() + 3, null, '10:30', 'appointment')`);
  assert.equal(String(late.ends_on), String(late.starts_on));

  // Her teacher and the office are told and see it; another family doesn't.
  const jen = await told('u-eng');
  assert.ok(jen.some((n) => /^📝 Ava · absent today–|^📝 Ava · absent /.test(n.title) && n.body === 'Fever since last night'), JSON.stringify(jen.map((n) => n.title)));
  assert.equal((await rows(`select * from absence_list(app.school_today(), 7)`)).length, 2);
  const roll = (await one(`select class_attendance_roll('eng10-p3') r`)).r;
  const rosa = (await one(`select app.checkin_name(${id('u-p01')}) n`)).n;   // an earlier test may have renamed her
  assert.deepEqual(roll.students.find((x: any) => x.id === ava).reported, { kind: 'absent', reason: 'sick', at: null, note: 'Fever since last night', by: rosa });
  await rejects(`select absence_seen('${sick.id}')`, /permission/);
  await as('u-p02');
  assert.equal((await rows(`select * from absence_list(app.school_today(), 7)`)).length, 0);
  assert.equal((await rows(`select 1 from absence_reports`)).length, 0);

  // The office marks it seen; Rosa hears back.
  await as('u-ap', true);
  assert.ok((await told('u-ap')).length >= 2);
  await as('u-ap', true);
  const office = await rows(`select * from absence_list(app.school_today(), 7)`);
  assert.deepEqual(office.map((r) => [r.kind, r.reason, r.at_time, r.classes]), [['absent', 'sick', null, 'English 10 – Period 3'], ['late', 'appointment', '10:30', 'English 10 – Period 3']]);
  await one(`select absence_seen('${sick.id}')`);
  assert.ok((await told('u-p01')).some((n) => n.title === '✅ The office got it'));

  // Rosa calls the late arrival off; it's gone from the roll's day and everyone's told.
  await as('u-p02');
  await rejects(`select absence_cancel('${late.id}')`, /isn't yours/);
  await as('u-p01');
  await one(`select absence_cancel('${late.id}')`);
  assert.ok((await told('u-eng')).some((n) => n.title.startsWith('↩️ Called off: Ava · arriving late')));
  await as('u-p01');
  assert.deepEqual((await rows(`select status from absence_list(app.school_today() + 3)`)).map((r) => r.status), ['cancelled']);
  await asSuper();
  await db.exec(`delete from absence_reports`);
});

test('lunch visits: the office opens lunch times, families book after reading the allergy notes, staff see who is coming', async () => {
  const ava = (await one(`select ${id('u-s01')} as u`)).u as string;   // 10th grade; Rosa's daughter; in Jennifer's class
  // A school day next week that the calendar doesn't close.
  await asSuper();
  const day = (await one(`select d::date as d from generate_series(app.school_today() + 1, app.school_today() + 20, interval '1 day') d
    where extract(isodow from d) between 1 and 5 and not app.lunch_closed(d::date) limit 1`)).d;
  const dow = (await one(`select extract(isodow from '${String(day.toISOString?.() ?? day).slice(0, 10)}'::date)::int n`)).n;
  const ymd = String(day.toISOString?.() ?? day).slice(0, 10);
  await db.exec(`insert into student_details (student_id, allergies) values ('${ava}', 'Peanuts (severe)')
                 on conflict (student_id) do update set allergies = excluded.allergies`);

  // Only lunch.manage sets the lunch times; it's an admin power.
  await as('u-eng');
  await rejects(`select * from lunch_window_save(null, 'Upper school lunch', array[${dow}], '11:30', '12:00', 9, 12, 3)`, /permission/);
  await as('u-ap', true);
  await rejects(`select * from lunch_window_save(null, 'Upper school lunch', array[${dow}], '12:00', '11:30', 9, 12, 3)`, /ends after/);
  const w = await one(`select * from lunch_window_save(null, 'Upper school lunch', array[${dow}], '11:30', '12:00', 9, 12, 3)`);
  assert.deepEqual(w.weekdays, [1, 2, 3, 4, 5], 'every school day, whatever weekdays an older app sends');
  const little = await one(`select * from lunch_window_save(null, 'K–2nd lunch', array[1,2,3,4,5], '10:45', '11:15', 0, 2, 10)`);

  // Rosa sees Ava's open lunches (not the K–2nd one), reads the allergy notes, and books with one guest.
  await asSuper();
  const face = (await one(`select avatar_url from profiles where id = '${ava}'`)).avatar_url as string | null;
  await db.exec(`update profiles set avatar_url = 'children/${ava}/face.jpg' where id = '${ava}'`);
  await as('u-p01');
  assert.deepEqual((await rows(`select first_name, avatar_url from lunch_my_kids()`)).find((k) => k.first_name === 'Ava'),
    { first_name: 'Ava', avatar_url: `children/${ava}/face.jpg` }, 'her photo, for the circle');
  const slots = await rows(`select * from lunch_slots('${ava}', '${ymd}', 1)`);
  assert.deepEqual(slots.map((x) => [x.name, x.spots_left]), [['Upper school lunch', 3]]);
  // Every school day in the next two weeks is open: weekends and days the calendar closes aren't.
  const iso = (d: any) => String(d.toISOString?.() ?? d).slice(0, 10);
  const openDays = (await rows(`select day from lunch_slots('${ava}', '${ymd}', 14) where name = 'Upper school lunch'`)).map((x) => iso(x.day));
  await asSuper();
  const schoolDays = (await rows(`select d::date as day from generate_series('${ymd}'::date, '${ymd}'::date + 13, interval '1 day') d
    where not app.lunch_closed(d::date)`)).map((x) => iso(x.day));
  assert.deepEqual(openDays, schoolDays);
  // A break (Christmas, spring) can close most of two weeks, so only some open day is required; never a weekend.
  assert.ok(openDays.length > 0 && schoolDays.every((d) => ![0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay())));
  await as('u-p01');
  const notes = await one(`select * from lunch_allergy_notes('${w.id}', '${ava}')`);
  assert.equal(notes.own, 'Peanuts (severe)');
  assert.ok(notes.others.includes('Peanuts (severe)'), 'allergies in those grades, without names');
  assert.ok(!JSON.stringify(notes.others).includes('Ava'));
  await rejects(`select * from lunch_visit_book('${w.id}', '${ymd}', '${ava}', 1, '', false)`, /allergy notes/);
  await rejects(`select * from lunch_visit_book('${little.id}', '${ymd}', '${ava}', 0, '', true)`, /isn't for this child's grade/);
  await rejects(`select * from lunch_visit_book('${w.id}', '${ymd}', '${ava}', 4, '', true)`, /up to 3 guests/);
  const visit = await one(`select * from lunch_visit_book('${w.id}', '${ymd}', '${ava}', 1, 'Bringing grandma', true)`);
  await rejects(`select * from lunch_visit_book('${w.id}', '${ymd}', '${ava}', 0, '', true)`, /already coming/);
  assert.equal((await one(`select spots_left from lunch_slots('${ava}', '${ymd}', 1)`)).spots_left, 1);

  // Not anyone's child: another parent can't book or see it; it fills up.
  await as('u-p02');
  await rejects(`select * from lunch_visit_book('${w.id}', '${ymd}', '${ava}', 0, '', true)`, /Only a child's parents/);
  assert.equal((await rows(`select 1 from lunch_visits`)).length, 0);
  assert.equal((await rows(`select * from lunch_slots('${ava}', '${ymd}', 1)`)).length, 0);

  // Her teacher is told; staff see the day's visitors with the child's allergies.
  await as('u-eng');
  assert.ok((await rows(`select title from my_notifications() where data ? 'lunchVisitId'`)).some((n) => /🍎 Ros\w+ R\. is coming to lunch with Ava/.test(n.title)));
  const list = await rows(`select * from lunch_visitors('${ymd}')`);
  assert.deepEqual(list.map((x) => [x.visitor, x.student, x.guests, x.allergies, x.note]),
    [[(await one(`select app.checkin_name(${id('u-p01')}) n`)).n, 'Ava Reyes', 1, 'Peanuts (severe)', 'Bringing grandma']]);
  assert.ok(['parent', 'mother'].includes(list[0].relation));
  await as('u-p02');
  assert.equal((await rows(`select * from lunch_visitors('${ymd}')`)).length, 0, 'families don\'t see the list');

  // A closed day cancels its visits and tells the visitor; the visitor can also call one off.
  await as('u-ap', true);
  await one(`select lunch_close_day('${ymd}', true, 'Field day')`);
  await as('u-p01');
  assert.equal((await one(`select status from lunch_visits where id = '${visit.id}'`)).status, 'cancelled');
  assert.ok((await rows(`select body from my_notifications() where data->>'lunchVisitId' = '${visit.id}'`)).some((n) => /Field day/.test(n.body)));
  assert.equal((await rows(`select * from lunch_slots('${ava}', '${ymd}', 1)`)).length, 0, 'closed');
  await as('u-ap', true);
  await one(`select lunch_close_day('${ymd}', false)`);
  await as('u-p01');
  const again = await one(`select * from lunch_visit_book('${w.id}', '${ymd}', '${ava}', 0, '', true)`);
  await as('u-p02');
  await rejects(`select lunch_visit_cancel('${again.id}')`, /permission/);
  await as('u-p01');
  await one(`select lunch_visit_cancel('${again.id}')`);
  await as('u-eng');
  assert.ok((await rows(`select title from my_notifications() where data->>'lunchVisitId' = '${again.id}'`)).some((n) => n.title === '🍎 Lunch visit called off'));

  await as('u-ap', true);
  await one(`select lunch_window_delete('${w.id}')`);
  await one(`select lunch_window_delete('${little.id}')`);
  await asSuper();
  await db.exec(`delete from lunch_visits; update student_details set allergies = '' where student_id = '${ava}'`);
  await db.query(`update profiles set avatar_url = $1 where id = $2`, [face, ava]);
});

test("student records: linked to the school's system, never copied; only the student and their parents read them", async () => {
  await asSuper();
  const actAs = async (uuid: string) => {
    await asSuper();
    await db.exec(`select set_config('request.jwt.claim.sub', '${uuid}', false),
      set_config('request.jwt.claims', json_build_object('sub', '${uuid}', 'aal', 'aal1')::text, false); set role authenticated;`);
  };
  // A parent with two children (the older one has a login), another parent, and a Family account picking up the older one.
  const mom = (await one(`insert into profiles (first_name, last_name, school_role) values ('Ngozi', 'Okafor', 'parent') returning id`)).id;
  const kid = async (first: string, grade: number, birthday: string) => {
    const k = (await one(`insert into profiles (first_name, last_name, school_role, grade, managed) values ('${first}', 'Okafor', 'student', ${grade}, true) returning id`)).id;
    await db.exec(`insert into student_details (student_id, birthday) values ('${k}', '${birthday}'); insert into guardians (guardian_id, student_id) values ('${mom}', '${k}')`);
    return k;
  };
  const young = await kid('Zoe', 3, '2017-04-02');
  const old = await kid('Ada', 9, '2011-01-15');
  const grandma = (await one(`insert into profiles (first_name, last_name, school_role) values ('Grace', 'Okafor', 'family') returning id`)).id;
  await db.exec(`insert into family_pickups (family_id, student_id) values ('${grandma}', '${old}')`);
  const link = (p: object) => `select sis_link('${JSON.stringify(p)}'::jsonb) as r`;
  const students = [
    { sisId: '1001', profileId: old, firstName: 'Ada', lastName: 'Okafor' },
    // Matched by name and birthday (accents and case don't matter).
    { sisId: '1002', firstName: 'ZOË', lastName: 'okafor', birthday: '2017-04-02' },
    { sisId: '9999', firstName: 'Nobody', lastName: 'Here', birthday: '2012-02-02' },
  ];

  // Only the service role links, and only links: a record is never kept unless it's a made-up one on a sample link.
  await as('u-admin', true);
  await rejects(link({ source: 'blackbaud', students }), /permission denied/);
  await asSuper();
  await rejects(link({ students: [] }), /which system/);
  await rejects(link({ source: 'blackbaud', students: [{ ...students[0], sample: { schoolYear: 2027, courses: [] } }] }), /Only sample records/);
  assert.deepEqual((await one(link({ source: 'blackbaud', students }))).r, { students: 2, unmatched: [{ sisId: '9999', name: 'Nobody Here' }], removed: 0 });
  assert.deepEqual((await rows(`select sis_id, source, sample from sis_students where student_id in ('${old}', '${young}') order by sis_id`))
    .map((l) => [l.sis_id, l.source, l.sample]), [['1001', 'blackbaud', null], ['1002', 'blackbaud', null]]);
  // Linking again keeps where the alerts are; a new id in the system starts them over.
  await db.exec(`update sis_students set alerts_from = now() where student_id in ('${old}', '${young}')`);
  await one(link({ source: 'blackbaud', students: [students[0], { ...students[1], sisId: '1003' }] }));
  assert.deepEqual((await rows(`select sis_id, alerts_from is not null as kept from sis_students where student_id in ('${old}', '${young}') order by sis_id`))
    .map((l) => [l.sis_id, l.kept]), [['1001', true], ['1003', false]]);

  // The parent: both children, oldest first, and the oldest's link unless they pick one; the record itself is read live.
  await actAs(mom);
  let r = (await one(`select student_record_access() as r`)).r;
  assert.deepEqual(r.students.map((s: any) => s.firstName), ['Ada', 'Zoe']);
  assert.deepEqual([r.studentId, r.link, r.birthday, Number(r.below), r.scale[0].letter], [old, { sisId: '1001', source: 'blackbaud' }, '2011-01-15', 70, 'A']);
  assert.equal(r.system, null, 'no system set yet');
  r = (await one(`select student_record_access('${young}') as r`)).r;
  assert.deepEqual([r.studentId, r.link.sisId], [young, '1003']);
  // Phones that haven't updated still ask the old way: their students with no record, no alerts, and a note for a class.
  r = (await one(`select student_record('${young}') as r`)).r;
  assert.deepEqual(Object.keys(r).sort(), ['record', 'scale', 'studentId', 'students']);
  assert.deepEqual([r.students.map((s: any) => s.firstName), r.studentId, r.record], [['Ada', 'Zoe'], young, null]);
  assert.equal((await one(`select student_alerts() as r`)).r, null);
  await rejects(`select student_course(gen_random_uuid())`, /Update the app/);
  await rejects(`select * from sis_students`, /permission denied/);

  // The student with a login: only their own.
  await actAs(old);
  r = (await one(`select student_record_access() as r`)).r;
  assert.deepEqual([r.students.map((s: any) => s.id), r.link.sisId], [[old], '1001']);
  await rejects(`select student_record_access('${young}')`, /your own or your children/);

  // Nobody else: another parent, a teacher, the office, the Family account.
  for (const who of ['u-p02', 'u-eng']) {
    await as(who, true);
    await rejects(`select student_record_access('${old}')`, /your own or your children/);
    await rejects(`select student_record('${old}')`, /your own or your children/);
  }
  await as('u-admin', true);
  await rejects(`select student_record_access('${old}')`, /your own or your children/);
  await actAs(grandma);
  r = (await one(`select student_record_access() as r`)).r;
  assert.deepEqual([r.students, r.link], [[], null]);
  await rejects(`select student_record_access('${old}')`, /your own or your children/);

  await asSuper();
  await db.exec(`delete from profiles where id in ('${old}', '${young}', '${grandma}', '${mom}')`);
});

test("class sections from the school's system: their own ids, teachers by email, students by their links", async () => {
  await asSuper();
  const ava = (await one(`select ${id('u-s01')} as u`)).u;   // in the hand-made English 10 – Period 3
  const liam = (await one(`select ${id('u-s02')} as u`)).u;
  const emails = await rows(`select id, email from profile_private where id in (${id('u-eng')}, ${id('u-p02')})`);
  await db.exec(`insert into sis_students (student_id, sis_id, source) values ('${ava}', 'bb-ava', 'blackbaud'), ('${liam}', 'bb-liam', 'blackbaud');
    insert into profile_private (id, email) values (${id('u-eng')}, 'Teacher.Eng@school.test'), (${id('u-p02')}, 'parent@school.test')
    on conflict (id) do update set email = excluded.email`);
  const sync = (sections: object[]) => one(`select sis_roster_import('${JSON.stringify({ source: 'blackbaud', sections })}'::jsonb) as r`);
  const handMade = async () => (await rows(`select profile_id from roster_members where roster_id = 'eng10-p3'`)).length;
  const before = await handMade();

  await as('u-admin', true);
  await rejects(`select sis_roster_import('{"source": "blackbaud", "sections": []}'::jsonb)`, /permission denied/);
  await asSuper();
  let r = (await sync([
    { sisId: '501', name: 'Biology – Period 2', teacherEmail: 'teacher.eng@school.test', students: ['bb-ava', 'bb-liam', 'bb-nobody'] },
    // A parent's email never makes them a class's teacher.
    { sisId: '502', name: 'Art', teacherEmail: 'parent@school.test', students: ['bb-liam'] },
  ])).r;
  assert.deepEqual(r, { sections: 2, gone: 0, unmatchedTeachers: ['parent@school.test'], unmatchedStudents: ['bb-nobody'] });
  const section = async (rid: string) => {
    const x = await one(`select name, lead_id from rosters where id = '${rid}' and kind = 'section'`);
    return [x.name, x.lead_id, (await rows(`select profile_id from roster_members where roster_id = '${rid}' order by profile_id`)).map((m) => m.profile_id)];
  };
  const eng = (await one(`select ${id('u-eng')} as u`)).u;
  assert.deepEqual(await section('blackbaud:501'), ['Biology – Period 2', eng, [ava, liam].sort()]);
  assert.deepEqual(await section('blackbaud:502'), ['Art', null, [liam]]);

  // The next night: Liam moved out of Biology, Art is gone (emptied, no teacher, its history kept); hand-made sections stay.
  r = (await sync([{ sisId: '501', name: 'Biology – Period 2', teacherEmail: 'teacher.eng@school.test', students: ['bb-ava'] }])).r;
  assert.deepEqual([r.sections, r.gone], [1, 1]);
  assert.deepEqual(await section('blackbaud:501'), ['Biology – Period 2', eng, [ava]]);
  assert.deepEqual(await section('blackbaud:502'), ['Art', null, []]);
  assert.equal(await handMade(), before, 'Admin portal sections are left alone');
  await rejects(`select sis_roster_import('{"source": "blackbaud", "sections": [{"sisId": "503"}]}'::jsonb)`, /id and name/);
  // A failed read that sends nothing changes nothing.
  await rejects(`select sis_roster_import('{"source": "blackbaud", "sections": []}'::jsonb)`, /nothing was changed/);
  await rejects(`select sis_roster_import('{"source": "blackbaud"}'::jsonb)`, /nothing was changed/);
  assert.deepEqual(await section('blackbaud:501'), ['Biology – Period 2', eng, [ava]]);

  await db.exec(`delete from rosters where id like 'blackbaud:%'; delete from sis_students where source = 'blackbaud';
    delete from profile_private where id in (${id('u-eng')}, ${id('u-p02')})`);
  for (const e of emails) await db.exec(`insert into profile_private (id, email) values ('${e.id}', ${e.email === null ? 'null' : `'${e.email}'`})`);
});

test("moving to another student system: students move by name and birthday, then the old system's sections and links retire", async () => {
  await asSuper();
  const q = (fn: string, p: object) => `select ${fn}('${JSON.stringify(p).replace(/'/g, "''")}'::jsonb) as r`;
  const call = (fn: string, p: object) => one(q(fn, p));
  const mom = (await one(`insert into profiles (first_name, last_name, school_role) values ('Lena', 'Ruiz', 'parent') returning id`)).id;
  const kid = async (first: string, birthday: string) => {
    const k = (await one(`insert into profiles (first_name, last_name, school_role, grade, managed) values ('${first}', 'Ruiz', 'student', 5, true) returning id`)).id;
    await db.exec(`insert into student_details (student_id, birthday) values ('${k}', '${birthday}'); insert into guardians (guardian_id, student_id) values ('${mom}', '${k}')`);
    return k as string;
  };
  const [nia, omar, tess, sam] = [await kid('Nia', '2015-03-04'), await kid('Omar', '2015-06-07'), await kid('Tess', '2015-09-10'), await kid('Sam', '2015-12-01')];
  await call('sis_link', { source: 'sample', students: [{ sisId: 'sam-sample', profileId: sam, firstName: 'Sam', lastName: 'Ruiz', sample: { schoolYear: 2027 } }] });
  const links = async () => (await rows(`select student_id, source || ':' || sis_id as l, alerts_from is not null as alerts from sis_students
    where student_id in ('${nia}', '${omar}', '${tess}', '${sam}')`)).reduce((o, x) => ({ ...o, [x.student_id]: [x.l, x.alerts] }), {} as Record<string, unknown>);
  const members = async (rid: string) => (await rows(`select profile_id from roster_members where roster_id = '${rid}' order by profile_id`)).map((m) => m.profile_id);
  const handMade = await members('eng10-p3');

  // Only the setup script (the service role) says which system the school uses, retires one or runs the sync now.
  await as('u-admin', true);
  await rejects(`select sis_system_set('{"source": "facts", "name": "FACTS"}'::jsonb)`, /permission denied/);
  await rejects(`select sis_system_get()`, /permission denied/);
  await rejects(`select sis_sync_start(true)`, /permission denied/);
  await rejects(`select sis_retire_source('facts')`, /permission denied/);
  await asSuper();
  assert.equal((await one(`select sis_sync_start() as s`)).s, null, 'nothing to sync before a system is set');
  await rejects(q('sis_system_set', { source: 'facts' }), /system's name/);
  await rejects(q('sis_system_set', { source: 'sample', name: 'Sample' }), /which system/);
  await rejects(q('sis_system_set', { source: 'facts', name: 'FACTS', portalUrl: 'http://sis.example.test' }), /https/);
  const factsSystem = { source: 'facts', name: 'FACTS', portalName: 'FACTS Family Portal', portalUrl: 'https://sis.example.test/family-portal' };
  assert.equal((await call('sis_system_set', factsSystem)).r, null);
  // The nightly sync runs once in 20 hours however often the function is woken; the script runs it now.
  assert.equal((await one(`select sis_sync_start() as s`)).s.source, 'facts');
  assert.equal((await one(`select sis_sync_start() as s`)).s, null);
  assert.deepEqual((await one(`select sis_sync_start(true) as s`)).s, factsSystem);

  // FACTS's sync sends every student; one who's no longer sent loses their link, and an empty read changes nothing.
  const facts = [{ sisId: '7', firstName: 'Nia', lastName: 'Ruiz', birthday: '2015-03-04' }, { sisId: '8', firstName: 'Omar', lastName: 'Ruiz', birthday: '2015-06-07' },
    { sisId: '9', firstName: 'Tess', lastName: 'Ruiz', birthday: '2015-09-10' }];
  assert.deepEqual((await call('sis_link', { source: 'facts', full: true, students: facts })).r, { students: 3, unmatched: [], removed: 0 });
  assert.equal((await call('sis_link', { source: 'facts', full: true, students: facts.slice(0, 2) })).r.removed, 1);
  await rejects(q('sis_link', { source: 'facts', full: true, students: [] }), /No students came/);
  await call('sis_link', { source: 'facts', full: true, students: facts });
  await call('sis_roster_import', { source: 'facts', sections: [{ sisId: '30', name: 'Math 5', teacherEmail: null, students: ['7', '8', '9'] }] });
  await db.exec(`update sis_students set alerts_from = now() where source = 'facts';
    insert into sis_alerts_sent (student_id, kind, course_key, item_key) values ('${nia}', 'missing', '2027:30', 'q1'), ('${omar}', 'low', '2027:30', '')`);

  // Parents see which system it is and its portal.
  await db.exec(`select set_config('request.jwt.claim.sub', '${mom}', false),
    set_config('request.jwt.claims', json_build_object('sub', '${mom}', 'aal', 'aal1')::text, false); set role authenticated;`);
  assert.deepEqual((await one(`select student_record_access('${nia}') as r`)).r.system, factsSystem);

  // Next year: Blackbaud. Its ids are its own (Blackbaud's 7 is Omar), Tess isn't in it, and the students move over.
  await asSuper();
  assert.deepEqual((await call('sis_system_set', { source: 'blackbaud', name: 'Blackbaud', portalUrl: 'https://school.example.test/app#login' })).r, factsSystem);
  const bb = [{ sisId: '7', firstName: 'Omar', lastName: 'Ruiz', birthday: '2015-06-07' }, { sisId: '1', firstName: 'nia', lastName: 'RUIZ', birthday: '2015-03-04' }];
  assert.deepEqual((await call('sis_link', { source: 'blackbaud', full: true, students: bb })).r, { students: 2, unmatched: [], removed: 0 });
  await call('sis_roster_import', { source: 'blackbaud', sections: [{ sisId: '30', name: 'Math 6', students: ['1', '7'] }] });
  assert.deepEqual(await links(), {
    [nia]: ['blackbaud:1', false], [omar]: ['blackbaud:7', false], [tess]: ['facts:9', true], [sam]: ['sample:sam-sample', false],
  });
  assert.equal((await rows(`select 1 from sis_alerts_sent where student_id in ('${nia}', '${omar}')`)).length, 0, 'alerts start over in the new system');
  assert.deepEqual(await members('facts:30'), [nia, omar, tess].sort(), 'FACTS sections stay until they are retired');

  // Retiring FACTS: its sections emptied (history kept), its leftover links gone; samples and hand-made sections stay.
  await rejects(`select sis_retire_source('sample')`, /Say which system/);
  assert.deepEqual((await one(`select sis_retire_source('blackbaud') as r`)).r, { sections: 1, links: 1 });
  assert.deepEqual([await members('facts:30'), (await one(`select lead_id from rosters where id = 'facts:30'`)).lead_id], [[], null]);
  assert.deepEqual(await members('blackbaud:30'), [nia, omar].sort());
  assert.deepEqual(await members('eng10-p3'), handMade);
  assert.deepEqual(await links(), { [nia]: ['blackbaud:1', false], [omar]: ['blackbaud:7', false], [sam]: ['sample:sam-sample', false] });

  // Disconnecting leaves nothing to sync.
  assert.equal((await call('sis_system_set', { source: 'none' })).r.source, 'blackbaud');
  assert.equal((await one(`select sis_sync_start(true) as s`)).s, null);

  await db.exec(`delete from rosters where id in ('facts:30', 'blackbaud:30'); delete from app.settings where key = 'sis_synced_at';
    delete from profiles where id in ('${nia}', '${omar}', '${tess}', '${sam}', '${mom}')`);
});

test('the bell counts new notifications until the bell page opens them', async () => {
  await as('u-p04');
  await one('select clear_my_notifications()');
  assert.equal((await one('select my_unread_count() as n')).n, 0);
  await asSuper();
  await db.exec(`select app.notify_user(${id('u-p04')}, 'One', '', '{}'), app.notify_user(${id('u-p04')}, 'Two', '', '{}')`);
  await as('u-p04');
  assert.equal((await one('select my_unread_count() as n')).n, 2);
  const [first] = await rows('select id from my_notifications(50)');
  await one(`select mark_notifications_opened(array['${first.id}']::uuid[])`);
  assert.equal((await one('select my_unread_count() as n')).n, 1);
  await one('select clear_my_notifications()');
  assert.equal((await one('select my_unread_count() as n')).n, 0);
  // Only your own: someone else's count is theirs, and signed-out visitors have none.
  await as('u-p07');
  await one('select my_unread_count() as n');
  await asSuper();
  await db.exec('set role anon');
  await rejects('select my_unread_count()', /permission denied/);
  await asSuper();
});

test("volunteer coaches: an activity's coaches post opportunities and start events like Volunteer Leaders", async () => {
  await asSuper();
  const sport = (await one(`insert into sports (name) values ('Cross country') returning id`)).id;
  const post = `select * from volunteer_post('Water table helpers', 'Hand out water at the finish.', app.school_today() + 6)`;
  const start = `select volunteer_event_save(null, 'Home meet', '', app.school_today() + 6) as id`;

  // A teacher who isn't a Volunteer Leader can't, until she coaches an activity.
  await as('u-sci');
  await rejects(post, /Only Volunteer Leaders and coaches can post/);
  await rejects(start, /Only Volunteer Leaders and coaches can start events/);
  await asSuper();
  await db.exec(`insert into sport_coaches (sport_id, user_id) values ('${sport}', ${id('u-sci')}), ('${sport}', ${id('u-p02')})`);
  await as('u-sci');
  const ev = (await one(start)).id;
  const opp = await one(`select * from volunteer_post('Water table helpers', 'Hand out water at the finish.', app.school_today() + 6,
    null, '08:00', '11:00', 'Finish line', 4, 'help', null, null, '${ev}')`);
  assert.equal(opp.event_id, ev);
  // She leads what she posted: invites and check-in are hers.
  assert.equal((await one(`select volunteer_invite('${opp.id}', array[${id('u-p03')}]) as n`)).n, 1);
  assert.match((await one(`select volunteer_check_in_code('${opp.id}') as c`)).c, /\S/);
  // Volunteer analytics stay with Volunteer Leaders and directors.
  await rejects(`select * from volunteer_stats()`, /Volunteer Leaders and directors/);

  // Coaching only counts for staff: a parent on an activity's coaches doesn't post.
  await as('u-p02');
  await rejects(post, /Only Volunteer Leaders and coaches/);

  await asSuper();
  await db.exec(`delete from volunteer_opportunities where id = '${opp.id}'; delete from volunteer_events where id = '${ev}'; delete from sports where id = '${sport}'`);
});

test("staff today: the Planner's count of what's waiting on a teacher or the office", async () => {
  // The next Monday with school (not in a break), so the day's roll and reports are the test's own.
  const monday = `(select d::date from generate_series(app.school_today() + (8 - extract(isodow from app.school_today()))::int,
    app.school_today() + 120, interval '7 days') d where not exists (select 1 from events where group_id is null
    and category in ('No School', 'Teacher In-Service', 'E-Learning') and d::date between starts_on and coalesce(ends_on, starts_on)) limit 1)`;
  const today = async (who: string, mfa = false, day = monday) => { await as(who, mfa); return (await one(`select staff_today(${day}) as t`)).t; };

  // Parents and students get nothing; a teacher gets no admin counts.
  assert.deepEqual(await today('u-p01'), {});
  assert.deepEqual(await today('u-s01'), {});
  const before = await today('u-eng');
  assert.equal(before.roll, 1, "English 10's roll isn't taken");
  // Unmarked volunteer days are counted back from the day asked about, so those are asked about today.
  const toMark = async () => (await today('u-eng', false, 'app.school_today()')).volunteerToMark as number;
  const toMarkBefore = await toMark();
  for (const k of ['absencesToSee', 'questionsToRoute', 'feedbackNew', 'accountsWaiting', 'familyRequests']) assert.equal(before[k], undefined, k);

  // Ava's parent reports her out that day, a question is assigned to her teacher, Rosa is coming to lunch, and a
  // volunteer shift the teacher led two days ago is still unmarked.
  await asSuper();
  await db.exec(`insert into absence_reports (student_id, kind, starts_on, ends_on, reason, reported_by)
                 values (${id('u-s01')}, 'absent', ${monday}, ${monday}, 'sick', ${id('u-p01')})`);
  const q = await one(`insert into school_questions (asker_id, subject, status, assignee_id)
                       values (${id('u-p02')}, 'Summer reading list?', 'assigned', ${id('u-eng')}) returning id`);
  const w = await one(`insert into lunch_windows (name, weekdays, start_time, end_time, grade_from, grade_to, capacity)
                       values ('Test lunch', array[1, 2, 3, 4, 5], '11:00', '11:30', -3, 12, 10) returning id`);
  await db.exec(`insert into lunch_visits (window_id, day, student_id, visitor_id, allergy_ack_at) values ('${w.id}', ${monday}, ${id('u-s01')}, ${id('u-p01')}, now())`);
  const shift = await one(`insert into volunteer_opportunities (lead_id, title, starts_on) values (${id('u-eng')}, 'Library shelving', app.school_today() - 2) returning id`);
  await db.exec(`insert into volunteer_signups (opportunity_id, user_id) values ('${shift.id}', ${id('u-p01')})`);

  const after = await today('u-eng');
  assert.equal(after.absencesToday, (before.absencesToday ?? 0) + 1);
  assert.equal(after.questionsAssigned, before.questionsAssigned + 1);
  assert.equal(after.lunchVisitors, before.lunchVisitors + 1);
  assert.equal(await toMark(), toMarkBefore + 1);
  // A teacher who doesn't teach Ava sees none of it.
  const sci = await today('u-sci');
  assert.equal(sci.absencesToday, undefined, 'leads no class');
  assert.equal(sci.lunchVisitors, 0);

  // Marking the volunteer takes it off; so does a sub covering English 10 for the roll.
  await as('u-eng');
  await one(`select volunteer_mark('${shift.id}', ${id('u-p01')}, app.school_today() - 2, 'done')`);
  await asSuper();
  const sub = await one(`insert into sub_assignments (substitute_id, starts_on, ends_on, start_time, end_time)
                         values (${id('u-sci')}, ${monday}, ${monday}, '08:00', '15:00') returning id`);
  await db.exec(`insert into sub_assignment_sections values ('${sub.id}', 'eng10-p3')`);
  const covered = await today('u-eng');
  assert.equal(await toMark(), toMarkBefore);
  assert.equal(covered.roll, 0, 'the sub takes it');
  assert.equal(covered.subCovering, 1);
  // No roll on a weekend.
  assert.equal((await today('u-eng', false, `${monday} + 5`)).roll, undefined);

  // The office: its counts only in a verified session.
  const unverified = await today('u-admin');
  for (const k of ['absencesToSee', 'questionsToRoute', 'feedbackNew', 'accountsWaiting', 'familyRequests']) assert.equal(unverified[k], undefined, k);
  const office = await today('u-admin', true);
  assert.ok(office.absencesToSee >= 1, 'the report nobody has marked seen');
  assert.ok(office.lunchVisitors >= 1, 'every visitor');
  for (const k of ['questionsToRoute', 'feedbackNew', 'accountsWaiting', 'familyRequests']) assert.equal(typeof office[k], 'number', k);
  await asSuper();
  await db.exec('set role anon');
  await rejects('select staff_today()', /permission denied/);

  await asSuper();
  await db.exec(`delete from absence_reports where student_id = ${id('u-s01')} and starts_on = ${monday};
                 delete from school_questions where id = '${q.id}'; delete from lunch_windows where id = '${w.id}';
                 delete from volunteer_opportunities where id = '${shift.id}'; delete from sub_assignments where id = '${sub.id}'`);
});

test('on-site attendance: staff check in at school, the office signs visitors in, and students are followed until they go home', async () => {
  await asSuper();
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const [ava, liv, s03, s04, rosa, p02, eng, sci, couns] = await Promise.all(
    ['u-s01', 'u-s02', 'u-s03', 'u-s04', 'u-p01', 'u-p02', 'u-eng', 'u-sci', 'u-couns'].map(uid));
  const sec = 'eng10-p3';
  const before = (await one(`select value from app.settings where key = 'dismissal_time'`)).value;
  const weekday = (await one(`select extract(isodow from app.school_today())::int <= 5 as w`)).w as boolean;
  /** Before or after today's dismissal, whatever the clock says. */
  const dismissed = async (yes: boolean) => {
    await asSuper();
    await db.exec(`update app.settings set value = '${yes ? '00:00' : '23:59'}' where key = 'dismissal_time'`);
  };
  const today = async () => { await as('u-admin', true); return (await one(`select on_site_today() as t`)).t; };
  // A clean day for the class's students (earlier tests may have sent one home through the car line).
  const kids = [ava, liv, s03, s04].map((x) => `'${x}'`).join(', ');
  await db.exec(`delete from carline_pickups where student_id in (${kids}); delete from school_checks where student_id in (${kids});
    delete from class_attendance where student_id in (${kids}); delete from absence_reports where student_id in (${kids});
    delete from checkout_list_students where student_id in (${kids})`);

  // Teachers and staff check themselves in, at school only; checking in twice changes nothing.
  await as('u-p01');
  await rejects(`select campus_check('in', ${AT}, 10)`, /teachers and staff/);
  assert.equal((await one(`select my_campus_status() as s`)).s.role, null);
  await as('u-eng');
  assert.equal((await one(`select my_campus_status() as s`)).s.role, 'faculty');
  await rejects(`select campus_check('in')`, /Turn on location/);
  await rejects(`select campus_check('in', 34.80, -86.6177, 10)`, /about 5\.1 miles from school/);
  await rejects(`select campus_check('sideways', ${AT}, 10)`, /check in or check out/);
  assert.equal((await one(`select campus_check('in', ${AT}, 10) as s`)).s.here, true);
  assert.equal((await one(`select campus_check('in', ${AT}, 10) as s`)).s.checks.length, 1);
  await as('u-couns');
  assert.equal((await one(`select campus_check('in', ${AT}, 10) as s`)).s.role, 'staff');
  const out = (await one(`select campus_check('out') as s`)).s;
  assert.deepEqual([out.here, out.checks.length], [false, 2]);
  assert.equal((await rows(`select 1 from campus_checks`)).length, 2, 'their own checks only');

  // The office checks a teacher in for them.
  await as('u-sci');
  await rejects(`select campus_check_for('${eng}', 'out')`, /permission/);
  await as('u-admin');
  await rejects(`select campus_check_for('${sci}', 'in')`, /MFA_REQUIRED/);
  await as('u-admin', true);
  await rejects(`select campus_check_for('${ava}', 'in')`, /teacher or staff/);
  await one(`select campus_check_for('${sci}', 'in')`);
  await as('u-sci');
  assert.equal((await one(`select my_campus_status() as s`)).s.checks[0].byOffice, true);

  // Visitors: the office signs them in and out; today's lunch visitors wait to be signed in.
  await asSuper();
  const lunchWindow = (await one(`insert into lunch_windows (name, weekdays, start_time, end_time, grade_from, grade_to, capacity)
    values ('Test lunch', '{1,2,3,4,5}', '11:30', '12:00', 0, 12, 10) returning id`)).id;
  const lunch = (await one(`insert into lunch_visits (window_id, day, student_id, visitor_id, guests, allergy_ack_at)
    values ('${lunchWindow}', app.school_today(), '${ava}', '${rosa}', 1, now()) returning id`)).id;
  await as('u-sci');
  await rejects(`select visitor_sign_in('Pat Doe')`, /permission/);
  await rejects(`select visitors_today()`, /permission/);
  await as('u-admin', true);
  await rejects(`select visitor_sign_in('  ')`, /visitor's name/);
  await rejects(`select visitor_sign_in('Pat Doe', '', 11)`, /Up to 10/);
  const plumber = (await one(`select visitor_sign_in('Pat Doe', 'Fixing the sink', 1) as id`)).id;
  let visitors = (await one(`select visitors_today() as v`)).v;
  assert.deepEqual(visitors.expected.map((e: any) => [e.id, e.guests, e.start]), [[lunch, 1, '11:30']]);
  await one(`select visitor_sign_in(null, '', 0, '${lunch}')`);
  await rejects(`select visitor_sign_in(null, '', 0, '${lunch}')`, /already signed in/);
  await one(`select visitor_sign_out('${plumber}')`);
  await rejects(`select visitor_sign_out('${plumber}')`, /already signed out/);
  visitors = (await one(`select visitors_today() as v`)).v;
  assert.equal(visitors.expected.length, 0);
  assert.deepEqual(visitors.visitors.map((v: any) => [v.purpose, !!v.out]), [['Lunch with Ava', false], ['Fixing the sink', true]], 'still here first');
  await as('u-p01');
  assert.equal((await rows(`select 1 from campus_visitors`)).length, 0, 'the visitor log is the office\'s');

  // Students: here once their teacher takes roll.
  await dismissed(false);
  await as('u-eng');
  await one(`select class_attendance_mark('${sec}', app.school_today(), array['${ava}', '${liv}', '${s03}']::uuid[], 'present')`);
  await one(`select class_attendance_mark('${sec}', app.school_today(), array['${s04}']::uuid[], 'absent')`);
  let t = await today();
  assert.deepEqual([t.faculty.here, t.staff.here, t.visitors.here, t.visitors.today], [2, 0, 2, 4]);
  assert.ok(t.faculty.total >= 3 && t.staff.total >= 4);
  assert.deepEqual([t.afterDismissal, t.students.here, t.students.class, t.students.absent, t.students.home],
    [false, 3, 3, 1, 0]);
  assert.equal(t.students.unmarked, t.students.total - 4);
  await as('u-sci');
  await rejects(`select on_site_today()`, /permission/);

  // Extended care: the office says who stays and on which days.
  await as('u-sci');
  await rejects(`select extended_care_set('${liv}', array[1, 2, 3, 4, 5])`, /permission/);
  await as('u-admin', true);
  await rejects(`select extended_care_set('${rosa}', array[1])`, /Choose a student/);
  await rejects(`select extended_care_set('${liv}', array[6])`, /school days/);
  await one(`select extended_care_set('${liv}', array[5, 1, 2, 3, 4, 1], 'Until 6')`);
  await one(`select extended_care_set('${s04}', array[1, 2, 3, 4, 5])`);
  await one(`select extended_care_set('${s04}', '{}')`);
  assert.deepEqual((await one(`select extended_care_roster() as r`)).r.map((x: any) => [x.id, x.weekdays, x.today]), [[liv, [1, 2, 3, 4, 5], weekday]]);
  assert.deepEqual((await one(`select extended_care_search('${(await one(`select first_name from profiles where id = '${liv}'`)).first_name}') as r`)).r
    .find((x: any) => x.id === liv).weekdays, [1, 2, 3, 4, 5]);
  await as('u-p02');
  assert.equal((await rows(`select 1 from extended_care`)).length, 1, 'parents see their own child\'s');
  await as('u-p01');
  assert.equal((await rows(`select 1 from extended_care`)).length, 0);

  // An activity event today, still going after dismissal, for s03.
  await asSuper();
  const sport = (await one(`insert into sports (name) values ('Robotics club (on-site test)') returning id`)).id;
  const season = (await one(`insert into sport_seasons (sport_id, name, starts_on, ends_on) values ('${sport}', 'Fall', app.school_today() - 30, app.school_today() + 30) returning id`)).id;
  await db.exec(`insert into sport_events (season_id, title, starts_at, ends_at)
      values ('${season}', 'Build night', date_trunc('day', now() at time zone 'America/Chicago') at time zone 'America/Chicago' + interval '1 minute',
              date_trunc('day', now() at time zone 'America/Chicago') at time zone 'America/Chicago' + interval '23 hours 58 minutes');
    insert into sport_registrations (season_id, student_id, status) values ('${season}', '${s03}', 'registered')`);

  // After dismissal: at an activity, in extended care, or not sent home yet.
  await dismissed(true);
  t = await today();
  assert.deepEqual([t.afterDismissal, t.students.class, t.students.activities, t.students.extendedCare, t.students.notHome],
    weekday ? [true, 0, 1, 1, 1] : [true, 0, 1, 0, 2]);

  // A teacher marks how a student went home; the parents hear. Only students in the class, only the class's teacher.
  await as('u-sci');
  await rejects(`select dismissal_mark('${sec}', array['${ava}']::uuid[], 'walked')`, /Only the class's teacher/);
  await as('u-eng');
  await rejects(`select dismissal_mark('${sec}', array['${rosa}']::uuid[], 'walked')`, /isn't in this class/);
  await rejects(`select dismissal_mark('${sec}', array['${ava}']::uuid[], 'flew')`, /how they went home/);
  await one(`select dismissal_mark('${sec}', array['${ava}']::uuid[], 'walked')`);
  const roll = (await one(`select class_attendance_roll('${sec}') as r`)).r;
  const st = (sid: string) => roll.students.find((s: any) => s.id === sid);
  assert.equal(roll.canDismiss, true);
  assert.equal(roll.dismissal, '00:00');
  assert.deepEqual([st(ava).home.how, st(ava).home.by], ['walked', 'Jennifer Taylor']);
  assert.equal(st(s03).staying.kind, 'activity');
  assert.match(st(s03).staying.title, /Robotics club \(on-site test\): Build night/);
  assert.equal(st(liv).staying?.kind, weekday ? 'extended_care' : undefined);
  assert.equal(st(liv).home, null);
  await asSuper();
  const note = await one(`select title, body from notifications where user_id = '${rosa}' and data ? 'dismissal'`);
  assert.match(note.title, /went home/);
  assert.match(note.body, /Walked · .* · marked by Jennifer Taylor/);
  await as('u-p01');
  assert.equal((await rows(`select 1 from dismissals where student_id = '${ava}'`)).length, 1);
  await as('u-p02');
  assert.equal((await rows(`select 1 from dismissals`)).length, 0);
  // Taking it back.
  await as('u-eng');
  await one(`select dismissal_mark('${sec}', array['${ava}']::uuid[], null)`);
  assert.equal((await one(`select class_attendance_roll('${sec}') as r`)).r.students.find((s: any) => s.id === ava).home, null);
  await one(`select dismissal_mark('${sec}', array['${ava}']::uuid[], 'bus')`);

  // Extended care staff run today's list, releasing each child only to someone on their pickup list.
  await as('u-couns');
  await rejects(`select extended_care_list()`, /permission/);
  await rejects(`select extended_care_roster()`, /permission/);
  await as('u-admin', true);
  await rejects(`select extended_care_set_staff('${rosa}', true)`, /teachers or staff/);
  await one(`select extended_care_set_staff('${couns}', true)`);
  assert.ok((await one(`select extended_care_staff_list() as s`)).s.find((x: any) => x.id === couns).on);
  await as('u-couns');
  assert.equal((await one(`select extended_care_roster() as r`)).r.length, 1);
  const care = (await one(`select extended_care_list() as id`)).id;
  assert.equal((await one(`select extended_care_list() as id`)).id, care, 'one list a day');
  assert.ok(!(await one(`select checkout_my_lists() as l`)).l.some((l: any) => l.id === care), 'on its own screen, not with the field trips');
  const list = (await one(`select checkout_list('${care}') as l`)).l;
  assert.ok(!list.canDelete, 'only the office removes it');
  assert.deepEqual(list.students.map((s: any) => s.id), weekday ? [liv] : []);
  if (weekday) {
    await rejects(`select checkout_release('${care}', '${liv}', '${rosa}')`, /isn't on .*pickup list/);
    await one(`select checkout_release('${care}', '${liv}', '${p02}')`);
    await as('u-eng');
    const home = (await one(`select class_attendance_roll('${sec}') as r`)).r.students.find((s: any) => s.id === liv).home;
    assert.deepEqual([home.how, home.title], ['extended_care', 'Extended care']);
  }

  // The office sees who: teachers and staff expected today, and each student with where they stand.
  await as('u-admin', true);
  const who = (await one(`select on_site_list() as w`)).w;
  assert.deepEqual(who.people.filter((p: any) => p.here).map((p: any) => p.id).sort(), [eng, sci].sort());
  assert.ok(who.people.find((p: any) => p.id === couns).out);
  const ws = (sid: string) => who.students.find((s: any) => s.id === sid);
  assert.deepEqual([ws(ava).bucket, ws(ava).home.how], ['home', 'bus']);
  assert.deepEqual([ws(s03).bucket, ws(s04).bucket], ['activities', 'absent']);
  assert.equal(ws(liv).bucket, weekday ? 'home' : 'notHome');
  t = await today();
  assert.equal(t.students.home, weekday ? 2 : 1);

  // The office sets the dismissal time.
  await rejects(`select on_site_set_dismissal('05:00')`, /between 11 AM and 6 PM/);
  await one(`select on_site_set_dismissal('15:10')`);
  await asSuper();
  assert.equal((await one(`select value from app.settings where key = 'dismissal_time'`)).value, '15:10');

  await db.exec(`update app.settings set value = '${before}' where key = 'dismissal_time';
    update profiles set extended_care_duty = false; delete from extended_care; delete from dismissals; delete from campus_checks;
    delete from campus_visitors; delete from lunch_windows where id = '${lunchWindow}'; delete from checkout_lists where extended_care;
    delete from class_attendance where section_id = '${sec}'; delete from sports where id = '${sport}';
    delete from notifications where data ? 'dismissal' or data ? 'checkoutListId' or data ? 'classAttendance'`);
});

test('delete my account: anyone deletes their own (type DELETE); a student with parents loses only the login; directors hand the role on first', async () => {
  await asSuper();
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const [kid, parent, ap] = await Promise.all(['u-s07', 'u-p08', 'u-ap'].map(uid));
  assert.equal((await rows(`select 1 from guardians where student_id = '${kid}' and guardian_id = '${parent}'`)).length, 1);

  // Directors can't; and it takes DELETE.
  await as('u-admin', true);
  await rejects(`select delete_my_account('DELETE')`, /director can't delete their account/);
  await as('u-p08');
  await rejects(`select delete_my_account('yes')`, /Type DELETE/);
  await rejects(`select delete_my_account(null)`, /Type DELETE/);

  // A student whose parents are linked: the login goes, the student stays; their parents are told.
  await as('u-s07');
  assert.equal((await one(`select delete_my_account(' delete ') as r`)).r, 'login_removed');
  await asSuper();
  assert.deepEqual(await one(`select managed, school_role from profiles where id = '${kid}'`), { managed: true, school_role: 'student' });
  assert.equal((await rows(`select 1 from auth.users where id = '${kid}'`)).length, 0, 'no login');
  assert.equal((await rows(`select 1 from guardians where student_id = '${kid}'`)).length, 1, 'still with their parents');
  assert.match((await one(`select title from notifications where user_id = '${parent}' and data ? 'children' order by created_at desc limit 1`)).title,
    /removed their login/);

  // A parent: the login, the profile and what they wrote go; their child stays at school.
  await db.exec(`insert into posts (group_id, author_id, kind, body) values (${id('g-announce')}, '${parent}', 'message', 'Mine');
    insert into comments (post_id, author_id, body) select id, '${parent}', 'My reply' from posts where author_id = ${id('u-admin')} limit 1;`);
  // Their files go too, once nothing shows them; what the school keeps (here, what they wrote to a teacher) keeps its file.
  const thread = (await one(`insert into family_threads (student_id, teacher_id) values ('${kid}', ${id('u-sci')})
    on conflict (student_id, teacher_id) do update set student_id = excluded.student_id returning id`)).id;
  const mine = [`avatars/${parent}/me.jpg`, `avatars/children/${kid}/1.jpg`, `marketplace/${parent}/bike.jpg`, `boards/${parent}/art.jpg`, `volunteer/${parent}/fest.jpg`,
    `chat-files/group/${await uid('g-announce')}/${parent}/a.jpg`, `chat-files/group/${await uid('g-announce')}/${parent}/b.pdf`, `chat-files/parents/${thread}/${parent}/note.pdf`];
  const inBucket = (f: string) => [f.slice(0, f.indexOf('/')), f.slice(f.indexOf('/') + 1)];
  const [me, child, bike, , , a, b, note] = mine.map((f) => inBucket(f)[1]);
  await db.exec(`delete from app.unused_files; delete from storage.objects;
    insert into storage.objects (bucket_id, name, owner) values ${mine.map((f) => `('${inBucket(f).join(`', '`)}', '${parent}')`).join(', ')};
    update profiles set avatar_url = '${me}' where id = '${parent}'; update profiles set avatar_url = '${child}' where id = '${kid}';
    insert into market_listings (seller_id, title, price_cents, condition, photo_path) values ('${parent}', 'Bike', 500, 'good', '${bike}');
    insert into posts (group_id, author_id, kind, body, files) values (${id('g-announce')}, '${parent}', 'message', 'Two files',
      '[{"kind":"image","path":"${a}"},{"kind":"pdf","path":"${b}"}]');
    insert into family_messages (thread_id, author_id, body, files) values ('${thread}', '${parent}', 'See attached', '[{"kind":"pdf","path":"${note}"}]');
    delete from app.unused_files;`);
  const dropped = async () => { await asSuper(); return (await rows(`select bucket || '/' || path as f from app.unused_files order by 1`)).map((r) => r.f); };
  const removeOwn = async () => (await rows(`delete from storage.objects where name = '${a}' returning name`)).length;
  await as('u-p08');
  assert.equal(await removeOwn(), 0, "the app can't delete a file a message still shows");
  // A message that drops one of its files lets go of that one only.
  await asSuper();
  await db.exec(`begin; update posts set files = files - 1 where body = 'Two files'`);
  assert.deepEqual(await dropped(), [mine[6]]);
  await db.exec('rollback');
  assert.deepEqual(await dropped(), []);
  await as('u-p08');
  assert.equal((await one(`select delete_my_account('DELETE') as r`)).r, 'deleted');
  await asSuper();
  assert.equal((await rows(`select 1 from profiles where id = '${parent}'`)).length, 0, 'profile gone');
  assert.equal((await rows(`select 1 from auth.users where id = '${parent}'`)).length, 0, 'login gone');
  assert.equal((await rows(`select 1 from posts where author_id = '${parent}' union all select 1 from comments where author_id = '${parent}'`)).length, 0);
  assert.equal((await rows(`select 1 from profiles where id = '${kid}'`)).length, 1, 'the child stays');
  assert.deepEqual(await dropped(), [mine[0], mine[2], mine[5], mine[6]].sort(), 'their photo, their listing and the files of their posts');
  assert.deepEqual((await rows(`select author_id from family_messages where thread_id = '${thread}' and files <> '[]'`)).map((r) => r.author_id), [null]);
  await db.exec(`update app.unused_files set next_try = now(); set role service_role`);
  const handed = (await rows('select * from unused_files_claim()')).map((r) => `${r.bucket}/${r.path}`).sort();
  assert.deepEqual(handed, [mine[0], mine[2], mine[5], mine[6]].sort());
  // A day later the sweep finds what no record ever used, and leaves the child's photo and the teacher's copy.
  await asSuper();
  await db.exec(`delete from app.unused_files; update storage.objects set created_at = now() - interval '2 days'; delete from storage.objects where name in ('${me}', '${bike}', '${a}', '${b}')`);
  assert.equal((await one('select app.find_unused_files() as n')).n, 2);
  assert.deepEqual(await dropped(), [mine[3], mine[4]].sort());
  await db.exec(`delete from app.unused_files; delete from storage.objects; delete from family_threads where id = '${thread}'; update profiles set avatar_url = null where id = '${kid}'`);
  const logged = await one(`select actor_id, detail from audit_log where action = 'user.deleted_self' and target_id = '${parent}'`);
  assert.equal(logged.actor_id, null, 'their own account is gone');
  assert.equal(logged.detail.role, 'parent');
  assert.ok(logged.detail.name && !('email' in logged.detail), 'name and role, not their email');

  // An admin (not a director) deletes theirs too.
  await as('u-ap');
  assert.equal((await one(`select delete_my_account('DELETE') as r`)).r, 'deleted');
  await asSuper();
  assert.equal((await rows(`select 1 from profiles where id = '${ap}'`)).length, 0);
});

test('A/B tests: everyone but students gets one version, always the same; the app counts views, opens and reads; push.send sees counts only', async () => {
  await asSuper();
  const key = 'royal_news_card';
  assert.deepEqual(await one(`select active, variants from experiments where key = '${key}'`), { active: false, variants: ['a', 'b'] });

  // Not running: nobody's in it, and nothing is recorded.
  await as('u-p01');
  assert.deepEqual((await one(`select my_experiments() as e`)).e, {});
  await one(`select experiment_log('${key}', 'seen', 'issue-1')`);
  await rejects(`select experiment_log('${key}', 'clicked', 'issue-1')`, /Unknown event/);
  await rejects(`select experiment_set('${key}', true)`, /permission/);
  await rejects(`select experiment_results('${key}')`, /permission/);
  await as('u-admin');
  await rejects(`select experiment_set('${key}', true)`, /MFA_REQUIRED/);
  await as('u-admin', true);
  await one(`select experiment_set('${key}', true)`);

  // Running: a version each, the same every time; students aren't in it.
  await asSuper();
  const split = await rows<{ legacy: string; variant: string | null }>(`select p.id::text as legacy, app.experiment_variant('${key}', p.id) as variant
    from profiles p where p.school_role in ('parent', 'teacher', 'staff', 'admin') and not p.managed`);
  const a = split.find((x) => x.variant === 'a'), b = split.find((x) => x.variant === 'b');
  assert.ok(a && b, 'both versions are in use');
  assert.equal(split.filter((x) => !x.variant).length, 0, 'every adult is in it');
  assert.equal((await one(`select app.experiment_variant('${key}', ${id('u-s01')}) as v`)).v, null, 'students are left out');
  await as('u-p01');
  const mine = (await one(`select my_experiments() as e`)).e[key];
  assert.ok(['a', 'b'].includes(mine));
  assert.equal((await one(`select my_experiments() as e`)).e[key], mine, 'the same version every time');
  await as('u-s01');
  assert.deepEqual((await one(`select my_experiments() as e`)).e, {});
  await one(`select experiment_log('${key}', 'seen', 'issue-1')`);

  // Saw, opened, read: once each; an open without a view doesn't count.
  const log = async (who: string, event: string, subject: string) => {
    await asSuper();
    await db.exec(`select set_config('request.jwt.claim.sub', '${who}', false), set_config('request.jwt.claims', json_build_object('sub', '${who}', 'aal', 'aal1')::text, false); set role authenticated;`);
    await one(`select experiment_log('${key}', '${event}', '${subject}')`);
  };
  for (const e of ['seen', 'seen', 'opened', 'finished']) await log(a!.legacy, e, 'issue-1');
  await log(a!.legacy, 'seen', 'issue-2');
  await log(b!.legacy, 'seen', 'issue-1');
  await log(b!.legacy, 'opened', 'issue-9');   // never saw issue-9
  await as('u-admin', true);
  let r = (await one(`select experiment_results('${key}') as r`)).r;
  const v = (x: string) => r.variants.find((y: any) => y.variant === x);
  assert.deepEqual([v('a').seen, v('a').opened, v('a').finished, v('a').people], [2, 1, 1, 1]);
  assert.deepEqual([v('b').seen, v('b').opened, v('b').finished, v('b').people], [1, 0, 0, 1]);
  assert.equal(r.subjects, 2);
  assert.equal((await one(`select experiments_list() as l`)).l.find((x: any) => x.key === key).people, 2);

  // People read only their own rows.
  await asSuper();
  await db.exec(`select set_config('request.jwt.claim.sub', '${a!.legacy}', false), set_config('request.jwt.claims', json_build_object('sub', '${a!.legacy}', 'aal', 'aal1')::text, false); set role authenticated;`);
  assert.ok((await rows(`select user_id from experiment_events`)).every((x: any) => x.user_id === a!.legacy));
  assert.equal((await rows(`select 1 from experiment_events`)).length, 4);

  // Stopping keeps the counts; starting over clears them.
  await as('u-admin', true);
  await one(`select experiment_set('${key}', false)`);
  await as('u-p01');
  assert.deepEqual((await one(`select my_experiments() as e`)).e, {});
  await as('u-admin', true);
  assert.equal((await one(`select experiment_results('${key}') as r`)).r.variants[0].seen + (await one(`select experiment_results('${key}') as r`)).r.variants[1].seen, 3);
  await one(`select experiment_set('${key}', true, true)`);
  r = (await one(`select experiment_results('${key}') as r`)).r;
  assert.equal(r.active, true);
  assert.equal(r.variants.reduce((n: number, x: any) => n + x.seen, 0), 0, 'started over');
  await one(`select experiment_set('${key}', false)`);
  await asSuper();
  assert.ok((await rows(`select 1 from audit_log where action in ('experiment.started', 'experiment.stopped')`)).length >= 3);
});

test('app usage: approved accounts count each app once a day with how many opens; audit.view sees totals only', async () => {
  await asSuper();
  await db.exec('delete from app_usage');
  const log = async (who: string, appKey: string, times = 1) => { await as(who); for (let i = 0; i < times; i++) await one(`select usage_log('${appKey}')`); };

  await log('u-p01', 'carline', 3);
  await log('u-p01', 'planner');
  await log('u-p02', 'carline');
  await log('u-s01', 'student', 2);
  await log('u-eng', 'classes');
  await as('u-p01');
  await rejects(`select usage_log('Car Line')`, /Unknown app/);
  await rejects(`select usage_log(null)`, /Unknown app/);
  assert.deepEqual((await rows(`select app, opens from app_usage order by app`)), [{ app: 'carline', opens: 3 }, { app: 'planner', opens: 1 }],
    'people read only their own rows');

  // Accounts waiting for approval aren't counted.
  await asSuper();
  await db.exec(`update profiles set school_role = null where id = ${id('u-p03')}`);
  await log('u-p03', 'planner');
  await asSuper();
  assert.equal((await rows(`select 1 from app_usage where user_id = ${id('u-p03')}`)).length, 0);
  await db.exec(`update profiles set school_role = 'parent' where id = ${id('u-p03')};
    insert into app_usage (day, user_id, app, role, opens) values (app.school_today() - 10, ${id('u-p02')}, 'volunteer', 'parent', 2),
      (app.school_today() - 500, ${id('u-p02')}, 'volunteer', 'parent', 1)`);

  // Totals for the office.
  await as('u-p01');
  await rejects(`select usage_summary(30)`, /permission/);
  await as('u-admin');
  await rejects(`select usage_summary(30)`, /MFA_REQUIRED/);
  await as('u-admin', true);
  const week = (await one(`select usage_summary(7) as s`)).s;
  assert.equal(week.days, 7);
  assert.deepEqual([week.active.today, week.active.week, week.active.month, week.active.period], [4, 4, 4, 4], 'the one older use is someone also here today');
  assert.deepEqual(week.byRole, { parent: 2, student: 1, teacher: 1 });
  const app = (k: string, s = week) => s.apps.find((a: any) => a.app === k);
  assert.deepEqual([app('carline').people, app('carline').opens, app('carline').days, app('carline').roles], [2, 4, 2, { parent: 2 }]);
  assert.equal(week.apps[0].app, 'carline', 'most used first');
  assert.equal(app('volunteer'), undefined, '10 days ago is outside the week');
  assert.equal(week.daily.length, 7);
  assert.equal(week.daily[6].people, 4, 'today');
  assert.ok(week.accounts.parent >= 2 && week.accounts.student >= 1);
  const month = (await one(`select usage_summary(30) as s`)).s;
  assert.equal(app('volunteer', month).people, 1);
  assert.equal((await one(`select usage_summary(9999) as s`)).s.days, 400, 'at most 400 days');

  // Opens stop at 500 a day; rows older than 400 days are erased.
  await asSuper();
  await db.exec(`update app_usage set opens = 500 where user_id = ${id('u-p01')} and app = 'planner'`);
  await log('u-p01', 'planner');
  await asSuper();
  assert.equal((await one(`select opens from app_usage where user_id = ${id('u-p01')} and app = 'planner'`)).opens, 500);
  assert.equal((await one(`select app.purge_app_usage() as n`)).n, 1);
  await db.exec('delete from app_usage');
});

test('the Folder: a parent takes a form out of their own folder and can put it back; the school still sees it unsigned', async () => {
  await asSuper();
  const form = (await one(`insert into forms (author_id, title, due_on, audience) values (${id('u-eng')}, 'Zoo trip', app.school_today() + 7, 'school') returning id`)).id;
  await db.exec(`insert into form_recipients (form_id, student_id) values ('${form}', ${id('u-s01')})`);
  const mine = async () => (await one(`select my_forms() as f`)).f.find((f: any) => f.id === form);

  await as('u-p01');
  assert.equal((await mine()).removedAt, null);
  await one(`select form_remove('${form}')`);
  assert.ok((await mine()).removedAt, 'out of their folder');
  assert.equal((await rows(`select 1 from form_removals`)).length, 1, 'their own row');
  await one(`select form_remove('${form}', false)`);
  assert.equal((await mine()).removedAt, null, 'put back');
  await one(`select form_remove('${form}')`);

  // Someone the form didn't go to can't; others don't see the removal; the form is still unsigned for the school.
  await as('u-p02');
  await rejects(`select form_remove('${form}')`, /isn't in your folder/);
  assert.equal((await rows(`select 1 from form_removals`)).length, 0);
  await asSuper();
  assert.equal((await rows(`select 1 from form_responses where form_id = '${form}'`)).length, 0);
  await db.exec(`delete from forms where id = '${form}'`);
  assert.equal((await rows(`select 1 from form_removals where form_id = '${form}'`)).length, 0, 'goes with the form');
});

test('the Folder: teachers post class bulletins and write notes to a family; only those parents read them', async () => {
  const ava = (await one(`select ${id('u-s01')} as u`)).u as string;   // in Jennifer's English 10 – Period 3; Rosa's daughter
  const mine = async () => (await one(`select my_folder_notes() as n`)).n as any[];
  const told = async () => (await rows(`select title from my_notifications() where data ? 'folderNoteId'`)).map((n) => n.title);

  // Only a class's own teacher posts to it, and writes to its families; parents don't.
  await as('u-sci');
  await rejects(`select folder_bulletin_send(array['eng10-p3'], 'Field trip', 'Bring a lunch.')`, /classes you teach/);
  await rejects(`select folder_bulletin_send(array['club-03'], 'Robots', 'Bring a laptop.')`, /Pick one of your classes/);
  await rejects(`select folder_note_send('${ava}', '', 'Great week!')`, /students in your classes/);
  await as('u-p01');
  await rejects(`select folder_bulletin_send(array['eng10-p3'], 'Field trip', 'Bring a lunch.')`, /Teachers post/);
  await as('u-eng');
  await rejects(`select folder_bulletin_send(array[]::text[], 'Field trip', 'Bring a lunch.')`, /at least one/);
  await rejects(`select folder_bulletin_send(array['eng10-p3'], ' ', 'Bring a lunch.')`, /title/);
  await rejects(`select folder_note_send('${ava}', '', '   ')`, /Write what/);
  const bulletin = (await one(`select folder_bulletin_send(array['eng10-p3'], 'Poetry week', 'Each student reads a poem on Friday.') as id`)).id;
  const note = (await one(`select folder_note_send('${ava}', '', 'Ava led the discussion today.') as id`)).id;

  // Rosa gets both and is told about each; Wei (another child in the class) only the bulletin; a family outside it nothing.
  await as('u-p01');
  assert.deepEqual((await mine()).map((n) => [n.kind, n.title, n.children, n.classes]),
    [['note', '', ['Ava'], []], ['bulletin', 'Poetry week', ['Ava'], ['English 10 – Period 3']]]);
  assert.deepEqual((await told()).sort(), ['✉️ A note about Ava', '📌 Poetry week']);
  await as('u-p02');
  assert.deepEqual((await mine()).map((n) => n.kind), ['bulletin']);
  await rejects(`select folder_note_read('${note}')`, /isn't in your folder/);
  assert.equal((await rows(`select 1 from folder_notes where id = '${note}'`)).length, 0, 'the note is hidden from other families');
  await as('u-p07');
  assert.deepEqual(await mine(), []);

  // Rosa opens the note and takes the bulletin out of her own folder, then puts it back.
  await as('u-p01');
  await one(`select folder_note_read('${note}')`);
  await one(`select folder_note_remove('${bulletin}')`);
  let rosa = await mine();
  assert.ok(rosa.find((n) => n.id === note).readAt, 'opened');
  assert.ok(rosa.find((n) => n.id === bulletin).removedAt, 'out of her folder');
  await one(`select folder_note_remove('${bulletin}', false)`);
  rosa = await mine();
  assert.equal(rosa.find((n) => n.id === bulletin).removedAt, null, 'put back');

  // Ava (in the class) reads the bulletin in her read-only Folder, never the note to her parents, and can't take it out.
  await as('u-s01');
  assert.deepEqual((await mine()).map((n) => [n.kind, n.title, n.children, n.classes]), [['bulletin', 'Poetry week', [], ['English 10 – Period 3']]]);
  await one(`select folder_note_read('${bulletin}')`);
  assert.ok((await mine())[0].readAt, 'opened');
  await rejects(`select folder_note_read('${note}')`, /isn't in your folder/);
  await rejects(`select folder_note_remove('${bulletin}')`, /isn't in your folder/);
  assert.deepEqual((await rows(`select kind from folder_notes`)).map((n) => n.kind), ['bulletin'], 'the note is hidden from her');
  assert.equal((await rows(`select 1 from folder_note_sections`)).length, 1);

  // Jennifer sees who it went to and how many parents opened each (Ava's opening doesn't count); only she deletes, and it
  // leaves every folder.
  await as('u-eng');
  const sent = (await one(`select sent_folder_notes() as n`)).n as any[];
  assert.deepEqual(sent.map((n) => [n.kind, n.read]), [['note', 1], ['bulletin', 0]]);
  assert.match(sent[0].to, /^Ava .+'s parents$/);
  assert.equal(sent[1].to, 'English 10 – Period 3');
  assert.ok(sent[1].parents >= 5, 'every parent in the class');
  await as('u-sci');
  await rejects(`select folder_note_delete('${note}')`, /isn't yours/);
  await as('u-eng');
  await one(`select folder_note_delete('${note}')`);
  await as('u-p01');
  assert.deepEqual((await mine()).map((n) => n.kind), ['bulletin']);
  await asSuper();
  await db.exec(`delete from folder_notes`);
});

test('folder attachments: pictures, PDFs and links on bulletins and notes; only the note\'s readers open the files', async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const [eng, ava] = [await uid('u-eng'), await uid('u-s01')];
  const put = (who: string, path: string) => `insert into storage.objects (bucket_id, name, owner) values ('folder-files', '${path}', '${who}')`;
  const files = async () => (await rows(`select name from storage.objects where bucket_id = 'folder-files'`)).map((r) => r.name).sort();
  const bulletin = (att: object[]) => `select folder_bulletin_send(array['eng10-p3'], 'Spirit week', 'Themes are in the flyer.', '${JSON.stringify(att)}'::jsonb) as id`;
  const flyer = `${eng}/b1/1.jpg`, packet = `${eng}/b1/2.pdf`, photo = `${eng}/n1/1.jpg`;

  // Teachers upload into their own folder only; parents and students can't upload at all.
  await as('u-eng');
  await rejects(put(eng, `${await uid('u-sci')}/x/1.jpg`), /row-level security/);
  await db.exec(`${put(eng, flyer)}; ${put(eng, packet)}; ${put(eng, photo)}`);
  await as('u-p01');
  await rejects(put(await uid('u-p01'), `${await uid('u-p01')}/x/1.jpg`), /row-level security/);

  // What can go on: an uploaded file of their own, an https link, up to 6; a bad one stops the whole send.
  await as('u-eng');
  const before = (await rows(`select 1 from folder_notes`)).length;
  await rejects(bulletin([{ kind: 'image', path: `${eng}/b1/missing.jpg` }]), /Upload the file first/);
  await rejects(bulletin([{ kind: 'link', url: 'ftp://example.org/x' }]), /https/);
  await rejects(bulletin([{ kind: 'video', path: flyer }]), /picture, a PDF or a link/);
  await rejects(bulletin(Array.from({ length: 7 }, () => ({ kind: 'link', url: 'https://example.org' }))), /up to 6/);
  assert.equal((await rows(`select 1 from folder_notes`)).length, before, 'nothing sent when an attachment is refused');
  const b = (await one(bulletin([{ kind: 'image', path: flyer, name: 'Spirit week flyer', width: 1200, height: 1600 },
    { kind: 'pdf', path: packet, name: 'Packet.pdf' }, { kind: 'link', url: 'https://www.example.org/spirit-week' }]))).id;
  const note = (await one(`select folder_note_send('${ava}', '', 'Ava read her poem today!', '${JSON.stringify([{ kind: 'image', path: photo, name: 'Ava reading' }])}'::jsonb) as id`)).id;
  // The old three-argument send still works.
  await one(`select folder_bulletin_send(array['eng10-p3'], 'No school Friday', 'Enjoy the long weekend.') as id`);
  const sent = (await one(`select sent_folder_notes() as n`)).n as any[];
  assert.deepEqual(sent.find((x) => x.id === b).attachments.map((a: any) => [a.kind, a.name]),
    [['image', 'Spirit week flyer'], ['pdf', 'Packet.pdf'], ['link', 'www.example.org']]);

  // Rosa (a parent in the class) gets both with their files; Ava (a student) the bulletin's only; another family nothing.
  await as('u-p01');
  const mine = (await one(`select my_folder_notes() as n`)).n as any[];
  assert.deepEqual(mine.find((x) => x.id === b).attachments.map((a: any) => a.kind), ['image', 'pdf', 'link']);
  assert.equal(mine.find((x) => x.id === note).attachments[0].path, photo);
  assert.deepEqual(await files(), [flyer, packet, photo].sort());
  await as('u-s01');
  assert.deepEqual(await files(), [flyer, packet].sort(), "a student opens the bulletin's files, not the note's");
  assert.equal((await rows(`select 1 from folder_note_attachments`)).length, 3);
  await as('u-p07');
  assert.deepEqual(await files(), []);
  assert.equal((await rows(`select 1 from folder_note_attachments`)).length, 0);

  // Deleting the note takes its attachments with it (the app removes the files, the uploader's own).
  await as('u-eng');
  await one(`select folder_note_delete('${b}')`);
  await asSuper();
  assert.equal((await rows(`select 1 from folder_note_attachments where note_id = '${b}'`)).length, 0);
  await db.exec(`delete from folder_notes; delete from storage.objects where bucket_id = 'folder-files'`);
});

test("doctor's notes: a parent attaches the official excuse to an absence; only the parents and the office open it", async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const [ava, rosa, wei] = [await uid('u-s01'), await uid('u-p01'), await uid('u-p02')];
  const put = (who: string, path: string) => `insert into storage.objects (bucket_id, name, owner) values ('absence-notes', '${path}', '${who}')`;
  const files = async () => (await rows(`select name from storage.objects where bucket_id = 'absence-notes'`)).length;
  const listed = async () => (await rows(`select doctor_note, doctor_note_at from absence_list(app.school_today(), 1)`))[0];

  // Rosa uploads into her own folder only, then attaches it to her report; nobody else attaches to it.
  await as('u-p01');
  const report = (await one(`select * from absence_report('${ava}', 'absent', app.school_today(), null, null, 'sick', '')`)).id;
  const path = `${rosa}/${report}/note.jpg`;
  await rejects(`select absence_attach_note('${report}', '${path}')`, /Upload the doctor's note first/);
  await rejects(put(rosa, `${wei}/${report}/note.jpg`), /row-level security/);
  await db.exec(put(rosa, path));
  await as('u-p02');
  await rejects(`select absence_attach_note('${report}', '${path}')`, /isn't yours/);
  await as('u-p01');
  assert.equal((await one(`select absence_attach_note('${report}', '${path}') as old`)).old, null);
  assert.equal((await listed()).doctor_note, path);

  // The office (an administrator; u-ap is gone by now) is told and opens it; her teacher sees there is one but can't open the file; another family sees nothing.
  await asSuper();
  const office = (await rows(`select user_id from notifications where title like '🩺 Doctor''s note: Ava%'`)).map((n) => n.user_id);
  assert.ok(office.includes(await uid('u-admin')), 'the office is told');
  await as('u-admin', true);
  assert.equal((await listed()).doctor_note, path);
  assert.equal(await files(), 1);
  await as('u-eng');
  const teacher = await listed();
  assert.equal(teacher.doctor_note, null);
  assert.ok(teacher.doctor_note_at, 'teachers see that there is one');
  assert.equal(await files(), 0);
  await as('u-p02');
  assert.equal(await files(), 0);

  // Replacing it gives back the old file to remove; taking it off clears it.
  await as('u-p01');
  const pdf = `${rosa}/${report}/note.pdf`;
  await db.exec(put(rosa, pdf));
  assert.equal((await one(`select absence_attach_note('${report}', '${pdf}') as old`)).old, path);
  assert.equal((await one(`select absence_attach_note('${report}', null) as old`)).old, pdf);
  assert.equal((await listed()).doctor_note_at, null);
  await asSuper();
  await db.exec(`delete from absence_reports; delete from storage.objects where bucket_id = 'absence-notes'`);
});

test("assignment files: students turn in work for a class assignment; only they and the class's teachers open it", async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const ava = await uid('u-s01');
  const asId = async (u: string) => {
    await asSuper();
    await db.exec(`select set_config('request.jwt.claim.sub', '${u}', false),
      set_config('request.jwt.claims', json_build_object('sub', '${u}', 'aal', 'aal1')::text, false); set role authenticated;`);
  };
  // A student who isn't in English 10 – Period 3, and one who is.
  const other = (await one(`select p.id from profiles p where p.school_role = 'student' and not p.managed
    and not exists (select 1 from roster_members where roster_id = 'eng10-p3' and profile_id = p.id) limit 1`)).id as string;
  const classmate = (await one(`select m.profile_id as id from roster_members m join profiles p on p.id = m.profile_id
    where m.roster_id = 'eng10-p3' and p.school_role = 'student' and m.profile_id <> '${ava}' limit 1`)).id as string;
  const put = (who: string, path: string) => `insert into storage.objects (bucket_id, name, owner) values ('assignment-files', '${path}', '${who}')`;
  const add = (a: string, path: string, name = 'Essay.docx') =>
    `select * from assignment_file_add('${a}', '${path}', '${name}', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 52000)`;
  const files = async () => (await rows(`select name from storage.objects where bucket_id = 'assignment-files'`)).length;

  await as('u-eng');
  const essay = (await one(`select * from assignment_add('Persuasive essay', 'Two pages.', app.school_today() + 3, 'eng10-p3')`)).id;
  await as('u-s01');
  const own = (await one(`select * from assignment_add('Read chapter 4', '', app.school_today() + 1)`)).id;

  // Ava uploads into her own folder only, as a student, then turns it in for her class's assignment.
  const path = `${ava}/${essay}/a1.docx`;
  await rejects(add(essay, path), /Upload the file first/);
  await rejects(put(ava, `${classmate}/${essay}/a1.docx`), /row-level security/);
  await db.exec(put(ava, path));
  await rejects(add(essay, `${ava}/${own}/a1.docx`), /Upload the file first/);
  await db.exec(put(ava, `${ava}/${own}/a2.docx`));
  await rejects(add(own, `${ava}/${own}/a2.docx`), /your classes' assignments/);
  const turned = await one(add(essay, path, '  My essay.docx '));
  assert.deepEqual([turned.name, turned.student_id, turned.size_bytes], ['My essay.docx', ava, 52000]);
  assert.equal((await rows(`select 1 from assignment_files`)).length, 1, 'she reads her own');
  assert.equal(await files(), 2);

  // Parents, the teacher's colleagues and students outside the class can't upload or turn in; nobody else reads it.
  await as('u-p01');
  await rejects(put(await uid('u-p01'), `${await uid('u-p01')}/${essay}/x.pdf`), /row-level security/);
  assert.equal((await rows(`select 1 from assignment_files`)).length, 0, "Ava's mother doesn't see her work");
  assert.equal(await files(), 0);
  await as('u-sci');
  assert.equal((await rows(`select 1 from assignment_files`)).length, 0);
  assert.equal((await one(`select assignment_work('${essay}') as w`)).w, null);
  await asSuper();
  await db.exec(put(other, `${other}/${essay}/o.pdf`));
  await asId(other);
  await rejects(add(essay, `${other}/${essay}/o.pdf`), /your classes' assignments/);
  await asId(classmate);
  assert.equal((await rows(`select 1 from assignment_files`)).length, 0, 'classmates never see it');
  assert.equal(await files(), 0);

  // Jennifer (who assigned it, and leads the class) sees every student in it and opens what Ava turned in.
  await as('u-eng');
  const work = (await one(`select assignment_work('${essay}') as w`)).w as any[];
  const avaWork = work.find((w) => w.studentId === ava);
  assert.deepEqual(avaWork.files.map((f: any) => [f.name, f.path]), [['My essay.docx', path]]);
  assert.ok(work.length >= 5 && work.filter((w) => w.files.length === 0).length === work.length - 1, 'the rest not yet');
  assert.equal((await rows(`select 1 from assignment_files`)).length, 1);
  assert.deepEqual((await rows(`select name from storage.objects where bucket_id = 'assignment-files'`)).map((o) => o.name), [path], 'only turned-in files');
  await rejects(`select assignment_file_remove('${turned.id}')`, /Only the student/);

  // At most 10 files each; Ava takes one back and gets its path to remove the upload.
  await as('u-s01');
  for (let k = 2; k <= 10; k++) {
    await db.exec(put(ava, `${ava}/${essay}/f${k}.pdf`));
    await one(add(essay, `${ava}/${essay}/f${k}.pdf`, `Page ${k}.pdf`));
  }
  await db.exec(put(ava, `${ava}/${essay}/f11.pdf`));
  await rejects(add(essay, `${ava}/${essay}/f11.pdf`), /up to 10 files/);
  assert.equal((await one(`select assignment_file_remove('${turned.id}') as p`)).p, path);
  assert.equal((await rows(`select 1 from assignment_files`)).length, 9);

  // The files go with the assignment.
  await as('u-eng');
  await one(`select assignment_delete('${essay}')`);
  await asSuper();
  assert.equal((await rows(`select 1 from assignment_files`)).length, 0);
  assert.equal(Number((await one(`select file_size_limit from storage.buckets where id = 'assignment-files'`)).file_size_limit), 20971520);
  await db.exec(`delete from assignments where id = '${own}'; delete from storage.objects where bucket_id = 'assignment-files'`);
});

test('unused files: a file in use is never deleted, one a record let go of always is, whoever uploaded it', async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const [ava, rosa, eng] = [await uid('u-s01'), await uid('u-p01'), await uid('u-eng')];
  await asSuper();
  await db.exec(`delete from app.unused_files; delete from storage.objects; delete from absence_reports; delete from assignment_files`);
  const father = (await one(`select id from profiles where school_role = 'parent' and id <> '${rosa}'
    and id not in (select guardian_id from guardians where student_id = '${ava}') order by id limit 1`)).id as string;
  const [theirs] = await rows(`select guardian_id, student_id, relation from guardians where student_id = '${ava}' and guardian_id = '${rosa}'`);
  await db.exec(`insert into guardians (guardian_id, student_id, relation) values ('${father}', '${ava}', '${theirs.relation === 'father' ? 'mother' : 'father'}')`);
  const asId = async (u: string) => {
    await asSuper();
    await db.exec(`select set_config('request.jwt.claim.sub', '${u}', false),
      set_config('request.jwt.claims', json_build_object('sub', '${u}', 'aal', 'aal1')::text, false); set role authenticated;`);
  };
  const service = async () => { await asSuper(); await db.exec('set role service_role'); };
  const put = (bucket: string, who: string, path: string) => db.exec(`insert into storage.objects (bucket_id, name, owner) values ('${bucket}', '${path}', '${who}')`);
  /** What Storage deletes for whoever is signed in: only the rows its policies let them. */
  const remove = async (bucket: string, ...paths: string[]) =>
    (await rows(`delete from storage.objects where bucket_id = '${bucket}' and name in (${paths.map((x) => `'${x}'`).join(',')}) returning name`)).length;
  const list = async () => { await asSuper(); return (await rows(`select bucket || '/' || path as f from app.unused_files order by 1`)).map((r) => r.f as string); };
  const due = async () => { await asSuper(); await db.exec(`update app.unused_files set next_try = now()`); };
  const claim = async () => { await service(); return (await rows(`select * from unused_files_claim()`)).map((r) => `${r.bucket}/${r.path}`).sort(); };

  // A doctor's note: while the report has it, not even the parent who uploaded it deletes the file.
  await as('u-p01');
  const report = (await one(`select * from absence_report('${ava}', 'absent', app.school_today(), null, null, 'sick', '')`)).id;
  const [first, second] = [`${rosa}/${report}/1.jpg`, `${father}/${report}/2.pdf`];
  await put('absence-notes', rosa, first);
  await one(`select absence_attach_note('${report}', '${first}')`);
  assert.equal(await remove('absence-notes', first), 0, 'in use');
  assert.deepEqual(await list(), []);
  // The other parent replaces it. They can't delete Rosa's upload, so it goes on the list for the school's server.
  await asId(father);
  await put('absence-notes', father, second);
  assert.equal((await one(`select absence_attach_note('${report}', '${second}') as old`)).old, first);
  assert.equal(await remove('absence-notes', first), 0, "someone else's upload");
  assert.deepEqual(await list(), [`absence-notes/${first}`]);
  assert.deepEqual(await claim(), [], 'the app gets two minutes to do it itself');
  await due();
  assert.deepEqual(await claim(), [`absence-notes/${first}`]);
  assert.deepEqual(await claim(), [], 'not handed out twice at once');
  await one(`select unused_files_failed('absence-notes', array['${first}'], 'Storage is down')`);
  await asSuper();
  const waiting = await one(`select tries, last_error, next_try > now() + interval '9 minutes' as later from app.unused_files`);
  assert.deepEqual([waiting.tries, waiting.last_error, waiting.later], [1, 'Storage is down', true]);
  await due();
  assert.deepEqual(await claim(), [`absence-notes/${first}`], "one that couldn't be deleted comes back");
  await asSuper();
  await remove('absence-notes', first);
  await claim();
  assert.deepEqual(await list(), [], "off the list once it's gone from Storage");
  // Taken off by the parent who uploaded it: the app deletes it right away, and nothing is left to do.
  await asId(father);
  assert.equal((await one(`select absence_attach_note('${report}', null) as old`)).old, second);
  assert.equal(await remove('absence-notes', second), 1);
  await due();
  assert.deepEqual(await claim(), []);
  assert.deepEqual(await list(), []);

  // Turned-in work: the student can't delete a file the teacher has; the files go when the teacher deletes the assignment.
  await as('u-eng');
  const essay = (await one(`select * from assignment_add('Reading log', '', app.school_today() + 3, 'eng10-p3')`)).id;
  await as('u-s01');
  const work = `${ava}/${essay}/log.pdf`;
  await put('assignment-files', ava, work);
  await one(`select * from assignment_file_add('${essay}', '${work}', 'Log.pdf', 'application/pdf', 5000)`);
  assert.equal(await remove('assignment-files', work), 0);
  await as('u-eng');
  await one(`select assignment_delete('${essay}')`);
  assert.deepEqual(await list(), [`assignment-files/${work}`]);

  // The Folder: a bulletin's picture. The gallery: a photo and its thumbnail; staff can't delete one an album shows.
  const flyer = `${eng}/b9/1.jpg`, photo = `${rosa}/p9.jpg`, thumb = `${rosa}/p9_t.jpg`;
  await as('u-eng');
  await put('folder-files', eng, flyer);
  const note = (await one(`select folder_bulletin_send(array['eng10-p3'], 'Flyer', 'See the flyer.', '[{"kind":"image","path":"${flyer}"}]'::jsonb) as id`)).id;
  assert.equal(await remove('folder-files', flyer), 0);
  await asSuper();
  const album = (await one(`insert into gallery_albums (title, taken_on, created_by, category_id) values ('Unused files', app.school_today(), '${eng}', (select id from gallery_categories limit 1)) returning id`)).id;
  await put('gallery', rosa, photo);
  await put('gallery', rosa, thumb);
  await db.exec(`insert into gallery_photos (album_id, path, width, height, created_by) values ('${album}', '${photo}', 10, 10, '${rosa}')`);
  for (const who of ['u-p01', 'u-eng']) {
    await as(who);
    assert.equal(await remove('gallery', photo, thumb), 0, `${who}: the album still shows it`);
  }
  await as('u-eng');
  await one(`select folder_note_delete('${note}')`);
  await one(`select gallery_album_delete('${album}')`);
  assert.equal(await remove('gallery', photo), 1, "staff clear a photo's file once no album has it");
  assert.deepEqual(await list(), [`assignment-files/${work}`, `folder-files/${flyer}`, `gallery/${photo}`, `gallery/${thumb}`]);
  // A file a record uses after all is never handed over (the photo is in an album again, so its thumbnail stays).
  await due();
  const again = (await one(`insert into gallery_albums (title, taken_on, created_by, category_id) values ('Again', app.school_today(), '${eng}', (select id from gallery_categories limit 1)) returning id`)).id;
  await db.exec(`insert into gallery_photos (album_id, path, width, height, created_by) values ('${again}', '${photo}', 10, 10, '${rosa}')`);
  assert.deepEqual(await claim(), [`assignment-files/${work}`, `folder-files/${flyer}`]);
  assert.deepEqual(await list(), [`assignment-files/${work}`, `folder-files/${flyer}`], 'and it is off the list');

  // Once a day: uploads never saved, a day old, in these buckets only. Too many at once means something else is wrong.
  await asSuper();
  await db.exec(`delete from app.unused_files; delete from storage.objects;
    insert into storage.objects (bucket_id, name, created_at) values
      ('gallery', '${rosa}/lost.jpg', now() - interval '2 days'), ('gallery', '${rosa}/just-now.jpg', now()),
      ('absence-notes', '${rosa}/x/lost.jpg', now() - interval '25 hours'),
      ('chat-files', 'elsewhere/x/${rosa}/a.jpg', now() - interval '9 days'), ('attachments', '${rosa}/1.jpg', now() - interval '9 days')`);
  assert.equal((await one(`select app.find_unused_files() as n`)).n, 2);
  assert.deepEqual(await list(), [`absence-notes/${rosa}/x/lost.jpg`, `gallery/${rosa}/lost.jpg`]);
  assert.equal((await one(`select app.file_used('attachments', '${rosa}/1.jpg') as u`)).u, true, 'a bucket not listed always counts as used');
  await db.exec(`insert into app.unused_files (bucket, path) values ('attachments', '${rosa}/1.jpg')`);
  assert.deepEqual(await claim(), [`absence-notes/${rosa}/x/lost.jpg`, `gallery/${rosa}/lost.jpg`], 'and is never handed over');
  await asSuper();
  await db.exec(`delete from app.unused_files;
    insert into storage.objects (bucket_id, name, created_at) select 'gallery', '${rosa}/many-' || i || '.jpg', now() - interval '2 days' from generate_series(1, 501) i`);
  assert.equal((await one(`select app.find_unused_files() as n`)).n, 1, 'the gallery is left alone, the notes are not');
  assert.deepEqual(await list(), [`absence-notes/${rosa}/x/lost.jpg`]);

  // Only the server reads or changes the list.
  await as('u-p01');
  await rejects(`select * from unused_files_claim()`, /permission denied/);
  await rejects(`select unused_files_failed('gallery', array['x'], 'x')`, /permission denied/);
  await rejects(`select app.kick_remove_files()`, /permission denied/);
  await rejects(`select * from app.unused_files`, /permission denied/);
  await asSuper();
  await db.exec(`delete from gallery_albums where id = '${again}'; delete from storage.objects; delete from absence_reports; delete from folder_notes;
    delete from guardians where guardian_id = '${father}' and student_id = '${ava}'; delete from app.unused_files`);
});

test("notes to teachers: a parent writes to one of their child's teachers, who reads it; nobody else sees it", async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const [ava, eng, sci] = [await uid('u-s01'), await uid('u-eng'), await uid('u-sci')];
  const list = async () => (await one(`select parent_notes_list() as l`)).l as any[];

  // Rosa picks from Ava's teachers only; Wei, who isn't Ava's parent, can't write about her.
  await as('u-p01');
  const kid = (await one(`select parent_note_teachers() as t`)).t.find((k: any) => k.studentId === ava);
  const jen = kid.teachers.find((t: any) => t.id === eng);
  assert.ok(jen.classes.includes('English 10 – Period 3'), JSON.stringify(kid));
  assert.ok(!kid.teachers.some((t: any) => t.id === sci), 'not a teacher of hers');
  await rejects(`select parent_note_send('${ava}', '${sci}', 'Hello')`, /one of your child's teachers/);
  await rejects(`select parent_note_send('${ava}', '${eng}', '   ')`, /Write what/);
  const note = (await one(`select parent_note_send('${ava}', '${eng}', 'Ava has a dentist visit Thursday morning.') as id`)).id;
  await as('u-p02');
  await rejects(`select parent_note_send('${ava}', '${eng}', 'Hello')`, /Only a child's parents/);
  assert.deepEqual(await list(), []);
  assert.equal((await rows(`select 1 from parent_notes`)).length, 0, 'hidden from other families');
  await as('u-sci');
  await rejects(`select parent_note_read('${note}')`, /isn't to you/);
  assert.deepEqual(await list(), []);

  // Jennifer is told and reads it; Rosa sees it was seen.
  await asSuper();
  assert.equal((await rows(`select 1 from notifications where user_id = '${eng}' and data->>'parentNoteId' = '${note}'`)).length, 1);
  await as('u-eng');
  assert.deepEqual((await list()).map((n) => [n.mine, n.body, n.readAt, n.classes]),
    [[false, 'Ava has a dentist visit Thursday morning.', null, ['English 10 – Period 3']]]);
  await one(`select parent_note_read('${note}')`);
  await as('u-p01');
  const [sent] = await list();
  assert.equal(sent.mine, true);
  assert.ok(sent.readAt, 'seen');
  await asSuper();
  await db.exec(`delete from parent_notes`);
});

test('volunteer photos: whoever posts an opportunity or starts an event puts their own photo on its card', async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const [luis, wei] = [await uid('u-p05'), await uid('u-p02')];
  const put = (who: string, path: string) => `insert into storage.objects (bucket_id, name, owner) values ('volunteer', '${path}', '${who}')`;
  const sees = async (path: string) => (await rows(`select 1 from storage.objects where bucket_id = 'volunteer' and name = '${path}'`)).length === 1;

  // Luis (a Volunteer Leader for this test) uploads into his own folder only, then puts the photo on an opportunity he posted.
  await asSuper();
  await db.exec(`update profiles set volunteer_lead = true where id = '${luis}'`);
  await as('u-p05');
  const opp = await one(`select * from volunteer_post('Bake sale helpers', '', app.school_today() + 6)`);
  const event = (await one(`select volunteer_event_save(null::uuid, 'Spring Fling', '', app.school_today() + 20) as id`)).id;
  const path = `${luis}/opp.jpg`;
  await rejects(`select volunteer_set_image('${opp.id}', '${path}')`, /Upload the photo first/);
  await rejects(put(luis, `${wei}/opp.jpg`), /row-level security/);
  await db.exec(put(luis, path));
  assert.equal((await one(`select volunteer_set_image('${opp.id}', '${path}') as old`)).old, null);
  const cover = `${luis}/event.jpg`;
  await db.exec(put(luis, cover));
  assert.equal((await one(`select volunteer_event_set_image('${event}', '${cover}') as old`)).old, null);

  // An invite-only draft's photo stays as private as the draft.
  const draft = await one(`select * from volunteer_post('Science fair judge', '', app.school_today() + 9, null, null, null, null, 1,
    'help', null, null, null, true)`);
  const secret = `${luis}/draft.jpg`;
  await db.exec(put(luis, secret));
  await one(`select volunteer_set_image('${draft.id}', '${secret}')`);

  // A parent who doesn't lead sees the photos of what they can see, but can't upload or change them.
  await as('u-p02');
  assert.equal(await sees(path), true);
  assert.equal(await sees(cover), true);
  assert.equal(await sees(secret), false, "a draft's photo is as private as the draft");
  await rejects(put(wei, `${wei}/mine.jpg`), /row-level security/);
  await rejects(`select volunteer_set_image('${opp.id}', null)`, /Only its leader/);
  await rejects(`select volunteer_event_set_image('${event}', null)`, /event's starter/);

  // Replacing one gives back the old file to remove, unless something else still uses it; taking it off clears it.
  await as('u-p05');
  const next = `${luis}/opp2.jpg`;
  await db.exec(put(luis, next));
  assert.equal((await one(`select volunteer_set_image('${opp.id}', '${next}') as old`)).old, path);
  assert.equal((await one(`select volunteer_set_image('${draft.id}', '${next}') as old`)).old, secret);
  assert.equal((await one(`select volunteer_set_image('${opp.id}', null) as old`)).old, null, 'the draft still uses it');
  assert.equal((await one(`select volunteer_event_set_image('${event}', null) as old`)).old, cover);
  assert.equal((await one(`select image from volunteer_events where id = '${event}'`)).image, null);
  await one(`select volunteer_delete('${opp.id}', '')`);
  await rejects(`select volunteer_set_image('${opp.id}', null)`, /isn't open anymore/);
  await asSuper();
  await db.exec(`delete from volunteer_opportunities where id in ('${opp.id}', '${draft.id}'); delete from volunteer_events where id = '${event}';
    delete from storage.objects where bucket_id = 'volunteer'; update profiles set volunteer_lead = false where id = '${luis}'`);
});

test('volunteer time slots: a leader adds more times to an opportunity, each with its own spots and sign-ups', async () => {
  const luis = (await one(`select ${id('u-p05')} as u`)).u as string;
  await asSuper();
  await db.exec(`update profiles set volunteer_lead = true where id = '${luis}'`);
  const slotsOf = async (o: string) => rows(`select id, starts_on::text, start_time::text, spots, title, location, slot_of, event_id, image
    from volunteer_opportunities where coalesce(slot_of, id) = '${o}' and status = 'open' order by starts_on, start_time`);

  // Luis posts book fair helpers on Monday and adds Tuesday (one spot) and a second Monday time.
  await as('u-p05');
  const first = await one(`select * from volunteer_post('Book fair helpers', 'Run the register.', app.school_today() + 7, null,
    '15:00', '17:00', 'Library', 2)`);
  const tue = await one(`select * from volunteer_add_slot('${first.id}', app.school_today() + 8, null, '15:00', '17:00', 1)`);
  await one(`select * from volunteer_add_slot('${tue.id}', app.school_today() + 7, null, '08:00', '09:00')`);
  const slots = await slotsOf(first.id);
  assert.deepEqual(slots.map((x) => [x.start_time, x.spots]), [['08:00:00', null], ['15:00:00', 2], ['15:00:00', 1]]);
  assert.ok(slots.every((x) => x.title === 'Book fair helpers' && x.location === 'Library'), 'the same help, place and details');
  assert.deepEqual([...new Set(slots.map((x) => x.slot_of ?? x.id))], [first.id], 'all with the first');

  // A slot that's already there, in the past, or backwards is refused; item requests have no slots; only its leader adds them.
  await rejects(`select volunteer_add_slot('${first.id}', app.school_today() + 8, null, '15:00', '17:00', 3)`, /already there/);
  await rejects(`select volunteer_add_slot('${first.id}', app.school_today() - 1)`, /can't be in the past/);
  await rejects(`select volunteer_add_slot('${first.id}', app.school_today() + 9, null, '17:00', '15:00')`, /end time must be after/);
  const req = await one(`select * from volunteer_post('Napkins', '', app.school_today() + 5, null, null, null, null, null, 'items', 'packs', 4)`);
  await rejects(`select volunteer_add_slot('${req.id}', app.school_today() + 6)`, /bring-by date/);
  await as('u-p01');
  await rejects(`select volunteer_add_slot('${first.id}', app.school_today() + 9)`, /Only its leader/);

  // Each slot fills on its own: Tuesday's one spot goes to Rosa, so Wei says yes to Monday instead.
  await one(`select volunteer_say_yes('${tue.id}')`);
  await as('u-p02');
  await rejects(`select volunteer_say_yes('${tue.id}')`, /spots are filled/);
  await one(`select volunteer_say_yes('${first.id}')`);

  // A cover photo goes on every slot, and so does moving it into an event.
  await as('u-p05');
  const pic = `${luis}/fair.jpg`;
  await db.exec(`insert into storage.objects (bucket_id, name, owner) values ('volunteer', '${pic}', '${luis}')`);
  await one(`select volunteer_set_image('${tue.id}', '${pic}')`);
  assert.deepEqual([...new Set((await slotsOf(first.id)).map((x) => x.image))], [pic]);
  const fair = (await one(`select volunteer_event_save(null::uuid, 'Book Fair Week', '', app.school_today() + 7) as id`)).id;
  await one(`select volunteer_set_event('${tue.id}', '${fair}')`);
  assert.deepEqual([...new Set((await slotsOf(first.id)).map((x) => x.event_id))], [fair]);

  // Its place in the event's order holds for every slot, and for one added after.
  const other = await one(`select * from volunteer_post('Set up tables', '', app.school_today() + 7, null, null, null, null, null, 'help', null, null, '${fair}')`);
  await one(`select volunteer_event_reorder('${fair}', array['${other.id}', '${tue.id}']::uuid[])`);
  await one(`select volunteer_add_slot('${first.id}', app.school_today() + 9, null, '15:00', '17:00')`);
  const positions = async () => rows(`select coalesce(slot_of, id) as series, position from volunteer_opportunities where event_id = '${fair}'`);
  assert.deepEqual([...new Set((await positions()).map((x) => `${x.series === other.id ? 'other' : 'fair'}:${x.position}`))].sort(), ['fair:2', 'other:1']);

  await asSuper();
  await db.exec(`delete from volunteer_opportunities where coalesce(slot_of, id) in ('${first.id}', '${req.id}', '${other.id}');
    delete from volunteer_events where id = '${fair}'; delete from storage.objects where bucket_id = 'volunteer';
    update profiles set volunteer_lead = false where id = '${luis}'`);
});

test('activity team: the roster, the board and the parent chat are for the team; the photo album is for everyone', async () => {
  const ava = (await one(`select ${id('u-s01')} as u`)).u as string;
  const told = async (who: string, sport: string) => {
    await as(who);
    return (await rows(`select title, body from my_notifications() where data->>'bulletinId' is not null and data->>'sportId' = '${sport}'`))
      .map((n) => `${n.title} | ${n.body}`).join('\n');
  };
  // Cross Country with a coach and a season: Ava (Rosa's daughter) is on the team; Liam's sign-up is still waiting.
  await as('u-admin', true);
  const xc = await one(`select * from sport_save(null, 'Cross Country', '🏃', 'Fall running', 'sports')`);
  await one(`select sport_set_coach('${xc.id}', ${id('u-vbcoach')}, true)`);
  await as('u-vbcoach');
  const season = await one(`select * from season_save(null, '${xc.id}', 'Fall 2026', app.school_today() - 1, app.school_today() + 40,
    app.school_today() - 1, app.school_today() + 5)`);
  await as('u-p01');
  const reg = await one(`select * from sport_register('${season.id}', '${ava}')`);
  await as('u-p02');
  await one(`select * from sport_register('${season.id}', ${id('u-s02')})`);
  await as('u-vbcoach');
  await one(`select * from sport_decide('${reg.id}', true)`);

  // Roster: the coach, Ava and her parents see it; a family still waiting, other families and Family accounts don't.
  for (const who of ['u-vbcoach', 'u-p01', 'u-s01']) {
    await as(who);
    const roster = (await one(`select sport_roster('${xc.id}') as r`)).r;
    assert.deepEqual(roster.map((x: any) => `${x.firstName} ${x.lastName}`), ['Ava Reyes'], who);
    assert.deepEqual(roster[0].seasons, ['Fall 2026']);
    assert.ok(roster[0].parents.some((n: string) => /^Ros\w+ Reyes$/.test(n)), 'with her parents (an earlier test calls Rosa "Rosie")');
  }
  for (const who of ['u-p02', 'u-p07', 'u-gran']) {
    await as(who);
    await rejects(`select sport_roster('${xc.id}')`, /roster is for the team/);
  }

  // Board: only the coach posts; Ava and Rosa are told and read it; Wei and Priya neither hear nor see it.
  await as('u-p01');
  await rejects(`select sport_bulletin_save(null, '${xc.id}', '', 'Hi')`, /Only the activity's coaches or directors/);
  await as('u-vbcoach');
  await rejects(`select sport_bulletin_save(null, '${xc.id}', '', '   ')`, /Write something/);
  const post = (await one(`select sport_bulletin_save(null, '${xc.id}', 'Meet moved', 'Saturday''s meet starts at 8:00 at Brahan Spring.') as id`)).id;
  for (const who of ['u-p01', 'u-s01']) {
    assert.equal(await told(who, xc.id), '🏃 Cross Country: Meet moved | Saturday\'s meet starts at 8:00 at Brahan Spring.', who);
    assert.equal((await rows(`select 1 from sport_bulletins where sport_id = '${xc.id}'`)).length, 1, who);
  }
  for (const who of ['u-p02', 'u-p07', 'u-vbcoach']) assert.equal(await told(who, xc.id), '', who);
  for (const who of ['u-p02', 'u-p07', 'u-gran']) {
    await as(who);
    assert.equal((await rows(`select 1 from sport_bulletins where sport_id = '${xc.id}'`)).length, 0, who);
  }
  // Pinning or changing it is quiet; parents can't take it down.
  await as('u-vbcoach');
  await one(`select sport_bulletin_save('${post}', null, 'Meet moved', 'Saturday''s meet starts at 8:30.', true)`);
  assert.equal(await told('u-p01', xc.id), '🏃 Cross Country: Meet moved | Saturday\'s meet starts at 8:00 at Brahan Spring.');
  assert.deepEqual(await one(`select pinned, body from sport_bulletins where id = '${post}'`), { pinned: true, body: 'Saturday\'s meet starts at 8:30.' });
  await rejects(`select sport_bulletin_delete('${post}')`, /Only the activity's coaches or directors/);

  // Parent chat: the team's parents and the coach; not students, waiting families or Family accounts.
  await one(`select sport_chat_send('${xc.id}', 'Anyone want to carpool Saturday?')`);
  for (const who of ['u-s01', 'u-p02', 'u-p07', 'u-gran']) {
    await as(who);
    await rejects(`select sport_chat_send('${xc.id}', 'Hi')`, /chat is for the team's parents/);
    assert.equal((await rows(`select 1 from sport_chat_messages where sport_id = '${xc.id}'`)).length, 0, who);
  }
  await as('u-vbcoach');
  const coachSays = (await one(`select (sport_chat_send('${xc.id}', 'Vans leave at 7:15.')).id as id`)).id;
  await as('u-p01');
  assert.deepEqual((await rows(`select body from sport_chat_messages where sport_id = '${xc.id}' order by created_at, body`)).map((m) => m.body),
    ['Anyone want to carpool Saturday?', 'Vans leave at 7:15.']);
  await rejects(`select sport_chat_delete('${coachSays}')`, /only remove your own/);
  const rosaSays = (await one(`select (sport_chat_send('${xc.id}', 'Oops')).id as id`)).id;
  await one(`select sport_chat_delete('${rosaSays}')`);
  await rejects(`select sport_chat_send('${xc.id}', '  ')`, /Write a message/);
  await rejects(`insert into sport_chat_messages (sport_id, author_id, body) values ('${xc.id}', '${ava}', 'x')`, /permission denied/);

  // Photo album: the coach starts this school year's; everyone sees it and adds to it.
  await rejects(`select sport_album('${xc.id}')`, /coaches or directors start its photo album/);
  await as('u-vbcoach');
  const album = (await one(`select sport_album('${xc.id}') as id`)).id;
  assert.equal((await one(`select sport_album('${xc.id}') as id`)).id, album, 'one a year');
  const made = await one(`select a.title, a.visibility, c.name as category from gallery_albums a join gallery_categories c on c.id = a.category_id where a.id = '${album}'`);
  assert.match(made.title, /^Cross Country \d{4}–\d{2}$/);
  assert.deepEqual([made.visibility, made.category], ['everyone', 'Sports']);
  for (const who of ['u-p01', 'u-p07']) {
    await as(who);
    assert.equal((await one(`select sport_album('${xc.id}') as id`)).id, album, who);
    assert.equal((await rows(`select 1 from gallery_albums where sport_id = '${xc.id}'`)).length, 1, who);
  }

  // Once the season is over, the families are off the team; the coach still has it all.
  await asSuper();
  await db.exec(`update sport_seasons set starts_on = app.school_today() - 60, ends_on = app.school_today() - 1 where id = '${season.id}'`);
  await as('u-p01');
  await rejects(`select sport_roster('${xc.id}')`, /roster is for the team/);
  assert.equal((await rows(`select 1 from sport_bulletins where sport_id = '${xc.id}'`)).length, 0);
  assert.equal((await rows(`select 1 from sport_chat_messages where sport_id = '${xc.id}'`)).length, 0);
  await as('u-vbcoach');
  assert.equal((await rows(`select 1 from sport_chat_messages where sport_id = '${xc.id}'`)).length, 2);
  await one(`select sport_bulletin_delete('${post}')`);
  assert.equal((await rows(`select 1 from sport_bulletins where sport_id = '${xc.id}'`)).length, 0);

  await asSuper();
  await db.exec(`delete from gallery_albums where id = '${album}'; delete from sports where id = '${xc.id}'`);
});

test('study: a student\'s notes and flash cards are theirs alone; cards move through the boxes as they study', async () => {
  const ava = (await one(`select ${id('u-s01')} as u`)).u as string;
  const review = async (card: string, knew: boolean) =>
    (await one(`select box, due_on - app.school_today() as days from study_card_review('${card}', ${knew})`)) as { box: number; days: number };
  const counts = async () => {
    const d = await one(`select * from study_decks_list()`);
    return [d.cards, d.due, d.fresh, d.known];
  };

  // Ava writes a note and finds it again by its words.
  await as('u-s01');
  const note = (await one(`select study_note_save(null, 'Cells', E'Mitochondria - the powerhouse of the cell\\nRibosome - makes proteins', 'Biology') as id`)).id;
  assert.deepEqual(await rows(`select title, subject, preview from study_notes_list()`),
    [{ title: 'Cells', subject: 'Biology', preview: 'Mitochondria - the powerhouse of the cell Ribosome - makes proteins' }]);
  assert.equal((await rows(`select 1 from study_notes_list('POWERHOUSE  cell')`)).length, 1);
  assert.equal((await rows(`select 1 from study_notes_list('powerhouse algebra')`)).length, 0);
  await one(`select study_note_save('${note}', 'Cell parts', 'Nucleus - holds the DNA', 'Biology')`);
  assert.equal((await one(`select body from study_notes where id = '${note}'`)).body, 'Nucleus - holds the DNA');
  const subjects = (await one(`select study_subjects() as s`)).s as string[];
  assert.ok(subjects.includes('Biology') && subjects.includes('English 10 – Period 3'), 'what she used, and her classes');

  // A deck made from the note, with two cards, both new and due today.
  const deck = (await one(`select study_deck_save(null, 'Cells', 'Biology', '${note}') as id`)).id;
  await rejects(`select study_deck_save(null, '  ')`, /Give the deck a name/);
  assert.equal((await one(`select study_cards_add('${deck}', '[{"front":"Mitochondria","back":"The powerhouse of the cell"},{"front":" Ribosome ","back":"Makes proteins"}]') as n`)).n, 2);
  await rejects(`select study_cards_add('${deck}', '[{"front":"Nucleus","back":"  "}]')`, /front and a back/);
  await rejects(`select study_cards_add('${deck}', '[]')`, /Add a card first/);
  const [mito, ribo] = (await rows(`select id, front from study_cards where deck_id = '${deck}' order by position`)).map((c) => c.id);
  assert.equal((await one(`select front from study_cards where id = '${ribo}'`)).front, 'Ribosome');
  assert.deepEqual(await counts(), [2, 2, 2, 0]);

  // Knowing a card moves it up a box and brings it back later; missing one keeps it in box 1, due again today.
  assert.deepEqual(await review(mito, true), { box: 2, days: 1 });
  assert.deepEqual(await review(ribo, false), { box: 1, days: 0 });
  for (const [box, days] of [[3, 3], [4, 7], [5, 14], [5, 30]]) assert.deepEqual(await review(mito, true), { box, days });
  assert.deepEqual(await counts(), [2, 1, 0, 1]);
  assert.ok((await one(`select studied_at from study_decks_list()`)).studied_at);
  await one(`select study_card_edit('${ribo}', 'Ribosome', 'Builds proteins')`);
  assert.equal((await one(`select box from study_cards where id = '${ribo}'`)).box, 1, 'editing keeps its place');
  await one(`select study_deck_save('${deck}', 'Cell parts', 'Biology')`);

  // Starting over makes every card new again.
  await one(`select study_deck_reset('${deck}')`);
  assert.deepEqual(await counts(), [2, 2, 2, 0]);

  // Nobody else sees or changes any of it: not her mother, her teacher, another student or the office.
  for (const who of ['u-p01', 'u-eng', 'u-s02', 'u-admin']) {
    await as(who, true);
    for (const t of ['study_notes', 'study_decks', 'study_cards', 'study_notes_list()', 'study_decks_list()']) {
      assert.equal((await rows(`select 1 from ${t}`)).length, 0, `${who}: ${t}`);
    }
    const refused = who === 'u-s02' ? /isn't yours/ : /Study is for students/;
    await rejects(`select study_note_save('${note}', 'Mine now', '', '')`, refused);
    await rejects(`select study_card_review('${mito}', true)`, refused);
    await rejects(`select study_cards_add('${deck}', '[{"front":"a","back":"b"}]')`, refused);
    await rejects(`select study_note_delete('${note}')`, /isn't yours/);
    await rejects(`select study_deck_delete('${deck}')`, /isn't yours/);
    await rejects(`select study_card_delete('${ribo}')`, /isn't yours/);
  }
  // Only students study, and only through the functions.
  await as('u-p01');
  await rejects(`select study_note_save(null, 'Grocery list', '', '')`, /Study is for students/);
  await rejects(`select study_deck_save(null, 'Mine', '')`, /Study is for students/);
  await rejects(`insert into study_notes (owner_id, title) values (${id('u-p01')}, 'x')`, /permission denied/);
  await as('u-s01');
  await rejects(`update study_cards set box = 5 where id = '${ribo}'`, /permission denied/);

  // Deleting the note keeps the deck made from it; deleting a card or the deck takes them.
  await one(`select study_note_delete('${note}')`);
  assert.equal((await one(`select note_id from study_decks where id = '${deck}'`)).note_id, null);
  await one(`select study_card_delete('${ribo}')`);
  assert.deepEqual(await counts(), [1, 1, 1, 0]);
  await one(`select study_deck_delete('${deck}')`);
  assert.equal((await rows(`select 1 from study_cards`)).length, 0);

  // They go with her login: taking it away (her profile stays) deletes her notes and cards.
  const keep = (await one(`select study_deck_save(null, 'Spanish', 'Spanish') as id`)).id;
  await one(`select study_cards_add('${keep}', '[{"front":"la manzana","back":"the apple"}]')`);
  await one(`select study_note_save(null, 'Verbs', 'ser - to be', 'Spanish')`);
  await asSuper();
  await db.exec(`update profiles set managed = true where id = '${ava}'`);
  for (const t of ['study_notes', 'study_decks', 'study_cards']) {
    assert.equal((await rows(`select 1 from ${t} where owner_id = '${ava}'`)).length, 0, t);
  }
  await db.exec(`update profiles set managed = false where id = '${ava}'`);
});

test('bulletin boards: one for each academy and teacher; its class reads it, its teacher runs it, its parents chat', async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const [jenId, sci] = [await uid('u-eng'), await uid('u-sci')];
  const told = async (who: string, board: string) => {
    await as(who);
    return (await rows(`select title || ' ' || body as t from my_notifications() where data->>'boardId' = '${board}'`)).map((n) => n.t).join('\n');
  };
  const boardsOf = async (who: string, mfa = false) => { await as(who, mfa); return (await one(`select my_boards() as b`)).b as any[]; };

  // Kingdom Heights' academies come from its own file; each gets a board, and so does every teacher.
  await asSuper();
  for (const f of readdirSync(join(ROOT, 'supabase/schools/khroyals')).filter((x) => x.endsWith('_academies.sql'))) {
    await db.exec(sql(join('supabase/schools/khroyals', f)));
  }
  assert.deepEqual((await rows(`select a.name from boards b join academies a on a.id = b.academy_id order by a.position`)).map((r) => r.name),
    ['Early Learning Academy', 'Formation Academy', 'Presence Academy', 'Kingdom Academy']);
  assert.equal((await rows(`select 1 from profiles p where school_role = 'teacher' and not exists (select 1 from boards where teacher_id = p.id)`)).length, 0);
  const kingdom = (await one(`select id from boards where academy_id = 'kingdom'`)).id;
  const jen = (await one(`select id from boards where teacher_id = '${jenId}'`)).id;
  const sciBoard = (await one(`select id from boards where teacher_id = '${sci}'`)).id;

  // Rosa (Ava's mother) sees Ava's English teacher's board and the Kingdom Academy's (Ava is in 10th), and no others.
  let mine = await boardsOf('u-p01');
  assert.deepEqual(mine.map((b) => b.id).sort(), [jen, kingdom].sort());
  const jb = mine.find((b) => b.id === jen);
  assert.deepEqual([jb.kind, jb.family, jb.editor, jb.chat, jb.children, jb.teacherName, jb.sections], ['teacher', true, false, true, ['Ava'], 'Jennifer Taylor', ['English 10 – Period 3']]);
  assert.deepEqual(mine.find((b) => b.id === kingdom).chat, false, 'academy boards have no chat');
  await rejects(`select board_pin('${jen}', 'note', 'Hi')`, /teacher or its editors pin/);
  await rejects(`select board_post_save(null, '${jen}', '', 'Hello')`, /teacher or its editors make announcements/);
  await rejects(`select board_decorate('${jen}', 'Mine', '', 'cork', 'none', null)`, /teacher or its editors decorate/);

  // Jennifer pins a note and a photo of student work, moves the note to the front and decorates.
  await as('u-eng');
  assert.deepEqual([(await one(`select board_view('${jen}') as b`)).b.editor, (await one(`select board_view('${jen}') as b`)).b.leads], [true, true]);
  const note = (await one(`select board_pin('${jen}', 'note', 'Spelling test Friday!', 'pink') as id`)).id;
  await rejects(`select board_pin('${jen}', 'note', '   ')`, /Write something on the note/);
  await rejects(`select board_pin('${jen}', 'photo', 'Leaves', 'white', '${sci}/work.jpg')`, /Upload the photo first/);
  await asSuper();
  await db.exec(`insert into storage.objects (bucket_id, name) values ('boards', '${jenId}/work.jpg')`);
  await as('u-eng');
  const photo = (await one(`select board_pin('${jen}', 'photo', 'Our leaf drawings', 'white', '${jenId}/work.jpg') as id`)).id;
  assert.deepEqual((await rows(`select id from board_items where board_id = '${jen}' order by position desc`)).map((r) => r.id), [photo, note]);
  await one(`select board_item_front('${note}')`);
  assert.deepEqual((await rows(`select id from board_items where board_id = '${jen}' order by position desc`)).map((r) => r.id), [note, photo]);
  await one(`select board_decorate('${jen}', '10th Grade English', 'Mrs. Taylor', 'chalk', 'scallop-gold', null)`);
  await rejects(`select board_decorate('${jen}', '', '', 'plaid', 'none', null)`, /check constraint/);
  assert.deepEqual((await one(`select title, byline, background, border from boards where id = '${jen}'`)),
    { title: '10th Grade English', byline: 'Mrs. Taylor', background: 'chalk', border: 'scallop-gold' });

  // An announcement tells the class's students and parents (not other families).
  await rejects(`select board_post_save(null, '${jen}', 'Hi', '  ')`, /Write the announcement first/);
  const post = (await one(`select board_post_save(null, '${jen}', 'Field trip', 'Permission slips are due Friday.', true) as id`)).id;
  assert.match(await told('u-p01', jen), /📣 10th Grade English: Field trip Permission slips are due Friday\./);
  assert.match(await told('u-s01', jen), /Field trip/);
  assert.equal(await told('u-p07', jen), '');

  // Ava reads the board and its announcements, but not the parents' chat.
  await as('u-s01');
  assert.equal((await rows(`select 1 from board_items where board_id = '${jen}'`)).length, 2);
  assert.equal((await rows(`select 1 from board_posts where board_id = '${jen}'`)).length, 1);
  assert.equal((await one(`select board_view('${jen}') as b`)).b.chat, false);
  await rejects(`select board_chat_send('${jen}', 'Hi')`, /class's parents and its teacher/);

  // Rosa and Jennifer chat; nobody else is in it (students, other parents, other staff, Family accounts, subs).
  await as('u-p01');
  const rosaSays = (await one(`select (board_chat_send('${jen}', 'Can I send snacks Friday?')).id as id`)).id;
  await as('u-eng');
  const jenSays = (await one(`select (board_chat_send('${jen}', 'Yes, thank you!')).id as id`)).id;
  for (const who of ['u-s01', 'u-p07', 'u-sci', 'u-gran', 'u-sub']) {
    await as(who);
    assert.equal((await rows(`select 1 from board_chat_messages where board_id = '${jen}'`)).length, 0, who);
    await rejects(`select board_chat_send('${jen}', 'Hi')`, /class's parents and its teacher/);
  }
  await as('u-p01');
  await rejects(`select board_chat_delete('${jenSays}')`, /only remove your own/);
  await one(`select board_chat_delete('${rosaSays}')`);
  await rejects(`select board_chat_send('${kingdom}', 'Hi')`, /class's parents and its teacher/);

  // Other families don't read it; Family accounts and substitutes have no boards; staff read every board.
  await as('u-p07');
  assert.equal((await one(`select board_view('${jen}') as b`)).b, null);
  assert.equal((await rows(`select 1 from board_items where board_id = '${jen}'`)).length, 0);
  assert.ok(!(await boardsOf('u-p07')).some((b) => b.id === jen));
  assert.deepEqual(await boardsOf('u-gran'), []);
  assert.deepEqual(await boardsOf('u-sub'), []);
  const staff = await boardsOf('u-sci');
  assert.ok([jen, kingdom, sciBoard].every((b) => staff.some((x) => x.id === b)), 'staff read every board');
  assert.deepEqual([staff[0].kind, staff.find((b) => b.id === sciBoard).editor, staff.find((b) => b.id === jen).editor], ['academy', true, false]);
  await as('u-sci');
  await rejects(`select board_pin('${jen}', 'note', 'Hi')`, /teacher or its editors pin/);

  // An admin with Groups puts Jessica in charge of the Kingdom Academy's board; she announces there.
  await as('u-sci');
  await rejects(`select board_editor_set('${kingdom}', '${sci}', true)`, /Only admins with Groups/);
  await as('u-admin', true);
  await rejects(`select board_editor_set('${kingdom}', ${id('u-p01')}, true)`, /run by teachers and staff/);
  await one(`select board_editor_set('${kingdom}', '${sci}', true)`);
  assert.equal((await one(`select board_view('${kingdom}') as b`)).b.leads, false, 'admins edit every board without it being theirs');
  await as('u-sci');
  assert.equal((await one(`select board_view('${kingdom}') as b`)).b.leads, true);
  await one(`select board_pin('${kingdom}', 'note', 'Welcome back, Kingdom Academy!', 'blue')`);
  await one(`select board_post_save(null, '${kingdom}', 'Chapel', 'Chapel is at 9:00 on Wednesday.', false)`);
  assert.match(await told('u-p01', kingdom), /📣 Kingdom Academy: Chapel/);

  // The photos: the album an editor links, else (a teacher board) the class's grade album when it's all one grade.
  await asSuper();
  const grades = (await rows(`select distinct p.grade from app.board_students('${jen}') s join profiles p on p.id = s`)).map((r) => r.grade);
  let gradeAlbum = (await rows(`select id from gallery_albums where grade = 10 and school_year = app.school_year_end()`))[0]?.id;
  if (!gradeAlbum) {
    gradeAlbum = (await one(`insert into gallery_albums (title, taken_on, visibility, grade, school_year)
      values ('10th Grade', app.school_today(), 'everyone', 10, app.school_year_end()) returning id`)).id;
  }
  await as('u-eng');
  assert.equal((await one(`select board_view('${jen}') as b`)).b.albumId, grades.length === 1 && grades[0] === 10 ? gradeAlbum : null);
  const linked = (await one(`select id from gallery_albums where grade is null and visibility = 'everyone' limit 1`))?.id ?? gradeAlbum;
  await one(`select board_decorate('${jen}', '10th Grade English', 'Mrs. Taylor', 'chalk', 'scallop-gold', '${linked}')`);
  assert.equal((await one(`select board_view('${jen}') as b`)).b.albumId, linked);

  // Taking things down: the photo comes back so the app can remove the file; announcements go too.
  assert.equal((await one(`select board_unpin('${photo}') as p`)).p, `${jenId}/work.jpg`);
  await one(`select board_post_delete('${post}')`);
  await rejects(`insert into board_items (board_id, kind, body) values ('${jen}', 'note', 'x')`, /permission denied/);

  await asSuper();
  await db.exec(`delete from academies; delete from board_items; delete from board_posts; delete from board_chat_messages;
    update boards set title = '', byline = '', background = 'cork', border = 'scallop-red', album_id = null;
    delete from storage.objects where bucket_id = 'boards'`);
});

test('chat notifications: the class, team and Volunteer chats tell the people in them (their phone, not the bell), one at a time while unread; a mute keeps them off the phone', async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const [rosa, jenId, luis] = [await uid('u-p01'), await uid('u-eng'), await uid('u-p05')];
  const NOON = `'2026-10-14 12:00 America/Chicago'::timestamptz`;
  // The person's notifications from the chat (what their phone was sent; the bell page leaves them out).
  const bell = async (who: string, kind: string, chat: string) => {
    await asSuper();
    return (await rows(`select title || ' | ' || body as t from notifications n
      where app.notification_for(n, ${who.startsWith('u-') ? id(who) : `'${who}'`}) and data->>'chat' = '${kind}' and data->>'chatId' = '${chat}'
      order by created_at`)).map((n) => n.t as string);
  };
  const status = async (who: string, kind: string, chat: string) => { await as(who); return (await one(`select chat_status('${kind}', '${chat}') as s`)).s; };
  const people = async (kind: string, chat: string) => { await asSuper(); return (await rows(`select x from app.chat_people('${kind}', '${chat}') x`)).map((r) => r.x); };
  // Whether the person's newest notification from the chat would reach their phone (at noon, clear of quiet hours).
  const pushes = async (who: string, kind: string, chat: string) => {
    await asSuper();
    return (await one(`select app.wants_push(n, '${who}', ${NOON}) as w from notifications n
      where n.user_id = '${who}' and n.data->>'chat' = '${kind}' and n.data->>'chatId' = '${chat}' order by created_at desc limit 1`)).w;
  };

  // Earlier tests chatted too: start clean.
  await asSuper();
  await db.exec(`delete from notifications where data ? 'chatId'; delete from chat_marks; delete from board_chat_messages`);

  // The class chat is Jennifer (the teacher) and her class's parents: not students, other staff, or admins who can open it.
  const jen = (await one(`select id from boards where teacher_id = '${jenId}'`)).id;
  const inClass = await people('board', jen);
  assert.ok(inClass.includes(rosa) && inClass.includes(jenId));
  for (const who of ['u-admin', 'u-s01', 'u-sci', 'u-gran', 'u-p07']) assert.ok(!inClass.includes(await uid(who)), who);

  // Rosa writes: Jennifer is told, Rosa isn't, nor the admin.
  await as('u-p01');
  await one(`select board_chat_send('${jen}', 'Can I send snacks Friday?')`);
  assert.equal((await bell('u-eng', 'board', jen)).length, 1);
  assert.match((await bell('u-eng', 'board', jen))[0], /^💬 Jennifer Taylor · Parent chat \| Ros\w+ R\.: Can I send snacks Friday\?$/);
  assert.deepEqual(await bell('u-p01', 'board', jen), []);
  assert.deepEqual(await bell('u-admin', 'board', jen), []);
  assert.deepEqual(await status('u-eng', 'board', jen), { member: true, unread: 1, mutedUntil: null });
  assert.equal(await pushes(jenId, 'board', jen), true);

  // A second message while she hasn't opened it is the same bell entry, counted (and not another push).
  const logged = async () => { await asSuper(); return Number((await one(`select count(*) as n from test_log.notifications`)).n); };
  const sent = await logged();
  await as('u-p01');
  await one(`select board_chat_send('${jen}', 'Or cupcakes?')`);
  const entry = await bell('u-eng', 'board', jen);
  assert.equal(entry.length, 1);
  assert.match(entry[0], /\| 2 new messages · Ros\w+ R\.: Or cupcakes\?$/);
  assert.equal(await logged(), sent, 'everyone told about the first message had it added to their entry; nothing new was sent');
  assert.equal((await status('u-eng', 'board', jen)).unread, 2);
  await as('u-p01');
  assert.equal((await status('u-p01', 'board', jen)).unread, 0, 'your own messages are read');

  // It isn't on her bell page or in its count: Messages counts it.
  await as('u-eng');
  assert.equal((await rows(`select 1 from my_notifications(200) where data ? 'chatId'`)).length, 0, 'not on the bell page');
  const unopened = (await one(`select my_unread_count() as n`)).n;
  // Opening the chat reads it (and opens its notification); the next message is a new notification.
  await one(`select chat_read('board', '${jen}')`);
  assert.equal((await one(`select my_unread_count() as n`)).n, unopened, 'the bell\'s count never had it');
  await asSuper();
  assert.equal((await rows(`select 1 from notification_opens o join notifications n on n.id = o.notification_id
    where o.user_id = '${jenId}' and n.data->>'chatId' = '${jen}'`)).length, 1);
  assert.equal((await status('u-eng', 'board', jen)).unread, 0);
  await as('u-p01');
  await one(`select board_chat_send('${jen}', 'Thanks!')`);
  assert.equal((await bell('u-eng', 'board', jen)).length, 2);

  // Jennifer mutes it until she turns it back on: off her phone, still counted in Messages. Only the people in it mute it.
  await as('u-eng');
  assert.equal((await one(`select chat_mute('board', '${jen}')::text as u`)).u, 'infinity');
  assert.equal((await status('u-eng', 'board', jen)).mutedUntil, 'infinity');
  assert.equal(await pushes(jenId, 'board', jen), false);
  await rejects(`select chat_mute('board', '${jen}', 99999)`, /how long to mute/);
  await as('u-admin', true);
  await rejects(`select chat_mute('board', '${jen}', 60)`, /not in this chat/);
  await as('u-s01');
  assert.equal((await one(`select chat_status('board', '${jen}') as s`)).s, null, 'students can\'t open the parents\' chat');
  await one(`select chat_read('board', '${jen}')`);
  await asSuper();
  assert.equal((await rows(`select 1 from chat_marks where user_id = ${id('u-s01')}`)).length, 0, 'nothing to mark');
  await as('u-eng');
  assert.equal((await one(`select chat_mute('board', '${jen}', 0)::text as u`)).u, null);
  assert.equal(await pushes(jenId, 'board', jen), true);

  // The team chat is the coach and the team's parents: not the student, or admins with Activities who don't coach it.
  await as('u-admin', true);
  const xc = await one(`select * from sport_save(null, 'Cross Country', '🏃', 'Fall running', 'sports')`);
  await one(`select sport_set_coach('${xc.id}', ${id('u-vbcoach')}, true)`);
  await as('u-vbcoach');
  const season = await one(`select * from season_save(null, '${xc.id}', 'Fall 2026', app.school_today() - 1, app.school_today() + 40,
    app.school_today() - 1, app.school_today() + 5)`);
  await as('u-p01');
  const reg = await one(`select * from sport_register('${season.id}', ${id('u-s01')})`);
  await as('u-vbcoach');
  await one(`select * from sport_decide('${reg.id}', true)`);
  assert.deepEqual((await people('team', xc.id)).sort(), [rosa, await uid('u-vbcoach')].sort().concat(
    (await rows(`select g.guardian_id from guardians g where g.student_id = ${id('u-s01')} and g.guardian_id <> '${rosa}'
      and not app.is_family(g.guardian_id)`)).map((r) => r.guardian_id)).sort());
  await as('u-vbcoach');
  await one(`select sport_chat_send('${xc.id}', 'Vans leave at 7:15.')`);
  assert.equal((await bell('u-p01', 'team', xc.id)).length, 1);
  assert.match((await bell('u-p01', 'team', xc.id))[0], /^🏃 Cross Country · Parent chat \| \w+ \w\.: Vans leave at 7:15\.$/);
  for (const who of ['u-s01', 'u-admin', 'u-vbcoach']) assert.deepEqual(await bell(who, 'team', xc.id), [], who);
  assert.equal((await status('u-p01', 'team', xc.id)).unread, 1);

  // The Volunteer chat is its leader and the people who said yes; it follows the Volunteering push setting.
  await as('u-admin', true);
  await one(`select admin_set_volunteer_lead(${id('u-p05')}, true)`);
  await as('u-p05');
  const opp = await one(`select * from volunteer_post('Carnival tickets', 'Sell tickets at the gate.', app.school_today() + 9, null, '17:00', '19:00', 'Front gate', 3)`);
  await as('u-p01');
  await one(`select volunteer_say_yes('${opp.id}')`);
  await one(`select * from volunteer_send('${opp.id}', 'I can bring change.')`);
  assert.match((await bell('u-p05', 'volunteer', opp.id))[0], /^💬 Carnival tickets \| Ros\w+ R\.: I can bring change\.$/);
  assert.deepEqual(await bell('u-p03', 'volunteer', opp.id), []);
  await as('u-p05');
  assert.deepEqual((await rows(`select kind, unread from my_chat_unread() where chat_id = '${opp.id}'`)), [{ kind: 'volunteer', unread: 1 }]);
  await as('u-p01');
  assert.deepEqual((await rows(`select 1 from my_chat_unread() where chat_id = '${opp.id}'`)), [], 'your own message');
  await asSuper();
  await db.exec(`insert into user_settings (user_id, push_volunteer) values ('${luis}', false)
    on conflict (user_id) do update set push_volunteer = false`);
  assert.equal(await pushes(luis, 'volunteer', opp.id), false);
  await db.exec(`update user_settings set push_volunteer = true where user_id = '${luis}'`);
  assert.equal(await pushes(luis, 'volunteer', opp.id), true);

  // Clients can't write marks; they go with the board, activity or opportunity.
  await as('u-p01');
  await rejects(`insert into chat_marks (kind, chat_id, user_id) values ('team', '${xc.id}', '${rosa}')`, /permission denied/);
  await asSuper();
  await db.exec(`delete from sports where id = '${xc.id}'; delete from volunteer_opportunities where id = '${opp.id}'; delete from board_chat_messages`);
  assert.equal((await rows(`select 1 from chat_marks where chat_id in ('${xc.id}', '${opp.id}')`)).length, 0);
  await db.exec(`delete from chat_marks`);
});

test('Messages: every conversation a person is in, newest first, with what is new; previews never show unpublished or anonymous names', async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const [ava, jen] = [await uid('u-s01'), await uid('u-eng')];
  const list = async (who: string, mfa = false) => { await as(who, mfa); return rows(`select * from my_conversations()`); };
  const find = async (who: string, kind: string, cid: string) => (await list(who)).find((c) => c.kind === kind && c.id === cid);
  await asSuper();
  await db.exec(`delete from chat_marks`);

  // A group they're in: its newest published post, who wrote it, and what's new; reading it clears that.
  const updates = (await one(`select ${id('g-eng-p3-parents')} as g`)).g as string;
  await as('u-eng');
  await one(`select create_post('${updates}', 'announcement', 'Reading logs are due Friday.', 'This week in English')`);
  const g = await find('u-p01', 'group', updates);
  assert.equal(g.title, 'English 10 · P3 Parent Updates');
  assert.equal(g.icon, '📝');
  assert.equal(g.last_author, 'Jennifer T.');
  assert.equal(g.last_body, 'This week in English');
  assert.ok(g.unread >= 1);
  assert.equal((await find('u-eng', 'group', updates)).last_author, 'You');
  await as('u-p01');
  await one(`select chat_read('group', '${updates}')`);
  assert.equal((await find('u-p01', 'group', updates)).unread, 0);
  await one(`select group_mute('${updates}', 60)`);
  assert.equal((await find('u-p01', 'group', updates)).muted, true);
  await one(`select group_mute('${updates}', 0)`);

  // Only published posts show, and an anonymous one names nobody, even to the person who asked it (whose own it isn't new to).
  const qa = (await one(`select ${id('g-c2029-parents')} as g`)).g as string;
  await as('u-eng');
  await one(`select create_post('${qa}', 'announcement', 'Picture day is Tuesday.', 'Picture day')`);
  await as('u-p01');
  await one(`select chat_read('group', '${qa}')`);
  const asked = await one(`select id from create_post('${qa}', 'question', 'Can siblings be in the picture?', 'Siblings', true)`);
  assert.equal((await find('u-eng', 'group', qa)).last_body, 'Picture day', 'a question waiting for approval is not shown');
  await as('u-eng');
  const secret = await one(`select id from create_post('${qa}', 'announcement', 'Draft: not ready yet', 'Draft')`);
  await one(`select moderate_post('${secret.id}', 'remove')`);
  for (const who of ['u-p01', 'u-eng']) assert.equal((await find(who, 'group', qa)).last_body, 'Picture day', `${who}: a removed post is not shown`);
  await as('u-eng');
  await one(`select moderate_post('${asked.id}', 'approve')`);
  const shown = await find('u-eng', 'group', qa);
  assert.equal(shown.last_body, 'Siblings');
  assert.equal(shown.last_author, null, 'anonymous: no name');
  const own = await find('u-p01', 'group', qa);
  assert.equal(own.last_author, null);
  assert.equal(own.unread, 0, 'your own anonymous question is not new to you');

  // A group they're only subscribed to, whose posts are for members, isn't listed (nor previewed).
  const forum = (await one(`select ${id('g-eng-p3')} as g`)).g as string;
  await asSuper();
  await db.exec(`insert into memberships (group_id, user_id, role) values ('${forum}', ${id('u-p03')}, 'subscriber') on conflict do nothing`);
  assert.equal((await one(`select app.can_view_content('${forum}', ${id('u-p03')}) as v`)).v, false);
  assert.ok((await rows(`select 1 from posts where group_id = '${forum}' and status = 'published'`)).length > 0);
  assert.equal(await find('u-p03', 'group', forum), undefined);
  await asSuper();
  await db.exec(`delete from memberships where group_id = '${forum}' and user_id = ${id('u-p03')}`);

  // A group they've hidden isn't listed.
  await as('u-p01');
  await one(`select group_hide('${qa}', true)`);
  assert.equal(await find('u-p01', 'group', qa), undefined);
  await one(`select group_hide('${qa}', false)`);

  // Ask the Teacher: the student and the teacher, never the student's parents (who only read it).
  await as('u-s01');
  await one(`select * from teacher_send('${ava}', '${jen}', 'Can I turn it in Monday?')`);
  const thread = (await one(`select id from teacher_threads where student_id = '${ava}' and teacher_id = '${jen}'`)).id;
  assert.deepEqual(await find('u-s01', 'teacher', thread).then((c) => [c.title, c.last_author, c.unread]), ['Jennifer Taylor', 'You', 0]);
  assert.deepEqual(await find('u-eng', 'teacher', thread).then((c) => [c.title, c.unread]), ['Ava Reyes', 1]);
  assert.equal(await find('u-p01', 'teacher', thread), undefined);
  await as('u-eng');
  await one(`select teacher_thread_read('${thread}')`);
  assert.equal((await find('u-eng', 'teacher', thread)).unread, 0);

  // Parents and a teacher about a child: the parents and the teacher, never the child or Family accounts.
  await as('u-eng');
  const about = (await one(`select family_send('${ava}', '${jen}', 'Ava read aloud today. So proud of her!') as t`)).t as string;
  const mom = await find('u-p01', 'parents', about);
  assert.deepEqual([mom.title, mom.about, mom.last_author, mom.unread], ['Jennifer Taylor', 'About Ava', 'Jennifer T.', 1]);
  assert.equal((await find('u-eng', 'parents', about)).title, "Ava Reyes's parents");
  for (const who of ['u-s01', 'u-gran']) assert.equal(await find(who, 'parents', about), undefined, who);

  // Ask the School: whoever asked it and whoever it's given to, not every router.
  await as('u-p01');
  const q = await one(`select * from ask_school('Uniforms', 'Hats at recess?', 'Can kids wear sun hats at recess?')`);
  assert.deepEqual(await find('u-p01', 'question', q.id).then((c) => [c.title, c.about, c.last_author, c.unread]),
    ['Hats at recess?', null, 'You', 0]);
  await as('u-admin', true);
  await one(`select * from question_assign('${q.id}', ${id('u-eng')})`);
  assert.equal((await list('u-admin', true)).find((c) => c.id === q.id), undefined, 'routing it doesn\'t put it in your messages');
  const given = await find('u-eng', 'question', q.id);
  assert.match(given.about, /^From Ros\w+ R\.$/);
  assert.equal(given.unread, 1);
  await as('u-eng');
  await one(`select * from question_reply('${q.id}', 'Yes, school-colored ones.')`);
  assert.equal((await find('u-p01', 'question', q.id)).unread, 1);
  await as('u-p01');
  await one(`select chat_read('question', '${q.id}')`);
  assert.equal((await find('u-p01', 'question', q.id)).unread, 0);

  // A class's parent chat: its teacher and parents, not admins who can open it. Newest first, all together.
  const board = (await one(`select id from boards where teacher_id = '${jen}'`)).id;
  await as('u-p01');
  await one(`select board_chat_send('${board}', 'Thank you for the update!')`);
  const jenList = await list('u-eng');
  assert.deepEqual(jenList.slice(0, 2).map((c) => c.kind), ['board', 'question']);
  assert.equal(jenList[0].title, 'Jennifer Taylor', 'the class board\'s name');
  assert.equal(jenList[0].unread, 1);
  for (let i = 1; i < jenList.length; i++) assert.ok(jenList[i - 1].last_at >= jenList[i].last_at, 'newest first');
  assert.ok(new Set(jenList.map((c) => c.kind)).size >= 5, 'groups, the class chat, Ask the Teacher, parents and Ask the School');
  assert.equal((await list('u-admin', true)).find((c) => c.id === board), undefined);

  // Only the last 90 days are listed.
  await asSuper();
  await db.exec(`update teacher_messages set created_at = now() - interval '100 days' where thread_id = '${thread}';
    update teacher_threads set last_message_at = now() - interval '100 days' where id = '${thread}'`);
  assert.equal(await find('u-eng', 'teacher', thread), undefined);

  // Read marks are the person's own, and go with the group or question.
  await as('u-p01');
  await rejects(`insert into chat_marks (kind, chat_id, user_id) values ('group', '${updates}', ${id('u-p01')})`, /permission denied/);
  await as('u-s01');
  await one(`select chat_read('question', '${q.id}')`);
  await asSuper();
  assert.equal((await rows(`select 1 from chat_marks where user_id = '${ava}' and kind = 'question'`)).length, 0, 'not yours to read');
  await db.exec(`delete from school_questions where id = '${q.id}'`);
  assert.equal((await rows(`select 1 from chat_marks where chat_id = '${q.id}'`)).length, 0);
  await db.exec(`delete from chat_marks; delete from board_chat_messages`);
});

test("forms: once a form is past its due date it can't be signed, changed or reminded about", async () => {
  const ava = (await one(`select ${id('u-s01')} as u`)).u as string;
  const sign = (form: string, agree: boolean) => `select * from form_sign('${form}', '${ava}', ${agree}, '{}'::jsonb, 'Rosa Reyes')`;
  await as('u-eng');
  const trip = await one(`select * from form_send('Pumpkin patch', 'Bring a jacket.', null, app.school_today(), 'section', 'eng10-p3')`);
  const quiz = await one(`select * from form_send('Quiz night', 'Snacks provided.', null, app.school_today(), 'section', 'eng10-p3')`);

  // Due today: it can still be signed.
  await as('u-p01');
  await one(sign(trip.id, true));

  // From the next day it can't: no signature, no change of answer, no reminders to sign it.
  await asSuper();
  await db.exec(`update forms set due_on = app.school_today() - 1 where id in ('${trip.id}', '${quiz.id}')`);
  await as('u-p01');
  await rejects(sign(trip.id, false), /was due .*, so it can't be signed anymore/);
  await rejects(sign(quiz.id, true), /can't be signed anymore/);
  assert.equal((await one(`select agreed from form_responses where form_id = '${trip.id}' and student_id = '${ava}'`)).agreed, true);
  assert.equal((await rows(`select 1 from form_responses where form_id = '${quiz.id}'`)).length, 0);
  await as('u-eng');
  await rejects(`select form_remind('${quiz.id}')`, /past due, so families can't sign it/);

  await asSuper();
  await db.exec(`delete from forms where id in ('${trip.id}', '${quiz.id}')`);
});

test('tell someone: students report to the safety readers, with or without their name; a name left off never reaches them', async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const ava = await uid('u-s01');
  const asId = async (u: string, mfa = false) => {
    await asSuper();
    await db.exec(`select set_config('request.jwt.claim.sub', '${u}', false),
      set_config('request.jwt.claims', json_build_object('sub', '${u}', 'aal', '${mfa ? 'aal2' : 'aal1'}')::text, false); set role authenticated;`);
  };
  await asSuper();
  const reader = (await one(`select id from profiles where admin_tier = 'director' and school_role is not null order by id limit 1`)).id as string;
  const report = (kind: string, what: string, named: boolean) => `select safety_report('${kind}', '${what}', 'Gym', 'Today', '', ${named}) as id`;

  // Students only.
  for (const who of ['u-p01', 'u-eng']) { await as(who); await rejects(report('bullying', 'x', true), /for students/); }
  await as('u-s01');
  await rejects(report('gossip', 'x', true), /what it's about/);
  await rejects(report('bullying', ' ', true), /what happened/);
  const named = (await one(report('bullying', 'Someone keeps pushing a boy in the line.', true))).id;
  const anon = (await one(report('self_harm', 'My friend said she wants to hurt herself.', false))).id;
  await rejects(`select * from safety_reports`, /permission denied/);

  // The readers are told at once, without the details or the student as the sender.
  await asId(reader, true);
  const told = await rows(`select title, data from my_notifications() where data ? 'safetyReportId'`);
  assert.deepEqual(told.map((n) => n.title).sort(), ['🛟 New Tell Someone report', '🛟 Urgent: a student reported someone may be in danger']);
  await asSuper();
  assert.deepEqual((await rows(`select distinct created_by from notifications where data->>'safetyReportId' = '${anon}'`)).map((r) => r.created_by), [null]);

  // The readers see every report, urgent new ones first; a name left off never reaches them.
  await asId(reader, true);
  const all = (await one(`select safety_reports_all() as l`)).l as any[];
  assert.deepEqual(all.map((r) => [r.id, r.urgent, r.named]), [[anon, true, false], [named, false, true]]);
  assert.match(all[1].reporter, /^Ava /);
  assert.equal(all[0].reporter, null);
  assert.ok(!JSON.stringify(all[0]).includes(ava) && !/Ava/.test(JSON.stringify(all[0]).replace('My friend', '')), 'nothing about who sent it');
  await as('u-eng');
  await rejects(`select safety_reports_all()`, /permission/);
  await rejects(`select safety_report_update('${anon}', 'seen')`, /permission/);

  // Marked seen, the student is told the school has it (even without their name); closing keeps a note only readers see.
  await asId(reader, true);
  await one(`select safety_report_update('${anon}', 'seen')`);
  await one(`select safety_report_update('${named}', 'closed', 'Talked with both students and their parents.')`);
  await rejects(`select safety_report_update('${named}', 'new')`, /seen or closed/);
  await as('u-s01');
  assert.ok((await rows(`select title from my_notifications() where data->>'safetyReportId' = '${anon}'`)).some((n) => n.title === '🛟 The school has your report'));
  const mine = (await one(`select my_safety_reports() as l`)).l as any[];
  assert.deepEqual(mine.map((r) => [r.id, r.status, r.named]).sort(), [[anon, 'seen', false], [named, 'closed', true]].sort());
  assert.ok(!JSON.stringify(mine).includes('Talked with'), "the readers' note stays with them");

  // At most 10 a day.
  for (let k = 0; k < 8; k++) await one(report('other', `Report ${k}`, true));
  await rejects(report('other', 'One more', true), /10 reports today/);
  await asSuper();
  await db.exec(`delete from safety_reports`);
});

test('college & career: the counselor keeps dates and the checklist and sends transcripts; 9th–12th graders plan; parents read', async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const ava = await uid('u-s01');   // 10th grade; Rosa's daughter
  const asId = async (u: string, mfa = false) => {
    await asSuper();
    await db.exec(`select set_config('request.jwt.claim.sub', '${u}', false),
      set_config('request.jwt.claims', json_build_object('sub', '${u}', 'aal', '${mfa ? 'aal2' : 'aal1'}')::text, false); set role authenticated;`);
  };
  await asSuper();
  const counselor = (await one(`select id from profiles where admin_tier = 'director' and school_role is not null order by id limit 1`)).id as string;
  const young = (await one(`select id from profiles where school_role = 'student' and grade between 0 and 8 limit 1`)).id as string;
  assert.ok((await rows(`select 1 from permission_catalog() where key = 'college.manage'`)).length === 1);
  const plan = async (student = '') => (await one(`select college_plan(${student ? `'${student}'` : ''}) as p`)).p;
  const titles = async () => (await rows(`select title, data from my_notifications() where data ? 'transcriptRequestId'`));

  // Only the counselors keep the dates and the checklist (directors to start; an admin power, so verified).
  await as('u-eng');
  await rejects(`select college_date_save(null, 'test', 'ACT', app.school_today() + 20)`, /permission/);
  await asId(counselor, true);
  await rejects(`select college_date_save(null, 'test', 'ACT', app.school_today() + 20, app.school_today() + 25)`, /closes before the test/);
  await rejects(`select college_date_save(null, 'test', 'ACT', app.school_today() + 20, null, 'http://act.org')`, /https/);
  await rejects(`select college_date_save(null, 'fair', 'ACT', app.school_today() + 20)`, /test or an event/);
  const act = (await one(`select college_date_save(null, 'test', 'ACT', app.school_today() + 20, app.school_today() + 5, 'https://www.act.org', 'At school.') as id`)).id;
  await rejects(`select college_step_save(null, 8, 'Visit colleges')`, /9th to 12th/);
  const step = (await one(`select college_step_save(null, 10, 'Shadow someone at work', '') as id`)).id;

  // Everyone signed in reads the dates; a 9th–12th grader checks steps off, a younger student can't.
  await as('u-p05');
  assert.ok((await rows(`select title from college_dates`)).some((d) => d.title === 'ACT'));
  await asId(young);
  await rejects(`select college_step_check('${step}')`, /9th to 12th/);
  await rejects(`select transcript_request('State U', 'portal')`, /9th to 12th/);
  await as('u-s01');
  await one(`select college_step_check('${step}')`);
  const mine = await plan();
  assert.equal(mine.student.grade, 10);
  assert.ok(mine.steps.find((x: any) => x.id === step).doneAt, 'checked off');
  assert.ok(mine.steps.length > 10, 'the starting checklist');

  // Her mother and the counselor read her plan; another family, a Family account and a teacher don't.
  await as('u-p01');
  assert.ok((await plan(ava)).steps.find((x: any) => x.id === step).doneAt);
  await rejects(`select college_step_check('${step}')`, /9th to 12th/);
  for (const who of ['u-p02', 'u-gran', 'u-eng']) { await as(who); assert.equal(await plan(ava), null, who); }
  await asId(counselor, true);
  assert.equal((await plan(ava)).student.firstName, 'Ava');
  assert.ok((await one(`select count(*)::int as n from college_students() where id = '${ava}'`)).n === 1);

  // Ava asks for a transcript; the counselors are told and send it; she and her mother are told.
  await as('u-s01');
  await rejects(`select transcript_request('State U', 'email', '')`, /email address/);
  await rejects(`select transcript_request(' ', 'portal')`, /where it goes/);
  const tr = (await one(`select transcript_request('State U', 'portal', '', app.school_today() + 14, 'Early action') as id`)).id;
  const other = (await one(`select transcript_request('Tech College', 'mail', '1 College Ave') as id`)).id;
  await one(`select transcript_request_cancel('${other}')`);
  await rejects(`select transcript_request_cancel('${other}')`, /waiting request of yours/);
  await asId(counselor, true);
  const t = (await titles()).find((n) => n.data.transcriptRequestId === tr);
  assert.match(t.title, /^📄 Transcript request: Ava /);
  assert.equal(t.data.counsel, true);
  const all = (await one(`select transcript_requests_all() as l`)).l as any[];
  assert.deepEqual(all.filter((r) => r.studentId === ava).map((r) => [r.sendTo, r.status]), [['State U', 'requested'], ['Tech College', 'cancelled']]);
  await one(`select transcript_request_sent('${tr}', 'Sent through Parchment.')`);
  await rejects(`select transcript_request_sent('${tr}')`, /isn't waiting/);
  await as('u-eng');
  await rejects(`select transcript_requests_all()`, /permission/);
  await rejects(`select transcript_request_sent('${tr}')`, /permission/);
  await as('u-s01');
  assert.ok((await titles()).some((n) => n.title === '📄 Your transcript went to State U'));
  assert.equal((await plan()).requests.find((r: any) => r.id === tr).counselorNote, 'Sent through Parchment.');
  await as('u-p01');
  assert.ok((await titles()).some((n) => n.title === "📄 Ava's transcript went to State U"));

  await asId(counselor, true);
  await one(`select college_date_delete('${act}')`);
  await one(`select college_step_delete('${step}')`);
  await asSuper();
  await db.exec(`delete from transcript_requests; delete from college_dates`);
});

test('college & career: scholarships and grants reach the students they are for; students mark them; counselors see progress', async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const [ava, zoe, chloe] = [await uid('u-s01'), await uid('u-s05'), await uid('u-s07')];
  await asSuper();
  await db.exec(`update profiles set grade = 10 where id = '${ava}'; update profiles set grade = 11 where id = '${zoe}';
    update profiles set grade = 12 where id = '${chloe}'; update profiles set admin_tier = 'counselor' where id = ${id('u-eng')}`);
  assert.deepEqual((await one(`select permissions from admin_roles where id = 'counselor'`)).permissions, ['college.manage']);
  const aid = async (student = '') => (await one(`select college_opportunities(${student ? `'${student}'` : ''}) as l`)).l as any[] | null;
  const told = async () => rows(`select title, data from my_notifications() where data ? 'collegeOpportunityId'`);
  const save = (args: string) => one(`select college_opportunity_save(${args}) as id`).then((r) => r.id as string);

  // A teacher given the College counselor role posts them once verified; scholarships have left the Dates list.
  await as('u-eng');
  await rejects(`select college_opportunity_save(null, 'scholarship', 'Rotary', app.school_today() + 30)`, /authenticator/);
  await as('u-s01');
  await rejects(`select college_opportunity_save(null, 'scholarship', 'Rotary', app.school_today() + 30)`, /permission/);
  await as('u-eng', true);
  await rejects(`select college_date_save(null, 'scholarship', 'Rotary', app.school_today() + 30)`, /their own list/);
  await rejects(`select college_opportunity_save(null, 'loan', 'Rotary', app.school_today() + 30)`, /scholarship or a grant/);
  await rejects(`select college_opportunity_save(null, 'scholarship', 'Rotary', app.school_today() - 1)`, /hasn't passed/);
  await rejects(`select college_opportunity_save(null, 'scholarship', 'Rotary', app.school_today() + 30, '', 'http://x.org')`, /https/);
  await rejects(`select college_opportunity_save(null, 'scholarship', 'Rotary', app.school_today() + 30, '', null, '', array[8])`, /who it's for/);
  await rejects(`select college_opportunity_save(null, 'scholarship', 'Rotary', app.school_today() + 30, '', null, '', null, array[${id('u-p01')}])`,
    /9th to 12th graders/);
  const upper = await save(`null, 'scholarship', 'Rotary Club Scholarship', app.school_today() + 30, '$2,500', 'https://example.org', 'One-page essay.',
    array[12, 11, 11], null, true`);
  const picked = await save(`null, 'grant', 'Young Engineers Grant', app.school_today() + 10, 'Up to $1,000', null, '', null, array['${ava}']::uuid[], false`);

  // Only the students it's for and their parents see one; with "tell them" they were told.
  await as('u-s05');   // Zoe, 11th grade
  assert.deepEqual((await aid())!.map((o) => o.title), ['Rotary Club Scholarship']);
  assert.equal((await rows(`select id from college_opportunities`)).length, 1);
  assert.ok((await told()).some((n) => n.title === '🎓 New scholarship: Rotary Club Scholarship' && n.data.collegeOpportunityId === upper));
  await as('u-s01');   // Ava, 10th grade: only the grant picked for her, and she wasn't told
  assert.deepEqual((await aid())!.map((o) => [o.title, o.kind, o.amount, o.status]), [['Young Engineers Grant', 'grant', 'Up to $1,000', null]]);
  assert.equal((await told()).length, 0);
  await as('u-p05');   // Zoe's parent: told once, naming her, and reads her list
  const parent = (await told()).filter((n) => n.data.collegeOpportunityId === upper);
  assert.deepEqual(parent.map((n) => [n.title, n.data.childId]), [['🎓 New scholarship for Zoe: Rotary Club Scholarship', zoe]]);
  assert.deepEqual((await aid(zoe))!.map((o) => o.title), ['Rotary Club Scholarship']);
  for (const who of ['u-p01', 'u-gran', 'u-libr']) {
    await as(who);
    assert.equal(await aid(chloe), null, who);
    assert.equal((await rows(`select id from college_opportunities where id = '${upper}'`)).length, 0, who);
  }

  // Students mark the ones on their list; winning tells the counselors once. Parents only read.
  await as('u-s01');
  await rejects(`select college_opportunity_mark('${upper}', 'applied')`, /isn't on your list/);
  await rejects(`select college_opportunity_mark('${picked}', 'maybe')`, /applied or won/);
  await one(`select college_opportunity_mark('${picked}', 'applied')`);
  await as('u-s05');
  await one(`select college_opportunity_mark('${upper}', 'awarded')`);
  await one(`select college_opportunity_mark('${upper}', 'awarded')`);
  assert.equal((await aid())![0].status, 'awarded');
  await as('u-p05');
  await rejects(`select college_opportunity_mark('${upper}', 'applied')`, /9th to 12th/);
  assert.equal((await aid(zoe))![0].status, 'awarded');
  await as('u-eng', true);
  const won = (await told()).filter((n) => n.data.counsel);
  assert.equal(won.length, 1);
  assert.match(won[0].title, /^🎉 Zoe .* won the Rotary Club Scholarship$/);

  // The counselors see who each is for and who applied or won.
  const all = (await one(`select college_opportunities_all() as l`)).l as any[];
  const u = all.find((o) => o.id === upper);
  assert.deepEqual([u.grades, u.forStudents, u.marks.map((m: any) => [m.studentId, m.status])], [[11, 12], false, [[zoe, 'awarded']]]);
  assert.ok(Number(u.reach) >= 2, 'every 11th and 12th grader');
  const g = all.find((o) => o.id === picked);
  assert.deepEqual([g.forStudents, g.students.map((x: any) => x.id), Number(g.reach), g.marks.map((m: any) => m.status)], [true, [ava], 1, ['applied']]);

  // Progress: this year's steps, steps left from earlier years, what they applied for and won.
  await asSuper();
  await db.exec(`insert into college_steps_done (step_id, student_id) select id, '${zoe}' from college_steps where grade < 11
      or id = (select id from college_steps where grade = 11 order by position limit 1) on conflict do nothing;
    delete from college_steps_done where student_id = '${chloe}'`);
  await as('u-eng', true);
  const progress = (await one(`select college_progress() as l`)).l as any[];
  const of = (who: string) => progress.find((x) => x.id === who);
  const elevenths = (await one(`select count(*)::int as n from college_steps where grade = 11`)).n;
  assert.deepEqual([of(zoe).done, of(zoe).total, of(zoe).behind, of(zoe).applied, of(zoe).awarded], [1, elevenths, 0, 1, 1]);
  assert.ok(of(chloe).behind > 0, 'nothing checked off in 9th to 11th grade');
  assert.deepEqual([of(ava).applied, of(ava).awarded, of(ava).hasLogin], [1, 0, true]);
  assert.ok(progress.every((x) => x.grade >= 9 && x.grade <= 12));
  await as('u-eng');
  await rejects(`select college_progress()`, /authenticator/);
  await as('u-s01');
  await rejects(`select college_progress()`, /permission/);

  // Picking other students moves it; removing one takes the marks with it.
  await as('u-eng', true);
  await save(`'${picked}', 'grant', 'Young Engineers Grant', app.school_today() + 10, '', null, '', null, array['${zoe}']::uuid[]`);
  await as('u-s01');
  assert.deepEqual(await aid(), []);
  await as('u-eng', true);
  await one(`select college_opportunity_delete('${upper}')`);
  await one(`select college_opportunity_delete('${picked}')`);
  await asSuper();
  assert.equal((await one(`select count(*)::int as n from college_opportunity_marks`)).n, 0);
  await db.exec(`delete from college_steps_done where student_id = '${zoe}'; update profiles set admin_tier = null where id = ${id('u-eng')}`);
});

test('student alerts: new missing work and classes below the line reach the student and their parents once', async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const ava = await uid('u-s01');   // Rosa's daughter
  const told = async (who: string) => { await as(who); return (await rows(`select title from my_notifications() where data->>'studentRecord' = '${ava}'`)).map((n) => n.title).sort(); };
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  // What the student-records function's sweep hands over: the record as the school's system has it right now.
  let quiz = false;
  let bio = 75;
  const now = () => ({ studentId: ava, missing: quiz ? [{ courseId: 'M1', course: 'Math 10', itemId: 'q4', title: 'Quiz 4', dueOn: day(-3) }] : [],
    courses: [{ courseId: 'M1', course: 'Math 10', average: 85, letter: 'B' }, { courseId: 'S1', course: 'Biology', average: bio, letter: bio < 70 ? 'D' : 'C' }] });
  const send = async (students = [now()]) => { await asSuper(); return (await one(`select sis_alerts_send('${JSON.stringify({ students })}'::jsonb) as n`)).n as number; };
  await asSuper();
  await db.exec(`insert into sis_students (student_id, sis_id, source) values ('${ava}', 'alert-s1', 'blackbaud')`);

  // The first sweep after linking counts what's already there as told.
  quiz = true;
  bio = 66;
  assert.equal(await send(), 0, 'old news');
  assert.deepEqual(await told('u-s01'), []);
  // Biology back up, then a new missing quiz and Biology down again: told once each.
  bio = 80;
  quiz = false;
  assert.equal(await send(), 0);
  await asSuper();
  await db.exec(`delete from sis_alerts_sent where student_id = '${ava}' and kind = 'missing'`);
  quiz = true;
  bio = 64;
  assert.equal(await send(), 2);
  assert.equal(await send(), 0, 'never twice');
  assert.deepEqual(await told('u-s01'), ['📉 Biology is at 64%', '📌 Missing in Math 10: Quiz 4']);
  assert.deepEqual(await told('u-p01'), ['📉 Ava: Biology is at 64%', '📌 Ava: missing in Math 10']);
  // Back up and down again: told again.
  bio = 80;
  assert.equal(await send(), 0);
  bio = 61;
  assert.equal(await send(), 1, 'a new drop alerts again');
  // Students with no link are skipped; only keys are kept.
  assert.equal(await send([{ ...now(), studentId: await uid('u-s02') }]), 0);
  await asSuper();
  assert.deepEqual((await rows(`select kind, course_key, item_key from sis_alerts_sent where student_id = '${ava}' order by kind`))
    .map((x) => [x.kind, x.course_key.replace(/^\d+:/, ''), x.item_key]), [['low', 'S1', ''], ['missing', 'M1', 'q4']]);

  // Nobody else sends them, and the sweep runs once in 50 minutes however often it's woken.
  await as('u-s01');
  await rejects(`select sis_alerts_send('{}'::jsonb)`, /permission denied/);
  await rejects(`select sis_sweep_start()`, /permission denied/);
  await asSuper();
  assert.deepEqual([(await one(`select sis_sweep_start() as go`)).go, (await one(`select sis_sweep_start() as go`)).go], [true, false]);
  await db.exec(`update app.settings set value = (now() - interval '51 minutes')::text where key = 'sis_swept_at'`);
  assert.equal((await one(`select sis_sweep_start() as go`)).go, true);

  await db.exec(`delete from sis_students where student_id = '${ava}'; delete from sis_alerts_sent; delete from app.settings where key = 'sis_swept_at'`);
});

test("class times: a class's teacher or the office sets when it meets; its students and their parents see the week", () => outsideBreaks(async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const ava = await uid('u-s01');   // in Jennifer's English 10 – Period 3; Rosa's daughter
  const save = (days: string, start = '09:45', end = '10:35', room = 'Room 204', mid = 'null') =>
    `select section_meeting_save(${mid}, 'eng10-p3', array[${days}]::int[], '${start}', '${end}', '${room}') as id`;
  const week = async (student = '') => (await rows(`select class_name, weekdays, start_time, end_time, room from class_schedule(${student ? `'${student}'` : ''})
    where section_id = 'eng10-p3'`));

  // Only its lead teacher and the office; not another teacher, parents or students.
  for (const who of ['u-sci', 'u-p01', 'u-s01']) { await as(who); await rejects(save('1,3,5'), /teacher or the office/); }
  await as('u-eng');
  await rejects(save('6'), /Monday to Friday/);
  await rejects(save('1', '10:35', '09:45'), /ends after it starts/);
  const mwf = (await one(save('5,1,3,3'))).id as string;
  await one(save('2,4', '09:45', '11:05', 'Lab B'));
  await as('u-admin', true);
  await one(save('1,3,5', '09:45', '10:40', 'Room 204', `'${mwf}'`));

  // Ava sees her week; Rosa sees Ava's; a Family account, another family and another child's parent don't.
  await as('u-s01');
  assert.deepEqual((await week()).map((m) => [m.weekdays, m.start_time, m.end_time, m.room]),
    [[[1, 3, 5], '09:45', '10:40', 'Room 204'], [[2, 4], '09:45', '11:05', 'Lab B']]);
  assert.equal((await week())[0].class_name, 'English 10 – Period 3');
  await as('u-p01');
  assert.equal((await week(ava)).length, 2);
  assert.equal((await rows(`select 1 from section_meetings where section_id = 'eng10-p3'`)).length, 2);
  for (const who of ['u-gran', 'u-p02']) {
    await as(who);
    assert.deepEqual(await week(ava), [], who);
  }
  await as('u-p05');
  assert.equal((await rows(`select 1 from section_meetings where section_id = 'eng10-p3'`)).length, 0, "not a parent of anyone in it");
  await as('u-eng');
  assert.equal((await week()).length, 2, 'the teacher sees the classes they lead');

  // Now / Next on the Planner: a class all day every weekday is going on now on a school day; else it's the next school day's.
  await asSuper();
  await db.exec(`delete from section_meetings where section_id = 'eng10-p3'`);
  await as('u-eng');
  await one(save('1,2,3,4,5', '00:00', '23:59', 'Room 204'));
  await as('u-s01');
  const next = await rows(`select day, now from my_next_classes()`);
  await asSuper();
  const firstDay = (await one(`select d::date as d from generate_series(app.school_today(), app.school_today() + 7, interval '1 day') d
    where not app.no_school(d::date) limit 1`)).d;
  const iso = (d: any) => String(d.toISOString?.() ?? d).slice(0, 10);
  assert.equal(iso(next[0].day), iso(firstDay));
  assert.equal(next[0].now, iso(firstDay) === iso((await one(`select app.school_today() as t`)).t));
  assert.equal((await one(`select app.no_school('2026-11-21') as x`)).x, true, 'a Saturday');

  await as('u-sci');
  await rejects(`select section_meeting_delete((select id from section_meetings limit 1))`, /teacher or the office/);
  await asSuper();
  await db.exec(`delete from section_meetings`);
}));

test('help sessions: a teacher offers extra help for their classes; their students book spots; only the teacher sees who', async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const ava = await uid('u-s01');   // in Jennifer's English 10 – Period 3
  const asId = async (u: string) => {
    await asSuper();
    await db.exec(`select set_config('request.jwt.claim.sub', '${u}', false),
      set_config('request.jwt.claims', json_build_object('sub', '${u}', 'aal', 'aal1')::text, false); set role authenticated;`);
  };
  await asSuper();
  const classmates = (await rows(`select m.profile_id as id from roster_members m join profiles p on p.id = m.profile_id
    where m.roster_id = 'eng10-p3' and p.school_role = 'student' and m.profile_id <> '${ava}' order by 1 limit 2`)).map((r) => r.id as string);
  const outsider = (await one(`select p.id from profiles p where p.school_role = 'student'
    and not exists (select 1 from roster_members where roster_id = 'eng10-p3' and profile_id = p.id) limit 1`)).id as string;
  const save = (spots = 2, more = '') => `select help_session_save(${more || 'null'}, 'Essay help', 'Bring your draft.', app.school_today() + 2,
    '15:15', '16:00', 'Room 204', ${spots}, array['eng10-p3']) as id`;
  const mine = async () => (await one(`select help_sessions_mine() as l`)).l as any[];
  const book = (h: string, yes = true) => `select help_session_book('${h}', ${yes})`;

  // Only a class's own teacher offers sessions for it; parents and students don't.
  await as('u-sci');
  await rejects(save(), /classes you teach/);
  for (const who of ['u-p01', 'u-s01']) { await as(who); await rejects(save(), /Teachers offer/); }
  await as('u-eng');
  await rejects(`select help_session_save(null, 'Essay help', '', app.school_today() - 1, '15:15', '16:00', '', 2, array['eng10-p3'])`, /today or a day coming up/);
  await rejects(`select help_session_save(null, 'Essay help', '', app.school_today() + 1, '16:00', '15:15', '', 2, array['eng10-p3'])`, /ends after it starts/);
  await rejects(`select help_session_save(null, ' ', '', app.school_today() + 1, '15:15', '16:00', '', 2, array['eng10-p3'])`, /Name it/);
  const h = (await one(save())).id as string;

  // Its students are told and see it; a parent, a Family account and a student outside the class don't.
  await as('u-s01');
  assert.ok((await rows(`select title from my_notifications() where data->>'helpSessionId' = '${h}'`)).some((n) => n.title === '🙋 Help session: Essay help'));
  let list = await mine();
  assert.deepEqual(list.map((x) => [x.title, x.spots, x.taken, x.booked, x.students, x.classes]), [['Essay help', 2, 0, false, null, ['English 10 – Period 3']]]);
  for (const who of ['u-p01', 'u-gran']) {
    await as(who);
    assert.deepEqual(await mine(), [], who);
    assert.equal((await rows(`select 1 from help_sessions`)).length, 0, who);
    await rejects(book(h), /students in the teacher's classes/);
  }
  await asId(outsider);
  assert.deepEqual(await mine(), []);
  await rejects(book(h), /students in the teacher's classes/);

  // Two spots: Ava and a classmate book, the next is turned away; booking twice is the same as once.
  await as('u-s01');
  await one(book(h));
  await one(book(h));
  await asId(classmates[0]);
  await one(book(h));
  assert.equal((await rows(`select 1 from help_session_bookings`)).length, 1, 'only their own booking');
  await asId(classmates[1]);
  await rejects(book(h), /full/);

  // The teacher sees who booked; can't go below that many spots; the student gives a spot back.
  await as('u-eng');
  list = await mine();
  assert.equal(list[0].taken, 2);
  assert.equal(list[0].students.length, 2);
  assert.ok(list[0].students.some((n: string) => /^Ava /.test(n)), JSON.stringify(list[0].students));
  await rejects(save(1, `'${h}'`), /2 students have booked/);
  await one(save(3, `'${h}'`));
  await as('u-s01');
  assert.equal((await mine())[0].booked, true);
  await one(book(h, false));
  assert.equal((await mine())[0].booked, false);
  await one(book(h));

  // Calling it off tells the students booked; they still see it, marked, and can't book it.
  await as('u-sci');
  await rejects(`select help_session_cancel('${h}')`, /isn't yours/);
  await as('u-eng');
  await one(`select help_session_cancel('${h}')`);
  await as('u-s01');
  assert.ok((await rows(`select title from my_notifications() where data->>'helpSessionId' = '${h}'`)).some((n) => n.title === '❌ Called off: Essay help'));
  assert.deepEqual((await mine()).map((x) => [x.cancelled, x.booked]), [[true, true]]);
  await rejects(book(h, false), /called off/);
  await asId(classmates[1]);
  assert.deepEqual(await mine(), [], "a called-off session they hadn't booked is gone");

  // Once it has started, nobody books; past days leave students' lists, and stay a week on the teacher's.
  await as('u-eng');
  const h2 = (await one(save())).id as string;
  await asSuper();
  await db.exec(`update help_sessions set day = app.school_today() - 1 where id = '${h2}'`);
  await as('u-s01');
  await rejects(book(h2), /already started/);
  assert.ok(!(await mine()).some((x) => x.id === h2));
  await as('u-eng');
  assert.ok((await mine()).some((x) => x.id === h2 && x.started));
  await asSuper();
  await db.exec(`delete from help_sessions`);
});

test('student schedules: the office loads where each student should be, when and with whom; staff, the student and their parents read it', async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const ava = await uid('u-s01'), sci = await uid('u-sci');
  const save = (days = '1,3', start = '13:00', end = '13:30', staff = `'${sci}'`) =>
    `select student_schedule_block_save(null, '${ava}', array[${days}], '${start}', '${end}', 'Speech', 'Room 110', ${staff}) as id`;
  const load = (list: object[]) => `select student_schedule_import('${JSON.stringify(list).replace(/'/g, "''")}'::jsonb) as r`;
  const week = async () => (await one(`select student_schedule('${ava}') as s`)).s;

  // Only the office changes them (in a verified session: it's an admin power).
  for (const who of ['u-eng', 'u-p01', 'u-s01']) { await as(who); await rejects(save(), /Only the office/); }
  await as('u-admin');
  await rejects(save(), /Only the office/);
  await as('u-admin', true);
  await rejects(save('1,3', '13:30', '13:00'), /ends after it starts/);
  await rejects(save('6'), /Pick the days/);
  await rejects(save('1', '13:00', '13:30', id('u-p01')), /someone on the staff/);
  await one(save());

  // Loading a file: a student's rows replace their blocks; names, grades and times that don't work come back.
  const row = { student: 'Ava Reyes', weekdays: [1, 2, 3, 4, 5], start: '11:30', end: '12:00', activity: 'Lunch', place: 'Cafeteria', with: '' };
  await rejects(load([]), /no schedule rows/);
  const r = (await one(load([
    { ...row, line: 2, grade: 10 },
    { ...row, line: 3, student: 'ava  REYES', weekdays: [2, 4], start: '9:05', end: '13:45', activity: 'Reading help', place: 'Room 110', with: 'Mrs. Allen' },
    { ...row, line: 4, student: 'Nobody Here' },
    { ...row, line: 5, grade: 9 },
    { ...row, line: 6, weekdays: [6, 7] },
    { ...row, line: 7, start: '13:00', end: '12:00' },
    { ...row, line: 8, start: 'noon' },
  ]))).r;
  assert.deepEqual([r.students, r.blocks], [1, 2]);
  assert.deepEqual(r.missed.map((m: any) => [m.line, m.reason]), [
    [4, 'No student by that name'], [5, 'No student by that name in that grade'], [6, 'No school days (Monday to Friday)'],
    [7, "The times don't work (it ends after it starts)"], [8, "The times don't work (it ends after it starts)"],
  ]);

  // Two students with one name: nobody's schedule changes until the file says which one, and the preview shows both sides.
  await asSuper();
  const twin = await uid('u-s02');
  const was = await one(`select first_name, last_name, grade from profiles where id = '${twin}'`);
  await db.exec(`update profiles set first_name = 'Ava', last_name = 'Reyes', grade = 1 where id = '${twin}';
    insert into student_details (student_id, birthday) values ('${twin}', '2019-05-06') on conflict (student_id) do update set birthday = excluded.birthday;
    insert into student_details (student_id, birthday) values ('${ava}', '2011-02-03') on conflict (student_id) do update set birthday = excluded.birthday`);
  await as('u-admin', true);
  const look = async (list: object[]) => (await one(`select student_schedule_preview('${JSON.stringify(list).replace(/'/g, "''")}'::jsonb) as r`)).r;
  const titles = async (who: string) => (await rows(`select activity from student_schedule_blocks where student_id = '${who}' order by start_time`)).map((x: any) => x.activity);
  const lab = { ...row, activity: 'Lab', line: 2 };
  for (const [more, why] of [
    [{}, 'More than one student has that name; add their grade, birthday or student ID'], [{ grade: 13 }, 'Grade not understood'],
    [{ grade: '1.0' }, 'Grade not understood'], [{ birthday: '2000-01-01' }, 'More than one student has that name; add their grade, birthday or student ID'],
    [{ grade: 10, birthday: '2019-05-06' }, 'That student has another birthday'], [{ id: 'nobody' }, 'No student with that ID'],
    [{ id: sci }, 'No student with that ID'], [{ id: twin, student: 'Liam Chen' }, 'That ID is a student with another name'],
  ] as [object, string][]) {
    const [seen, done] = [await look([{ ...lab, ...more }]), (await one(load([{ ...lab, ...more }]))).r];
    assert.deepEqual([seen.students, seen.missed.map((m: any) => m.reason), done.blocks, done.missed.map((m: any) => m.reason)], [[], [why], 0, [why]]);
  }
  assert.deepEqual([await titles(ava), await titles(twin)], [['Reading help', 'Lunch'], []]);
  // The grade, the birthday or the id picks the right one; the preview changes nothing and says what the load replaces.
  for (const pick of [{ grade: 1 }, { birthday: '2019-05-06' }, { id: twin }]) {
    const seen = await look([{ ...lab, ...pick }, { ...lab, line: 3, grade: 10 }]);
    assert.deepEqual(seen.students.map((s: any) => [s.id, s.grade, s.lines, s.sameName]), [[twin, 1, [2], true], [ava, 10, [3], true]]);
    assert.deepEqual(seen.students[1].before.map((b: any) => [b.title, b.weekdays, b.start, b.end]), [['Reading help', [2, 4], '09:05', '13:45'], ['Lunch', [1, 2, 3, 4, 5], '11:30', '12:00']]);
    assert.deepEqual(await titles(twin), []);
    assert.deepEqual((await one(load([{ ...lab, ...pick }]))).r, { students: 1, blocks: 1, missed: [] });
    assert.deepEqual([await titles(twin), await titles(ava)], [['Lab'], ['Reading help', 'Lunch']]);
    await db.exec(`reset role; delete from student_schedule_blocks where student_id = '${twin}'`);
    await as('u-admin', true);
  }
  for (const who of ['u-eng', 'u-p01', 'u-s01']) { await as(who, true); await rejects(`select student_schedule_preview('[{}]'::jsonb)`, /Only the office/); }
  await asSuper();
  await db.exec(`update profiles set first_name = '${was.first_name}', last_name = '${was.last_name}', grade = ${was.grade} where id = '${twin}';
    update student_details set birthday = null where student_id in ('${twin}', '${ava}')`);
  await db.exec(`insert into section_meetings (section_id, weekdays, start_time, end_time, room) values ('eng10-p3', '{1,2,3,4,5}', '08:00', '08:50', 'Room 204')`);

  // Ava, her parents and staff read her week (her classes and her own blocks, by time); a Family account and other students don't.
  for (const who of ['u-s01', 'u-p01', 'u-sci']) {
    await as(who);
    const s = await week();
    assert.deepEqual(s.items.map((x: any) => [x.kind, x.title, x.start, x.place, x.with]), [
      ['class', 'English 10 – Period 3', '08:00', 'Room 204', 'Jennifer Taylor'],
      ['block', 'Reading help', '09:05', 'Room 110', 'Jessica Allen'],
      ['block', 'Lunch', '11:30', 'Cafeteria', ''],
    ], who);
    assert.equal(s.canEdit, false);
  }
  await as('u-gran');
  await rejects(`select student_schedule('${ava}')`, /can't see/);
  await as('u-s02');
  await rejects(`select student_schedule('${ava}')`, /can't see/);
  await rejects(`select student_schedules_list()`, /for staff/);
  assert.equal((await rows(`select 1 from student_schedule_blocks`)).length, 0);
  await as('u-eng');
  assert.ok((await one(`select student_schedules_list() as l`)).l.some((s: any) => s.id === ava && s.blocks === 2));

  // Where she should be at a moment: her own block before a class it overlaps, and what's next that day.
  await asSuper();
  const at = async (t: string) => (await one(`select app.student_where('${ava}', '2026-12-08 ${t} America/Chicago') as w`)).w;
  let w = await at('08:15');
  assert.deepEqual([w.now.title, w.next.title, w.next.with, w.next.withId], ['English 10 – Period 3', 'Reading help', 'Jessica Allen', sci]);
  w = await at('11:45');
  assert.deepEqual([w.now.title, w.next], ['Lunch', null]);
  // A No School day of its own: an earlier test turns a break that covers the day the tests run into a school day.
  const off = (await one(`insert into events (title, starts_on, category) values ('Test break', '2031-03-11', 'No School') returning id`)).id;
  assert.deepEqual(await one(`select app.student_where('${ava}', '2031-03-11 09:30 America/Chicago') as w`), { w: { now: null, next: null } }, 'No School');
  await db.exec(`delete from events where id = '${off}'; delete from student_schedule_blocks; delete from section_meetings`);
});

test('hall pass: a teacher sends a student checked in to their class to someone else, who confirms they arrived; both are told', async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const ava = await uid('u-s01'), eng = await uid('u-eng'), sci = await uid('u-sci'), libr = await uid('u-libr');
  const send = (to: string, minutes = 5) => `select hall_pass_send('${ava}', '${to}', 'Room 110', 'Speech', ${minutes}) as id`;
  const mine = async () => (await one(`select hall_passes_mine() as m`)).m.passes as any[];
  const students = async () => (await one(`select hall_pass_students() as s`)).s as any[];
  const told = async (u: string) => {
    await asSuper();
    return rows(`select title, body from notifications where user_id = '${u}' and data ? 'hallPassId' order by created_at, title`);
  };

  // (The critical alerts test leaves Jessica's quiet hours on all day; a hall pass follows them like anything else.)
  await asSuper();
  await db.exec(`delete from user_settings where user_id = '${sci}'`);

  // Only once she's checked in to the class (on today's roll); never by a parent, a student or another class's teacher.
  await as('u-eng');
  await rejects(send(sci), /checked in to your class/);
  assert.ok(!(await students()).some((s) => s.id === ava));
  await one(`select class_attendance_mark('eng10-p3', app.school_today(), array['${ava}']::uuid[], 'present')`);
  const her = (await students()).find((s) => s.id === ava);
  assert.deepEqual([her.name, her.section, her.handed, her.onPass ?? null], ['Ava Reyes', 'English 10 – Period 3', false, null]);
  await as('u-sci');
  await rejects(send(eng), /checked in to your class/);
  for (const who of ['u-p01', 'u-s01', 'u-gran']) { await as(who); await rejects(send(eng), /for teachers and staff/); }
  await as('u-eng');
  await rejects(send(eng), /Choose who/);
  await rejects(send(await uid('u-p01')), /teacher or someone on the staff/);
  await rejects(send(sci, 45), /1–30 minutes/);
  const p = (await one(send(sci))).id as string;
  await rejects(send(libr), /already on a hall pass to Jessica Allen/);

  // The other teacher is told at once; both see the pass (the timer runs from sentAt); the office sees it, nobody else.
  let notes = await told(sci);
  assert.deepEqual(notes.map((n) => [n.title, n.body]), [['🚶 Hall pass: Ava Reyes', 'On the way from Jennifer Taylor to Room 110 · about 5 minutes · Speech']]);
  await as('u-eng');
  assert.deepEqual((await mine()).map((x) => [x.id, x.direction, x.open, x.to, x.minutes]), [[p, 'out', true, 'Jessica Allen', 5]]);
  assert.equal((await students()).find((s) => s.id === ava).onPass, 'Jessica Allen');
  await as('u-sci');
  assert.deepEqual((await mine()).map((x) => [x.id, x.direction, x.student, x.from]), [[p, 'in', 'Ava Reyes', 'Jennifer Taylor']]);
  assert.equal((await one(`select staff_today() as t`)).t.hallPasses, 1);
  for (const who of ['u-p01', 'u-s01', 'u-libr']) { await as(who); assert.equal((await rows(`select 1 from hall_passes`)).length, 0, who); }
  await as('u-admin', true);
  assert.equal((await rows(`select 1 from hall_passes`)).length, 1);

  // Only the person she went to confirms (twice is once); the sender is told.
  await as('u-eng');
  await rejects(`select hall_pass_arrived('${p}')`, /isn't to you/);
  await as('u-sci');
  await one(`select hall_pass_arrived('${p}')`);
  await one(`select hall_pass_arrived('${p}')`);
  notes = await told(eng);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].title, '✅ Ava Reyes arrived');
  assert.match(notes[0].body, /^Jessica Allen confirmed at \d{1,2}:\d\d [AP]M \(1 minute on the way\)\.$/);
  await as('u-sci');
  assert.equal((await one(`select staff_today() as t`)).t.hallPasses, 0);
  assert.deepEqual((await mine()).map((x) => [x.open, !!x.arrivedAt]), [[false, true]]);
  await as('u-eng');
  await rejects(`select hall_pass_cancel('${p}')`, /already arrived/);

  // She's with Jessica now, who sends her on and calls it off; Grace is told both times. Only the sender calls one off.
  await as('u-sci');
  assert.equal((await students()).find((s) => s.id === ava).handed, true);
  const p2 = (await one(send(libr, 3))).id as string;
  await as('u-libr');
  await rejects(`select hall_pass_cancel('${p2}')`, /Only the teacher who sent it/);
  await as('u-sci');
  await one(`select hall_pass_cancel('${p2}')`);
  assert.deepEqual((await told(libr)).map((n) => n.title), ['🚶 Hall pass: Ava Reyes', '↩️ Hall pass called off']);
  await as('u-libr');
  await rejects(`select hall_pass_arrived('${p2}')`, /called off/);

  // Once she's gone home (the office checked her out), nobody sends her.
  await as('u-admin', true);
  await one(`select school_check('${ava}', 'out', ${id('u-p01')}, 'appointment', 'Dentist') as id`);
  for (const who of ['u-eng', 'u-sci']) {
    await as(who);
    assert.ok(!(await students()).some((s) => s.id === ava), who);
    await rejects(send(libr), /checked in to your class/);
  }
  await asSuper();
  await db.exec(`delete from hall_passes; delete from class_attendance; delete from school_checks`);
});

test('hall pass to the school nurse: the office marks the nurse; the teacher says why, and the nurse is told first', async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const ava = await uid('u-s01'), sci = await uid('u-sci'), libr = await uid('u-libr');
  const send = (to: string, reasons: string, note = '') => `select hall_pass_send('${ava}', '${to}', '', '${note}', 3, ${reasons}) as id`;
  const told = async (u: string) => {
    await asSuper();
    return rows(`select title, body from notifications where user_id = '${u}' and data ? 'hallPassId' and title like '🩺%' order by created_at`);
  };
  await asSuper();
  await db.exec(`delete from user_settings where user_id = '${libr}'`);

  // Only the office (in a verified session) marks the nurse, and only someone on the staff.
  for (const who of ['u-eng', 'u-p01', 'u-s01']) { await as(who); await rejects(`select hall_pass_set_nurse('${libr}', true)`, /permission/); }
  await as('u-admin', true);
  await rejects(`select hall_pass_set_nurse(${id('u-p01')}, true)`, /on the staff/);
  await one(`select hall_pass_set_nurse('${libr}', true)`);
  assert.deepEqual((await one(`select hall_pass_nurses() as l`)).l[0], { id: libr, name: 'Grace Okafor', role: 'staff', on: true });
  await asSuper();
  assert.equal((await one(`select count(*)::int as n from audit_log where action = 'nurse.on' and target_id = '${libr}'`)).n, 1);

  // The teacher sees the nurse first; reasons go only to the nurse, from the list, and the nurse needs a reason or a note.
  await as('u-eng');
  await one(`select class_attendance_mark('eng10-p3', app.school_today(), array['${ava}']::uuid[], 'present')`);
  const people = (await one(`select hall_pass_people() as p`)).p as any[];
  assert.deepEqual([people[0].id, people[0].nurse], [libr, true]);
  assert.equal(people.find((p) => p.id === sci).nurse, false);
  await rejects(send(sci, `array['headache']`), /school nurse/);
  await rejects(send(libr, `array['broken_arm']`), /from the list/);
  await rejects(send(libr, `'{}'::text[]`), /Tell the nurse why/);
  const p = (await one(send(libr, `array['upset_stomach', 'headache', 'headache']`, 'Since lunch'))).id as string;

  // The nurse's notification leads with why; both see the reasons in the list's order. Parents and students never see it.
  assert.deepEqual(await told(libr), [{ title: '🩺 To the nurse: Ava Reyes', body: 'Headache, Upset stomach · from Jennifer Taylor · about 3 minutes · Since lunch' }]);
  for (const who of ['u-eng', 'u-libr']) {
    await as(who);
    const x = (await one(`select hall_passes_mine() as m`)).m.passes[0];
    assert.deepEqual([x.id, x.reasons, x.toNurse], [p, ['headache', 'upset_stomach'], true], who);
  }
  for (const who of ['u-p01', 'u-s01']) { await as(who); assert.equal((await rows(`select 1 from hall_passes`)).length, 0, who); }

  // A note alone is enough; an older app (no reasons) still sends to the nurse.
  await as('u-eng');
  await one(`select hall_pass_cancel('${p}')`);
  const q = (await one(send(libr, `'{}'::text[]`, 'Ask about her inhaler'))).id as string;
  await one(`select hall_pass_cancel('${q}')`);
  const old = (await one(`select hall_pass_send('${ava}', '${libr}', '', '', 3) as id`)).id as string;
  await as('u-libr');
  assert.deepEqual((await one(`select hall_passes_mine() as m`)).m.passes.find((x: any) => x.id === old).reasons, []);

  // Once she's not the nurse, passes to her are ordinary again.
  await as('u-admin', true);
  await one(`select hall_pass_set_nurse('${libr}', false)`);
  await as('u-eng');
  assert.equal((await one(`select hall_pass_people() as p`)).p.find((x: any) => x.id === libr).nurse, false);
  await asSuper();
  await db.exec(`delete from hall_passes; delete from class_attendance`);
});

test("daily verse: the announcement senders write a day's verse ahead; students and everyone else read today's", async () => {
  const save = (day: string, ref = 'Philippians 4:13', verse = 'I can do all things through Christ which strengtheneth me.', thought = 'Keep going.') =>
    `select * from daily_verse_save(${day}, '${ref}', '${verse}', '${thought}')`;
  const today = async () => (await rows(`select * from daily_verse_today()`))[0];

  // Only push.send holders, in a verified session; not teachers, parents or students.
  for (const who of ['u-eng', 'u-p01', 'u-s01']) {
    await as(who);
    await rejects(save('app.school_today()'), /permission/);
  }
  await as('u-admin');
  await rejects(save('app.school_today()'), /authenticator|permission|verif/i);
  await as('u-admin', true);
  await rejects(save('app.school_today() - 1'), /today or a day coming up/);
  await rejects(save('app.school_today()', ' '), /reference/);
  await rejects(save('app.school_today()', 'John 3:16', ' '), /Add the verse/);
  await one(save('app.school_today() + 1', 'Psalm 118:24', 'This is the day which the LORD hath made; we will rejoice and be glad in it.', ''));

  // Nothing yet for today: a student sees no verse (tomorrow's isn't shown early).
  await as('u-s01');
  assert.equal(await today(), undefined);
  assert.equal((await rows(`select 1 from daily_verses`)).length, 1, 'everyone signed in reads them');

  // Today's shows; saving the day again replaces it; on a day without one, the last week's latest shows.
  await as('u-admin', true);
  await one(save('app.school_today()'));
  await one(save('app.school_today()', 'Philippians 4:13', 'I can do all things through Christ which strengtheneth me.', 'You are not alone.'));
  await as('u-s01');
  const t = await today();
  assert.deepEqual([t.reference, t.thought], ['Philippians 4:13', 'You are not alone.']);
  await asSuper();
  await db.exec(`update daily_verses set day = app.school_today() - 3 where day = app.school_today()`);
  await as('u-p01');
  assert.equal((await today()).reference, 'Philippians 4:13', 'the latest from the last week');
  await asSuper();
  await db.exec(`update daily_verses set day = app.school_today() - 8 where day = app.school_today() - 3`);
  await as('u-p01');
  assert.equal(await today(), undefined, 'not older than a week');

  await as('u-admin', true);
  await one(`select daily_verse_delete(app.school_today() + 1)`);
  await asSuper();
  assert.equal((await rows(`select 1 from daily_verses`)).length, 1);
  await db.exec(`delete from daily_verses`);
});

test('daily verse from a file: many days at once, every row checked first, so a file loads whole or not at all', async () => {
  const day = async (n: number) => (await one(`select (app.school_today() + ${n})::text as d`)).d as string;
  const row = (line: number, d: string, reference = 'Psalm 118:24', verse = 'This is the day which the LORD hath made.', thought = '') =>
    ({ line, day: d, reference, verse, thought });
  const load = (list: unknown[]) => `select daily_verse_import('${JSON.stringify(list).replace(/'/g, "''")}'::jsonb) as r`;
  const [d1, d2, d3] = [await day(1), await day(2), await day(3)];

  for (const who of ['u-eng', 'u-p01', 'u-s01']) {
    await as(who);
    await rejects(load([row(2, d1)]), /permission/);
  }
  await as('u-admin');
  await rejects(load([row(2, d1)]), /authenticator|permission|verif/i);

  await as('u-admin', true);
  await one(`select * from daily_verse_save(app.school_today() + 2, 'John 3:16', 'For God so loved the world.', '')`);
  await rejects(load([]), /no verses/);
  // A bad row names its row in the spreadsheet, and nothing in the file is saved.
  await rejects(load([row(2, d1), row(3, await day(-1))]), /Row 3: Pick today or a day coming up/);
  await rejects(load([row(2, d1), row(3, await day(400))]), /Row 3: Pick a day within the next year/);
  await rejects(load([row(2, d1), row(3, 'Jan 5')]), /Row 3: Pick today/);
  await rejects(load([row(2, d1), row(3, d3, ' ')]), /Row 3: Add the reference/);
  await rejects(load([row(2, d1), row(3, d3, 'Psalm 1:1', '')]), /Row 3: Add the verse/);
  await rejects(load([row(2, d1), row(3, d3, 'Psalm 1:1', 'x'.repeat(801))]), /Row 3: Keep the verse to 800/);
  await rejects(load([row(2, d1), row(3, d1)]), /Row 3: That day is in the file twice/);
  await asSuper();
  assert.equal((await rows(`select 1 from daily_verses`)).length, 1, 'only the verse written before');

  // A good file saves every day; a day that had one gets the file's.
  await as('u-admin', true);
  const r = (await one(load([row(2, d1, 'Psalm 118:24', 'This is the day.', 'A new start.'), row(3, d2, 'Philippians 4:13', 'I can do all things.'), row(4, d3)]))).r;
  assert.deepEqual(r, { saved: 3, replaced: 1 });
  await as('u-s01');
  const saved = await rows(`select day::text, reference, thought from daily_verses order by day`);
  assert.deepEqual(saved.map((v: any) => [v.day, v.reference, v.thought]),
    [[d1, 'Psalm 118:24', 'A new start.'], [d2, 'Philippians 4:13', ''], [d3, 'Psalm 118:24', '']]);
  await asSuper();
  await db.exec(`delete from daily_verses`);
});

test('announcements: senders reach an audience now or later; a splash page shows once to each person it went to', async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const admin = await uid('u-admin');
  const tenthParents = `'{"kind":"grades","grades":[10],"parents":true}'::jsonb`;
  const send = (title: string, body: string, audience: string, more = '') => `select announcement_send('${title}', '${body}', ${audience}, 'x'${more}) as id`;
  const mine = async (a: string) => (await rows(`select title, data from my_notifications() where data->>'announcementId' = '${a}'`));

  // Only push.send holders, in a session verified with the authenticator app.
  for (const who of ['u-eng', 'u-p01']) {
    await as(who);
    await rejects(send('Hi', 'Hello', `'{"kind":"everyone"}'`), /permission/);
  }
  await as('u-admin');
  await rejects(send('Hi', 'Hello', `'{"kind":"everyone"}'`), /MFA_REQUIRED/);

  // Who it reaches is counted before sending: 10th graders' parents (with a login), the sender left out.
  await as('u-admin', true);
  await asSuper();
  const expected = (await one(`select count(distinct g.guardian_id)::int as n from guardians g join profiles c on c.id = g.student_id
    join profiles p on p.id = g.guardian_id where c.grade = 10 and c.school_role = 'student' and p.school_role is not null and not p.managed
      and app.is_guardian_of(c.id, g.guardian_id) and g.guardian_id <> '${admin}'`)).n;
  await as('u-admin', true);
  assert.equal((await one(`select announcement_reach(${tenthParents}) as n`)).n, expected);
  assert.ok(expected > 0);
  await rejects(`select announcement_reach('{"kind":"grades","grades":[]}')`, /at least one grade/);
  await rejects(`select announcement_reach('{"kind":"grades","grades":[10]}')`, /parents, the students, or both/);
  await rejects(`select announcement_reach('{"kind":"nobody"}')`, /Choose who/);

  // Sent now, with a link: on Rosa's bell (Ava is in 10th), opening the calendar; not Priya's (9th grade).
  const picture = (await one(send('Picture day', 'Uniforms, please.', tenthParents, `, false, '/calendar'`))).id;
  await rejects(send('Bad', 'Click here', tenthParents, `, false, 'https://example.com'`), /check constraint/);
  await as('u-p01');
  const got = await mine(picture);
  assert.deepEqual(got.map((n) => n.title), ['Picture day']);
  assert.equal(notificationHref(got[0].data), '/calendar');
  await as('u-p07');
  assert.equal((await mine(picture)).length, 0);
  assert.equal((await one(`select announcement_view('${picture}') as a`)).a, null, 'only the people it went to open it');

  // To everyone, no link: one notification; tapping it opens the announcement.
  await as('u-admin', true);
  const snow = (await one(send('Snow day', 'No school tomorrow.', `'{"kind":"everyone"}'`, ', true'))).id;
  await asSuper();
  assert.deepEqual((await rows(`select audience, urgent from notifications where data->>'announcementId' = '${snow}'`)), [{ audience: 'everyone', urgent: true }]);
  await as('u-p07');
  assert.equal(notificationHref((await mine(snow))[0].data), `/announcement/${snow}`);
  assert.equal((await one(`select announcement_view('${snow}') as a`)).a.title, 'Snow day');

  // Scheduled: nothing goes out until its time, once; a stopped one never does.
  await as('u-admin', true);
  const later = `, false, null, true, app.school_today() + 1, '08:00'`;
  const field = (await one(send('Field day', 'Wear sneakers.', `'{"kind":"roles","roles":["parent","teacher"]}'`, later))).id;
  const dropped = (await one(send('Never', 'Not this.', `'{"kind":"everyone"}'`, later))).id;
  await rejects(send('Late', 'Too late.', `'{"kind":"everyone"}'`, `, false, null, true, app.school_today() - 1, '08:00'`), /from now on/);
  await one(`select announcement_cancel('${dropped}')`);
  await rejects(`select announcement_cancel('${dropped}')`, /already stopped/);
  await asSuper();
  assert.equal((await rows(`select 1 from notifications where data->>'announcementId' in ('${field}', '${dropped}')`)).length, 0);
  await db.exec(`update announcements set send_at = now() - interval '1 minute' where id in ('${field}', '${dropped}')`);
  assert.equal((await one(`select app.send_due_announcements() as n`)).n, 1);
  assert.equal((await one(`select app.send_due_announcements() as n`)).n, 0, 'once');
  assert.deepEqual((await rows(`select audience, roles from notifications where data->>'announcementId' = '${field}'`)), [{ audience: 'roles', roles: ['parent', 'teacher'] }]);
  assert.equal((await rows(`select 1 from notifications where data->>'announcementId' = '${dropped}'`)).length, 0);

  // A splash page (a template, no notification): parents see it until each closes it or taps its button.
  await as('u-admin', true);
  const splash = (s: string) => `(jsonb_build_object('startsOn', app.school_today(), 'endsOn', app.school_today() + 4) || '${s}'::jsonb)`;
  const spirit = (await one(send('Spirit Week', '', `'{"kind":"roles","roles":["parent"]}'`,
    `, false, '/calendar', false, null, null, ${splash('{"template":"gold","headline":"Spirit Week!","text":"Dress up all week.","button":"See the days"}')}`))).id;
  await rejects(send('No graphic', '', `'{"kind":"everyone"}'`, `, false, null, false, null, null, ${splash('{"image":"nobody/x.jpg"}')}`), /Upload the picture first/);
  await rejects(send('Nothing', '', `'{"kind":"everyone"}'`, `, false, null, false`), /notification, show a splash page, or both/);
  await asSuper();
  assert.equal((await rows(`select 1 from notifications where data->>'announcementId' = '${spirit}'`)).length, 0);
  await as('u-p01');
  assert.equal((await one(`select my_splash() as s`)).s.splashHeadline, 'Spirit Week!');
  await one(`select splash_mark('${spirit}', 'seen')`);
  assert.equal((await one(`select my_splash() as s`)).s.id, spirit, 'seeing it is not closing it');
  await one(`select splash_mark('${spirit}', 'tapped')`);
  assert.equal((await one(`select my_splash() as s`)).s, null, 'tapping the button closes it too');
  await as('u-p07');
  await one(`select splash_mark('${spirit}', 'closed')`);
  assert.equal((await one(`select my_splash() as s`)).s, null);
  await as('u-s01');
  assert.equal((await one(`select my_splash() as s`)).s, null, 'parents only');
  assert.equal((await rows(`select 1 from announcements`)).length, 0, 'only senders read the table');
  await rejects(`insert into announcements (title, audience) values ('x', '{"kind":"everyone"}')`, /permission denied/);

  // An uploaded graphic shows only from its first day; a stopped one stops showing.
  await asSuper();
  await db.exec(`insert into storage.objects (bucket_id, name) values ('announcements', '${admin}/fair.jpg')`);
  await as('u-admin', true);
  await one(send('Book fair', '', `'{"kind":"people","people":["${await uid('u-p01')}"]}'`,
    `, false, null, false, null, null, (jsonb_build_object('startsOn', app.school_today() + 1, 'endsOn', app.school_today() + 2) || '{"image":"${admin}/fair.jpg"}'::jsonb)`));
  const lunch = (await one(send('Lunch menu', '', `'{"kind":"people","people":["${await uid('u-p01')}"]}'`,
    `, false, null, false, null, null, ${splash(`{"image":"${admin}/fair.jpg"}`)}`))).id;
  await as('u-p01');
  assert.equal((await one(`select my_splash() as s`)).s.id, lunch);
  await as('u-admin', true);
  await one(`select announcement_cancel('${lunch}')`);
  await as('u-p01');
  assert.equal((await one(`select my_splash() as s`)).s, null);

  // The bucket takes a GIF or an .mp4 video too (up to 25 MB), and a video splash page goes out like a picture.
  await asSuper();
  assert.deepEqual(await one(`select allowed_mime_types as types, file_size_limit as max from storage.buckets where id = 'announcements'`),
    { types: ['image/jpeg', 'image/gif', 'video/mp4'], max: 25 * 1024 * 1024 });
  await db.exec(`insert into storage.objects (bucket_id, name) values ('announcements', '${admin}/clip.mp4')`);
  await as('u-admin', true);
  const clip = (await one(send('Spirit Week video', '', `'{"kind":"people","people":["${await uid('u-p01')}"]}'`,
    `, false, null, false, null, null, ${splash(`{"image":"${admin}/clip.mp4"}`)}`))).id;
  await as('u-p01');
  const shown = (await one(`select my_splash() as s`)).s;
  assert.deepEqual([shown.id, shown.splashImage], [clip, `${admin}/clip.mp4`]);

  // The history: counts only.
  await as('u-admin', true);
  const list = (await one(`select announcements_list() as l`)).l as any[];
  const of = (x: string) => list.find((a) => a.id === x);
  assert.deepEqual([of(spirit).seen, of(spirit).closed, of(spirit).tapped], [2, 2, 1]);
  assert.equal(of(picture).reach, expected);
  assert.ok(of(dropped).cancelledAt && !of(dropped).sentAt);
  assert.ok(!JSON.stringify(list).includes('Rosa'), 'no names');

  await asSuper();
  await db.exec(`delete from announcements; delete from storage.objects where bucket_id = 'announcements'`);
});

/** Functions that send notifications, by their latest definition (the helpers that pass one on are left out). */
function notificationSenders(): string[] {
  const latest = new Map<string, string>();
  const create = /create\s+(?:or\s+replace\s+)?function\s+([\w.]+)\s*\((.*?)\)\s*returns.*?(\$\w*\$)(.*?)\3/gis;
  const drop = /drop\s+function\s+(?:if\s+exists\s+)?([\w.]+)/gi;
  for (const f of readdirSync(join(ROOT, 'supabase/migrations')).filter((x) => x.endsWith('.sql')).sort()) {
    const text = sql(join('supabase/migrations', f));
    const made = new Set<string>();
    const found = [...text.matchAll(create)].map((m) => ({ at: m.index!, name: m[1], body: m[4] as string | null }))
      .concat([...text.matchAll(drop)].map((m) => ({ at: m.index!, name: m[1], body: null })))
      .sort((a, b) => a.at - b.at);
    for (const x of found) {
      if (x.body !== null) { latest.set(x.name, x.body); made.add(x.name); }
      else if (!made.has(x.name)) latest.delete(x.name);  // a drop after the new version is the old overload
    }
  }
  const sends = /notify_user|insert\s+into\s+(?:public\.)?notifications\b|app\.notify_parents|app\.question_note/i;
  const helpers = ['app.notify_user', 'app.notify_parents', 'app.question_note', 'app.alerts_reach_subs'];
  return [...latest].filter(([name, body]) => sends.test(body) && !helpers.includes(name)).map(([name]) => name).sort();
}

test("grade chats: each grade's parents (never teachers) in their children's grade's chat; every June the new year's open and last year's go", async () => {
  await asSuper();
  const y = (await one('select app.grade_chat_year() as y')).y as number;
  const label = (yr: number) => `${yr - 1}–${String(yr).slice(2)}`;
  const chat = async (g: number, yr = y) => {
    await asSuper();
    return (await one(`select id from groups where grade = ${g} and school_year = ${yr}`))?.id as string | undefined;
  };
  const people = async (g: string) => {
    await asSuper();
    return (await rows(`select p.first_name || ' ' || p.last_name as n from memberships m join profiles p on p.id = m.user_id
      where m.group_id = '${g}' order by 1`)).map((r) => r.n as string);
  };
  const mine = async (u: string, mfa = false) => {
    await as(u, mfa);
    return (await rows(`select name, school_year from my_groups() where grade is not null`)).map((r) => `${r.name} ${label(r.school_year)}`);
  };
  const sees = async (u: string, g: string, mfa = false) => {
    await as(u, mfa);
    return (await rows(`select 1 from groups where id = '${g}'`)).length === 1;
  };

  // This school year's chats, K2–12th: a Group Chat nobody else sees, joins or leaves.
  const made = await rows(`select grade, name, description, category, settings from groups where school_year = ${y} order by grade`);
  assert.deepEqual(made.map((c) => c.grade), [-3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.deepEqual([made[2].name, made[3].name, made[12].name], ['K4 Parents', 'Kindergarten Parents', '9th Grade Parents']);
  assert.match(made[12].description, new RegExp(`^For parents of 9th graders, ${label(y)}\\. Teachers aren't in this chat`));
  for (const c of made) {
    assert.equal(c.category, 'grade');
    const s = groupSettingsSchema.parse(c.settings);
    assert.deepEqual([s.mode, s.visibility, s.joinPolicy, s.membersCanLeave], ['chat', 'hidden', 'assigned', false]);
  }
  const [ninth, tenth, twelfth] = [await chat(9), await chat(10), await chat(12)] as string[];
  // Parents only: Priya (Emma, 9th) in 9th; Sun Kim (Noah, 10th) in 10th; never the students or June (Family, picks up Ava).
  assert.deepEqual(await people(ninth), ['Priya Shah']);
  assert.ok((await people(tenth)).includes('Sun Kim'));
  assert.deepEqual(await rows(`select distinct p.school_role from memberships m join profiles p on p.id = m.user_id
    join groups g on g.id = m.group_id where g.grade is not null and p.school_role not in ('parent', 'staff', 'admin')`), []);
  assert.deepEqual(await mine('u-p07'), [`9th Grade Parents ${label(y)}`]);
  assert.deepEqual(await mine('u-admin'), [], "an admin who isn't a parent there doesn't get every grade chat in their list");
  assert.equal(await sees('u-p04', ninth), false, "another grade's parents don't see it");
  assert.equal(await sees('u-eng', ninth), false, 'nor teachers');
  assert.equal(await sees('u-admin', ninth), false, 'admins need groups.manage with the authenticator');
  assert.equal(await sees('u-admin', ninth, true), true);
  await as('u-p07');
  assert.equal((await rows('select 1 from grade_chats()')).length, 0);
  await as('u-admin');
  assert.equal((await rows('select 1 from grade_chats()')).length, 0);
  await as('u-admin', true);
  assert.equal((await rows('select 1 from grade_chats()')).length, 16, 'groups.manage holders find them to moderate');

  // A teacher with a child in the grade isn't put in it; a staff member who's a parent is; a parent linked during the
  // year is in at once and out again when the link goes.
  for (const [u, inIt] of [['u-eng', ['Priya Shah']], ['u-libr', ['Grace Okafor', 'Priya Shah']], ['u-p02', ['Priya Shah', 'Wei Chen']]] as const) {
    await asSuper();
    await db.exec(`insert into guardians (guardian_id, student_id) values (${id(u)}, ${id('u-s09')})`);
    assert.deepEqual(await people(ninth), inIt, u);
    await asSuper();
    await db.exec(`delete from guardians where student_id = ${id('u-s09')} and guardian_id = ${id(u)}`);
    assert.deepEqual(await people(ninth), ['Priya Shah']);
  }
  // A child moved to another grade takes their parents along.
  await asSuper();
  await db.exec(`update profiles set class_of = class_of + 1 where id = ${id('u-s09')}`);
  assert.deepEqual([await people(ninth), (await people((await chat(8))!)).includes('Priya Shah')], [[], true]);
  await asSuper();
  await db.exec(`update profiles set class_of = class_of - 1 where id = ${id('u-s09')}`);
  assert.deepEqual(await people(ninth), ['Priya Shah']);

  // Parents chat (the other parents are told); teachers can't read it; groups.manage holders can.
  await asSuper();
  await db.exec(`insert into guardians (guardian_id, student_id) values (${id('u-p02')}, ${id('u-s09')})`);
  await as('u-p07');
  await one(`select id from create_post('${ninth}', 'message', 'Does anyone have the reading list for the summer?')`);
  await asSuper();
  assert.deepEqual(await one(`select bool_or(app.notification_for(n, ${id('u-p02')})) as parent, bool_or(app.notification_for(n, ${id('u-eng')})) as teacher
    from notifications n where n.group_id = '${ninth}'`), { parent: true, teacher: false });
  await db.exec(`delete from guardians where student_id = ${id('u-s09')} and guardian_id = ${id('u-p02')}`);
  await as('u-eng');
  assert.equal((await rows(`select 1 from posts where group_id = '${ninth}'`)).length, 0);
  await as('u-admin', true);
  assert.equal((await rows(`select 1 from posts where group_id = '${ninth}'`)).length, 1);
  // Nobody leaves or is taken out (they hide it or are stopped posting), and nobody is added by hand.
  await as('u-p07');
  await rejects(`select leave_group('${ninth}')`, /can't leave/);
  await one(`select group_hide('${ninth}', true)`);
  assert.deepEqual(await mine('u-p07'), []);
  await as('u-p07');
  await one(`select group_hide('${ninth}', false)`);
  await as('u-admin', true);
  await rejects(`select set_membership('${ninth}', ${id('u-eng')})`, /only for the grade's parents/);
  await rejects(`select set_membership('${ninth}', ${id('u-p07')}, p_remove => true)`, /nobody is taken out by hand/);
  await one(`select set_membership('${ninth}', ${id('u-p07')}, p_muted_until => now() + interval '1 day')`);
  await one(`select set_membership('${ninth}', ${id('u-p07')}, p_role => 'moderator')`);
  await asSuper();
  assert.deepEqual(await one(`select role, source, muted_until > now() as muted from memberships where group_id = '${ninth}' and user_id = ${id('u-p07')}`),
    { role: 'moderator', source: 'grade', muted: true });
  await rejects(`insert into memberships (group_id, user_id, role, source) values ('${ninth}', ${id('u-eng')}, 'member', 'manual')`, /only for the grade's parents/);
  // A rule would stop every roster, guardian and profile change in the school (its sync runs on all of them).
  await rejects(`insert into assignment_rules (group_id, school_roles, assign_as) values ('${ninth}', '{teacher}', 'member')`, /no assignment rules/);

  // May 31: nothing changes. June 1: next year's chats open with everyone a grade up, and this year's are archived.
  await asSuper();
  assert.equal((await one(`select app.roll_grade_chats(make_date(${y}, 5, 31)) as n`)).n, 0);
  assert.equal((await one(`select app.roll_grade_chats(make_date(${y}, 6, 1)) as n`)).n, 16);
  assert.equal((await one(`select app.roll_grade_chats(make_date(${y}, 6, 2)) as n`)).n, 0, 'once');
  assert.deepEqual(await mine('u-p07'), [`10th Grade Parents ${label(y + 1)}`]);
  assert.equal(await sees('u-p07', ninth), false, "last year's is gone for parents");
  assert.ok((await people((await chat(11, y + 1))!)).includes('Sun Kim'));
  assert.ok(!(await people((await chat(12, y + 1))!)).includes('Mark Diaz'), "a senior's parents have no chat once they graduate");
  await as('u-admin', true);
  assert.ok((await rows(`select 1 from archived_groups() where id = '${ninth}'`)).length === 1, 'kept a year for groups.manage');
  assert.equal((await rows(`select 1 from posts where group_id = '${ninth}'`)).length, 1);
  await rejects(`select create_post('${ninth}', 'message', 'Still here?')`, /archived/);

  // A year later the archived ones are deleted with their posts; the activity log keeps that they were.
  await asSuper();
  assert.equal((await one(`select app.roll_grade_chats(make_date(${y + 1}, 6, 1)) as n`)).n, 16);
  assert.equal(Number((await one(`select count(*) as n from groups where school_year = ${y}`)).n), 0);
  assert.equal(Number((await one(`select count(*) as n from groups where school_year = ${y + 1} and archived_at is not null`)).n), 16);
  assert.equal((await rows(`select 1 from posts where group_id = '${ninth}'`)).length, 0);
  assert.equal((await rows(`select 1 from audit_log where action = 'group.deleted' and target_id = '${twelfth}' and detail->>'schoolYear' = '${y}'`)).length, 1);
  assert.deepEqual(await mine('u-p07'), [`11th Grade Parents ${label(y + 2)}`]);

  // Back to this year for the tests that follow.
  await asSuper();
  await db.exec(`delete from groups where grade is not null; delete from app.grade_chat_years; select app.roll_grade_chats();`);
  assert.deepEqual(await mine('u-p07'), [`9th Grade Parents ${label(y)}`]);
});

// Notifications that only tell (the bell shows the whole message) and have no screen to open: the admin portal's
// announcements to everyone or to roles.
const TELL_ONLY = new Set(['send_notification', 'tell_system_trouble']);

test("chat extras: photos, videos and PDFs in every chat (only its people read them); Group Chat's events and sign-up lists", async () => {
  const uid = async (l: string) => (await one(`select ${id(l)} as u`)).u as string;
  const [rosa, jenId, ava, s05, s07, s03, coach] =
    await Promise.all(['u-p01', 'u-eng', 'u-s01', 'u-s05', 'u-s07', 'u-s03', 'u-vbcoach'].map(uid));
  const put = (who: string, path: string) => `insert into storage.objects (bucket_id, name, owner) values ('chat-files', '${path}', '${who}')`;
  const sees = async (who: string, path: string) => {
    await as(who);
    return (await rows(`select 1 from storage.objects where bucket_id = 'chat-files' and name = '${path}'`)).length === 1;
  };
  const file = (kind: string, path: string, more = '') => `'[{"kind": "${kind}", "path": "${path}"${more}}]'::jsonb`;

  // A class's parent chat: Rosa uploads to her own folder in it, never someone else's; a student can't upload there.
  await asSuper();
  const board = (await one(`select id from boards where teacher_id = '${jenId}'`)).id as string;
  const vbId = (await one(`select ${id('g-vb')} as g`)).g as string;
  const photo = `board/${board}/${rosa}/snacks.jpg`;
  await as('u-p01');
  await db.exec(put(rosa, photo));
  await rejects(put(rosa, `board/${board}/${jenId}/sneaky.jpg`), /row-level security/);
  await as('u-s01');
  await rejects(put(ava, `board/${board}/${ava}/mine.jpg`), /row-level security/);

  // She sends it with no words: it's kept with the message, and Jennifer is told it's a photo.
  await as('u-p01');
  await rejects(`select board_chat_send('${board}', '  ', '[]'::jsonb)`, /Write a message first/);
  await rejects(`select board_chat_send('${board}', '', ${file('image', `board/${board}/${rosa}/not-there.jpg`)})`, /Upload the file first/);
  await rejects(`select board_chat_send('${board}', '', ${file('exe', photo)})`, /photo, a video or a PDF/);
  const sent = await one(`select (m).files as f from (select board_chat_send('${board}', '', ${file('image', photo, ', "width": 800, "height": 600')}) as m) x`);
  assert.deepEqual(sent.f, [{ kind: 'image', path: photo, name: 'Photo', width: 800, height: 600 }]);
  await asSuper();
  assert.match((await one(`select body from notifications where user_id = '${jenId}' and data->>'chatId' = '${board}'
    order by created_at desc limit 1`)).body, /📷 Photo$/);
  await as('u-eng');
  assert.deepEqual(await one(`select last_author, last_body from my_conversations() where kind = 'board' and id = '${board}'`),
    { last_author: (await one(`select app.short_name('${rosa}') as n`)).n, last_body: '📷 Photo' }, 'Messages says what it is');
  await as('u-p01');
  await one(`select board_chat_send('${board}', 'Thanks!')`); // the two-argument send (older apps) still works

  // Only the chat's people read its files: Jennifer and Rosa, not a student, another parent or the admin.
  assert.equal(await sees('u-eng', photo), true);
  assert.equal(await sees('u-p01', photo), true);
  for (const who of ['u-s01', 'u-p07', 'u-admin']) assert.equal(await sees(who, photo), false, who);
  // A file uploaded to another chat isn't sent here.
  await as('u-p01');
  await rejects(`select board_chat_send('${board}', 'Look', ${file('image', `group/${vbId}/${rosa}/x.jpg`)})`, /Upload the file first/);

  // Ask the Teacher: a PDF in a started conversation, read by its student, teacher and the student's parents.
  await asSuper();
  const th = await one(`select id, student_id, teacher_id from teacher_threads order by created_at limit 1`);
  const pdf = `teacher/${th.id}/${th.teacher_id}/rubric.pdf`;
  await asSuper();
  await db.exec(`select set_config('request.jwt.claim.sub', '${th.teacher_id}', false),
    set_config('request.jwt.claims', json_build_object('sub', '${th.teacher_id}', 'aal', 'aal1')::text, false); set role authenticated;`);
  await db.exec(put(th.teacher_id, pdf));
  await one(`select teacher_send('${th.student_id}', '${th.teacher_id}', 'Here is the rubric', ${file('pdf', pdf, ', "name": "Rubric.pdf"')})`);
  const conv = (await one(`select teacher_thread('${th.id}') as t`)).t;
  assert.deepEqual(conv.messages.at(-1).files, [{ kind: 'pdf', path: pdf, name: 'Rubric.pdf' }]);
  await as('u-p07');
  assert.equal((await rows(`select 1 from storage.objects where bucket_id = 'chat-files' and name = '${pdf}'`)).length, 0);

  // Group Chat: lift the volleyball group's quiet hours so this passes at any hour.
  const vb = id('g-vb');
  await asSuper();
  const settings = (await one(`select settings from groups where id = ${vb}`)).settings;
  await db.query(`update groups set settings = settings - 'quietHours' where id = ${vb}`);

  // A photo on its own is a post (the group lets members attach files); its notification says it's a photo.
  const team = `group/${vbId}/${s05}/team.jpg`;
  await as('u-s05');
  await db.exec(put(s05, team));
  const pic = await one(`select id, kind, body, attachments, files from create_post(${vb}, 'message', '', p_files => ${file('image', team)})`);
  assert.deepEqual([pic.kind, pic.body, pic.attachments, pic.files[0].path], ['message', '', [], team], 'older apps read attachments');
  await asSuper();
  assert.match((await one(`select body from notifications where post_id = '${pic.id}' and audience = 'group'`)).body, /: 📷 Photo$/);
  assert.equal(await sees('u-s07', team), true);
  assert.equal(await sees('u-p01', team), false, 'not in the group');
  // An anonymous question carries no files: a file's path names who uploaded it.
  await asSuper();
  await db.query(`update groups set settings = settings || '{"allowAnonymousQuestions": true}' where id = ${vb}`);
  await as('u-s05');
  await rejects(`select create_post(${vb}, 'question', 'Whose jacket?', 'Jacket', true, p_files => ${file('image', team)})`, /anonymous question/);
  await asSuper();
  await db.query(`update groups set settings = settings - 'quietHours' || '{"allowAnonymousQuestions": false}' where id = ${vb}`);

  // An event: named, on a day that hasn't passed, ending after it starts.
  await as('u-s05');
  const ev = (day: string, more = '') => `jsonb_build_object('startsOn', ${day}${more})`;
  await rejects(`select create_post(${vb}, 'message', '', p_event => ${ev('app.school_today() + 3')})`, /Give the event a name/);
  await rejects(`select create_post(${vb}, 'message', '', 'Team dinner', p_event => ${ev('app.school_today() - 1')})`, /hasn't passed/);
  await rejects(`select create_post(${vb}, 'message', '', 'Team dinner', p_event => ${ev('app.school_today() + 3', `, 'startTime', '20:00', 'endTime', '18:00'`)})`,
    /ends after it starts/);
  const dinner = (await one(`select id, kind, title from create_post(${vb}, 'message', 'Bring a side', 'Team dinner',
    p_event => ${ev('app.school_today() + 3', `, 'startTime', '18:00', 'endTime', '20:00', 'location', 'The Lanes'' house'`)})`));
  assert.deepEqual([dinner.kind, dinner.title], ['message', 'Team dinner'], 'a message with a heading in apps from before');
  await asSuper();
  assert.match((await one(`select body from notifications where post_id = '${dinner.id}' and audience = 'group'`)).body, /: Team dinner$/);

  // Going / Maybe / Can't go: one answer each, changed or taken back.
  await as('u-s05');
  await rejects(`select event_rsvp('${dinner.id}', 'sure')`, /Going, Maybe or Can't go/);
  await one(`select event_rsvp('${dinner.id}', 'maybe')`);
  await one(`select event_rsvp('${dinner.id}', 'going')`);
  await as('u-s07');
  await one(`select event_rsvp('${dinner.id}', 'no')`);
  await as('u-vbcoach');
  await one(`select event_rsvp('${dinner.id}', 'maybe')`);
  await one(`select event_rsvp('${dinner.id}', null)`);
  await as('u-s05');
  const extras = (await one(`select post_extras(array['${dinner.id}', '${pic.id}']::uuid[]) as x`)).x;
  assert.deepEqual(Object.keys(extras), [dinner.id], 'only events and lists have extras');
  assert.deepEqual(extras[dinner.id].event, { startsOn: extras[dinner.id].event.startsOn, startTime: '18:00', endTime: '20:00',
    location: "The Lanes' house", going: 1, maybe: 0, no: 1, goingNames: [(await one(`select app.short_name('${s05}') as n`)).n], mine: 'going' });
  // Someone outside the group sees nothing of it and can't answer.
  await as('u-p01');
  assert.deepEqual((await one(`select post_extras(array['${dinner.id}']::uuid[]) as x`)).x, {});
  await rejects(`select event_rsvp('${dinner.id}', 'going')`, /Event not found/);
  // Where only moderators make polls, members don't make events or lists either.
  await asSuper();
  const eng = (await one(`select settings from groups where id = ${id('g-eng-p3')}`)).settings;
  await db.query(`update groups set settings = settings - 'quietHours' || '{"slowModeSeconds": 0}' where id = ${id('g-eng-p3')}`);
  await as('u-s01');
  await rejects(`select create_post(${id('g-eng-p3')}, 'message', '', 'Study night', p_event => ${ev('app.school_today() + 3')})`, /Only moderators/);
  await asSuper();
  await db.query(`update groups set settings = $1 where id = ${id('g-eng-p3')}`, [eng]);

  // A sign-up list: lines people take while there's a spot.
  await as('u-s05');
  await rejects(`select create_post(${vb}, 'message', '', 'Snacks', p_slots => '[]'::jsonb)`, /at least one thing/);
  await rejects(`select create_post(${vb}, 'message', '', 'Snacks', p_slots => '[{"label": "Water"}, {"label": " "}]'::jsonb)`, /Fill in each line/);
  const list = await one(`select id, kind from create_post(${vb}, 'message', 'For Saturday', 'Tournament snacks',
    p_slots => '[{"label": "Water", "spots": 2}, {"label": "Oranges"}]'::jsonb)`);
  assert.equal(list.kind, 'message');
  const slots = async () => (await one(`select post_extras(array['${list.id}']::uuid[]) as x`)).x[list.id].slots as any[];
  const [water, oranges] = (await slots()).map((x) => x.id as string);
  await one(`select signup_claim('${oranges}')`);
  await one(`select signup_claim('${oranges}')`); // taking it twice is still one spot
  await one(`select signup_claim('${water}')`);
  await as('u-s07');
  await rejects(`select signup_claim('${oranges}')`, /took the last spot/);
  await one(`select signup_claim('${water}')`);
  await as('u-vbcoach');
  await rejects(`select signup_claim('${water}')`, /took the last spot/);
  assert.deepEqual((await slots()).map((x) => [x.label, x.spots, x.people.map((p: any) => p.id)]),
    [['Water', 2, [s05, s07]], ['Oranges', 1, [s05]]]);
  // Someone else can't take a person off; the list's author and moderators can, and anyone gives their own back.
  await as('u-s03');
  await rejects(`select signup_unclaim('${oranges}', '${s05}')`, /Only the person who made the list/);
  await as('u-s07');
  await one(`select signup_unclaim('${water}')`);
  await as('u-vbcoach');
  await one(`select signup_unclaim('${oranges}', '${s05}')`);
  assert.deepEqual((await slots()).map((x) => x.people.length), [1, 0]);

  // A list for a day that hasn't passed; once its day is over nobody takes a line.
  await as('u-s05');
  await rejects(`select create_post(${vb}, 'message', '', 'Ice', p_slots => '[{"label": "Ice"}]'::jsonb, p_list_day => app.school_today() - 1)`,
    /hasn't passed/);
  const party = await one(`select id from create_post(${vb}, 'message', '', 'End of season party',
    p_slots => '[{"label": "Pizza", "spots": 3}]'::jsonb, p_list_day => app.school_today() + 5)`);
  const day = async (n: number) => (await one(`select (app.school_today() + ${n})::text as d`)).d as string;
  const partyList = (await one(`select post_extras(array['${party.id}']::uuid[]) as x`)).x[party.id];
  assert.equal(partyList.listDay, await day(5));
  const pizza = partyList.slots[0].id as string;
  await one(`select signup_claim('${pizza}')`);

  // The Planner (my_chat_plans): your own Going and Maybe answers and the lines you took, by day; a list with no day
  // is there for 30 days after it was posted. Can't go isn't a plan, and nobody sees anyone else's.
  const plans = async (from = 0, to = 13) => ((await one(`select my_chat_plans(app.school_today() + ${from}, app.school_today() + ${to}) as x`))
    .x as any[]).map((x) => [x.kind, x.title, x.label ?? x.answer, x.day ?? null, x.group]);
  const vbName = (await one(`select name from groups where id = ${vb}`)).name;
  assert.deepEqual(await plans(), [
    ['line', 'Tournament snacks', 'Water', null, vbName],
    ['event', 'Team dinner', 'going', await day(3), vbName],
    ['line', 'End of season party', 'Pizza', await day(5), vbName],
  ]);
  assert.deepEqual((await plans(4, 13)).map((x) => x[2]), ['Water', 'Pizza'], 'only the days asked for');
  await as('u-s07');
  assert.deepEqual(await plans(), [], "can't go, and the water given back");
  await as('u-vbcoach');
  await one(`select event_rsvp('${dinner.id}', 'maybe')`);
  assert.deepEqual(await plans(), [['event', 'Team dinner', 'maybe', await day(3), vbName]]);
  await as('u-p01');
  assert.deepEqual(await plans(), [], 'not in the group');
  await asSuper();
  await db.query(`update posts set created_at = now() - interval '31 days' where id = '${list.id}'`);
  await db.query(`update signup_lists set for_day = app.school_today() - 1 where post_id = '${party.id}'`);
  await as('u-s05');
  assert.deepEqual((await plans(-1, 13)).map((x) => x[2]), ['Pizza', 'going'], 'a list with no day leaves after 30 days');
  await as('u-s07');
  await rejects(`select signup_claim('${pizza}')`, /day has passed/);
  void coach;

  await asSuper();
  await db.query(`update groups set settings = $1 where id = ${vb}`, [settings]);
});

test('one sign-in per account: claiming signs the other devices out, and a token works only with its device\'s proof', async () => {
  const me = id('u-p02');
  const now = Math.floor(Date.now() / 1000);
  const keyA = 'a1'.repeat(32), keyB = 'b2'.repeat(32), keyX = 'c3'.repeat(32);
  /** A request from a sign-in: its session id, when it signed in, and the proof header (if any). */
  const req = async (sid: string, signedIn: number, proof: string | null, path = '/rpc/my_groups') => {
    await asSuper();
    await db.query(`select set_config('request.jwt.claim.sub', ${me}::text, false),
                           set_config('request.jwt.claims', $1, false), set_config('request.headers', $2, false),
                           set_config('request.path', $3, false)`,
      [JSON.stringify({ sub: undefined, role: 'authenticated', aal: 'aal1', session_id: sid, amr: [{ method: 'otp', timestamp: signedIn }] }).replace('"sub":null,', ''),
       JSON.stringify(proof ? { 'x-device-proof': proof } : {}), path]);
    await db.exec(`select set_config('request.jwt.claims', jsonb_set(current_setting('request.jwt.claims')::jsonb, '{sub}', to_jsonb(${me}::text))::text, false); set role authenticated;`);
  };
  const proof = (key: string, sid: string, at = now) => proofValue(at, hmacHex(key, proofMessage(sid, at)));
  const check = () => db.query('select app.check_request()');
  const refused = (re: RegExp) => assert.rejects(check(), (e: any) => e.code === 'PT401' && re.test(e.message));

  // Before any claim (and for apps from before this), a sign-in goes through as it did.
  await req('sess-a', now - 600, null);
  await check();
  await one(`select register_push_token('tok-a', 'ios')`);
  // The claim checks the key, and answers the server's clock.
  await rejects(`select session_claim('short')`, /32 bytes/);
  const answer = (await one(`select session_claim('${keyA}', 'ios') as a`)).a;
  assert.ok(Math.abs(answer.now - now) < 60);
  // From now on that sign-in needs its device's proof: none, a wrong key, an old one or another sign-in's are refused.
  await req('sess-a', now - 600, null); await refused(/device_proof/);
  await req('sess-a', now - 600, proof(keyX, 'sess-a')); await refused(/device_proof/);
  await req('sess-a', now - 600, proof(keyA, 'sess-a', now - 900)); await refused(/device_proof/);
  await req('sess-a', now - 600, proof(keyA, 'sess-b')); await refused(/device_proof/);
  await req('sess-a', now - 600, 'not-a-proof'); await refused(/device_proof/);
  // The app's own proof (src/api/deviceProof.ts) passes, a few minutes off too (the server's clock is what counts).
  await req('sess-a', now - 600, proof(keyA, 'sess-a')); await check();
  await req('sess-a', now - 600, proof(keyA, 'sess-a', now - 200)); await check();

  // An older sign-in that never claimed is over: the claim signed it out.
  await req('sess-old', now - 3600, null); await refused(/session_replaced/);
  // Signing in on another device: it works, claims, and only its push token is kept.
  await req('sess-b', now + 5, null); await check();
  await one(`select register_push_token('tok-b', 'web')`);
  await one(`select session_claim('${keyB}', 'web')`);
  await asSuper();
  assert.deepEqual((await rows(`select token from push_tokens where user_id = ${me}`)).map((r) => r.token), ['tok-b']);
  assert.equal((await one(`select session_id from app.active_sessions where user_id = ${me}`)).session_id, 'sess-b');
  // The first device is signed out, even with its old proof, and can't claim its sign-in back.
  await req('sess-a', now - 600, proof(keyA, 'sess-a')); await refused(/session_replaced/);
  await assert.rejects(db.query(`select session_claim('${keyX}', 'ios')`), (e: any) => e.code === 'PT401' || /session_replaced/.test(e.message));
  await req('sess-b', now + 5, proof(keyB, 'sess-b')); await check();

  // A computer next to the phone: the phone makes a code, the computer types it and is linked without signing it out.
  const keyC = 'd4'.repeat(32);
  await req('sess-pc', now + 30, null);
  await rejects(`select session_link_code()`, /phone that's signed in/);
  assert.equal((await one(`select session_status() as s`)).s.here, 'other');
  await req('sess-b', now + 5, proof(keyB, 'sess-b'));
  const { code } = (await one(`select session_link_code() as c`)).c;
  assert.match(code, /^[0-9]{6}$/);
  await req('sess-pc', now + 30, null);
  const wrong = code === '000000' ? '111111' : '000000';
  assert.deepEqual((await one(`select session_link('${wrong}', '${keyC}', 'web') as r`)).r.ok, false, 'a wrong code');
  await asSuper();
  assert.equal((await one(`select tries from app.link_codes where user_id = ${me}`)).tries, 1, 'and the try counts');
  await req('sess-pc', now + 30, null);
  const linked = (await one(`select session_link('${code}', '${keyC}', 'web') as r`)).r;
  assert.equal(linked.ok, true);
  assert.ok(new Date(linked.expiresAt).getTime() - Date.now() <= 12 * 3600_000 + 60_000, 'until tonight, 12 hours at most');
  await req('sess-pc', now + 30, proof(keyC, 'sess-pc'));
  assert.equal((await one(`select session_link('${code}', '${keyC}', 'web') as r`)).r.ok, false, 'a code works once');
  // Both work, each only with its own proof; the phone keeps its push token.
  await req('sess-pc', now + 30, null); await refused(/device_proof/);
  await req('sess-pc', now + 30, proof(keyB, 'sess-pc')); await refused(/device_proof/);
  await req('sess-pc', now + 30, proof(keyC, 'sess-pc')); await check();
  assert.equal((await one(`select session_status() as s`)).s.here, 'linked');
  await req('sess-b', now + 5, proof(keyB, 'sess-b')); await check();
  assert.equal((await one(`select session_status() as s`)).s.linked.platform, 'web');
  await asSuper();
  assert.deepEqual((await rows(`select token from push_tokens where user_id = ${me}`)).map((r) => r.token), ['tok-b']);
  // The link ends when it runs out, when the phone ends it, and with the phone's sign-in.
  await db.exec(`update app.linked_sessions set expires_at = now() - interval '1 second' where user_id = ${me}`);
  await req('sess-pc', now + 30, proof(keyC, 'sess-pc')); await refused(/link_ended/);
  await asSuper(); await db.exec(`update app.linked_sessions set expires_at = now() + interval '1 hour' where user_id = ${me}`);
  await req('sess-b', now + 5, proof(keyB, 'sess-b')); await one(`select session_unlink()`);
  await req('sess-pc', now + 30, proof(keyC, 'sess-pc')); await refused(/link_ended/);
  // A new claim (the phone signing in again) leaves no link behind.
  await asSuper(); await db.exec(`update app.linked_sessions set expires_at = now() + interval '1 hour' where user_id = ${me}`);
  await req('sess-b', now + 5, proof(keyB, 'sess-b')); await one(`select session_claim('${keyB}', 'ios')`);
  await asSuper(); assert.equal((await rows(`select 1 from app.linked_sessions where user_id = ${me}`)).length, 0);

  // Strict: a newer sign-in that hasn't claimed (an old app) is refused, except to claim.
  await asSuper(); await db.exec(`update app.settings set value = 'true' where key = 'one_session_strict'`);
  await req('sess-c', now + 60, null); await refused(/session_unclaimed/);
  await req('sess-c', now + 60, null, '/rpc/session_claim'); await check();
  await asSuper(); await db.exec(`update app.settings set value = 'false' where key = 'one_session_strict'`);
  // The switch turns it all off; signed-out visitors, the service role and tokens without a session are never checked.
  await asSuper(); await db.exec(`update app.settings set value = 'off' where key = 'one_session'`);
  await req('sess-a', now - 600, null); await check();
  await asSuper(); await db.exec(`update app.settings set value = 'on' where key = 'one_session'`);
  await as('u-p02'); await check();
  await asSuper(); await db.exec(`set role anon`); await check();
  await asSuper(); await db.exec(`delete from app.active_sessions where user_id = ${me}`);
});

test('clean start: only listed emails make accounts, people pick a role the office approves, and support mode lasts an hour', async () => {
  const newUser = (legacy: string, email: string, meta: object = {}) =>
    db.query(`insert into auth.users (id, email, raw_user_meta_data) values (${id(legacy)}, $1, $2)`, [email, meta]);
  const hook = async (legacy: string, email: string) => {
    await asSuper();
    return (await one(`select public.hook_before_user_created(jsonb_build_object('user', jsonb_build_object('id', ${id(legacy)}, 'email', '${email}'))) as r`)).r;
  };
  // A director and an office manager of its own (earlier tests move the demo admins' roles around).
  await asSuper();
  await newUser('u-cs-dir', 'cs-dir@example.com'); await newUser('u-cs-off', 'cs-off@example.com');
  await db.exec(`update profiles set school_role = 'admin', admin_tier = 'director' where id = ${id('u-cs-dir')};
                 update profiles set school_role = 'staff', admin_tier = 'office' where id = ${id('u-cs-off')}`);
  assert.ok((await one(`select 'people.approve' = any (app.tier_permissions('office')) as y`)).y);
  // Off (as shipped): anyone can make an account, and it waits for a role.
  assert.deepEqual(await hook('u-cs-open', 'open@example.com'), {});
  await asSuper(); await newUser('u-cs-open', 'open@example.com', { first_name: 'Open', last_name: 'Door' });
  assert.equal((await one(`select school_role from profiles where id = ${id('u-cs-open')}`)).school_role, null);

  // On: unlisted emails are refused by the hook and by the account trigger.
  await as('u-cs-off'); await rejects(`select whitelist_set(true)`, /permission|MFA/);
  await as('u-cs-dir', true); await db.exec(`select whitelist_set(true)`);
  assert.equal((await hook('u-cs-x', 'stranger@example.com')).error.http_code, 403);
  await asSuper(); await rejects(`insert into auth.users (id, email) values (${id('u-cs-x')}, 'stranger@example.com')`, /isn't on the school's list/);
  // A student login (the child's profile already exists) always gets through.
  assert.deepEqual(await hook('u-s01', 'kid@example.com'), {});

  // The office (people.approve) lists emails; admin roles need admins.manage. Case and spaces are ignored.
  await as('u-cs-off'); await rejects(`select allowed_email_save('new.parent@example.com')`, /MFA/);
  await as('u-cs-off', true);
  // Being on the list is the approval: an entry saved without a role is a Parent.
  await db.exec(`select allowed_email_save('  New.Parent@Example.com ', 'Nia', 'Parent')`);
  await db.exec(`select allowed_email_save('  Listed@Example.com ', 'Lis', 'Ted', 'Teacher')`);
  await rejects(`select allowed_email_save('boss@example.com', 'Bo', 'Ss', 'admin', 'director')`, /permission/);
  await rejects(`select allowed_email_save('not an email')`, /isn't an email/);
  await as('u-cs-dir', true); await db.exec(`select allowed_email_save('boss@example.com', 'Bo', 'Ss', 'admin', 'director')`);
  await rejects(`select allowed_email_save('tier@example.com', '', '', 'family', 'office')`, /Only faculty, staff and parents/);
  await as('u-cs-off', true); await rejects(`select allowed_email_remove('boss@example.com')`, /permission/);
  assert.equal(await one(`select allowed_emails_import('[{"email":"t1@example.com","role":"teacher"},{"email":"t2@example.com"}]'::jsonb) as n`).then((r) => r.n), 2);
  await rejects(`select allowed_emails_import('[{"email":"t3@example.com","role":"parent"},{"email":"bad","role":"parent"}]'::jsonb)`, /isn't an email/);
  // An import never takes an admin role or a note away, keeps a name the line doesn't have, and never picks between two roles.
  await as('u-cs-dir', true);
  const entry = async (e: string) => (await one(`select allowed_emails_list() as l`)).l.entries.find((x: any) => x.email === e);
  await db.exec(`select allowed_email_save('it@example.com', 'Ina', 'Tee', 'staff', 'it', 'Runs the network')`);
  await db.exec(`select allowed_email_save('noted@example.com', 'No', 'Ted', 'staff', null, 'Mornings only')`);
  const load = (rows: object[]) => `select allowed_emails_import('${JSON.stringify(rows)}'::jsonb) as n`;
  assert.equal((await one(load([{ email: 'IT@example.com', firstName: 'X', role: 'staff' }, { email: 'noted@example.com', role: 'Teacher' }]))).n, 1);
  const it = await entry('it@example.com'), noted = await entry('noted@example.com');
  assert.deepEqual([it.tier, it.role, it.firstName, it.note], ['it', 'staff', 'Ina', 'Runs the network']);
  assert.deepEqual([noted.role, noted.firstName, noted.note], ['teacher', 'No', 'Mornings only']);
  await rejects(load([{ email: 'one@example.com', role: 'parent' }, { email: 'it@example.com', role: 'teacher' }]), /has an admin role on the list/);
  await rejects(load([{ email: 'one@example.com', role: 'parent' }, { email: ' ONE@example.com', role: 'teacher' }]), /twice with different roles/);
  await rejects(load([{ email: 'one@example.com', role: 'parent' }, { email: 'two@example.com', role: 'teachre' }]), /Pick a role from the list/);
  assert.equal(await entry('one@example.com'), undefined);
  await db.exec(`select allowed_email_remove('it@example.com'); select allowed_email_remove('noted@example.com')`);
  await as('u-cs-off', true);
  const list = (await one(`select allowed_emails_list() as l`)).l;
  assert.equal(list.on, true);
  assert.ok(list.entries.some((e: any) => e.email === 'new.parent@example.com' && e.firstName === 'Nia' && e.role === 'parent'));
  assert.ok(list.entries.some((e: any) => e.email === 'listed@example.com' && e.role === 'teacher'));
  assert.ok(list.entries.some((e: any) => e.email === 't2@example.com' && e.role === 'parent'));
  assert.ok(!list.entries.some((e: any) => e.email === 't3@example.com'));
  await as('u-p01'); await rejects(`select allowed_emails_list()`, /permission/);
  await rejects(`select * from app.allowed_emails`, /permission denied/);

  assert.deepEqual(await hook('u-cs-np', 'NEW.parent@example.com'), {});
  await asSuper(); await newUser('u-cs-np', 'New.Parent@example.com');
  assert.deepEqual(await one(`select first_name, last_name, school_role from profiles where id = ${id('u-cs-np')}`),
    { first_name: 'Nia', last_name: 'Parent', school_role: 'parent' });
  // A set role is approved at once (a director too).
  await newUser('u-cs-boss', 'boss@example.com');
  assert.deepEqual(await one(`select school_role, admin_tier from profiles where id = ${id('u-cs-boss')}`), { school_role: 'admin', admin_tier: 'director' });
  await newUser('u-cs-t1', 't1@example.com');
  assert.equal((await one(`select school_role from profiles where id = ${id('u-cs-t1')}`)).school_role, 'teacher');
  assert.ok((await one(`select used_at from app.allowed_emails where email = 't1@example.com'`)).used_at);
  await newUser('u-cs-listed', 'Listed@example.com');
  assert.equal((await one(`select school_role from profiles where id = ${id('u-cs-listed')}`)).school_role, 'teacher');
  // Every entry has a role from here on.
  await rejects(`insert into app.allowed_emails (email, school_role) values ('null@example.com', null)`, /null/);

  // Picking a role is for sign-up open to anyone (the whitelist off).
  await db.exec(`update app.settings set value = 'off' where key = 'whitelist_only'`);
  await newUser('u-cs-req', 'Req@example.com');
  await newUser('u-cs-wait', 'Waiting@example.com'); await newUser('u-cs-wait2', 'waiting2@example.com');
  await db.exec(`update app.settings set value = 'on' where key = 'whitelist_only'`);

  // Picking a role: only someone not approved; the approvers are told.
  await as('u-p01'); await rejects(`select role_request('teacher')`, /already has a role/);
  await as('u-cs-req'); await rejects(`select role_request('admin')`, /Pick Parent/);
  const first = (await one(`select role_request('staff') as r`)).r;
  const asked = (await one(`select role_request('teacher', 'I teach 3rd grade') as r`)).r;   // replaces the first
  assert.equal((await one(`select my_role_request() as r`)).r.role, 'teacher');
  await asSuper();
  assert.equal((await one(`select status from role_requests where id = '${first}'`)).status, 'withdrawn');
  assert.ok((await rows(`select 1 from notifications where user_id = ${id('u-cs-off')} and data->>'roleRequestId' = '${asked}'`)).length > 0);
  await as('u-p01'); assert.equal((await rows(`select * from role_requests`)).length, 0);
  await rejects(`select role_requests_waiting()`, /permission/);
  await as('u-cs-off', true);
  assert.ok((await one(`select role_requests_waiting() as w`)).w.some((r: any) => r.id === asked && r.role === 'teacher'));

  // Declining needs a reason; the person reads it and asks again. Approving another role says so.
  await rejects(`select role_request_decide('${asked}', null)`, /Say why/);
  await db.exec(`select role_request_decide('${asked}', null, 'We don''t have you on staff yet.')`);
  await asSuper();
  assert.ok((await rows(`select 1 from app.email_queue where to_email = 'Req@example.com' and body like '%on staff yet%'`)).length);
  await as('u-cs-req');
  assert.deepEqual((({ status, reason }) => ({ status, reason }))((await one(`select my_role_request() as r`)).r),
    { status: 'declined', reason: 'We don\'t have you on staff yet.' });
  const again = (await one(`select role_request('teacher') as r`)).r;
  await as('u-cs-off', true);
  await db.exec(`select role_request_decide('${again}', 'staff')`);
  await rejects(`select role_request_decide('${again}', 'parent')`, /already answered/);
  await asSuper();
  assert.equal((await one(`select school_role from profiles where id = ${id('u-cs-req')}`)).school_role, 'staff');
  assert.deepEqual(await one(`select status, decided_role from role_requests where id = '${again}'`), { status: 'changed', decided_role: 'staff' });
  assert.ok((await rows(`select 1 from audit_log where action = 'role.changed' and target_id = ${id('u-cs-req')}::text`)).length);
  // Approved another way (People), the waiting request is answered too.
  await as('u-cs-open'); const open = (await one(`select role_request('parent') as r`)).r;
  await asSuper(); await db.exec(`update profiles set school_role = 'parent' where id = ${id('u-cs-open')}`);
  assert.equal((await one(`select status from role_requests where id = '${open}'`)).status, 'approved');
  // Someone who signed up while it was open and is waiting gets their entry's role as soon as they're listed (a
  // Parent when it names none), by the office or by a script loading the list; an account with a role keeps it.
  await as('u-cs-wait'); const waiting = (await one(`select role_request('teacher') as r`)).r;
  await as('u-cs-off', true);
  await db.exec(`select allowed_email_save('waiting@example.com', 'Wai', 'Ting')`);
  await db.exec(`select allowed_email_save('t1@example.com', '', '', 'staff')`);
  await asSuper();
  assert.equal((await one(`select school_role from profiles where id = ${id('u-cs-wait')}`)).school_role, 'parent');
  assert.equal((await one(`select status from role_requests where id = '${waiting}'`)).status, 'changed');
  assert.ok((await rows(`select 1 from audit_log where action = 'role.from_whitelist' and target_id = ${id('u-cs-wait')}::text`)).length);
  assert.equal((await one(`select school_role from profiles where id = ${id('u-cs-t1')}`)).school_role, 'teacher');
  await db.exec(`insert into app.allowed_emails (email, school_role) values ('waiting2@example.com', 'teacher')`);
  assert.equal((await one(`select school_role from profiles where id = ${id('u-cs-wait2')}`)).school_role, 'teacher');

  // Support mode: only listed people, only verified, for an hour, and logged.
  await as('u-p02'); assert.equal((await one(`select support_status() as s`)).s.allowed, false);
  await rejects(`select support_mode(true)`, /isn't on for your account/);
  await asSuper(); await db.exec(`insert into app.support_people values (${id('u-p02')})`);
  await as('u-p02');
  assert.deepEqual((await one(`select support_status() as s`)).s, { allowed: true, until: null });
  await rejects(`select support_mode(true)`, /MFA_REQUIRED/);
  await rejects(`select allowed_emails_list()`, /permission/);
  await as('u-p02', true);
  assert.ok((await one(`select support_mode(true) as t`)).t);
  assert.ok((await one(`select support_status() as s`)).s.until);
  assert.equal((await one(`select my_access() as a`)).a.isDirector, true);
  assert.equal((await one(`select app.has_permission('admins.manage') as y`)).y, true);
  await db.exec(`select allowed_email_save('helper@example.com', '', '', 'parent')`);
  await asSuper();
  assert.equal((await one(`select detail->>'support' as s from audit_log where action = 'whitelist.saved' and target_id = 'helper@example.com'`)).s, 'true');
  assert.ok((await rows(`select 1 from audit_log where action = 'support.on' and actor_id = ${id('u-p02')}`)).length);
  // Not verified, it doesn't count; after the hour, nor does it.
  await as('u-p02'); assert.equal((await one(`select app.has_permission('people.approve') as y`)).y, false);
  await asSuper(); await db.exec(`update app.support_until set until = now() - interval '1 minute' where user_id = ${id('u-p02')}`);
  await as('u-p02', true); assert.equal((await one(`select app.is_director() as y`)).y, false);
  assert.equal((await one(`select support_status() as s`)).s.until, null);
  // Switched off; never for a student even if listed.
  await db.exec(`select support_mode(false)`);
  await asSuper(); assert.equal((await rows(`select 1 from app.support_until where user_id = ${id('u-p02')}`)).length, 0);
  await db.exec(`insert into app.support_people values (${id('u-s01')})`);
  await as('u-s01', true); await rejects(`select support_mode(true)`, /isn't on for your account/);

  // Back to how it ships.
  await asSuper();
  await db.exec(`delete from app.support_people; update app.settings set value = 'off' where key = 'whitelist_only'`);
});

test('report and block: anyone reports a message they can read, moderators remove it or dismiss it; a block hides someone', async () => {
  await asSuper();
  // A moderator of its own (groups.manage: a director), and two members of a group who can read each other.
  await db.query(`insert into auth.users (id, email) values (${id('u-rb-dir')}, 'rb-dir@example.com')`);
  await db.exec(`update profiles set school_role = 'admin', admin_tier = 'director' where id = ${id('u-rb-dir')}`);
  const g = (await one(`select g.id from groups g where exists (select 1 from memberships m join profiles p on p.id = m.user_id
    where m.group_id = g.id and p.school_role = 'parent' group by m.group_id having count(*) >= 2) and g.archived_at is null limit 1`)).id;
  const [a, b] = (await rows(`select m.user_id as u from memberships m join profiles p on p.id = m.user_id
    where m.group_id = '${g}' and p.school_role = 'parent' and app.can_view_content('${g}', m.user_id) order by m.user_id limit 2`)).map((r) => r.u);
  const outsider = (await one(`select id from profiles where school_role = 'parent' and not app.can_view_content('${g}', id) limit 1`))?.id;
  const post = (await one(`insert into posts (group_id, author_id, kind, body) values ('${g}', '${a}', 'message', 'You are all idiots') returning id`)).id;
  const anon = (await one(`insert into posts (group_id, author_id, kind, body) values ('${g}', null, 'message', 'Secret mean thing') returning id`)).id;
  await db.exec(`insert into app.anonymous_authors (post_id, author_id) values ('${anon}', '${a}')`);
  const asId = async (u: string) => {
    await asSuper();
    await db.exec(`select set_config('request.jwt.claim.sub', '${u}', false),
      set_config('request.jwt.claims', json_build_object('sub', '${u}', 'aal', 'aal1')::text, false); set role authenticated;`);
  };

  // Reporting: a reason is needed, not your own message, only one you can read.
  await asId(b);
  await rejects(`select content_report('post', '${post}', 'rude')`, /Pick a reason/);
  const rid = (await one(`select content_report('post', '${post}', 'bullying', 'Aimed at my kid') as r`)).r;
  await one(`select content_report('post', '${anon}', 'inappropriate')`);
  await asId(a); await rejects(`select content_report('post', '${post}', 'spam')`, /your own message/);
  if (outsider) { await asId(outsider); await rejects(`select content_report('post', '${post}', 'spam')`, /isn't there/); }
  // The moderators are told, with no sender (the reporter stays private); nobody else reads reports.
  await asSuper();
  const told = await rows(`select user_id, created_by from notifications where data->>'contentReportId' = '${rid}'`);
  assert.ok(told.length > 0 && told.every((n) => n.created_by === null && n.user_id !== b));
  await asId(b); await rejects(`select * from content_reports`, /permission denied/);
  await rejects(`select content_reports_list()`, /permission|MFA/);

  // The moderator sees the copy, who wrote it (an anonymous post's real author too) and who reported it.
  await as('u-rb-dir'); await rejects(`select content_reports_list()`, /MFA/);
  await as('u-rb-dir', true);
  const list = (await one(`select content_reports_list() as l`)).l as any[];
  const r = list.find((x) => x.id === rid);
  assert.equal(r.body, 'You are all idiots'); assert.equal(r.authorId, a); assert.equal(r.reporterId, b); assert.equal(r.status, 'open');
  assert.equal(list.find((x) => x.targetId === anon).authorId, a);
  // Removing it takes it down for everyone and answers the report; dismissing keeps it. Both are in the activity log.
  await db.exec(`select content_report_resolve('${rid}', true, 'Talked to the parent')`);
  await asSuper();
  assert.equal((await one(`select status from posts where id = '${post}'`)).status, 'removed');
  assert.equal((await one(`select status, handled_note from content_reports where id = '${rid}'`)).status, 'removed');
  assert.ok((await one(`select count(*)::int as n from audit_log where action = 'content.removed' and target_id = '${post}'`)).n === 1);
  await as('u-rb-dir', true);
  const anonReport = list.find((x) => x.targetId === anon).id;
  await db.exec(`select content_report_resolve('${anonReport}', false)`);
  await asSuper(); assert.equal((await one(`select status from posts where id = '${anon}'`)).status, 'published');

  // Blocking: private to the blocker; nothing the blocked person sends reaches them, except alerts and announcements.
  await asId(b);
  await rejects(`select block_person('${b}', true)`, /yourself/);
  await db.exec(`select block_person('${a}', true)`);
  assert.deepEqual((await one(`select my_blocks() as l`)).l, [a]);
  await asId(a); assert.equal((await one(`select count(*)::int as n from user_blocks`)).n, 0, 'the blocked person never sees it');
  await asSuper();
  const reaches = async (data: object) => (await one(`select app.notification_for(jsonb_populate_record(null::notifications,
    jsonb_build_object('audience', 'user', 'user_id', '${b}', 'created_by', '${a}', 'title', 'Hi', 'body', 'Hi', 'data', '${JSON.stringify(data)}'::jsonb)), '${b}') as y`)).y;
  assert.equal(await reaches({ chat: 'team' }), false);
  assert.equal(await reaches({ alertId: 'x' }), true);
  await asId(b); await db.exec(`select block_person('${a}', false)`);
  await asSuper(); assert.equal(await reaches({ chat: 'team' }), true);
});

test('lost authenticator: the person asks, IT checks it is them and resets it; nobody resets their own, only a director a director', async () => {
  await asSuper();
  for (const [u, tier] of [['u-mr-dir', 'director'], ['u-mr-dir2', 'director'], ['u-mr-it', 'it'], ['u-mr-t', null]] as const) {
    await db.query(`insert into auth.users (id, email) values (${id(u)}, '${u}@example.com')`);
    await db.exec(`update profiles set school_role = '${tier === 'director' ? 'admin' : tier ? 'staff' : 'teacher'}',
      admin_tier = ${tier ? `'${tier}'` : 'null'}, first_name = '${u}' where id = ${id(u)}`);
    await db.exec(`insert into auth.mfa_factors (user_id, status) values (${id(u)}, 'verified'); insert into auth.sessions (user_id) values (${id(u)}), (${id(u)})`);
  }
  for (const tier of ['director', 'administrator', 'it']) {
    assert.ok((await one(`select 'mfa.reset' = any (app.tier_permissions('${tier}')) as ok`)).ok, tier);
  }
  assert.ok(!(await one(`select 'mfa.reset' = any (app.tier_permissions('office')) as ok`)).ok);

  // The teacher lost their phone and asks (signed in with an email code: aal1). Once at a time; IT is told.
  await as('u-mr-t');
  const rid = (await one(`select mfa_reset_request('New phone, old one is gone') as r`)).r;
  await rejects(`select mfa_reset_request()`, /already asked/);
  assert.equal((await one(`select mfa_reset_mine() as m`)).m.id, rid);
  await rejects(`select * from mfa_resets`, /permission denied/);
  await rejects(`select mfa_resets_list()`, /permission|MFA/);
  await rejects(`select mfa_reset_do(${id('u-mr-dir')}, 'phone_call')`, /permission|MFA/);
  await asSuper();
  const told = await rows(`select user_id from notifications where data->>'mfaResetId' = '${rid}'`);
  assert.ok(told.some((n) => n.user_id === null) === false && told.length > 0);
  assert.ok((await one(`select bool_or(user_id = ${id('u-mr-it')}) as ok from notifications where data->>'mfaResetId' = '${rid}'`)).ok);

  // IT needs a verified session, says how they checked, and can't reset their own or a director's.
  await as('u-mr-it'); await rejects(`select mfa_resets_list()`, /MFA/);
  await as('u-mr-it', true);
  const list = (await one(`select mfa_resets_list() as l`)).l as any[];
  assert.equal(list[0].id, rid); assert.equal(list[0].factors, 1); assert.equal(list[0].email, 'u-mr-t@example.com');
  await rejects(`select mfa_reset_do(${id('u-mr-t')}, 'email')`, /how you checked/);
  await rejects(`select mfa_reset_do(${id('u-mr-it')}, 'in_person')`, /your own/);
  await rejects(`select mfa_reset_do(${id('u-mr-dir')}, 'in_person')`, /another director/);
  await db.query(`select mfa_reset_do(${id('u-mr-t')}, 'phone_call', 'Called the number on file')`);
  await asSuper();
  assert.equal((await one(`select count(*)::int n from auth.mfa_factors where user_id = ${id('u-mr-t')}`)).n, 0);
  assert.equal((await one(`select count(*)::int n from auth.sessions where user_id = ${id('u-mr-t')}`)).n, 0);
  assert.equal((await one(`select status, method from mfa_resets where id = '${rid}'`)).method, 'phone_call');
  const log = await one(`select actor_id, detail from audit_log where action = 'mfa.reset' and target_id = ${id('u-mr-t')}::text`);
  assert.equal(log.detail.method, 'phone_call');
  assert.ok((await one(`select count(*)::int n from app.email_queue where to_email = 'u-mr-t@example.com' and subject like '%authenticator was reset'`)).n === 1);
  assert.ok((await one(`select count(*)::int n from notifications where user_id = ${id('u-mr-t')} and data->>'mfaReset' = 'true'`)).n === 1);
  // With nothing linked now, there's nothing to ask for.
  await as('u-mr-t'); await rejects(`select mfa_reset_request()`, /no authenticator/);

  // A director's needs another director; a declined request tells them why.
  await as('u-mr-dir');
  const d = (await one(`select mfa_reset_request() as r`)).r;
  await as('u-mr-dir2', true);
  await db.query(`select mfa_reset_decline('${d}', 'You found it')`);
  await rejects(`select mfa_reset_decline('${d}')`, /isn't open/);
  await db.query(`select mfa_reset_do(${id('u-mr-dir')}, 'in_person')`);
  await asSuper();
  assert.equal((await one(`select count(*)::int n from auth.mfa_factors where user_id = ${id('u-mr-dir')}`)).n, 0);

  // Break glass is the owner's only, never a role's.
  await as('u-mr-dir2', true);
  await rejects(`select app.mfa_reset_owner('u-mr-it@example.com', 'in_person', 'x')`, /permission denied/);
  await asSuper();
  await rejects(`select app.mfa_reset_owner('u-mr-it@example.com', 'in_person', '')`, /who checked/);
  await db.query(`select app.mfa_reset_owner('u-mr-it@example.com', 'in_person', 'Pat met them')`);
  assert.equal((await one(`select count(*)::int n from auth.mfa_factors where user_id = ${id('u-mr-it')}`)).n, 0);
});

test("students' Now / Next counts the blocks the office set in their schedule, not only classes", () => outsideBreaks(async () => {
  await asSuper();
  await db.query(`insert into auth.users (id, email) values (${id('u-nb-kid')}, 'nb-kid@example.com')`);
  await db.exec(`update profiles set school_role = 'student', class_of = 2030 where id = ${id('u-nb-kid')};
    insert into student_schedule_blocks (student_id, weekdays, start_time, end_time, activity, place, with_name)
    values (${id('u-nb-kid')}, array[1,2,3,4,5], '00:00', '23:59', 'Reading help', 'Library', 'Mrs. Page')`);
  await as('u-nb-kid');
  const next = await rows(`select class_name, teacher, room from my_next_classes()`);
  assert.deepEqual(next[0], { class_name: 'Reading help', teacher: 'Mrs. Page', room: 'Library' });
  await as('u-p01');
  assert.ok(!(await rows(`select class_name from my_next_classes()`)).some((r) => r.class_name === 'Reading help'), "only the student's own");
}));

test('clean start wipe: everything people made goes but one director; the school calendar, news and settings stay', async () => {
  await asSuper();
  // Nobody signed in can run it, nor see what it would do.
  await as('u-admin', true);
  await rejects(`select app.clean_start('wipe everything')`, /permission denied/);
  await rejects(`select * from app.clean_start_plan()`, /permission denied/);
  await asSuper();
  const director = id('u-admin');
  assert.equal((await one(`select admin_tier from profiles where id = ${director}`)).admin_tier, 'director');
  const plan = await rows<{ tbl: string; total: string; kept: string }>(`select * from app.clean_start_plan()`);
  const at = (t: string) => plan.find((p) => p.tbl === t)!;
  assert.ok(Number(at('public.profiles').total) > 1);
  assert.equal(Number(at('public.profiles').kept), 0);
  assert.equal(Number(at('public.newsletters').kept), Number(at('public.newsletters').total));
  const calendar = Number((await one(`select count(*) n from events where group_id is null`)).n);
  assert.equal(Number(at('public.events').kept), calendar);
  const keeping = await rows<{ tbl: string; kept: string }>(`select * from app.clean_start_plan(${director})`);
  assert.equal(Number(keeping.find((p) => p.tbl === 'public.profiles')!.kept), 1);
  await rejects(`select app.clean_start('yes', ${director})`, /wipe everything/);
  // It always keeps a director, and only a director.
  await rejects(`select app.clean_start('wipe everything')`, /director to keep/);
  await rejects(`select app.clean_start('wipe everything', ${id('u-p01')})`, /must be a director/);

  const before = await one(`select carline_duty, avatar_url from profiles where id = ${director}`);
  await db.exec(`update profiles set carline_duty = true, avatar_url = 'avatars/x.jpg' where id = ${director};
                 insert into push_tokens (token, user_id, platform) values ('ExponentPushToken[kept]', ${director}, 'ios')
                   on conflict (token) do nothing`);
  await db.exec('begin');
  try {
    const done = (await one(`select app.clean_start('wipe everything', ${director}) as d`)).d;
    assert.ok(done['auth.users'] > 0 && done['public.profiles'] >= 0);
    for (const t of ['public.groups', 'public.posts', 'public.notifications', 'public.guardians', 'public.memberships',
      'public.carline_pickups', 'public.audit_log', 'public.role_requests', 'app.allowed_emails', 'app.email_queue']) {
      assert.equal(Number((await one(`select count(*) n from ${t}`)).n), 0, t);
    }
    // The director stays signed in, with their role and sign-in, and nothing else of theirs.
    assert.deepEqual(await rows(`select id from auth.users`), [{ id: (await one(`select ${director} as i`)).i }]);
    assert.deepEqual(await one(`select school_role, admin_tier, carline_duty, avatar_url from profiles`),
      { school_role: 'admin', admin_tier: 'director', carline_duty: false, avatar_url: null });
    assert.equal(Number((await one(`select count(*) n from push_tokens where user_id = ${director}`)).n), 1);
    // Nothing is left but what the wipe keeps.
    const after = await rows<{ tbl: string; total: string; kept: string }>(`select * from app.clean_start_plan(${director})`);
    assert.deepEqual(after.filter((p) => p.total !== p.kept).map((p) => p.tbl), []);
    assert.equal(Number((await one(`select count(*) n from events`)).n), calendar);
    assert.equal(Number((await one(`select count(*) n from boards where teacher_id is not null`)).n), 0);
    assert.ok(Number((await one(`select count(*) n from admin_roles`)).n) >= 3);
    assert.ok((await one(`select value from app.settings where key = 'whitelist_only'`)).value);
    // The kept director is protected as the last one again.
    await db.exec('savepoint last_director');
    await rejects(`delete from profiles where id = ${director}`, /at least one director/);
    await db.exec('rollback to savepoint last_director');
    // The whitelist's director signs up as one; then the kept director can hand over.
    await db.exec(`insert into app.allowed_emails (email, first_name, last_name, school_role, admin_tier) values ('first.director@example.com', 'First', 'Director', 'admin', 'director')`);
    await db.exec(`insert into auth.users (id, email) values (gen_random_uuid(), 'first.director@example.com')`);
    assert.equal(Number((await one(`select count(*) n from profiles where admin_tier = 'director'`)).n), 2);
    await db.exec(`update profiles set admin_tier = null where id = ${director}`);
  } finally {
    await db.exec('rollback');
  }
  await db.exec(`update profiles set carline_duty = ${before.carline_duty}, avatar_url = ${before.avatar_url == null ? 'null' : `'${before.avatar_url}'`}
                   where id = ${director};
                 delete from push_tokens where token = 'ExponentPushToken[kept]'`);
  assert.ok(Number((await one(`select count(*) n from profiles`)).n) > 1);
});

test('passwordless: a real address never keeps a password, and a sign-in made with one is refused', async () => {
  await asSuper();
  await db.exec('begin');
  try {
    const add = async (email: string) => (await one(`insert into auth.users (email, encrypted_password, raw_user_meta_data)
      values ('${email}', 'hash', '{"first_name":"Pass","last_name":"Word"}') returning id`)).id as string;
    const real = await add('someone@example.org'), demo = await add('someone@demo.khroyals.test');
    const kept = async (who: string) => (await one(`select encrypted_password as p from auth.users where id = '${who}'`)).p;
    assert.equal(await kept(real), '');
    assert.equal(await kept(demo), 'hash', 'made-up .test accounts keep theirs');
    await db.exec(`update auth.users set encrypted_password = 'again' where id = '${real}'`);
    assert.equal(await kept(real), '', 'nor can one be set later');

    const request = async (email: string, method: string) => {
      await asSuper();
      await db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)`,
        [real, JSON.stringify({ sub: real, role: 'authenticated', email, amr: [{ method, timestamp: 1 }] })]);
      await db.exec('set role authenticated');
      return db.query('select app.check_request()');
    };
    await request('someone@example.org', 'otp');
    await request('someone@demo.khroyals.test', 'password');
    await db.exec('savepoint refused');
    await assert.rejects(request('someone@example.org', 'password'), (e: any) => e.code === 'PT401' && /password_sign_in/.test(e.message));
    await db.exec('rollback to savepoint refused');
  } finally {
    await db.exec('rollback');
    await asSuper();
  }
});

test('uploads: every bucket caps size and type, and only approved accounts add a profile photo', async () => {
  await asSuper();
  const open = await rows(`select id from storage.buckets where file_size_limit is null or allowed_mime_types is null`);
  assert.deepEqual(open, [], 'a bucket takes anything');
  await db.exec('begin');
  try {
    const pending = (await one(`insert into auth.users (email, raw_user_meta_data) values ('new@demo.khroyals.test', '{}') returning id`)).id;
    await db.query(`update profiles set school_role = null where id = $1`, [pending]);
    await db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)`, [pending, JSON.stringify({ sub: pending })]);
    await db.exec('set role authenticated');
    await rejects(`insert into storage.objects (bucket_id, name) values ('avatars', '${pending}/a.jpg')`, /row-level security/);
  } finally {
    await db.exec('rollback');
    await asSuper();
  }
});

test('input limits: what the app never sends is refused, so one person can\'t break a chat for everyone', async () => {
  await asSuper();
  await db.exec('begin');
  try {
    const group = id('g-vb');   // a chat: players post in it
    // Its students have quiet hours; lifted so the test passes at any time of day.
    await db.query(`update groups set settings = settings - 'quietHours' where id = ${group}`);
    const post = async (args: string) => (await one(`select id, attachments from create_post(${group}, ${args})`));
    const refused = async (q: string, re: RegExp) => {
      await db.exec('savepoint s');
      await rejects(q, re);
      await db.exec('rollback to savepoint s');
    };
    await as('u-s05');
    for (const bad of [`'{"boom": true}'`, `'[{"type": "nope"}]'`, `'[{"type": "image", "url": "https://tracker.invalid/x.gif"}]'`]) {
      const p = await post(`'message', 'hello', null, false, ${bad}::jsonb`);
      assert.deepEqual(p.attachments, [], bad);
    }
    await refused(`select create_post(${group}, 'announcement', 'not the school')`, /Only the people who run this group/);
    await refused(`select create_post(${group}, 'message', repeat('a', 10001))`, /10,000/);
    const p = await post(`'message', 'fine'`);
    await refused(`select toggle_reaction('${p.id}', repeat('x', 17))`, /emoji/);
    await one(`select toggle_reaction('${p.id}', '👍')`);
    await asSuper();
    const owner = (await one(`select user_id from memberships where group_id = ${group} and role = 'owner' limit 1`)).user_id;
    await db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)`,
      [owner, JSON.stringify({ sub: owner, aal: 'aal1' })]);
    await db.exec('set role authenticated');
    await refused(`select add_comment('${p.id}', repeat('a', 5001))`, /5,000/);
    await refused(`select create_post(${group}, 'message', '', 'Poll', false, '[]', array['a', repeat('b', 201)])`, /1–200/);
    for (const bad of [`{"mode": "boom"}`, `{"slowModeSeconds": "1"}`, `{"permissions": {"post": "everyone"}}`, `{"quietHours": {"start": "1"}}`]) {
      await refused(`select update_group_settings(${group}, '${bad}'::jsonb)`, /settings isn't valid/);
    }
    await one(`select update_group_settings(${group}, '{"slowModeSeconds": 0, "lockReason": "Break"}'::jsonb)`);
  } finally {
    await db.exec('rollback');
    await asSuper();
  }
});

test('notifications: everything the app sends reaches a bell and a phone, and opens what it\'s about', async () => {
  await asSuper();
  const log = await rows<{ title: string; data: any; audience: string; recipients: number; pushes: number; reachable: number; sent_from: string }>(
    'select * from test_log.notifications');
  // The function that sent it: the innermost call on the stack that isn't a helper passing it on (by bare name;
  // the stack leaves the schema off some).
  const bare = (n: string) => n.replace(/^\w+\./, '');
  const passOn = ['notify_user', 'notify_parents', 'question_note', 'record'];
  const sender = (ctx: string) => [...ctx.matchAll(/function ([\w.]+)\(|SQL function "(\w+)"/g)]
    .map((m) => bare(m[1] ?? m[2])).find((n) => !passOn.includes(n)) ?? '(direct)';
  const sent = log.map((n) => ({ ...n, from: sender(n.sent_from) }));

  // Every function that sends one is exercised here, so the checks below cover it.
  const senders = notificationSenders().map(bare);
  const seen = new Set(sent.map((n) => n.from));
  assert.deepEqual(senders.filter((n) => !seen.has(n)), [], 'notification senders no test exercises');

  // Each reaches at least one person's bell (chat messages: Messages; a group post, anyone it could), and their phone
  // (the settings they start with push it).
  const nobody = sent.filter((n) => n.from !== '(direct)' && n.reachable === 0).map((n) => `${n.from}: ${n.title}`);
  assert.deepEqual([...new Set(nobody)], [], 'notifications that reached nobody');
  const silent = sent.filter((n) => n.from !== '(direct)' && n.recipients > 0 && n.pushes === 0).map((n) => `${n.from}: ${n.title}`);
  assert.deepEqual([...new Set(silent)], [], 'notifications that pushed to nobody');

  // Tapping one opens what it's about.
  const nowhere = sent.filter((n) => n.from !== '(direct)' && !TELL_ONLY.has(n.from) && !notificationHref(n.data))
    .map((n) => `${n.from}: ${JSON.stringify(n.data)}`);
  assert.deepEqual([...new Set(nowhere)], [], 'notifications with nothing to open');
});
