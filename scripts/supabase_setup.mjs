#!/usr/bin/env node
/**
 * Set up (or refresh) a school's Supabase backend. Each school has its own project
 * (schools/<id>/app.json → extra.supabaseUrl), so no data is ever shared; SCHOOL picks
 * the school (Kingdom Heights when unset).
 *
 *   SCHOOL=<id> SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
 *   SUPABASE_ACCESS_TOKEN=… SUPABASE_PROJECT_REF=… \
 *   NODE_USE_ENV_PROXY=1 node scripts/supabase_setup.mjs [--demo] [--director=email]
 *
 * 1. Applies supabase/migrations/*.sql that haven't run yet, then the school's own
 *    supabase/schools/<id>/*.sql (needs a personal access token for the Management
 *    API — the service key can't change schema).
 * 2. --demo only (DEMO_PASSWORD=…): creates the demo accounts through the Auth
 *    admin API and loads supabase/seed.sql (demo groups, posts, calendar).
 * 4. (token) Makes sign-in emails show a 6-digit code, deploys the send-push
 *    Edge Function, and optionally names the director (--director=email; that
 *    person must have signed in once).
 *
 * --deploy (what the "Supabase" GitHub Action runs for each school on every push to
 * main): only steps 1 and the Edge Functions; needs just SUPABASE_ACCESS_TOKEN (the
 * project comes from the school's app.json). It ends by asking Supabase and each function whether they started, and
 * fails when one didn't.
 * --staging (with --deploy; SUPABASE_URL=… of the staging project): the rehearsal before live. It refuses a school's own
 * project.
 *
 * Without SUPABASE_ACCESS_TOKEN, steps 1 and 3 print the SQL files to paste
 * into the dashboard's SQL editor instead.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const env = (k, required = true) => {
  const v = process.env[k];
  if (!v && required) { console.error(`Missing ${k}`); process.exit(1); }
  return v;
};
const deployOnly = process.argv.includes('--deploy');
const SCHOOL = createRequire(import.meta.url)('../schools/index.js').schoolId();
const app = JSON.parse(readFileSync(join(ROOT, 'schools', SCHOOL, 'app.json'), 'utf8')).expo;
const URL = (env('SUPABASE_URL', false) ?? app.extra.supabaseUrl).replace(/\/$/, '');
const LIVE = readdirSync(join(ROOT, 'schools'), { withFileTypes: true }).filter((d) => d.isDirectory())
  .map((d) => JSON.parse(readFileSync(join(ROOT, 'schools', d.name, 'app.json'), 'utf8')).expo.extra.supabaseUrl).filter(Boolean)
  .map((u) => new globalThis.URL(u).hostname);
if (process.argv.includes('--staging')) {
  const ref = process.env.SUPABASE_PROJECT_REF;
  if (!process.env.SUPABASE_URL || LIVE.includes(new globalThis.URL(URL).hostname) || LIVE.some((h) => h.split('.')[0] === ref)) {
    console.error('--staging needs the staging project in SUPABASE_URL, never a school\'s own project.');
    process.exit(1);
  }
}
if (!URL) { console.error(`No Supabase project for ${SCHOOL} (schools/${SCHOOL}/app.json → extra.supabaseUrl)`); process.exit(1); }
console.log(`School: ${app.name} (${SCHOOL}) → ${URL}`);
const WEB_APP = `https://royalrockinapps.github.io${app.experiments.baseUrl}`;   // schools/<id>/school.ts → webApp
const TOKEN = env('SUPABASE_ACCESS_TOKEN', deployOnly);
const REF = env('SUPABASE_PROJECT_REF', false) ?? new globalThis.URL(URL).hostname.split('.')[0];
const seed = process.argv.includes('--demo');
const SERVICE = env('SUPABASE_SERVICE_ROLE_KEY', seed);
const PASSWORD = seed ? env('DEMO_PASSWORD') : null;

/** Same mapping as app.seed_id(): md5('khroyals:' || id)::uuid */
const seedId = (legacy) => {
  const h = createHash('md5').update(`khroyals:${legacy}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

async function sql(query) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const body = await r.text();
  if (!r.ok) throw new Error(`SQL failed (${r.status}): ${body}`);
  return body ? JSON.parse(body) : [];
}

async function migrate() {
  const files = readdirSync(join(ROOT, 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort();
  if (!TOKEN) {
    console.log('\nNo SUPABASE_ACCESS_TOKEN: paste these into the SQL editor, in order:');
    files.forEach((f) => console.log(`  supabase/migrations/${f}`));
    return false;
  }
  await sql('create schema if not exists app; create table if not exists app.applied_migrations (name text primary key, at timestamptz default now());');
  const done = new Set((await sql('select name from app.applied_migrations')).map((r) => r.name));
  // The shared migrations, then this school's own (tracked as schools/<id>/<file>).
  const dir = join(ROOT, 'supabase/schools', SCHOOL);
  const own = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((f) => `schools/${SCHOOL}/${f}`) : [];
  for (const f of [...files, ...own]) {
    if (done.has(f)) { console.log(`✓ ${f} (already applied)`); continue; }
    const body = readFileSync(join(ROOT, 'supabase', f.startsWith('schools/') ? f : `migrations/${f}`), 'utf8');
    await sql(`begin;\n${body}\ninsert into app.applied_migrations (name) values ('${f}');\ncommit;`);
    console.log(`✓ applied ${f}`);
  }
  await sql(`notify pgrst, 'reload schema'`);   // the Data API sees new functions right away
  return true;
}

async function createDemoUsers() {
  const { users } = JSON.parse(readFileSync(join(ROOT, 'mock-db/comms/users.json'), 'utf8'));
  for (const u of users) {
    const r = await fetch(`${URL}/auth/v1/admin/users`, {
      method: 'POST',
      headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: seedId(u.id), email: `${u.id}@demo.khroyals.test`, password: PASSWORD, email_confirm: true,
        user_metadata: { first_name: u.firstName, last_name: u.lastName, demo: true },
      }),
    });
    if (r.ok) console.log(`✓ account ${u.id}@demo.khroyals.test`);
    else if (r.status === 422 || r.status === 409) console.log(`· account ${u.id} exists`);
    else throw new Error(`Creating ${u.id} failed (${r.status}): ${await r.text()}`);
  }
}

const deployed = [];

/** Deploy every .ts file in supabase/functions/<slug> as one Edge Function (index.ts is the entry point). */
async function deployFunction(slug, { verifyJwt }) {
  const dir = join(ROOT, 'supabase/functions', slug);
  const form = new FormData();
  form.append('metadata', JSON.stringify({ name: slug, entrypoint_path: 'index.ts', verify_jwt: verifyJwt }));
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.ts'))) {
    form.append('file', new Blob([readFileSync(join(dir, f), 'utf8')], { type: 'application/typescript' }), f);
  }
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/functions/deploy?slug=${slug}`, {
    method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` }, body: form,
  });
  if (!r.ok) throw new Error(`Deploying ${slug} failed (${r.status}): ${await r.text()}`);
  deployed.push(slug);
  console.log(`✓ ${slug} function deployed`);
}

/** The school's own addresses, for functions that send people back to its app or web app (tickets, after paying). */
async function setAddresses() {
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/secrets`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify([{ name: 'WEB_APP', value: WEB_APP }, { name: 'APP_SCHEME', value: app.scheme }]),
  });
  if (!r.ok) throw new Error(`Setting the school's addresses failed (${r.status}): ${await r.text()}`);
  console.log(`✓ functions send people back to ${WEB_APP} and ${app.scheme}://`);
}

/** Deploy supabase/functions/send-push and point the database at it. */
async function deployPush() {
  await deployFunction('send-push', { verifyJwt: false });
  // Car line pickup emails (needs the RESEND_API_KEY function secret; see DEVELOPING.md).
  await deployFunction('send-email', { verifyJwt: false });
  // Royal News: staff add an issue from its Smore link (signed-in callers only).
  await deployFunction('import-newsletter', { verifyJwt: true });
  // Parents give a child their own login (signed-in callers only).
  await deployFunction('student-login', { verifyJwt: true });
  // Event tickets: Stripe checkout and its webhook, Wallet passes (each route checks for itself; see the function).
  await setAddresses();
  await deployFunction('tickets', { verifyJwt: false });
  // Calendar subscriptions and "Add to calendar" (calendar apps can't sign in; the link's key is checked inside).
  await deployFunction('calendar-feed', { verifyJwt: false });
  // Student records, read live from the school's system (no caller for the hourly sweep; the rest check the caller).
  await deployFunction('student-records', { verifyJwt: false });
  // Stored files no record uses any more (it only deletes what the database listed).
  await deployFunction('remove-files', { verifyJwt: false });
  // The app stores' review account: its fixed code, for that account only (nobody is signed in yet).
  await deployFunction('review-sign-in', { verifyJwt: false });
  await sql(`create extension if not exists pg_net with schema extensions;
             update app.settings set value = '${URL}/functions/v1' where key = 'functions_url';`);
}

/**
 * Every function just deployed is switched on and starts: a missing import or a bad file only shows when one is first
 * asked. Asking changes nothing: OPTIONS is a browser's own question, and the senders do what cron asks of them each
 * minute. Anything it answers counts, an error of its own too; only never having started doesn't.
 */
async function checkFunctions() {
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/functions`, { headers: { Authorization: `Bearer ${TOKEN}` } });
  if (!r.ok) throw new Error(`Listing the functions failed (${r.status}): ${await r.text()}`);
  const on = new Set((await r.json()).filter((f) => f.status === 'ACTIVE').map((f) => f.slug));
  const start = async (slug, tries = 3) => {
    const answer = await fetch(`${URL}/functions/v1/${slug}`, { method: 'OPTIONS', signal: AbortSignal.timeout(20_000) }).catch((e) => ({ status: 0, text: async () => String(e) }));
    const failed = answer.status === 0 || /BOOT_ERROR|WORKER_|"NOT_FOUND"/.test(await answer.text());
    if (!failed) return null;
    if (tries > 1) { await new Promise((go) => setTimeout(go, 3000)); return start(slug, tries - 1); }
    return `${slug} (${answer.status})`;
  };
  const off = deployed.filter((slug) => !on.has(slug));
  const broken = (await Promise.all(deployed.filter((slug) => on.has(slug)).map((slug) => start(slug)))).filter(Boolean);
  if (off.length || broken.length) throw new Error(`Not running: ${[...off, ...broken].join(', ')}`);
  console.log(`✓ all ${deployed.length} functions are on and start`);
}

// Where sign-in links may send people back to: the app (deep link) and the web portal.
// Never list an address the school doesn't own: a sign-in link sent there hands over the session. That rules out
// wildcards over a shared host (anyone can publish to *.expo.app, and any project opens exp:// in Expo Go). For local
// web testing, add DEV_REDIRECT_URL (say http://localhost:8081) on a project with no real accounts.
const REDIRECTS = [`${app.scheme}://**`, `${WEB_APP}/**`,
  ...[process.env.WEB_PORTAL_URL, process.env.DEV_REDIRECT_URL].filter(Boolean).map((u) => `${u}/**`)].join(',');

/** Only the allowed sign-in redirect addresses (run on every deploy, so a new web address takes effect). */
async function setRedirects() {
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/config/auth`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ uri_allow_list: REDIRECTS }),
  });
  if (!r.ok) throw new Error(`Updating redirect URLs failed (${r.status}): ${await r.text()}`);
  console.log('✓ sign-in links may return to the app and the web portal');
}

/**
 * Short-lived access tokens and one-use refresh tokens. One sign-in per account (…_one_session.sql) refuses a replaced
 * sign-in's database requests at once, but Realtime and Storage only see that once its token runs out: 10 minutes.
 * Email confirmation must take, or the deploy fails; the token lifetimes aren't fatal: a plan or API that refuses a
 * field keeps Supabase's defaults (an hour).
 */
async function setSessionLimits() {
  // Nobody is signed in before proving they get mail at the address: with this off, a password sign-up for any unused
  // address answers with a session (…_passwordless_only.sql). Every deploy sets it, and fails if it can't.
  const c = await fetch(`https://api.supabase.com/v1/projects/${REF}/config/auth`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ mailer_autoconfirm: false }),
  });
  if (!c.ok) throw new Error(`Turning on email confirmation failed (${c.status}): ${await c.text()}`);
  console.log('✓ a new account must confirm its email address');
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/config/auth`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ jwt_exp: 600, refresh_token_rotation_enabled: true, security_refresh_token_reuse_interval: 10 }),
  });
  if (!r.ok) console.log(`· token lifetimes unchanged (${r.status}): ${await r.text()}`);
  else console.log('✓ sign-in tokens last 10 minutes and refresh tokens are used once');
}

/** Sign-in emails show the 6-digit code the app asks for (instead of only a magic link). */
async function setEmailTemplates() {
  const [{ name }] = await sql(`select app.brand('connect_name') as name`);
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/config/auth`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mailer_otp_length: 6,
      mailer_subjects_magic_link: `Your ${name} sign-in code`,
      mailer_templates_magic_link_content:
        `<h2>${name}</h2><p>Your sign-in code is:</p><p style="font-size:28px;font-weight:bold;letter-spacing:6px">{{ .Token }}</p><p>It expires in a few minutes. If you didn't ask for it, ignore this email.</p>`,
      mailer_subjects_confirmation: `Your ${name} sign-in code`,
      mailer_templates_confirmation_content:
        `<h2>Welcome to ${name}</h2><p>Your sign-in code is:</p><p style="font-size:28px;font-weight:bold;letter-spacing:6px">{{ .Token }}</p>`,
    }),
  });
  if (!r.ok) {
    // Free projects on Supabase's built-in email can't change templates; the
    // default email has a sign-in link, which the app also handles.
    console.log(`· sign-in email template unchanged (${r.status}): emails contain a sign-in link instead of a code`);
  } else console.log('✓ sign-in emails send a 6-digit code');
}

async function configureAuthEmail() {
  await setEmailTemplates();
  const r2 = await fetch(`https://api.supabase.com/v1/projects/${REF}/config/auth`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      site_url: `${app.scheme}://auth`,
      mailer_otp_length: 6,
      mailer_otp_exp: 600,   // codes last 10 minutes
      uri_allow_list: REDIRECTS,
    }),
  });
  if (!r2.ok) throw new Error(`Updating redirect URLs failed (${r2.status}): ${await r2.text()}`);
  console.log('✓ sign-in links open the app');
}

const migrated = await migrate();
if (seed) {
  await createDemoUsers();
  if (migrated) { await sql(readFileSync(join(ROOT, 'supabase/seed.sql'), 'utf8')); console.log('✓ seed loaded'); }
  else console.log('Then paste supabase/seed.sql into the SQL editor.');
}
if (deployOnly) {
  await deployPush();
  await setRedirects();
  // A new account's code comes in the "Confirm signup" email, which confirmation (below) makes the one they get.
  await setEmailTemplates();
  await setSessionLimits();
  await checkFunctions();
} else if (TOKEN) {
  await configureAuthEmail();
  await setSessionLimits();
  await deployPush();
  const director = process.argv.find((a) => a.startsWith('--director='))?.split('=')[1];
  if (director) {
    await sql(`select app.bootstrap_director('${director.replace(/'/g, "''")}')`);
    console.log(`✓ ${director} is the director`);
  }
}
console.log('Done.');
