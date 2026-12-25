/**
 * The Student app's records, read live from the school's system and never kept (migration
 * 20261202000097_student_records_live.sql). POST { action, studentId?, courseId? }:
 *
 *   dashboard  the students the caller can see (themself, or their children), and the chosen one's record
 *   course     one class on that record with every grade (courseId)
 *   alerts     missing work and classes below the alert line, for the alerts card
 *   sweep      the hourly missing-work and grade alerts (pg_cron, app.kick_student_records); needs no caller, since
 *              sis_sweep_start lets it run once in 50 minutes and sis_alerts_send only tells what's new
 *   sync       the nightly roster sync (pg_cron): links the school system's students (sis_link) and keeps its class
 *              sections (sis_roster_import), read through OneRoster (oneroster.ts). Without a caller it runs once in 20
 *              hours (sis_sync_start) and answers with counts only; with the service role (scripts/student_system.mjs)
 *              it runs now and names who it couldn't match
 *   check      service role only: signs in to a system ({ system }, or the school's) and counts what it would sync,
 *              changing nothing
 *
 * The first three run student_record_access as the caller, so the database decides who reads which student (the
 * student and their parents); the record itself comes from the link's provider (providers.ts).
 * Deployed with JWT verification off (scripts/supabase_setup.mjs): the sweep and sync have no caller, and the others
 * check the caller through the database.
 */
import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import { alertsOf, courseDetail, dashboardRecord, sweepItems, type Link, type SisRecord } from './record.ts';
import { NotConnected, providerFor, readsRecords } from './providers.ts';
import { readRoster, rosterPayload } from './oneroster.ts';
import { systemFor } from './systems.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-device-proof',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const URL_ = Deno.env.get('SUPABASE_URL')!;
const admin = createClient(URL_, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

const read = (link: Link): Promise<SisRecord | null> => providerFor(link.source, systemFor(link.source)?.name).read(link, admin);

/** Every linked student's alerts, handed to sis_alerts_send in batches. */
async function sweep() {
  const { data: go, error } = await admin.rpc('sis_sweep_start');
  if (error) throw new Error(error.message);
  if (!go) return { skipped: 'ran less than 50 minutes ago' };
  const { data: links, error: bad } = await admin.from('sis_students').select('student_id, sis_id, source');
  if (bad) throw new Error(bad.message);
  const students = [];
  let failed = 0;
  for (const l of (links ?? []).filter((x: { source: string }) => readsRecords(x.source))) {
    try {
      const r = await read({ studentId: l.student_id, sisId: l.sis_id, source: l.source });
      if (r) students.push(sweepItems(l.student_id, r));
    } catch { failed += 1; }
  }
  let sent = 0;
  for (let i = 0; i < students.length; i += 100) {
    const { data: n, error: no } = await admin.rpc('sis_alerts_send', { p: { students: students.slice(i, i + 100) } });
    if (no) throw new Error(no.message);
    sent += Number(n ?? 0);
  }
  return { students: students.length, sent, failed };
}

/** The school's date (Central time), for which classes are still going on. */
const schoolToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });

/** Whether the caller holds the service role (scripts/student_system.mjs): only it may read the saved system. */
async function serviceCaller(req: Request): Promise<boolean> {
  const key = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!key) return false;
  const { error } = await createClient(URL_, key, { auth: { persistSession: false } }).rpc('sis_system_get');
  return !error;
}

/** The nightly roster sync, or (check) only signing in and counting. */
async function rosterSync(req: Request, body: { action?: string; system?: string }) {
  const service = await serviceCaller(req);
  if (body.action === 'check' && !service) return reply(403, { error: 'Only the setup script checks a system.' });
  let source: string | null;
  if (body.action === 'check') {
    source = body.system ?? (await admin.rpc('sis_system_get')).data?.source ?? null;
  } else {
    const { data, error } = await admin.rpc('sis_sync_start', { p_force: service });
    if (error) throw new Error(error.message);
    if (!data && !service) return reply(200, { skipped: 'ran in the last 20 hours, or no system is set' });
    source = data?.source ?? null;
  }
  const system = source ? systemFor(source) : null;
  if (!source || !system) return reply(409, { error: source ? `The app doesn't know the system "${source}".` : 'No student information system is set (scripts/student_system.mjs).' });

  const roster = await readRoster(system.roster((k) => Deno.env.get(k)), fetch);
  const { students, sections, counts } = rosterPayload(roster, schoolToday());
  if (body.action === 'check') return reply(200, { system: source, ...counts, warnings: roster.warnings });

  const { data: linked, error: noLink } = await admin.rpc('sis_link', { p: { source, full: true, students } });
  if (noLink) throw new Error(noLink.message);
  let synced = null;
  if (sections.length) {
    const { data, error } = await admin.rpc('sis_roster_import', { p: { source, sections } });
    if (error) throw new Error(error.message);
    synced = data;
  }
  const report = {
    system: source, ...counts, linked: linked.students, removed: linked.removed, sections: synced?.sections ?? 0, gone: synced?.gone ?? 0,
    unmatched: linked.unmatched.length, unmatchedTeachers: synced?.unmatchedTeachers.length ?? 0, warnings: roster.warnings,
  };
  // Names only for the setup script; a caller nobody checked gets counts.
  return reply(200, service ? { ...report, unmatchedStudents: linked.unmatched, unmatchedTeacherEmails: synced?.unmatchedTeachers ?? [] } : report);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  let body: { action?: string; studentId?: string; courseId?: string; system?: string } = {};
  try { body = await req.json(); } catch { /* checked below */ }

  try {
    if (body.action === 'sweep') return reply(200, await sweep());
    if (body.action === 'sync' || body.action === 'check') return await rosterSync(req, body);
    if (!['dashboard', 'course', 'alerts'].includes(body.action ?? '')) return reply(400, { error: 'Which record?' });

    const auth = req.headers.get('Authorization');
    const apikey = req.headers.get('apikey') ?? Deno.env.get('SUPABASE_ANON_KEY');
    if (!auth || !apikey) return reply(401, { error: 'Sign in first.' });
    // As the caller: the database decides whose records they read.
    const caller = createClient(URL_, apikey, { auth: { persistSession: false }, global: { headers: { Authorization: auth, 'x-device-proof': req.headers.get('x-device-proof') ?? '' } } });
    const { data: access, error } = await caller.rpc('student_record_access', body.studentId ? { p_student: body.studentId } : {});
    if (error) return reply(error.code === '42501' ? 403 : 400, { error: error.message });

    const link: Link | null = access.link ? { studentId: access.studentId, ...access.link } : null;
    // A system that isn't connected yet leaves the record empty, with a note saying so.
    let notice: string | null = null;
    const record = link ? await read(link).catch((e) => { if (e instanceof NotConnected) { notice = e.message; return null; } throw e; }) : null;
    const scale = access.scale ?? [];

    if (body.action === 'dashboard') {
      return reply(200, {
        students: access.students, studentId: access.studentId, scale, notice, system: access.system ?? null,
        record: link && record ? { ...dashboardRecord(link, record, new Date().toISOString()), birthday: access.birthday ?? null } : null,
      });
    }
    if (body.action === 'alerts') return reply(200, record ? alertsOf(record, Number(access.below)) : null);
    if (notice) return reply(503, { error: notice });

    const course = record && body.courseId ? courseDetail(record, body.courseId) : null;
    if (!course) return reply(404, { error: 'That class isn\'t on your or your children\'s records.' });
    return reply(200, { ...course, studentId: access.studentId, scale });
  } catch (e) {
    if (e instanceof NotConnected) return reply(503, { error: e.message });
    return reply(502, { error: `The school's system didn't answer: ${(e as Error).message}` });
  }
});
