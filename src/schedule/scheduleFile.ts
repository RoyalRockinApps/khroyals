/**
 * Student schedules from a file (Classes → Student schedules → Load a file): a spreadsheet saved as CSV (or
 * tab-separated), a row per time a student is somewhere, with a header row naming the columns:
 *
 *   Student, Grade, Days, Start, End, What, Where, With
 *   Ava Reyes, 10, Tue/Thu, 10:00 AM, 10:30 AM, Speech, Room 110, Mrs. Allen
 *
 * Columns may be in any order and go by other names (First + Last for Student, Room for Where, Teacher for With, a
 * Time column holding "10:00–10:30"); Grade and Where and With may be left out. Two students can share a name, so a
 * Birthday or Student ID column says which one (the grade often does too): a grade or birthday that can't be read is a
 * problem, never taken as blank. Days read like "Mon, Wed, Fri", "MWF",
 * "TTh", "Mon–Thu" or "Every day"; times like "1:00 PM", "13:00" or "1pm" (one without AM or PM from 1:00 to 6:59 is
 * the afternoon, as in a school day). Each row keeps its row number in the spreadsheet (the header is row 1), so
 * problems point at it. No app imports, so tests run it.
 */
import type { ScheduleImportRow, SchedulePreview } from '../api/studentSchedules';
import { parseDay } from '../devotion/verseFile';
import { csvRows, extOf } from '../study/cardFile';

/** The most text read from a file: a whole school's year of rows. */
export const SCHEDULE_FILE_MAX_KB = 2048;
export const SCHEDULE_FILE_EXTS = ['csv', 'tsv', 'txt'] as const;

export type ScheduleFileRow = ScheduleImportRow & { problem: string | null };
export type ScheduleFile = {
  rows: ScheduleFileRow[];
  /** Columns the file needs but has no header for, in words ("Days"); nothing is loaded while any are missing. */
  missing: string[];
};

/** Header names for each column, squashed (lowercase letters only). */
const HEADS: Record<string, string[]> = {
  student: ['student', 'studentname', 'name', 'fullname', 'studentfullname'],
  first: ['first', 'firstname', 'studentfirstname', 'givenname'],
  last: ['last', 'lastname', 'studentlastname', 'surname', 'familyname'],
  grade: ['grade', 'gr', 'gradelevel', 'grd'],
  id: ['studentid', 'id', 'studentnumber', 'studentno', 'sisid'],
  birthday: ['birthday', 'birthdate', 'dob', 'dateofbirth'],
  days: ['days', 'day', 'weekdays', 'weekday', 'when', 'meets'],
  start: ['start', 'starttime', 'starts', 'begin', 'begins', 'from', 'timein'],
  end: ['end', 'endtime', 'ends', 'finish', 'until', 'to', 'timeout'],
  time: ['time', 'times', 'hours'],
  activity: ['what', 'activity', 'class', 'course', 'subject', 'service', 'block', 'session', 'description'],
  place: ['where', 'place', 'room', 'location'],
  with: ['with', 'who', 'teacher', 'staff', 'provider', 'adult', 'staffemail', 'teacheremail', 'email'],
};
const squash = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');
const flat = (cell: string | undefined) => (cell ?? '').replace(/[\t\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();

/** The separator in a spreadsheet file: a tab, or else whichever of comma and semicolon its first line has more of. */
function separatorOf(text: string, ext: string): string {
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  if (ext === 'tsv' || first.includes('\t')) return '\t';
  const count = (ch: string) => first.split(ch).length - 1;
  return count(';') > count(',') ? ';' : ',';
}

const DAY_NAMES: Record<string, number> = {
  m: 1, mo: 1, mon: 1, monday: 1, t: 2, tu: 2, tue: 2, tues: 2, tuesday: 2, w: 3, we: 3, wed: 3, weds: 3, wednesday: 3,
  r: 4, th: 4, thu: 4, thur: 4, thurs: 4, thursday: 4, f: 5, fr: 5, fri: 5, friday: 5,
};

/** A day name or letters run together ("mwf", "tth", "mtwrf") as weekdays, or null. */
function dayWord(word: string): number[] | null {
  const w = word.replace(/days$/, 'day');
  if (DAY_NAMES[w]) return [DAY_NAMES[w]];
  if (/^[1-5]$/.test(w)) return [Number(w)];
  const out: number[] = [];
  for (let i = 0; i < w.length;) {
    const two = w.slice(i, i + 2);
    if (two === 'th' || two === 'tu') { out.push(two === 'th' ? 4 : 2); i += 2; continue; }
    const d = { m: 1, t: 2, w: 3, r: 4, f: 5 }[w[i]];
    if (!d) return null;
    out.push(d); i += 1;
  }
  return out.length ? out : null;
}

/** "Mon, Wed & Fri", "MWF", "TTh", "Mon–Thu", "Every day" → [1, 3, 5] (1 Monday … 5 Friday), or null. */
export function parseDays(text: string): number[] | null {
  const s = text.toLowerCase().replace(/[–—]/g, '-').replace(/\s*-\s*/g, '-').trim();
  if (!s) return null;
  if (/^(every ?day|daily|all ?days?|all|weekdays|school ?days|m-f|mon-fri|monday-friday)$/.test(s)) return [1, 2, 3, 4, 5];
  const days = new Set<number>();
  for (const word of s.replace(/\band\b|[&+,/;.]/g, ' ').split(/\s+/).filter(Boolean)) {
    const range = word.split('-');
    if (range.length === 2) {
      const [a, b] = range.map((x) => dayWord(x));
      if (!a || !b || a.length !== 1 || b.length !== 1 || a[0] > b[0]) return null;
      for (let d = a[0]; d <= b[0]; d++) days.add(d);
    } else {
      const d = range.length === 1 ? dayWord(word) : null;
      if (!d) return null;
      d.forEach((x) => days.add(x));
    }
  }
  return days.size ? [...days].sort() : null;
}

/** "1:00 PM", "1pm", "13:00", "13:00:00", "9:05" → "HH:MM" (24-hour), or null. Without AM/PM, 1:00–6:59 is the afternoon. */
export function parseTime(text: string): string | null {
  const m = /^(\d{1,2})(?:[:.](\d{2}))?(?::\d{2})?\s*([ap])?\.?\s*m?\.?$/i.exec(text.trim());
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? '0');
  const ap = m[3]?.toLowerCase();
  if (min > 59 || h > 23 || (ap && (h < 1 || h > 12))) return null;
  if (!m[2] && !ap) return null;   // a bare number isn't a time
  if (ap === 'p' && h < 12) h += 12;
  else if (ap === 'a' && h === 12) h = 0;
  else if (!ap && h >= 1 && h <= 6) h += 12;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/** "10:00–10:30 AM", "1-1:30 pm" → [start, end]; an AM/PM at the end counts for both when the start has none. */
export function parseTimeRange(text: string): [string, string] | null {
  const parts = text.replace(/[–—]/g, '-').split(/\s*(?:-|\bto\b)\s*/i).filter(Boolean);
  if (parts.length !== 2) return null;
  const end = parseTime(parts[1]);
  if (!end) return null;
  if (/[ap]\.?\s*m?\.?\s*$/i.test(parts[0])) { const start = parseTime(parts[0]); return start ? [start, end] : null; }
  // "11:30–12:15 PM": the end's PM would make the start 11:30 at night, so then it's the morning.
  const bare = /[:.]/.test(parts[0]) ? parts[0] : `${parts[0]}:00`;
  const tail = /([ap])\.?\s*m?\.?\s*$/i.exec(parts[1])?.[1] ?? '';
  let start = parseTime(tail ? `${bare} ${tail}m` : bare);
  if (start && start > end) start = parseTime(`${bare} am`);
  return start ? [start, end] : null;
}

/** "10", "10th", "Grade 10", "K", "K4", "Kindergarten" → the grade number the school uses (K2 -3 … K 0), or null. */
export function parseGrade(text: string): number | null {
  const s = text.toLowerCase().trim().replace(/^gr(ade)?\b\.?\s*/, '').replace(/\s*grade$/, '').trim();
  const kinder = /^k(?:g|indergarten|[\s-]?([2-5]))?$/.exec(s);
  if (kinder) return kinder[1] ? Number(kinder[1]) - 5 : 0;
  // "1.0" is how a spreadsheet writes the number 1; anything else around the number ("1-2", "10/11") isn't a grade.
  const n = /^(\d{1,2})(?:\.0+|\s?(?:st|nd|rd|th))?$/.exec(s);
  return n && Number(n[1]) >= 1 && Number(n[1]) <= 12 ? Number(n[1]) : null;
}

/** A schedule file's rows, each with what's wrong with it (or null), and the columns it's missing. `today`: YYYY-MM-DD. */
export function readScheduleFile(name: string, content: string, today = new Date().toISOString().slice(0, 10)): ScheduleFile {
  const text = content.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const table = csvRows(text, separatorOf(text, extOf(name))).map((r) => r.map(flat));
  const headAt = table.findIndex((r) => r.some(Boolean));
  if (headAt < 0) return { rows: [], missing: ['Student', 'Days', 'Start', 'End', 'What'] };
  const head = table[headAt].map(squash);
  const col: Record<string, number> = {};
  for (const [key, names] of Object.entries(HEADS)) {
    const i = head.findIndex((h, at) => names.includes(h) && !Object.values(col).includes(at));
    if (i >= 0) col[key] = i;
  }
  const missing = [
    col.student === undefined && !(col.first !== undefined && col.last !== undefined) && 'Student',
    col.days === undefined && 'Days',
    col.start === undefined && col.time === undefined && 'Start',
    col.end === undefined && col.time === undefined && 'End',
    col.activity === undefined && 'What',
  ].filter((x): x is string => !!x);
  if (missing.length) return { rows: [], missing };

  const cell = (r: string[], key: string) => (col[key] === undefined ? '' : r[col[key]] ?? '');
  const rows: ScheduleFileRow[] = [];
  table.forEach((r, i) => {
    if (i <= headAt || !r.some(Boolean)) return;
    const student = cell(r, 'student') || [cell(r, 'first'), cell(r, 'last')].filter(Boolean).join(' ');
    const days = parseDays(cell(r, 'days'));
    const range = col.start === undefined || col.end === undefined ? parseTimeRange(cell(r, 'time')) : null;
    const start = range?.[0] ?? parseTime(cell(r, 'start'));
    const end = range?.[1] ?? parseTime(cell(r, 'end'));
    const activity = cell(r, 'activity');
    const grade = parseGrade(cell(r, 'grade'));
    // Without a year the date reads as the next one, so a birthday that isn't behind us wasn't understood.
    const day = parseDay(cell(r, 'birthday'), today);
    const birthday = day && day < today ? day : null;
    const problem = !student ? 'No student named'
      : grade === null && cell(r, 'grade') ? `Grade not understood: “${cell(r, 'grade')}”`
      : birthday === null && cell(r, 'birthday') ? `Birthday not understood: “${cell(r, 'birthday')}”`
      : !days ? `Days not understood: “${cell(r, 'days')}”`
      : !start || !end ? 'Times not understood'
      : end <= start ? 'It ends before it starts'
      : !activity ? 'Say what it is (the What column)'
      : activity.length > 60 ? 'What it is runs over 60 characters'
      : cell(r, 'place').length > 40 ? 'The place runs over 40 characters'
      : cell(r, 'with').length > 60 ? 'Who it’s with runs over 60 characters'
      : null;
    rows.push({ line: i + 1, student, id: cell(r, 'id'), grade, birthday, weekdays: days ?? [], start: start ?? '', end: end ?? '',
      activity, place: cell(r, 'place'), with: cell(r, 'with'), problem });
  });
  return { rows, missing };
}

/** The rows to send (without their problems), and how many students they cover. */
export function rowsToLoad(file: ScheduleFile): { rows: ScheduleImportRow[]; students: number } {
  const rows = file.rows.filter((r) => !r.problem).map(({ problem: _, ...r }) => r);
  return { rows, students: new Set(rows.map((r) => `${r.student.toLowerCase().replace(/[^a-z]/g, '')}|${r.grade ?? ''}`)).size };
}

/** The rows to load after the preview: the ones it matched, each with its student's id, so nobody else can be touched. */
export function matchedRows(rows: ScheduleImportRow[], preview: Pick<SchedulePreview, 'students'>): ScheduleImportRow[] {
  const at = new Map(preview.students.flatMap((s) => s.lines.map((line) => [line, s.id] as const)));
  return rows.flatMap((r) => (at.has(r.line) ? [{ ...r, id: at.get(r.line)! }] : []));
}

/** The order the preview is read in: students who share a name, then those whose times are replaced, then the rest. */
export function previewOrder(students: SchedulePreview['students']): SchedulePreview['students'] {
  const rank = (s: SchedulePreview['students'][number]) => (s.sameName ? 0 : s.before.length ? 1 : 2);
  return [...students].sort((a, b) => rank(a) - rank(b));
}
