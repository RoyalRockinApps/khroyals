/**
 * Which Main Page tiles a person sees, and which show as staff versions. No app imports,
 * so tests run it.
 *
 * - `family: false` keeps a tile off Family accounts' page; `student: false` off students'.
 * - `withChildren` tiles (Student) are for students and people with children here: parents, and staff who are parents
 *   too; other staff don't get them.
 * - `staffOnly` tiles (Alerts) and `adminOnly` tiles (the admin portal) show only in staff view.
 * - `staffVersion` tiles (Car Line, Calendar, Forms, Ask the School) open in their staff version in staff view.
 * - `studentApp` tiles (Ask the Teacher, Assignments, Study, College & Career) are for students only; teachers reach the
 *   teacher side of the first two from Classes, and Study is the student's own. `minGrade` keeps one from younger
 *   students (College & Career: 9th grade up). `parents` opens one to parents too, on the Standard view (Ask the
 *   Teacher: they write to their children's teachers).
 * - `inStaffView: false` tiles (Student, News, Marketplace, Volunteer, Handbook) are left out of the
 *   staff view; staff find them on the Standard view.
 * - `announce` tiles (Announcements) show only in staff view, to people who send the school's notifications.
 * - Substitutes see only the tiles marked `sub` (their Sub Days and the public apps); `subOnly`
 *   tiles are theirs alone.
 *
 * In staff view the staff versions (elevated, marked in gold) come first, then the rest, each
 * group in the order the tiles are listed. Students' tiles go in their own order (`STUDENT_ORDER`), three across.
 */
export type TileRules = {
  family?: false; student?: false; inStaffView?: false; staffOnly?: true; adminOnly?: true; staffVersion?: true; studentApp?: true; sub?: true; subOnly?: true; announce?: true;
  minGrade?: number; parents?: true; withChildren?: true;
};

/**
 * `staffView`: a teacher, staff member or admin with the Main Page switch on Staff.
 * `student`: a student account. `substitute`: a Substitute account. `admin`: has admin powers.
 * `announce`: sends the school's notifications (Send notifications, push.send). `parent`: has children here (a parent
 * account, or staff who are parents too).
 */
export type Viewer = { staffView: boolean; family: boolean; admin: boolean; student?: boolean; substitute?: boolean; announce?: boolean; grade?: number | null;
  parent?: boolean };

export function visibleTiles<T extends TileRules>(tiles: T[], v: Viewer): (T & { elevated: boolean })[] {
  return tiles
    .filter((t) => (t.subOnly || v.substitute ? !!v.substitute && !!t.sub
      : v.staffView && t.inStaffView === false ? false
      : t.adminOnly ? v.staffView && v.admin
      : t.announce ? v.staffView && !!v.announce
      : t.staffOnly ? v.staffView
      : t.studentApp ? (!!v.student && (t.minGrade === undefined || (v.grade ?? -99) >= t.minGrade))
        || (!!t.parents && !!v.parent && !v.staffView && !v.family)
      : v.student ? t.student !== false
      : !(v.family && t.family === false) && !(t.withChildren && !v.parent)))
    .map((t) => ({ ...t, elevated: v.staffView && !!(t.staffOnly || t.adminOnly || t.staffVersion || t.announce) }))
    .sort((a, b) => Number(b.elevated) - Number(a.elevated));
}

/** The order of students' Main Page tiles, read left to right, three across. Tiles not named here follow, as listed. */
export const STUDENT_ORDER = ['Student', 'Activities', 'Calendar', 'Ask the Teacher', 'Assignments', 'Study', 'News', 'Handbook', 'Photos', 'Feedback',
  'College & Career', 'Tell Someone'];

export function inStudentOrder<T extends { label: string }>(tiles: T[]): T[] {
  const at = (t: T) => { const i = STUDENT_ORDER.indexOf(t.label); return i < 0 ? STUDENT_ORDER.length : i; };
  return tiles.map((t, i) => ({ t, i })).sort((a, b) => at(a.t) - at(b.t) || a.i - b.i).map((x) => x.t);
}
