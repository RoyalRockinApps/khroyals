/**
 * Hall Pass (Classes → Hall Pass): internal API implementation. Screens import the connect facade.
 * A teacher sends a student checked in to their class to another teacher or staff member; both see a timer until the
 * other confirms the student arrived. The database decides who may (supabase/migrations/…_hall_pass.sql).
 * Demo builds keep their passes in memory, so the screens can be tried.
 */
import { live, rpc } from './client';
import { current } from './session';

/** Where a student's schedule says they should be (a class or a block of their own). */
export type ScheduleSpot = { title: string; start: string; end: string; place: string; with: string; withId: string | null };

export type HallPass = {
  id: string; studentId: string; student: string; grade: number | null;
  fromId: string; from: string; toId: string; to: string;
  /** The class they left, when there is one. */
  section: string | null;
  place: string; note: string; minutes: number;
  /** Why they went, when it's to the school nurse (src/hallPass/nurse.ts keys). */
  reasons: string[];
  /** It went to the school nurse. */
  toNurse: boolean;
  sentAt: string; arrivedAt: string | null; cancelledAt: string | null; cancelledBy: string | null;
  /** Still on the way (today's, not arrived or called off). */
  open: boolean;
  /** Sent by this person, to them, or (the office) neither. */
  direction: 'out' | 'in' | 'office';
};

/** A student this person can send now: checked in to one of their classes today, or handed to them on a pass. */
export type HallPassStudent = {
  id: string; name: string; grade: number | null; sectionId: string | null; section: string | null;
  /** They came on a hall pass (not on a class's roll). */
  handed: boolean;
  /** Who they're on the way to, when they're on a pass now. */
  onPass: string | null;
  where: { now: ScheduleSpot | null; next: ScheduleSpot | null };
};

/** `nurse`: the school nurse (the office marks who), listed first. */
export type HallPassPerson = { id: string; name: string; role: string; nurse: boolean };
/** `reasons`: why, for a pass to the school nurse (at least one, or a note). */
export type HallPassInput = { student: string; to: string; place: string; note: string; minutes: number; reasons: string[] };
/** A teacher or staff member, and whether they're the school nurse (the office's list). */
export type NurseChoice = { id: string; name: string; role: string; on: boolean };

/** Today's passes and the server's clock (timers count from `sentAt` against it). */
export type HallPassList = { now: string; passes: HallPass[] };

// ---------- Demo data ----------

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const spot = (title: string, start: string, end: string, place: string, who: string, withId: string | null = null): ScheduleSpot =>
  ({ title, start, end, place, with: who, withId });

const DEMO_STUDENTS: HallPassStudent[] = [
  { id: 'u-s01', name: 'Ava Reyes', grade: 10, sectionId: 'eng10-p3', section: 'English 10 – Period 3', handed: false, onPass: null,
    where: { now: spot('English 10 – Period 3', '09:00', '09:50', 'Room 204', 'Jennifer Taylor', 'u-eng'),
      next: spot('Speech', '10:00', '10:30', 'Room 110', 'Jessica Allen', 'u-sci') } },
  { id: 'u-s02', name: 'Liam Chen', grade: 10, sectionId: 'eng10-p3', section: 'English 10 – Period 3', handed: false, onPass: null,
    where: { now: spot('English 10 – Period 3', '09:00', '09:50', 'Room 204', 'Jennifer Taylor', 'u-eng'), next: null } },
  { id: 'demo-s3', name: 'Noah Smith', grade: 10, sectionId: 'eng10-p3', section: 'English 10 – Period 3', handed: false, onPass: null,
    where: { now: spot('Reading help', '09:15', '09:45', 'Library', 'Grace Okafor', 'u-libr'), next: null } },
];
const DEMO_PEOPLE: HallPassPerson[] = [
  { id: 'u-nurse', name: 'Ellen Hayes', role: 'staff', nurse: true },
  { id: 'u-sci', name: 'Jessica Allen', role: 'teacher', nurse: false },
  { id: 'u-couns', name: 'Robert Walker', role: 'staff', nurse: false },
  { id: 'u-libr', name: 'Grace Okafor', role: 'staff', nurse: false },
  { id: 'u-admin', name: 'Maria Garcia', role: 'admin', nurse: false },
];
const demoPass = (p: Partial<HallPass> & Pick<HallPass, 'id' | 'studentId' | 'student' | 'toId' | 'to' | 'fromId' | 'from' | 'sentAt' | 'direction'>): HallPass => ({
  grade: 10, section: 'English 10 – Period 3', place: '', note: '', minutes: 5, reasons: [], toNurse: false, arrivedAt: null, cancelledAt: null, cancelledBy: null, open: true, ...p,
});
let demo: HallPass[] | null = null;
function demoPasses(): HallPass[] {
  demo ??= [
    demoPass({ id: 'demo-pass-1', studentId: 'demo-s9', student: 'Mia Johnson', fromId: 'u-sci', from: 'Jessica Allen', toId: 'u-eng', to: 'Jennifer Taylor',
      section: 'Biology – Period 2', place: 'Room 204', note: 'Make-up quiz', minutes: 4, sentAt: ago(2), direction: 'in' }),
    demoPass({ id: 'demo-pass-2', studentId: 'demo-s4', student: 'Ella Davis', fromId: 'u-eng', from: 'Jennifer Taylor', toId: 'u-couns', to: 'Robert Walker',
      place: 'Counseling office', minutes: 3, sentAt: ago(6), direction: 'out' }),
    demoPass({ id: 'demo-pass-3', studentId: 'demo-s5', student: 'Sam Lee', fromId: 'u-eng', from: 'Jennifer Taylor', toId: 'u-libr', to: 'Grace Okafor',
      place: 'Library', minutes: 5, sentAt: ago(48), arrivedAt: ago(45), open: false, direction: 'out' }),
    demoPass({ id: 'demo-pass-4', studentId: 'demo-s6', student: 'Owen Wright', fromId: 'u-eng', from: 'Jennifer Taylor', toId: 'u-nurse', to: 'Ellen Hayes',
      place: 'Nurse’s office', minutes: 3, reasons: ['headache', 'upset_stomach'], toNurse: true, sentAt: ago(90), arrivedAt: ago(87), open: false, direction: 'out' }),
  ];
  return demo;
}
const find = (id: string) => demoPasses().find((p) => p.id === id);

// ---------- Calls ----------

/** Today's hall passes this person sent or was sent: on the way first (the longest out on top), then the rest. */
export async function hallPassesMine(): Promise<HallPassList> {
  if (!live) return { now: new Date().toISOString(), passes: [...demoPasses()].sort(byOpen) };
  if (!current) return { now: new Date().toISOString(), passes: [] };
  return (await rpc('hall_passes_mine')) as unknown as HallPassList;
}

function byOpen(a: HallPass, b: HallPass) {
  if (a.open !== b.open) return a.open ? -1 : 1;
  return a.open ? a.sentAt.localeCompare(b.sentAt) : (b.arrivedAt ?? b.cancelledAt ?? b.sentAt).localeCompare(a.arrivedAt ?? a.cancelledAt ?? a.sentAt);
}

/** The students this person can send now, with where their schedule says they should be. */
export async function hallPassStudents(): Promise<HallPassStudent[]> {
  if (!live) {
    const on = new Map(demoPasses().filter((p) => p.open).map((p) => [p.studentId, p.to]));
    return DEMO_STUDENTS.map((s) => ({ ...s, onPass: on.get(s.id) ?? null }));
  }
  return (await rpc('hall_pass_students')) as unknown as HallPassStudent[];
}

/** Who a hall pass can go to: teachers, staff and admins, and substitutes on duty now (names only). */
export async function hallPassPeople(): Promise<HallPassPerson[]> {
  if (!live) return DEMO_PEOPLE;
  return (await rpc('hall_pass_people')) as unknown as HallPassPerson[];
}

/** Send a student; the other person is told at once. Returns the pass's id. */
export async function sendHallPass(h: HallPassInput): Promise<string> {
  if (!live) {
    const s = DEMO_STUDENTS.find((x) => x.id === h.student);
    const to = DEMO_PEOPLE.find((x) => x.id === h.to);
    if (!s || !to) throw new Error('Choose a student and who they’re going to.');
    if (demoPasses().some((p) => p.open && p.studentId === s.id)) throw new Error(`They’re already on a hall pass.`);
    if (!to.nurse && h.reasons.length) throw new Error('Reasons are for a hall pass to the school nurse.');
    if (to.nurse && !h.reasons.length && !h.note.trim()) throw new Error('Tell the nurse why they’re coming: choose a reason or write a note.');
    const id = `demo-pass-${Date.now()}`;
    demoPasses().unshift(demoPass({ id, studentId: s.id, student: s.name, fromId: 'u-eng', from: 'Jennifer Taylor', toId: to.id, to: to.name,
      section: s.section, place: h.place, note: h.note, minutes: h.minutes, reasons: h.reasons, toNurse: to.nurse, sentAt: new Date().toISOString(), direction: 'out' }));
    return id;
  }
  return rpc('hall_pass_send', { p_student: h.student, p_to: h.to, p_place: h.place, p_note: h.note, p_minutes: h.minutes, p_reasons: h.reasons });
}

/** The office: every teacher and staff member, and whether they're the school nurse. */
export async function nurseChoices(): Promise<NurseChoice[]> {
  if (!live) return DEMO_PEOPLE.filter((p) => p.role !== 'substitute').map((p) => ({ id: p.id, name: p.name, role: p.role, on: p.nurse }));
  return (await rpc('hall_pass_nurses')) as unknown as NurseChoice[];
}

/** The office: mark someone as the school nurse, or not. */
export async function setNurse(userId: string, on: boolean) {
  if (!live) { const p = DEMO_PEOPLE.find((x) => x.id === userId); if (p) p.nurse = on; return; }
  await rpc('hall_pass_set_nurse', { p_user: userId, p_on: on });
}

/** The person they went to confirms they arrived; the sender is told. */
export async function hallPassArrived(id: string) {
  if (!live) { const p = find(id); if (p) Object.assign(p, { arrivedAt: new Date().toISOString(), open: false }); return; }
  await rpc('hall_pass_arrived', { p_id: id });
}

/** The sender calls it off (they never left, or came back); the other person is told. */
export async function cancelHallPass(id: string) {
  if (!live) { const p = find(id); if (p) Object.assign(p, { cancelledAt: new Date().toISOString(), cancelledBy: p.from, open: false }); return; }
  await rpc('hall_pass_cancel', { p_id: id });
}
