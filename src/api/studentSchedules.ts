/**
 * Student schedules (Classes → Student schedules): internal API implementation. Screens import the connect facade.
 * A student's week is their classes' meeting times plus blocks of their own (speech, lunch, reading help) that the
 * office loads from a file (src/schedule/scheduleFile.ts reads it) or adds one by one. The database decides who reads
 * and changes them. Demo builds show a sample week and keep changes in memory.
 */
import { live, rpc } from './client';
import { current } from './session';

export type ScheduleItem = {
  kind: 'class' | 'block'; id: string; sectionId: string | null; title: string; weekdays: number[];
  start: string; end: string; place: string; with: string; withId: string | null;
};
export type StudentSchedule = { student: { id: string; name: string; grade: number | null }; canEdit: boolean; items: ScheduleItem[] };
export type ScheduleStudent = { id: string; name: string; grade: number | null; blocks: number };
export type ScheduleBlockInput = {
  id?: string | null; student: string; weekdays: number[]; start: string; end: string; activity: string; place: string;
  staff: string | null; with: string;
};
/** A row of a loaded file, as src/schedule/scheduleFile.ts reads it. */
export type ScheduleImportRow = {
  line: number; student: string;
  /** Which student, when the file or the preview says: the app's id or the student system's; '' when it doesn't. */
  id: string; birthday: string | null;
  grade: number | null; weekdays: number[]; start: string; end: string; activity: string; place: string; with: string;
};
/** What loading a file would do: who each row is, and the times of theirs it replaces. */
export type SchedulePreview = {
  students: {
    id: string; name: string; grade: number | null; lines: number[]; sameName: boolean;
    before: { title: string; weekdays: number[]; start: string; end: string }[];
  }[];
  missed: { line: number; student: string; reason: string }[];
};
export type ScheduleImportResult = { students: number; blocks: number; missed: { line: number; student: string; reason: string }[] };

// ---------- Demo data ----------

const STUDENTS: ScheduleStudent[] = [
  { id: 'u-s01', name: 'Ava Reyes', grade: 10, blocks: 2 },
  { id: 'u-s02', name: 'Liam Chen', grade: 10, blocks: 0 },
  { id: 'demo-s3', name: 'Noah Smith', grade: 10, blocks: 1 },
];
const cls = (id: string, title: string, start: string, end: string, place: string, who: string): ScheduleItem =>
  ({ kind: 'class', id, sectionId: id, title, weekdays: [1, 2, 3, 4, 5], start, end, place, with: who, withId: null });
let blocks: (ScheduleItem & { student: string })[] = [
  { student: 'u-s01', kind: 'block', id: 'demo-block-1', sectionId: null, title: 'Speech', weekdays: [2, 4], start: '10:00', end: '10:30',
    place: 'Room 110', with: 'Jessica Allen', withId: 'u-sci' },
  { student: 'u-s01', kind: 'block', id: 'demo-block-2', sectionId: null, title: 'Lunch', weekdays: [1, 2, 3, 4, 5], start: '11:30', end: '12:00',
    place: 'Cafeteria', with: '', withId: null },
  { student: 'demo-s3', kind: 'block', id: 'demo-block-3', sectionId: null, title: 'Reading help', weekdays: [1, 3, 5], start: '09:15', end: '09:45',
    place: 'Library', with: 'Grace Okafor', withId: 'u-libr' },
];
function sample(id: string): StudentSchedule {
  const s = STUDENTS.find((x) => x.id === id) ?? { id, name: 'Student', grade: null, blocks: 0 };
  const items = [
    cls('demo-c1', 'Bible 10', '08:00', '08:50', 'Room 201', 'Pastor Mark Hill'),
    cls('eng10-p3', 'English 10 – Period 3', '09:00', '09:50', 'Room 204', 'Jennifer Taylor'),
    cls('demo-c3', 'Biology', '13:00', '13:50', 'Lab 2', 'Jessica Allen'),
    ...blocks.filter((b) => b.student === id).map(({ student: _, ...b }) => b),
  ].sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
  return { student: { id: s.id, name: s.name, grade: s.grade }, canEdit: true, items };
}
const noServer = () => { throw new Error('Loading schedules needs the school server; this build is running on demo data.'); };

// ---------- Calls ----------

/** Every student, with how many blocks of their own they have. */
export async function studentSchedulesList(): Promise<ScheduleStudent[]> {
  if (!live) return STUDENTS.map((s) => ({ ...s, blocks: blocks.filter((b) => b.student === s.id).length }));
  if (!current) return [];
  return (await rpc('student_schedules_list')) as unknown as ScheduleStudent[];
}

/** One student's week: their classes and their own blocks, by the time they start. */
export async function studentSchedule(student: string): Promise<StudentSchedule> {
  if (!live) return sample(student);
  return (await rpc('student_schedule', { p_student: student })) as unknown as StudentSchedule;
}

/** The office adds or changes one of a student's blocks; returns its id. */
export async function saveScheduleBlock(b: ScheduleBlockInput): Promise<string> {
  if (!live) {
    const id = b.id ?? `demo-block-${Date.now()}`;
    blocks = [...blocks.filter((x) => x.id !== id), { student: b.student, kind: 'block', id, sectionId: null, title: b.activity, weekdays: b.weekdays,
      start: b.start, end: b.end, place: b.place, with: b.with, withId: b.staff }];
    return id;
  }
  return rpc('student_schedule_block_save', { p_id: b.id ?? null, p_student: b.student, p_weekdays: b.weekdays, p_start: b.start, p_end: b.end,
    p_activity: b.activity, p_place: b.place, p_staff: b.staff, p_with: b.staff ? '' : b.with });
}

export async function deleteScheduleBlock(id: string) {
  if (!live) { blocks = blocks.filter((b) => b.id !== id); return; }
  await rpc('student_schedule_block_delete', { p_id: id });
}

/** Which student each row is and what it would replace, before anything changes. */
export async function previewSchedules(rows: ScheduleImportRow[]): Promise<SchedulePreview> {
  if (!live) noServer();
  return (await rpc('student_schedule_preview', { p_rows: rows })) as unknown as SchedulePreview;
}

/** The office loads a file's rows: each student in it gets exactly its rows. Rows that didn't match come back. */
export async function importSchedules(rows: ScheduleImportRow[]): Promise<ScheduleImportResult> {
  if (!live) noServer();
  return (await rpc('student_schedule_import', { p_rows: rows })) as unknown as ScheduleImportResult;
}
