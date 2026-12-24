/**
 * Clean start, step 7 (ROADMAP → Clean start), after the wipe (scripts/clean_start.mjs): switches on who-gets-in on a
 * school's live project. Each flag is one part; run them together or one at a time, again any time.
 *
 *   SUPABASE_ACCESS_TOKEN=sbp_… NODE_USE_ENV_PROXY=1 node scripts/clean_start_setup.mjs --hook --whitelist --on
 *   … node scripts/clean_start_setup.mjs --support      # once Pat and Ben have signed in
 *   … node scripts/clean_start_setup.mjs --status       # what's on, how many are listed, who has support mode
 *
 * --hook       Points Supabase Auth's before-user-created hook at public.hook_before_user_created, so an email that
 *              isn't on the list is refused before an account exists (if the API refuses, it says how to do it in
 *              the dashboard).
 * --whitelist  Loads ROADMAP.md's Beta testers table into the whitelist (app.allowed_emails). Being on the list is the
 *              school's approval: each person's kind (Admin, Staff, Teacher, Parent…) is given the moment they sign up,
 *              and someone already signed up and waiting gets it at once. A row without a kind is a Parent, until an
 *              administrator changes it in People. Only "(set)" admin roles (Director (set), Administrator (set)) are
 *              given; the rest come after they join.
 *              --file=people.csv loads a file instead (email, first name, last name, role, admin role).
 * --on         Turns whitelist_only on (--off turns it off).
 * --support    Gives support mode to the Beta testers marked "Support mode" who have signed up (app.support_people).
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCHOOL = createRequire(import.meta.url)('../schools/index.js').schoolId();
const app = JSON.parse(readFileSync(join(ROOT, 'schools', SCHOOL, 'app.json'), 'utf8')).expo;
const URL = (process.env.SUPABASE_URL ?? app.extra.supabaseUrl).replace(/\/$/, '');
const REF = process.env.SUPABASE_PROJECT_REF ?? new globalThis.URL(URL).hostname.split('.')[0];
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const has = (f) => process.argv.includes(f);
const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);

const q = (s) => (s == null || s === '' ? 'null' : `'${String(s).replace(/'/g, "''")}'`);
const text = (s) => `'${String(s ?? '').replace(/'/g, "''")}'`;
async function sql(query) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query }),
  });
  const body = await r.text();
  if (!r.ok) throw new Error(`SQL failed (${r.status}): ${body}`);
  return body ? JSON.parse(body) : [];
}

const KINDS = { admin: 'admin', staff: 'staff', teacher: 'teacher', parent: 'parent', family: 'family', substitute: 'substitute' };
const TIERS = { director: 'director', administrator: 'administrator', office: 'office', it: 'it', 'college counselor': 'counselor', 'app admin': 'app_admin' };

/**
 * People from ROADMAP.md's Beta testers table: the kind is the last one the Kind cell names ("Admin (kept), then
 * Parent" is Parent; none named is Parent), only a "(set)" admin role is given, and "Support mode" is noted.
 */
export function betaTesters(markdown) {
  const at = markdown.indexOf('### Beta testers');
  if (at < 0) throw new Error('ROADMAP.md has no Beta testers table.');
  const section = markdown.slice(at).split(/\n#{2,3} /)[0];
  const rows = section.split('\n').filter((l) => /^\|[^-]/.test(l) && l.includes('@')).map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));
  return rows.map(([name, email, kind, role]) => {
    const [first, ...rest] = name.split(/\s+/);
    const kinds = kind.toLowerCase().match(new RegExp(`\\b(${Object.keys(KINDS).join('|')})\\b`, 'g')) ?? [];
    const setKind = kinds.length ? KINDS[kinds[kinds.length - 1]] : 'parent';
    const setTier = /\(set\)/i.test(role) ? TIERS[role.replace(/\(set\)/i, '').trim().toLowerCase()] ?? null : null;
    return { email: email.toLowerCase(), first, last: rest.join(' '), role: setKind, tier: setTier, support: /support mode/i.test(role) };
  });
}

function fromFile(path) {
  return readFileSync(path, 'utf8').split(/\r?\n/).map((l) => l.split(/,|\t/).map((c) => c.trim().replace(/^"|"$/g, '')))
    .filter((c) => c[0]?.includes('@')).map(([email, first = '', last = '', role = '', tier = '']) => ({
      email: email.toLowerCase(), first, last, role: role ? KINDS[role.toLowerCase()] ?? null : 'parent', tier: TIERS[tier.toLowerCase()] ?? null, support: false,
    }));
}

async function main() {
  if (!TOKEN) { console.error('Missing SUPABASE_ACCESS_TOKEN (supabase.com → Account → Access Tokens).'); process.exit(1); }
  console.log(`School: ${app.name} (${SCHOOL}) → ${URL}`);
  const people = arg('file') ? fromFile(arg('file')) : betaTesters(readFileSync(join(ROOT, 'ROADMAP.md'), 'utf8'));

  if (has('--hook')) {
    const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/config/auth`, {
      method: 'PATCH', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ hook_before_user_created_enabled: true, hook_before_user_created_uri: 'pg-functions://postgres/public/hook_before_user_created' }),
    });
    if (r.ok) console.log('✓ before-user-created hook on');
    else console.log(`· couldn't switch the hook on here (${r.status}). In the dashboard: Authentication → Hooks → Before User Created → Postgres → public.hook_before_user_created.`);
  }

  if (has('--whitelist')) {
    for (const p of people) {
      if (!p.role) throw new Error(`${p.email}: that kind isn't one of Admin, Staff, Teacher, Parent, Family or Substitute (leave it empty for Parent).`);
      await sql(`insert into app.allowed_emails (email, first_name, last_name, school_role, admin_tier, note)
        values (${text(p.email)}, ${text(p.first)}, ${text(p.last)}, ${q(p.role)}, ${q(p.tier)}, 'Loaded by clean_start_setup')
        on conflict (email) do update set first_name = excluded.first_name, last_name = excluded.last_name,
          school_role = excluded.school_role, admin_tier = excluded.admin_tier`);
      console.log(`✓ ${p.email} as ${p.role}${p.tier ? `, ${p.tier}` : ''}`);
    }
  }

  if (has('--on') || has('--off')) {
    await sql(`insert into app.settings values ('whitelist_only', ${has('--on') ? "'on'" : "'off'"}) on conflict (key) do update set value = excluded.value`);
    console.log(`✓ whitelist ${has('--on') ? 'on: only listed emails can sign up' : 'off: anyone can sign up'}`);
  }

  if (has('--support')) {
    for (const p of people.filter((x) => x.support)) {
      const [row] = await sql(`insert into app.support_people (user_id)
        select id from profile_private where lower(email) = ${q(p.email)} on conflict do nothing returning user_id`);
      const [there] = await sql(`select 1 as y from app.support_people s join profile_private pp on pp.id = s.user_id where lower(pp.email) = ${q(p.email)}`);
      console.log(there ? `✓ support mode for ${p.email}${row ? '' : ' (already)'}` : `· ${p.email} hasn't signed up yet; run --support again after they do`);
    }
  }

  if (has('--status') || process.argv.length <= 2) {
    const [s] = await sql(`select coalesce(app.setting('whitelist_only'), 'off') as on,
      (select count(*)::int from app.allowed_emails) as listed, (select count(*)::int from app.allowed_emails where used_at is not null) as joined,
      (select string_agg(pp.email, ', ') from app.support_people s join profile_private pp on pp.id = s.user_id) as support`);
    console.log(`Whitelist: ${s.on}; ${s.listed} listed, ${s.joined} signed up. Support mode: ${s.support ?? 'nobody'}.`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
