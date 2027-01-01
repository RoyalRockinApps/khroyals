/**
 * Break glass for a lost authenticator (migration …_mfa_reset.sql): when nobody who holds Reset authenticators can sign
 * in to do it in the app (Admin portal → Authenticator resets), e.g. the only director lost their phone. It removes
 * every authenticator on the account and signs it out everywhere, emails the person, and writes the activity log with
 * your note. Check it's really them first, in person or by calling a number you already have for them.
 *
 *   SUPABASE_ACCESS_TOKEN=sbp_… NODE_USE_ENV_PROXY=1 node scripts/mfa_reset.mjs --email=<their email> --method=in_person \
 *     --note="Pat met them at school"
 *
 * --method is in_person, phone_call or video_call. It asks you to type the email back before it resets anything.
 * SCHOOL=<id> picks another school's project, as in the other scripts.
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
const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3).trim();
const EMAIL = arg('email')?.toLowerCase();
const METHOD = arg('method');
const NOTE = arg('note');
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;

if (!TOKEN) { console.error('Missing SUPABASE_ACCESS_TOKEN (supabase.com → Account → Access Tokens).'); process.exit(1); }
if (!EMAIL || !['in_person', 'phone_call', 'video_call'].includes(METHOD ?? '') || !NOTE) {
  console.error('Usage: node scripts/mfa_reset.mjs --email=<email> --method=in_person|phone_call|video_call --note="who checked it was them"');
  process.exit(1);
}

async function sql(query) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query }),
  });
  const body = await r.text();
  if (!r.ok) throw new Error(`SQL failed (${r.status}): ${body}`);
  return body ? JSON.parse(body) : [];
}

const [who] = await sql(`select p.first_name, p.last_name, p.school_role, p.admin_tier, app.mfa_factor_count(p.id) factors
  from profile_private pp join profiles p on p.id = pp.id where lower(pp.email) = ${lit(EMAIL)}`);
if (!who) { console.error(`No account with ${EMAIL} on ${SCHOOL} (${REF}).`); process.exit(1); }
console.log(`${who.first_name} ${who.last_name} (${who.school_role ?? 'no role'}${who.admin_tier ? `, ${who.admin_tier}` : ''}) on ${SCHOOL} (${REF}): ${who.factors} authenticator(s) linked.`);
const rl = createInterface({ input: process.stdin, output: process.stdout });
const typed = (await rl.question('Type their email to reset it: ')).trim().toLowerCase();
rl.close();
if (typed !== EMAIL) { console.log('Not reset.'); process.exit(1); }
await sql(`select app.mfa_reset_owner(${lit(EMAIL)}, ${lit(METHOD)}, ${lit(NOTE)})`);
console.log('Reset: their authenticator is gone and they are signed out everywhere. They link a new one at their next admin tool.');
