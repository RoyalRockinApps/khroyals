/**
 * A student's record in one shape whatever the school's system, and what the Student app gets from it. Every provider
 * (providers.ts) reads into SisRecord; nothing here keeps it. No Deno or app imports, so tests run it.
 */

export type GradeStatus = 'graded' | 'missing' | 'excused' | 'pending';
export type AttendanceKind = 'absent' | 'half_day' | 'tardy' | 'left_early';

export type SisGrade = {
  sisId: string; title: string; category?: string | null; dueOn: string;
  score?: number | null; maxScore?: number | null; status?: GradeStatus; comment?: string | null;
};
export type SisCourse = {
  sisId: string; name: string; subject?: string | null; teacher?: string | null;
  /** The system's own average for the class, in percent, and its letter. */
  average?: number | null; letter?: string | null;
  categories?: { name: string; weight: number }[]; grades?: SisGrade[];
};
export type SisAttendance = { day: string; kind: AttendanceKind; excused?: boolean; note?: string | null };
export type SisTerm = { name: string; startsOn: string; endsOn: string };

/** A student's record for one school year (2027 = 2026–27), as a provider read it just now. */
export type SisRecord = {
  schoolYear: number; terms?: SisTerm[];
  homeroom?: string | null; advisor?: string | null; enrolledOn?: string | null; schoolDays?: number | null;
  details?: { label: string; value: string }[];
  attendance?: SisAttendance[]; courses?: SisCourse[];
};

/** The link between a profile and the school's system (sis_students). */
export type Link = { studentId: string; sisId: string; source: string };

const STATUSES: GradeStatus[] = ['graded', 'missing', 'excused', 'pending'];
const KINDS: AttendanceKind[] = ['absent', 'half_day', 'tardy', 'left_early'];
const num = (v: unknown) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);
const status = (g: SisGrade): GradeStatus => (STATUSES.includes(g.status as GradeStatus) ? g.status as GradeStatus : 'graded');

/** The school year's days (July 1 to June 30). */
const inYear = (day: string, year: number) => day >= `${year - 1}-07-01` && day <= `${year}-06-30`;

/** The record at the top of the Student app: information, this school year's attendance, and each class. */
export function dashboardRecord(link: Link, r: SisRecord, readAt: string) {
  return {
    sisId: link.sisId, source: link.source, schoolYear: r.schoolYear,
    homeroom: text(r.homeroom), advisor: text(r.advisor), enrolledOn: text(r.enrolledOn), schoolDays: num(r.schoolDays),
    details: (r.details ?? []).filter((d) => text(d?.label) && text(d?.value)).map((d) => ({ label: String(d.label), value: String(d.value) })),
    readAt,
    terms: [...(r.terms ?? [])].sort((a, b) => a.startsOn.localeCompare(b.startsOn)),
    attendance: (r.attendance ?? [])
      .filter((a) => KINDS.includes(a.kind) && inYear(a.day, r.schoolYear))
      .map((a) => ({ day: a.day, kind: a.kind, excused: !!a.excused, note: text(a.note) }))
      .sort((a, b) => b.day.localeCompare(a.day) || a.kind.localeCompare(b.kind)),
    courses: (r.courses ?? []).map((c) => ({
      id: c.sisId, name: c.name, subject: text(c.subject), teacher: text(c.teacher), average: num(c.average), letter: text(c.letter),
      missing: (c.grades ?? []).filter((g) => status(g) === 'missing').length,
    })),
  };
}

/** One class: its average, categories and every piece of work, oldest first; null when the record has no such class. */
export function courseDetail(r: SisRecord, courseId: string) {
  const c = (r.courses ?? []).find((x) => x.sisId === courseId);
  if (!c) return null;
  return {
    id: c.sisId, name: c.name, subject: text(c.subject), teacher: text(c.teacher), average: num(c.average), letter: text(c.letter),
    categories: (c.categories ?? []).map((x) => ({ name: String(x.name), weight: Number(x.weight) })),
    schoolYear: r.schoolYear, terms: [...(r.terms ?? [])].sort((a, b) => a.startsOn.localeCompare(b.startsOn)),
    assignments: (c.grades ?? [])
      .map((g) => ({ id: g.sisId, title: g.title, category: text(g.category), dueOn: g.dueOn, score: num(g.score), maxScore: num(g.maxScore),
        status: status(g), comment: text(g.comment) }))
      .sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.title.localeCompare(b.title)),
  };
}

/** Missing work (most recent first) and classes below `below` percent, for the alerts card. */
export function alertsOf(r: SisRecord, below: number) {
  const missing = (r.courses ?? []).flatMap((c) => (c.grades ?? []).filter((g) => status(g) === 'missing')
    .map((g) => ({ course: c.name, title: g.title, dueOn: g.dueOn })));
  const low = (r.courses ?? []).filter((c) => num(c.average) !== null && (num(c.average) as number) < below)
    .map((c) => ({ course: c.name, average: num(c.average) as number, letter: text(c.letter) }));
  return {
    below,
    missing: missing.sort((a, b) => b.dueOn.localeCompare(a.dueOn) || a.course.localeCompare(b.course)),
    low: low.sort((a, b) => a.average - b.average || a.course.localeCompare(b.course)),
  };
}

/** What the hourly sweep hands sis_alerts_send for one student: ids, names and averages, which it keeps only as keys. */
export function sweepItems(studentId: string, r: SisRecord) {
  return {
    studentId, schoolYear: r.schoolYear,
    missing: (r.courses ?? []).flatMap((c) => (c.grades ?? []).filter((g) => status(g) === 'missing')
      .map((g) => ({ courseId: c.sisId, course: c.name, itemId: g.sisId, title: g.title, dueOn: g.dueOn }))),
    courses: (r.courses ?? []).map((c) => ({ courseId: c.sisId, course: c.name, average: num(c.average), letter: text(c.letter) })),
  };
}
