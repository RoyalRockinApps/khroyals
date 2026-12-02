#!/usr/bin/env node
/**
 * Connect a school to its student information system, or move it to another one. Run it again any time: it shows where
 * things stand, refreshes keys, and finishes a move that's halfway. SCHOOL picks the school (Kingdom Heights when unset);
 * the systems it knows are in supabase/functions/student-records/systems.ts (FACTS, Blackbaud, any other OneRoster 1.1).
 *
 *   SUPABASE_ACCESS_TOKEN=… SUPABASE_SERVICE_ROLE_KEY=… node scripts/student_system.mjs            where things stand
 *   … FACTS_CLIENT_ID=… FACTS_CLIENT_SECRET=… node scripts/student_system.mjs --system=facts     set up (or refresh keys)
 *   … node scripts/student_system.mjs --system=blackbaud --portal-url=https://… --switch          move to another system
 *   … node scripts/student_system.mjs --check [--system=…]                                       sign in and count only
 *   … node scripts/student_system.mjs --sync                                                     run the roster sync now
 *   … node scripts/student_system.mjs --system=none --switch                                     disconnect
 *
 * Setting up: the system's keys go in as Edge Function secrets from environment variables of the same names (never
 * printed, never in the repo; only the ones given are changed). It signs in and counts what the system has, saves the
 * system (its name and the families' portal, which the Student app shows), runs the roster sync (links each student by
 * name and birthday, and keeps the class sections) and prints whoever it couldn't match, to fix in the app.
 * --portal-url / --portal-name: the families' portal (Blackbaud's is the school's own, https://<school>.myschoolapp.com/app#login).
 * --name: what the app calls the system (needed for --system=oneroster).
 *
 * Moving from one system to another (--switch, needed so it's never by accident): the new system's keys, a check, the
 * new system saved, its roster sync (students move over by name and birthday, their alerts start over); then, once every
 * student matched (or with --retire), the old system's class sections are emptied (their history stays), its links to
 * students the new one didn't send are removed, and its keys are deleted. If some students didn't match, fix them and
 * run it again with --switch.
 *
 * The student-records function must be deployed first (every push to main does it).
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// The systems the student-records function knows (Node reads the .ts file itself; its note about that is left out).
process.removeAllListeners('warning');
const { SYSTEMS } = await import('../supabase/functions/student-records/systems.ts');

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCHOOL = createRequire(import.meta.url)('../schools/index.js').schoolId();
const app = JSON.parse(readFileSync(join(ROOT, 'schools', SCHOOL, 'app.json'), 'utf8')).expo;
const URL_ = (process.env.SUPABASE_URL ?? app.extra.supabaseUrl).replace(/\/$/, '');
const REF = process.env.SUPABASE_PROJECT_REF ?? new URL(URL_).hostname.split('.')[0];
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!TOKEN || !SERVICE) { console.error('Set SUPABASE_ACCESS_TOKEN and SUPABASE_SERVICE_ROLE_KEY (this school\'s project).'); process.exit(1); }

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const flag = (name) => process.argv.includes(`--${name}`);
const fail = (msg) => { console.error(`\n✗ ${msg}`); process.exit(1); };
const sqlText = (v) => `'${String(v).replace(/'/g, "''")}'`;

async function mgmt(path, init = {}) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}${path}`, {
    ...init, headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', ...init.headers },
  });
  const body = await r.text();
  if (!r.ok) throw new Error(`${init.method ?? 'GET'} ${path} failed (${r.status}): ${body}`);
  return body ? JSON.parse(body) : null;
}
const sql = (query) => mgmt('/database/query', { method: 'POST', body: JSON.stringify({ query }) });

/** The student-records function as the service role: it runs the sync now and names who it couldn't match. */
async function fn(body) {
  const r = await fetch(`${URL_}/functions/v1/student-records`, {
    method: 'POST', headers: { Authorization: `Bearer ${SERVICE}`, apikey: SERVICE, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 400 && j.error === 'Which record?') fail('The student-records function is older than this script: deploy it first (push to main, or scripts/supabase_setup.mjs --deploy).');
  if (!r.ok) throw new Error(j.error ?? `The function answered ${r.status}`);
  return j;
}

/** Where things stand: the system, links and synced sections by source, the last sync. */
async function status() {
  const [row] = await sql(`select app.student_system() as system, app.setting('sis_synced_at') as synced_at,
    (select coalesce(jsonb_object_agg(source, n), '{}') from (select source, count(*) n from public.sis_students group by source) x) as links,
    (select coalesce(jsonb_object_agg(src, n), '{}') from (select split_part(r.id, ':', 1) src, count(*) n from public.rosters r
       where r.kind = 'section' and r.id ~ '^[a-z][a-z0-9_]{0,31}:' and exists (select 1 from public.roster_members m where m.roster_id = r.id)
       group by 1) y) as sections`);
  const secrets = new Set((await mgmt('/secrets')).map((s) => s.name));
  return { system: row.system, syncedAt: row.synced_at || null, links: row.links, sections: row.sections, secrets };
}

function show(s) {
  const sys = s.system;
  console.log(`School: ${app.name} (${SCHOOL}) → ${URL_}`);
  console.log(sys ? `System: ${sys.name} (${sys.source})${sys.portalUrl ? `; portal: ${sys.portalName ?? 'family portal'} ${sys.portalUrl}` : '; no portal link'}` : 'System: none set');
  if (sys && SYSTEMS[sys.source]) {
    const missing = SYSTEMS[sys.source].secrets.filter((k) => !s.secrets.has(k));
    console.log(missing.length ? `Keys missing: ${missing.join(', ')}` : 'Keys: all set');
  }
  console.log(`Last roster sync: ${s.syncedAt ? new Date(s.syncedAt).toLocaleString('en-US', { timeZone: 'America/Chicago' }) : 'never'}`);
  const by = (o) => Object.entries(o).map(([k, n]) => `${k} ${n}`).join(', ') || 'none';
  console.log(`Students linked: ${by(s.links)}`);
  console.log(`Synced class sections with students: ${by(s.sections)}`);
}

function report(r) {
  console.log(`✓ ${r.linked} of ${r.students} students linked (${r.withBirthday} with birthdays)${r.removed ? `; ${r.removed} no longer sent, unlinked` : ''}`);
  console.log(`✓ ${r.sections} class sections (${r.classesWithTeacher} with a teacher)${r.gone ? `; ${r.gone} no longer sent, emptied` : ''}`);
  if (r.unmatchedStudents?.length) {
    console.log(`\n${r.unmatchedStudents.length} students didn't match anyone in the app (by name and birthday; check both in Admin portal → Students):`);
    for (const u of r.unmatchedStudents) console.log(`  ${u.name} (id ${u.sisId})`);
  }
  if (r.unmatchedTeacherEmails?.length) {
    console.log(`\nTeachers with no staff account in the app under this email (their classes have no teacher yet):`);
    for (const e of r.unmatchedTeacherEmails) console.log(`  ${e}`);
  }
  for (const w of r.warnings ?? []) console.log(`! ${w}`);
}

async function check(source) {
  // New keys can take a moment to reach the function.
  for (let i = 0; ; i += 1) {
    try { return await fn({ action: 'check', system: source }); } catch (e) {
      if (i >= 3 || !/isn't set/.test(e.message)) throw e;
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

async function retire(source, before) {
  const [{ r }] = await sql(`select public.sis_retire_source(${sqlText(source)}) as r`);
  console.log(`✓ the old system's ${r.sections} class sections emptied (their history stays) and ${r.links} links removed`);
  const old = Object.keys(SYSTEMS).filter((k) => k !== source).flatMap((k) => SYSTEMS[k].secrets).filter((k) => before.secrets.has(k));
  if (old.length) { await mgmt('/secrets', { method: 'DELETE', body: JSON.stringify(old) }); console.log(`✓ removed the old keys: ${old.join(', ')}`); }
}

const now = await status();
show(now);
const current = now.system?.source ?? null;
const wanted = arg('system');

if (flag('check')) {
  const source = wanted ?? current;
  if (!source) fail('Say which system to check: --system=facts|blackbaud|oneroster');
  const c = await check(source);
  console.log(`\n✓ signed in to ${SYSTEMS[source]?.name ?? source}: ${c.students} students (${c.withBirthday} with birthdays), ${c.teachers} teachers, ${c.classes} current classes (${c.classesWithTeacher} with a teacher)`);
  for (const w of c.warnings ?? []) console.log(`! ${w}`);
  process.exit(0);
}

if (flag('sync') && !wanted) {
  if (!current) fail('No system is set: run with --system=… first.');
  console.log('\nSyncing…');
  report(await fn({ action: 'sync' }));
  process.exit(0);
}

if (!wanted) {
  const others = Object.keys({ ...now.links, ...now.sections }).filter((k) => k !== current && k !== 'sample');
  if (current && others.length) console.log(`\n! ${others.join(', ')} links or class sections are still here: run with --system=${current} --switch to retire them.`);
  console.log(`\nSystems: ${Object.entries(SYSTEMS).map(([k, d]) => `${k} (${d.name})`).join(', ')}`);
  process.exit(0);
}

if (wanted === 'none') {
  if (!current) { console.log('\nNo system is set.'); process.exit(0); }
  if (!flag('switch')) fail(`That disconnects ${now.system.name}: run again with --switch. Links and class sections stay.`);
  await sql(`select public.sis_system_set('{"source":"none"}'::jsonb)`);
  const keys = (SYSTEMS[current]?.secrets ?? []).filter((k) => now.secrets.has(k));
  if (keys.length) await mgmt('/secrets', { method: 'DELETE', body: JSON.stringify(keys) });
  console.log(`\n✓ ${now.system.name} disconnected${keys.length ? ` and its keys removed (${keys.join(', ')})` : ''}`);
  process.exit(0);
}

const def = SYSTEMS[wanted];
if (!def) fail(`The app doesn't know "${wanted}". Systems: ${Object.keys(SYSTEMS).join(', ')}`);
const moving = !!current && current !== wanted;
if (moving && !flag('switch')) {
  fail(`This moves ${app.name} from ${now.system.name} to ${def.name}. Students are linked again by name and birthday, their alerts`
    + ` start over, and once everyone matches ${now.system.name}'s class sections are emptied (history stays), its links removed and its`
    + ` keys deleted. Run again with --switch to do it.`);
}

// Keys: the ones given now, and any the project already has.
const missing = def.secrets.filter((k) => !process.env[k] && !now.secrets.has(k));
if (missing.length) fail(`Set ${missing.join(', ')} (from ${def.keysFrom}).`);
const given = def.secrets.filter((k) => process.env[k]);
if (given.length) {
  await mgmt('/secrets', { method: 'POST', body: JSON.stringify(given.map((name) => ({ name, value: process.env[name] }))) });
  console.log(`\n✓ keys set: ${given.join(', ')}`);
}

const c = await check(wanted);
console.log(`✓ signed in to ${def.name}: ${c.students} students (${c.withBirthday} with birthdays), ${c.teachers} teachers, ${c.classes} current classes`);
for (const w of c.warnings ?? []) console.log(`! ${w}`);
if (!c.students) fail(`${def.name} sent no students, so nothing was changed. Check that the keys can read this school's roster.`);

const same = current === wanted ? now.system : null;
const name = arg('name') ?? same?.name ?? (wanted === 'oneroster' ? null : def.name);
if (!name) fail('Say what the app should call this system: --name="…"');
const portalUrl = arg('portal-url') ?? same?.portalUrl ?? def.portal.url;
const portalName = arg('portal-name') ?? same?.portalName ?? def.portal.name;
await sql(`select public.sis_system_set(${sqlText(JSON.stringify({ source: wanted, name, portalName, portalUrl }))}::jsonb)`);
console.log(`✓ ${app.name} uses ${name}${portalUrl ? `; families' portal: ${portalName} ${portalUrl}` : ' (no portal link: give one with --portal-url=…)'}`);

console.log('\nSyncing…');
const r = await fn({ action: 'sync' });
report(r);

const others = Object.keys({ ...now.links, ...now.sections }).filter((k) => k !== wanted && k !== 'sample');
if (others.length) {
  if (!flag('switch')) console.log(`\n! ${others.join(', ')} links or class sections are still here: run again with --switch to retire them.`);
  else if (r.unmatchedStudents?.length && !flag('retire')) {
    console.log(`\n! ${others.join(', ')}'s class sections and links stay until every student matches: fix the ones above and run`
      + ` again with --switch (or add --retire to retire them now; those students lose their link).`);
  } else await retire(wanted, now);
}
console.log('\nDone.');
