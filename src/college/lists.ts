/**
 * College & Career's words and order: what each date kind, transcript method and status is called, a test's
 * registration line, which dates are still to come, scholarships' and grants' deadlines and who they're for, and the
 * counselors' list of students by progress. No app imports, so tests run it.
 */
import type {
  CollegeDate, CollegeDateKind, CollegeProgress, CollegeStep, CounselorOpportunity, OpportunityKind, OpportunityStatus, TranscriptMethod, TranscriptRequest,
} from '../api/college';

export const KIND_LABEL: Record<CollegeDateKind, string> = { test: 'Test', event: 'Event' };
export const OPPORTUNITY_LABEL: Record<OpportunityKind, string> = { scholarship: 'Scholarship', grant: 'Grant' };
export const MARK_LABEL: Record<OpportunityStatus, string> = { applied: 'Applied', awarded: 'Won' };
export const METHOD_LABEL: Record<TranscriptMethod, string> = { portal: 'Through the college\'s portal', email: 'By email', mail: 'By mail' };
export const STATUS_LABEL: Record<TranscriptRequest['status'], string> = { requested: 'Waiting', sent: 'Sent', cancelled: 'Called off' };
export const GRADES = [9, 10, 11, 12] as const;

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
const short = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** A test's registration: "Register by Nov 21 (5 days left)", urgent within a week; "Registration closed" after. */
export function registerLine(d: Pick<CollegeDate, 'registerBy' | 'day'>, today: string): { text: string; urgent: boolean } | null {
  if (!d.registerBy || d.day < today) return null;
  const left = daysBetween(today, d.registerBy);
  if (left < 0) return { text: 'Registration closed', urgent: false };
  const when = left === 0 ? 'today' : left === 1 ? '1 day left' : `${left} days left`;
  return { text: `Register by ${short(d.registerBy)} (${when})`, urgent: left <= 7 };
}

/** Dates still to come (soonest first) and the past ones (latest first). */
export function splitDates<T extends Pick<CollegeDate, 'day'>>(dates: T[], today: string): { ahead: T[]; past: T[] } {
  return {
    ahead: dates.filter((d) => d.day >= today).sort((a, b) => a.day.localeCompare(b.day)),
    past: dates.filter((d) => d.day < today).sort((a, b) => b.day.localeCompare(a.day)),
  };
}

/** A grade's steps and how many are done. */
export function stepsFor(steps: CollegeStep[], grade: number): { steps: CollegeStep[]; done: number } {
  const list = steps.filter((x) => x.grade === grade);
  return { steps: list, done: list.filter((x) => x.doneAt).length };
}

/** The grades in the order a student sees them: their own first, then the ones ahead, then the ones behind. */
export function gradeOrder(grade: number | null): number[] {
  const g = grade && grade >= 9 && grade <= 12 ? grade : 9;
  return [g, ...GRADES.filter((x) => x > g), ...GRADES.filter((x) => x < g).reverse()];
}

/** A scholarship's or grant's deadline: "Due Jan 16 (5 days left)", urgent within a week; "Due today"; "Closed Jan 2" once past. */
export function deadlineLine(deadline: string, today: string): { text: string; urgent: boolean; closed: boolean } {
  const left = daysBetween(today, deadline);
  if (left < 0) return { text: `Closed ${short(deadline)}`, urgent: false, closed: true };
  if (left === 0) return { text: 'Due today', urgent: true, closed: false };
  return { text: `Due ${short(deadline)} (${left === 1 ? '1 day left' : `${left} days left`})`, urgent: left <= 7, closed: false };
}

/** Still open (soonest deadline first) and closed (latest first). */
export function splitByDeadline<T extends { deadline: string }>(list: T[], today: string): { open: T[]; closed: T[] } {
  return {
    open: list.filter((o) => o.deadline >= today).sort((a, b) => a.deadline.localeCompare(b.deadline)),
    closed: list.filter((o) => o.deadline < today).sort((a, b) => b.deadline.localeCompare(a.deadline)),
  };
}

const and = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

/** Who a scholarship or grant is for: "All high schoolers", "11th and 12th grade", "Ava Reyes", "3 students". */
export function audienceLabel(o: Pick<CounselorOpportunity, 'grades' | 'forStudents' | 'students'>): string {
  if (o.forStudents) return o.students.length === 1 ? o.students[0].name : `${o.students.length} students`;
  const g = [...new Set(o.grades)].sort((a, b) => a - b);
  if (g.length === GRADES.length) return 'All high schoolers';
  return `${and(g.map((x) => `${x}th`))} grade`;
}

/** How many applied and won: "3 applied · 1 won", or "No one has applied yet". */
export function marksLine(marks: { status: OpportunityStatus }[]): string {
  if (!marks.length) return 'No one has applied yet';
  const won = marks.filter((m) => m.status === 'awarded').length;
  return [`${marks.length} applied`, won ? `${won} won` : null].filter(Boolean).join(' · ');
}

/** The counselors' Students list: all, a grade, or the students with steps left from earlier grades. */
export type ProgressFilter = 'all' | 'behind' | 9 | 10 | 11 | 12;

/** Filtered by `filter` and a name search (every word must match), in the order given. */
export function filterProgress(list: CollegeProgress[], filter: ProgressFilter, query: string): CollegeProgress[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((p) => (filter === 'all' ? true : filter === 'behind' ? p.behind > 0 : p.grade === filter)
    && words.every((w) => p.name.toLowerCase().includes(w)));
}

/** This year's part done, 0 to 1 (1 when the grade has no steps). */
export const yearShare = (p: Pick<CollegeProgress, 'done' | 'total'>) => (p.total ? Math.min(1, p.done / p.total) : 1);

/** "3 of 5 steps this year · 2 left from earlier years" (or "No login yet" for a student who can't check steps off). */
export function progressLine(p: CollegeProgress): string {
  return [
    `${p.done} of ${p.total} ${p.total === 1 ? 'step' : 'steps'} this year`,
    p.behind ? `${p.behind} left from earlier years` : null,
    p.hasLogin ? null : 'No login yet',
  ].filter(Boolean).join(' · ');
}

/** "Applied for 2 · won 1 · 1 transcript waiting", or null when there's none of it. */
export function activityLine(p: CollegeProgress): string | null {
  const parts = [
    p.applied ? `Applied for ${p.applied}` : null,
    p.awarded ? `won ${p.awarded}` : null,
    p.waiting ? `${p.waiting} ${p.waiting === 1 ? 'transcript' : 'transcripts'} waiting` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}
