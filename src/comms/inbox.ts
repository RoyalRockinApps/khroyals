/**
 * The Notifications page's list, without React Native: the notifications this
 * phone shows by itself (kept beside the school's), and where tapping any
 * notification goes. src/comms/localInbox.ts stores the list on the phone.
 */

/** A notification this phone showed (or will show) by itself. */
export type LocalNotice = {
  key: string;             // one per showing
  notificationId: string;  // expo-notifications identifier; a daily reminder reuses it
  title: string;
  body: string;
  data: Record<string, unknown>;
  showAt: string;          // when it shows: now, or later for a scheduled one
};

const KEEP = 50;
const MAX_AGE_MS = 30 * 24 * 60 * 60_000;

const at = (n: LocalNotice) => Date.parse(n.showAt);
const newestFirst = (a: LocalNotice, b: LocalNotice) => at(b) - at(a);

/** Add one. Rescheduling replaces the same notification if it hasn't shown yet; ones that showed stay. */
export function addLocal(list: LocalNotice[], n: LocalNotice, now = Date.now()): LocalNotice[] {
  return [n, ...list.filter((x) => !(x.notificationId === n.notificationId && at(x) > now))]
    .filter((x) => now - at(x) < MAX_AGE_MS)
    .sort(newestFirst)
    .slice(0, KEEP);
}

/** Without the ones too old for the page. */
export const recentLocal = (list: LocalNotice[], now = Date.now()): LocalNotice[] => list.filter((x) => now - at(x) < MAX_AGE_MS);

/** A scheduled notification was taken back before it showed. */
export function cancelLocalEntry(list: LocalNotice[], notificationId: string, now = Date.now()): LocalNotice[] {
  return list.filter((x) => !(x.notificationId === notificationId && at(x) > now));
}

/** Delete one from the Notifications page (by its key). */
export function removeLocal(list: LocalNotice[], key: string): LocalNotice[] {
  return list.filter((x) => x.key !== key);
}

/** The ones that have shown (in the last 30 days), newest first. */
export function shownLocal(list: LocalNotice[], now = Date.now()): LocalNotice[] {
  return list.filter((x) => at(x) <= now && now - at(x) < MAX_AGE_MS).sort(newestFirst);
}

/** Where tapping a notification goes, from its data (the school's and the phone's alike). */
export function notificationHref(data: Record<string, unknown> | null | undefined): string | null {
  if (!data) return null;
  if (data.alertId) return '/alerts';
  // A new account's role to approve (the office), or the answer (the person, now in).
  if (data.roleRequestId) return data.approve ? '/admin/people?filter=pending' : '/';
  if (data.carline) return '/carline';
  if (data.classAttendance) return `/attendance/${data.classAttendance}`;
  if (data.hallPassId) return '/attendance/hall-pass';
  if (data.subDays) return '/sub';
  if (data.ticketOrderId) return '/tickets';
  if (data.ticketSalesEvent) return `/tickets/manage?event=${data.ticketSalesEvent}`;
  if (data.subSchedule) return '/subs';
  if (data.children) return '/children';
  if (data.listingId) return `/market/${data.listingId}`;
  // A class, team or Volunteer chat's new messages open the chat.
  if (typeof data.chatId === 'string') {
    if (data.chat === 'board') return `/board/${data.chatId}/chat`;
    if (data.chat === 'team') return `/activities/${data.chatId}?tab=chat`;
    if (data.chat === 'volunteer') return `/volunteer/${data.chatId}?chat=1`;
  }
  // An invite that was called off: the opportunity may be private again, so the Volunteer list.
  if (data.opportunityId) return data.volunteerList ? '/volunteer' : `/volunteer/${data.opportunityId}`;
  if (data.questionId) return `/questions/${data.questionId}`;
  if (data.helpSessionId) return '/teachers/help';
  if (data.studentRecord) return '/student';
  if (data.transcriptRequestId) return data.counsel ? '/college/counsel?tab=requests' : '/college?tab=transcripts';
  // A new scholarship or grant (a parent's names the child), or a student who won one (the counselors).
  if (data.collegeOpportunityId) {
    if (data.counsel) return '/college/counsel?tab=aid';
    return typeof data.childId === 'string' ? `/college?tab=aid&child=${data.childId}` : '/college?tab=aid';
  }
  if (data.safetyReportId) return data.reports ? '/safety/reports' : '/safety';
  if (data.teacherThreadId) return `/teachers/${data.teacherThreadId}`;
  if (data.familyThreadId) return `/teachers/${data.familyThreadId}?family=1`;
  if (data.assignmentId) return '/assignments';
  if (data.formId) return `/forms/${data.formId}`;
  if (data.folderNoteId) return `/forms/note/${data.folderNoteId}`;
  if (data.parentNoteId) return `/forms/from-parent/${data.parentNoteId}`;
  if (data.albumId) return `/photos/${data.albumId}`;
  if (data.photos) return '/photos';
  if (data.contentReportId) return '/reports';
  if (data.mfaResetId) return '/admin/resets';
  if (data.mfaReset) return '/profile';
  if (data.feedbackId) return `/feedback/${data.feedbackId}`;
  if (data.absenceId) return '/forms/excused-absence';
  if (data.lunchVisitId) return '/lunch';
  // An announcement opens its link (a screen in the app), else the announcement itself.
  if (data.announcementId) return typeof data.link === 'string' && /^\/[A-Za-z]/.test(data.link) ? data.link : `/announcement/${data.announcementId}`;
  if (data.boardId) return `/board/${data.boardId}${data.boardPostId ? '?show=news' : ''}`;
  if (data.sportId && data.bulletinId) return `/activities/${data.sportId}?tab=board`;
  if (data.sportId) return `/activities/${data.sportId}`;
  if (data.groupId) return `/group/${data.groupId}`;
  return null;
}
