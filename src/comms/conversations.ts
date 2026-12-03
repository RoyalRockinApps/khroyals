/**
 * Messages' conversations as the screens show them (src/comms/messages.ts keeps the list): where each opens, its kind
 * and picture, when its last message came and how many have something new.
 */
import type { Conversation, ConversationKind } from '../api/chats';
import { dayLabel, timeLabel } from './chatRuns';

/** How many conversations have something new (muted ones don't count, like their pushes). */
export const newConversations = (l: Conversation[] | null): number => (l ?? []).filter((c) => c.unread > 0 && !c.muted).length;

/** Where a conversation opens: the chat, thread or question itself. */
export function conversationHref(c: { kind: ConversationKind; id: string }): string {
  switch (c.kind) {
    case 'group': return `/group/${c.id}`;
    case 'board': return `/board/${c.id}/chat`;
    case 'team': return `/activities/${c.id}?tab=chat`;
    case 'volunteer': return `/volunteer/${c.id}?chat=1`;
    case 'teacher': return `/teachers/${c.id}`;
    case 'parents': return `/teachers/${c.id}?family=1`;
    case 'question': return `/questions/${c.id}`;
  }
}

/** What kind of conversation it is, under its title. */
export const KIND_LABEL: Record<ConversationKind, string> = {
  group: 'Group', board: 'Class parent chat', team: 'Team parent chat', volunteer: 'Volunteer chat',
  teacher: 'Ask the Teacher', parents: 'Parents & teacher', question: 'Ask the School',
};

/** Its picture when it has none of its own (groups and activities do). */
export const KIND_ICON: Record<ConversationKind, string> = {
  group: '👥', board: '📌', team: '🏅', volunteer: '🙋', teacher: '🍎', parents: '👪', question: '❓',
};

/** When its last message came: "4:30 PM" today, "Yesterday", "Mon" this week, then "Nov 30". */
export function whenLabel(iso: string, now = new Date()): string {
  const day = dayLabel(iso, now);
  if (day === 'Today') return timeLabel(iso);
  if (day === 'Yesterday') return day;
  const d = new Date(iso);
  if (now.getTime() - d.getTime() < 6 * 86_400_000) return d.toLocaleDateString('en-US', { weekday: 'short' });
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' as const } : {}) });
}

/** One way to start a conversation from Messages' + (the screen that starts it). */
export type NewMessageChoice = { key: 'teacher' | 'students' | 'parents' | 'children' | 'school'; label: string; icon: string; href: string };

/**
 * What the + on Messages offers this person: the ways they can start a conversation, each opening the screen that
 * starts it. Students write to their teachers; teachers (people who lead a class section) to a student or a student's
 * parents; parents to their children's teachers; anyone but Family accounts and substitutes asks the school. Nothing
 * for Family accounts, substitutes or accounts waiting for approval.
 */
export function newMessageChoices(p: { schoolRole: string; pending?: boolean } | null, has: { children: number; sections: number }): NewMessageChoice[] {
  if (!p || p.pending || p.schoolRole === 'family' || p.schoolRole === 'substitute') return [];
  const out: NewMessageChoice[] = [];
  if (p.schoolRole === 'student') out.push({ key: 'teacher', label: 'A teacher', icon: 'school-outline', href: '/teachers' });
  else {
    if (has.sections > 0) {
      out.push({ key: 'students', label: 'A student in your classes', icon: 'person-outline', href: '/teachers?show=students' });
      out.push({ key: 'parents', label: "A student's parents", icon: 'people-outline', href: '/teachers?show=parents' });
    }
    if (has.children > 0) out.push({ key: 'children', label: "Your child's teacher", icon: 'school-outline', href: '/teachers?show=children' });
  }
  out.push({ key: 'school', label: 'Ask the School', icon: 'help-circle-outline', href: '/questions/new' });
  return out;
}
