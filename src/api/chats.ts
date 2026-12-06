/**
 * chats: internal API implementation. Screens import the connect facade. The class (a teacher board's parent chat),
 * team (an activity's parent chat) and Volunteer chats' read marks, mutes and unread counts (chat_marks). Sending a
 * message tells the people in the chat (app.chat_notify); these say what's new to the person and let them mute it.
 * Groups and Ask the School questions have read marks too, for Messages: every conversation a person is in
 * (`myConversations`, my_conversations).
 */
import { live, rpc } from './client';
import { current, me } from './session';
import { getUser, getGroup as mockGroup, listMyGroups as mockGroups } from './mockApi';
import { muteUntil } from '../comms/mute';
import { sampleChat } from '../boards/sample';
import { sampleTeam } from '../sports/sample';
import { familyThreadRead, teacherThreadRead } from './teachers';

export type ChatKind = 'board' | 'team' | 'volunteer';
/** What has a read mark: the chats, a Connect group and an Ask the School question. */
export type ReadKind = ChatKind | 'group' | 'question';
/** Every kind of conversation in Messages; Ask the Teacher's ('teacher': a student and a teacher; 'parents': a child's
 *  parents and a teacher) keep their own read marks. */
export type ConversationKind = ReadKind | 'teacher' | 'parents';
/** One conversation in Messages: its last message (`lastAuthor` 'You', a short name, or null when nobody's named). */
export type Conversation = {
  kind: ConversationKind; id: string; title: string; icon: string | null; about: string | null;
  lastAt: string; lastAuthor: string | null; lastBody: string; unread: number; muted: boolean;
};
/** One chat as the person sees it: whether they're in it (and get its notifications), what's new, and their mute. */
export type ChatStatus = { member: boolean; unread: number; mutedUntil: string | null };
export type ChatUnread = { kind: ChatKind; chatId: string; unread: number };

const KINDS: ChatKind[] = ['board', 'team', 'volunteer'];

// The demo keeps marks and mutes in memory; its sample chats count as new until opened.
const demoMarks = new Map<string, { readAt?: string; mutedUntil?: string | null }>();
const demoKey = (kind: ReadKind, id: string) => `${kind}:${id}`;
function demoMessages(kind: ChatKind, id: string): { authorId: string | null; createdAt: string }[] {
  if (kind === 'board') return sampleChat(id);
  if (kind === 'team') return sampleTeam(id).chat;
  return [];
}
function demoStatus(kind: ChatKind, id: string): ChatStatus {
  const mark = demoMarks.get(demoKey(kind, id)) ?? {};
  const mine = me()?.id;
  const unread = demoMessages(kind, id).filter((m) => m.authorId !== mine && (!mark.readAt || m.createdAt > mark.readAt)).length;
  return { member: true, unread, mutedUntil: mark.mutedUntil ?? null };
}

export async function chatStatus(kind: ChatKind, id: string): Promise<ChatStatus | null> {
  if (!live) return demoStatus(kind, id);
  const r = await rpc('chat_status', { p_kind: kind, p_chat: id }) as { member?: boolean; unread?: number; mutedUntil?: string | null } | null;
  return r ? { member: !!r.member, unread: Number(r.unread ?? 0), mutedUntil: r.mutedUntil ?? null } : null;
}

/** The person has read the chat up to now (its bell entries count as opened too). */
export async function markChatRead(kind: ReadKind, id: string): Promise<void> {
  if (!live) {
    const k = demoKey(kind, id);
    demoMarks.set(k, { ...demoMarks.get(k), readAt: new Date().toISOString() });
    return;
  }
  await rpc('chat_read', { p_kind: kind, p_chat: id });
}

/**
 * Mark one of Messages' conversations read without opening it (Mark as read), the same way opening it does: Ask the
 * Teacher's two kinds keep their own read marks, the rest are chat_read's.
 */
export async function markConversationRead(kind: ConversationKind, id: string): Promise<void> {
  if (kind === 'teacher') { if (live) await teacherThreadRead(id); return; }
  if (kind === 'parents') { if (live) await familyThreadRead(id); return; }
  await markChatRead(kind, id);
}

/** Keep a chat off your phone for `minutes` (null: until you turn it back on; 0: unmute). Returns when it ends. */
export async function muteChat(kind: ChatKind, id: string, minutes: number | null): Promise<string | null> {
  if (!live) {
    const k = demoKey(kind, id);
    const until = muteUntil(minutes);
    demoMarks.set(k, { ...demoMarks.get(k), mutedUntil: until });
    return until;
  }
  return rpc('chat_mute', minutes === null ? { p_kind: kind, p_chat: id } : { p_kind: kind, p_chat: id, p_minutes: minutes });
}

/** Every chat the person is in that has new messages (for the dots on the way in). */
export async function myChatUnread(): Promise<ChatUnread[]> {
  if (!live) return [];
  const rows = await rpc('my_chat_unread');
  return (rows ?? []).filter((r) => (KINDS as string[]).includes(r.kind))
    .map((r) => ({ kind: r.kind as ChatKind, chatId: r.chat_id, unread: Number(r.unread) }));
}

const shortName = (id: string | null) => {
  if (!id) return null;
  if (id === me()?.id) return 'You';
  const u = getUser(id);
  return u ? (u.lastName ? `${u.firstName} ${u.lastName[0]}.` : u.firstName) : 'Someone';
};

/** The demo's conversations: its groups, the class chat and the volleyball team's chat, with the same read marks. */
async function demoConversations(): Promise<Conversation[]> {
  const out: Conversation[] = [];
  const last = <T extends { authorId: string | null; createdAt: string }>(list: T[]) =>
    [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const chat = (kind: ChatKind, id: string, title: string, icon: string | null) => {
    const m = last(demoMessages(kind, id) as ({ authorId: string | null; createdAt: string; body: string })[]);
    const st = demoStatus(kind, id);
    if (m) out.push({ kind, id, title, icon, about: null, lastAt: m.createdAt, lastAuthor: shortName(m.authorId), lastBody: m.body,
      unread: st.unread, muted: !!st.mutedUntil && st.mutedUntil > new Date().toISOString() });
  };
  chat('board', 'demo-board-u-eng', 'Jennifer Taylor', null);
  chat('team', 'sample-vb', 'Volleyball', '🏐');
  for (const g of await mockGroups()) {
    const view = await mockGroup(g.id);
    const m = last(view.posts.filter((p) => p.status === 'published'));
    if (!m) continue;
    const readAt = demoMarks.get(demoKey('group', g.id))?.readAt;
    const mine = me()?.id;
    const unread = view.posts.filter((p) => p.status === 'published' && p.authorId !== mine && (!readAt || p.createdAt > readAt)
      && Date.now() - Date.parse(p.createdAt) < 30 * 86400_000).length;
    out.push({ kind: 'group', id: g.id, title: g.name, icon: g.icon ?? null, about: null, lastAt: m.createdAt,
      lastAuthor: shortName(m.authorId), lastBody: (m.title?.trim() || m.body), unread,
      muted: !!view.pushMutedUntil && view.pushMutedUntil > new Date().toISOString() });
  }
  return out.sort((a, b) => b.lastAt.localeCompare(a.lastAt));
}

/** Every conversation the person is in, newest first, with how many messages are new in each. */
export async function myConversations(): Promise<Conversation[]> {
  if (!live) return demoConversations();
  if (!current) return [];
  const rows = await rpc('my_conversations', {});
  return (rows ?? []).map((r) => ({
    kind: r.kind as ConversationKind, id: r.id, title: r.title ?? '', icon: r.icon ?? null, about: r.about ?? null,
    lastAt: r.last_at, lastAuthor: r.last_author ?? null, lastBody: r.last_body ?? '', unread: Number(r.unread ?? 0), muted: !!r.muted,
  }));
}
