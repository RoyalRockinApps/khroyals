import { subscribeChanges } from './realtime';
import { familyThreadSchema, teacherThreadSchema, teacherSendSchema } from './schemas';
/** teachers: internal API implementation. Screens import the connect facade. */
import type { ClassStudent, FamilyContact, FamilyConversation, FamilyThread, TeacherContact, TeacherConversation, TeacherThread } from './types';
import { live, rpc, sb } from './client';
import type { Json } from './database.types';
import { current } from './session';

export async function myTeachers(): Promise<TeacherContact[]> {
  if (!live || !current) return [];
  return ((await rpc('my_teachers'))).map((r) => ({
    teacherId: r.teacher_id, teacherName: r.teacher_name, classes: r.classes, threadId: r.thread_id,
    lastMessageAt: r.last_message_at, lastBody: r.last_body, unread: !!r.unread,
  }));
}

export async function teacherConversations(studentId?: string): Promise<TeacherConversation[]> {
  if (!live || !current) return [];
  return ((await rpc('teacher_conversations', { p_student: studentId ?? null }))).map((r) => ({
    id: r.id, studentId: r.student_id, studentName: r.student_name, teacherId: r.teacher_id, teacherName: r.teacher_name,
    lastMessageAt: r.last_message_at, lastBody: r.last_body, unread: !!r.unread,
  }));
}

/** For a teacher: the students in the class sections they lead. */
export async function myClassStudents(): Promise<ClassStudent[]> {
  if (!live || !current) return [];
  return ((await rpc('my_class_students'))).map((r) => ({ studentId: r.student_id, studentName: r.student_name, grade: r.grade, classes: r.classes }));
}

export async function teacherThread(id: string): Promise<TeacherThread | null> {
  return teacherThreadSchema.parse(await rpc('teacher_thread', { p_thread: id }));
}

/** The conversation between this student and teacher, if it has started. */
export async function teacherThreadFor(studentId: string, teacherId: string): Promise<string | null> {
  return ((await rpc('teacher_thread_for', { p_student: studentId, p_teacher: teacherId })) as string | null) ?? null;
}

/** Write to the other side (it starts the conversation the first time); returns the conversation's id. */
export async function teacherSend(studentId: string, teacherId: string, body: string, files?: Json): Promise<string> {
  const args = { p_student: studentId, p_teacher: teacherId, p_body: body };
  return teacherSendSchema.parse(await rpc('teacher_send', files ? { ...args, p_files: files } : args)).thread_id;
}

export async function teacherThreadRead(id: string) { await rpc('teacher_thread_read', { p_thread: id }); }

export function subscribeTeacherMessages(onChange: () => void): () => void {
  return subscribeChanges('subscribeTeacherMessages', [{ event: '*', table: 'teacher_threads' }, { event: 'INSERT', table: 'teacher_messages' },
    { event: '*', table: 'family_threads' }, { event: 'INSERT', table: 'family_messages' }], onChange);
}

// Parents and teachers (the child isn't in these).

/** The parent–teacher conversations this person reads (as a parent, the teacher or a reviewer); `studentId` narrows to one child. */
export async function familyConversations(studentId?: string): Promise<FamilyConversation[]> {
  if (!live || !current) return [];
  return ((await rpc('family_conversations', { p_student: studentId ?? null }))).map((r) => ({
    id: r.id, studentId: r.student_id, studentName: r.student_name, teacherId: r.teacher_id, teacherName: r.teacher_name, parents: r.parents,
    lastMessageAt: r.last_message_at, lastBody: r.last_body, lastFromTeacher: !!r.last_from_teacher, unread: !!r.unread,
  }));
}

/** For a teacher: the students in their classes whose parents are in the app. */
export async function familyContacts(): Promise<FamilyContact[]> {
  if (!live || !current) return [];
  return ((await rpc('family_contacts'))).map((r) => ({ studentId: r.student_id, studentName: r.student_name, grade: r.grade, classes: r.classes, parents: r.parents }));
}

export async function familyThread(id: string): Promise<FamilyThread | null> {
  return familyThreadSchema.parse(await rpc('family_thread', { p_thread: id }));
}

/** The conversation between this child's parents and teacher, if it has started. */
export async function familyThreadFor(studentId: string, teacherId: string): Promise<string | null> {
  return ((await rpc('family_thread_for', { p_student: studentId, p_teacher: teacherId })) as string | null) ?? null;
}

/** A parent or the teacher writes (it starts the conversation the first time); returns the conversation's id. */
export async function familySend(studentId: string, teacherId: string, body: string, files?: Json): Promise<string> {
  const args = { p_student: studentId, p_teacher: teacherId, p_body: body };
  return (await rpc('family_send', files ? { ...args, p_files: files } : args)) as string;
}

export async function familyThreadRead(id: string) { await rpc('family_thread_read', { p_thread: id }); }
