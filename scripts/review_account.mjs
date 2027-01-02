/**
 * The app stores' review account: a made-up parent with a fixed 8-digit code (migration …_review_account.sql), so Google's
 * and Apple's reviewers can sign in at any time. It sees only its own two made-up children.
 *
 *   SUPABASE_ACCESS_TOKEN=sbp_… node scripts/review_account.mjs --email=<a mailbox the team reads> [--days=90]
 *   SUPABASE_ACCESS_TOKEN=sbp_… node scripts/review_account.mjs --end
 *
 * The first makes the account, or gives it a new code, and prints the code once: put it in Play Console → Sign-in
 * details (store/review-notes.md), never in the repo. The "Store review account" workflow gives both in REVIEW_EMAIL and
 * REVIEW_CODE instead, and then neither is printed (its logs are public). --end stops the code and signs it out. SCHOOL=<id> for another school.
 */
import { randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCHOOL = createRequire(import.meta.url)('../schools/index.js').schoolId();
const app = JSON.parse(readFileSync(join(ROOT, 'schools', SCHOOL, 'app.json'), 'utf8')).expo;
const URL_ = app.extra.supabaseUrl.replace(/\/$/, '');
const REF = new URL(URL_).hostname.split('.')[0];
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3).trim();
const EMAIL = (arg('email') ?? process.env.REVIEW_EMAIL?.trim())?.toLowerCase();
const GIVEN = process.env.REVIEW_CODE?.trim() || undefined;
const DAYS = Number(arg('days') ?? 90);
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;
const stop = (m) => { console.error(m); process.exit(1); };

if (!TOKEN) stop('Missing SUPABASE_ACCESS_TOKEN (supabase.com → Account → Access Tokens).');

async function api(path, init = {}) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}${path}`, { ...init, headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' } });
  const body = await r.text();
  if (!r.ok) throw new Error(`${path} failed (${r.status}): ${body}`);
  return body ? JSON.parse(body) : [];
}
const sql = (query) => api('/database/query', { method: 'POST', body: JSON.stringify({ query }) });

if (process.argv.includes('--end')) {
  const [{ n }] = await sql('select app.review_account_end() n');
  console.log(n ? `✓ The review account on ${SCHOOL} is off: its code stopped and it's signed out.` : `There's no review account on ${SCHOOL}.`);
  process.exit(0);
}
if (!/^\S+@\S+\.\S+$/.test(EMAIL ?? '') || !Number.isInteger(DAYS) || DAYS < 1 || DAYS > 180) stop('Usage: node scripts/review_account.mjs --email=<email> [--days=1-180], or --end');
if (GIVEN && !/^\d{8}$/.test(GIVEN)) stop('REVIEW_CODE must be 8 digits.');
const who = GIVEN ? 'That email' : EMAIL;

const find = async () => (await sql(`select id from auth.users where lower(email) = ${lit(EMAIL)}`))[0]?.id;
let id = await find();
if (id) {
  const [{ ours }] = await sql(`select app.is_reviewer(${lit(id)}::uuid) ours`);
  if (!ours) stop(`${who} is already someone's account on ${SCHOOL}. Use an address nobody signs in with.`);
} else {
  const [{ others }] = await sql('select count(*)::int others from app.review_accounts');
  if (others) stop(`${SCHOOL} already has a review account under another email. Use that one.`);
  await sql(`insert into app.allowed_emails (email, first_name, last_name, school_role, note)
    values (${lit(EMAIL)}, 'Store', 'Reviewer', 'parent', 'App store review account (scripts/review_account.mjs)') on conflict (email) do nothing`);
  const keys = await api('/api-keys?reveal=true');
  const key = (keys.find((k) => k.name === 'service_role') ?? keys.find((k) => k.type === 'secret'))?.api_key;
  if (!key) stop("Couldn't read the project's service key.");
  const r = await fetch(`${URL_}/auth/v1/admin/users`, {
    method: 'POST', headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, email_confirm: true, user_metadata: { first_name: 'Store', last_name: 'Reviewer' } }),
  });
  if (!r.ok) stop(`Making the account failed (${r.status}): ${await r.text()}`);
  id = await find();
}
const code = GIVEN ?? String(randomInt(0, 100_000_000)).padStart(8, '0');
await sql(`select app.review_account_set(${lit(id)}::uuid, ${lit(code)}, now() + interval '${DAYS} days')`);
if (GIVEN) console.log(`✓ Review account on ${SCHOOL} (${REF}) works for ${DAYS} days, with the email and code it was given.`);
else console.log(`✓ Review account on ${SCHOOL} (${REF}), for ${DAYS} days\n  Email: ${EMAIL}\n  Code:  ${code}\nThe code isn't kept anywhere readable: save it now. Run this again for a new one, or with --end to stop it.`);
