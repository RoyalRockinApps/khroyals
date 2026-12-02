/**
 * Class rosters from any system that speaks OneRoster 1.1 (FACTS, Blackbaud, PowerSchool and most others): the
 * students, with the birthdays sis_link matches them on, and the classes going on now with their teacher and students.
 * Read with the school's client credentials (systems.ts) for sis_link and sis_roster_import; nothing here is kept.
 * No Deno imports (fetch is passed in), so tests run it.
 */

/** How to reach a system's OneRoster API: OAuth 2 client credentials, then bearer calls. */
export type Conn = {
  tokenUrl: string; baseUrl: string; clientId: string; clientSecret: string;
  /** Asked for with the token, where the system wants it. */
  scope?: string;
  /** Sent with every API call (Blackbaud's subscription key). */
  headers?: Record<string, string>;
};
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

type Ref = { sourcedId: string };
type Status = { sourcedId: string; status?: string };
export type OrUser = Status & { givenName?: string; familyName?: string; role?: string; email?: string | null };
/** OneRoster spells it birthDate; FACTS's spec says birthdate. */
export type OrDemographic = Status & { birthDate?: string | null; birthdate?: string | null };
export type OrClass = Status & { title?: string; classCode?: string | null; terms?: Ref[] | null };
export type OrEnrollment = Status & {
  user: Ref; class: Ref; role?: string; primary?: boolean | string | null; beginDate?: string | null; endDate?: string | null;
};
export type OrSession = Status & { startDate?: string; endDate?: string; type?: string };

export type Roster = {
  students: OrUser[]; teachers: OrUser[]; demographics: OrDemographic[]; classes: OrClass[]; enrollments: OrEnrollment[];
  sessions: OrSession[];
  /** What couldn't be read, so the people setting it up know (birthdays, terms). */
  warnings: string[];
};

/** A call the system refused or failed, with its HTTP status. */
export class SystemError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

/** An access token for the API (client credentials, sent as HTTP Basic). */
export async function accessToken(c: Conn, f: Fetch): Promise<string> {
  const body = new URLSearchParams({ grant_type: 'client_credentials' });
  if (c.scope) body.set('scope', c.scope);
  const r = await f(c.tokenUrl, {
    method: 'POST',
    headers: { Authorization: `Basic ${btoa(`${c.clientId}:${c.clientSecret}`)}`, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: body.toString(),
  });
  if (!r.ok) throw new SystemError(`The system refused the app's key and secret (${r.status}).`, r.status);
  const j = await r.json().catch(() => null);
  if (!j?.access_token) throw new SystemError('The system gave no access token.', 502);
  return String(j.access_token);
}

const PAGE = 500;

/** Every row of a OneRoster collection, page by page (a system may send fewer a page than asked; X-Total-Count says when it's done). */
async function list<T>(c: Conn, f: Fetch, token: string, path: string, keys: string[]): Promise<T[]> {
  const out: T[] = [];
  for (let pages = 0; pages < 400; pages += 1) {
    const r = await f(`${c.baseUrl.replace(/\/$/, '')}/${path}?limit=${PAGE}&offset=${out.length}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...c.headers },
    });
    if (!r.ok) throw new SystemError(`Reading ${path} failed (${r.status}).`, r.status);
    const j = await r.json();
    const page: T[] = keys.map((k) => j?.[k]).find(Array.isArray) ?? [];
    out.push(...page);
    const total = Number(r.headers.get('X-Total-Count'));
    if (page.length === 0 || (total > 0 && out.length >= total)) return out;
  }
  throw new SystemError(`Reading ${path} never ended.`, 502);
}

/** Everything the roster sync needs. Birthdays and terms are optional: without them it says so in `warnings`. */
export async function readRoster(c: Conn, f: Fetch): Promise<Roster> {
  const token = await accessToken(c, f);
  const warnings: string[] = [];
  const optional = async <T>(path: string, keys: string[], warning: string): Promise<T[]> => {
    try { return await list<T>(c, f, token, path, keys); } catch (e) {
      if (e instanceof SystemError && [401, 403, 404].includes(e.status)) { warnings.push(warning); return []; }
      throw e;
    }
  };
  const [students, teachers, classes, enrollments] = await Promise.all([
    list<OrUser>(c, f, token, 'students', ['users', 'students']),
    list<OrUser>(c, f, token, 'teachers', ['users', 'teachers']),
    list<OrClass>(c, f, token, 'classes', ['classes']),
    list<OrEnrollment>(c, f, token, 'enrollments', ['enrollments']),
  ]);
  const demographics = await optional<OrDemographic>('demographics', ['demographics'],
    'No birthdays (demographics): students are matched to the app by name and birthday, so ask for access to demographics.');
  const sessions = await optional<OrSession>('academicSessions', ['academicSessions'],
    'No terms (academicSessions): classes from terms that have ended are synced too.');
  return { students, teachers, demographics, classes, enrollments, sessions, warnings };
}

const active = (x: { status?: string }) => (x.status ?? 'active') !== 'tobedeleted';
const day = (v?: string | null) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
const yes = (v: unknown) => v === true || v === 'true';

export type LinkStudent = { sisId: string; firstName: string; lastName: string; birthday: string | null };
export type Section = { sisId: string; name: string; teacherEmail: string | null; students: string[] };

/**
 * What sis_link and sis_roster_import get: the system's students, and its classes going on now or still to come (a
 * class whose terms have all ended is left out, so the sync empties it), each with its main teacher's email and its
 * students. `today` is the school's date (YYYY-MM-DD).
 */
export function rosterPayload(r: Roster, today: string) {
  const born = new Map(r.demographics.filter(active).map((d) => [d.sourcedId, day(d.birthDate ?? d.birthdate)]));
  const students: LinkStudent[] = r.students.filter((u) => active(u) && (u.role ?? 'student') === 'student' && u.sourcedId)
    .map((u) => ({ sisId: u.sourcedId, firstName: (u.givenName ?? '').trim(), lastName: (u.familyName ?? '').trim(), birthday: born.get(u.sourcedId) ?? null }));
  const studentIds = new Set(students.map((s) => s.sisId));
  const email = new Map(r.teachers.filter(active).map((t) => [t.sourcedId, (t.email ?? '').trim() || null]));

  const ends = new Map(r.sessions.filter(active).map((s) => [s.sourcedId, day(s.endDate)]));
  const current = (c: OrClass) => {
    const known = (c.terms ?? []).map((t) => ends.get(t.sourcedId)).filter((e): e is string => !!e);
    return known.length === 0 || known.some((e) => e >= today);
  };
  const enrolled = r.enrollments.filter((e) => active(e) && e.user?.sourcedId && e.class?.sourcedId && (day(e.endDate) ?? today) >= today);

  const sections: Section[] = r.classes.filter((c) => active(c) && c.sourcedId && current(c)).map((c) => {
    const mine = enrolled.filter((e) => e.class.sourcedId === c.sourcedId);
    const teachers = mine.filter((e) => e.role === 'teacher');
    const lead = teachers.find((e) => yes(e.primary)) ?? teachers[0];
    return {
      sisId: c.sourcedId,
      name: (c.title ?? '').trim() || (c.classCode ?? '').trim() || c.sourcedId,
      teacherEmail: lead ? email.get(lead.user.sourcedId) ?? null : null,
      students: [...new Set(mine.filter((e) => e.role === 'student' && studentIds.has(e.user.sourcedId)).map((e) => e.user.sourcedId))],
    };
  });

  return {
    students, sections,
    counts: {
      students: students.length, withBirthday: students.filter((s) => s.birthday).length,
      teachers: r.teachers.filter(active).length, classes: sections.length,
      classesWithTeacher: sections.filter((s) => s.teacherEmail).length,
    },
  };
}
