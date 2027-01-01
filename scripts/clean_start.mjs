/**
 * Clean start, step 6 (ROADMAP → Clean start): wipes a school's live project back to its school content, so the real
 * onboarding starts from nothing. It deletes every account but one director, and everything people made (profiles,
 * children, groups, posts, chats, forms, car line history, notifications, push tokens, sign-ins, the activity log, the
 * whitelist) and every file in Storage. It keeps the settings, admin role definitions, academies, the school calendar,
 * Royal News issues, dress-up days and lunch times (app.clean_start_keeps() in migration …_clean_start.sql), and the
 * director named by --keep-director: their sign-in, authenticator and director role, so the school is never without one
 * (…_clean_start_keeps_a_director.sql).
 *
 *   SUPABASE_ACCESS_TOKEN=sbp_… NODE_USE_ENV_PROXY=1 node scripts/clean_start.mjs --keep-director=<email>        # dry run
 *   SUPABASE_ACCESS_TOKEN=sbp_… NODE_USE_ENV_PROXY=1 node scripts/clean_start.mjs --keep-director=<email> --go   # asks for the project ref
 *
 * Before --go: take a backup (Supabase → Database → Backups), and run `node scripts/presentation_data.mjs --remove` so
 * no sample rows are left in the kept tables. It can't be undone except from that backup. Running it again is safe.
 * SCHOOL=<id> picks another school's project, as in the other scripts. SUPABASE_SERVICE_ROLE_KEY is used for Storage if
 * set; otherwise the script asks the Management API for it (never printed, never saved).
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline/promises';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCHOOL = createRequire(import.meta.url)('../schools/index.js').schoolId();
const app = JSON.parse(readFileSync(join(ROOT, 'schools', SCHOOL, 'app.json'), 'utf8')).expo;
const URL = (process.env.SUPABASE_URL ?? app.extra.supabaseUrl).replace(/\/$/, '');
const REF = process.env.SUPABASE_PROJECT_REF ?? new globalThis.URL(URL).hostname.split('.')[0];
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const GO = process.argv.includes('--go');
const KEEP = process.argv.find((a) => a.startsWith('--keep-director='))?.slice('--keep-director='.length).trim().toLowerCase();
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;
if (!TOKEN) { console.error('Missing SUPABASE_ACCESS_TOKEN (supabase.com → Account → Access Tokens).'); process.exit(1); }

async function sql(query) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query }),
  });
  const body = await r.text();
  if (!r.ok) throw new Error(`SQL failed (${r.status}): ${body}`);
  return body ? JSON.parse(body) : [];
}

async function serviceKey() {
  if (process.env.SUPABASE_SERVICE_ROLE_KEY) return process.env.SUPABASE_SERVICE_ROLE_KEY;
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/api-keys?reveal=true`, { headers: { Authorization: `Bearer ${TOKEN}` } });
  if (!r.ok) throw new Error(`Couldn't read the project's keys (${r.status}); set SUPABASE_SERVICE_ROLE_KEY.`);
  const keys = await r.json();
  const k = keys.find((x) => x.type === 'secret') ?? keys.find((x) => x.name === 'service_role');
  if (!k?.api_key) throw new Error('No service key found; set SUPABASE_SERVICE_ROLE_KEY.');
  return k.api_key;
}

const files = () => sql(`select bucket_id, count(*)::int n from storage.objects group by 1 order by 1`);

async function emptyBuckets() {
  const key = await serviceKey();
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  const r = await fetch(`${URL}/storage/v1/bucket`, { headers });
  if (!r.ok) throw new Error(`Listing buckets failed (${r.status}): ${await r.text()}`);
  for (const b of await r.json()) {
    // Emptying goes a batch at a time; ask again until the bucket is empty.
    for (let i = 0; i < 50; i++) {
      const left = (await files()).find((f) => f.bucket_id === b.id)?.n ?? 0;
      if (!left) break;
      const e = await fetch(`${URL}/storage/v1/bucket/${b.id}/empty`, { method: 'POST', headers });
      if (!e.ok) throw new Error(`Emptying ${b.id} failed (${e.status}): ${await e.text()}`);
      await new Promise((res) => setTimeout(res, 1000));
    }
    console.log(`✓ files in ${b.id} removed`);
  }
}

console.log(`School: ${app.name} (${SCHOOL}) → ${URL}\n`);
const directors = await sql(`select p.id, p.first_name || ' ' || left(p.last_name, 1) || '.' as name, lower(u.email) as email,
  (select count(*) from auth.mfa_factors f where f.user_id = p.id and f.status = 'verified')::int as mfa
  from public.profiles p join auth.users u on u.id = p.id
  where p.admin_tier = 'director' and p.school_role is not null and not p.managed order by 2`);
const keep = KEEP ? directors.find((d) => d.email === KEEP) : null;
if (KEEP && !keep) {
  console.error(`${KEEP} isn't a director here. Directors: ${directors.map((d) => d.name).join(', ') || 'none'}.`);
  process.exit(1);
}
if (keep) {
  console.log(`Keeps the director: ${keep.name} (sign-in, authenticator${keep.mfa ? '' : ': none set up yet'} and director role)\n`);
} else {
  console.log(`No director named to keep. Directors now: ${directors.map((d) => d.name).join(', ') || 'none'}.`);
  console.log('Add --keep-director=<their email>: --go needs one, so the school is never without a director.\n');
}
const plan = await sql(`select * from app.clean_start_plan(${keep ? `${lit(keep.id)}::uuid` : 'null'})`);
const gone = plan.filter((p) => Number(p.total) - Number(p.kept) > 0);
const kept = plan.filter((p) => Number(p.kept) > 0);
console.log('Would delete:');
for (const p of gone) console.log(`  ${p.tbl.padEnd(42)} ${Number(p.total) - Number(p.kept)}`);
const users = (await sql(`select count(*)::int n from auth.users`))[0].n;
console.log(`  ${'auth.users (accounts and their sign-ins)'.padEnd(42)} ${users - (keep ? 1 : 0)}`);
for (const f of await files()) console.log(`  ${`files in ${f.bucket_id}`.padEnd(42)} ${f.n}`);
console.log('\nKeeps:');
for (const p of kept) console.log(`  ${p.tbl.padEnd(42)} ${p.kept}`);

if (!GO) {
  console.log('\nDry run: nothing was changed. Take a backup and run scripts/presentation_data.mjs --remove first; then add --go.');
  process.exit(0);
}
if (!keep) { console.error('\n--go needs --keep-director=<email>. Nothing was changed.'); process.exit(1); }

const rl = createInterface({ input: process.stdin, output: process.stdout });
const typed = (await rl.question(`\nThis deletes every account but ${keep.name}'s and everything above for ${app.name}. It can't be undone except from a backup.\nType the project ref (${REF}) to go on: `)).trim();
rl.close();
if (typed !== REF) { console.log('That isn\'t the project ref. Nothing was changed.'); process.exit(1); }

const [{ done }] = await sql(`select app.clean_start('wipe everything', ${lit(keep.id)}::uuid) as done`);
const total = Object.values(done).reduce((a, b) => a + Number(b), 0);
console.log(`✓ database wiped: ${total} rows in ${Object.keys(done).length} tables`);
await emptyBuckets();
await sql(`notify pgrst, 'reload schema'`);
console.log(`\nDone. ${keep.name} is still the director. Next (ROADMAP → Clean start, step 7): switch on the before-user-created hook, turn whitelist_only on and load the whitelist.`);
