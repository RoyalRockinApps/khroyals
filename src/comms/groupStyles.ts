/**
 * Every group style reads like a chat (src/comms/GroupChat.tsx); these are the few words and kinds that still differ by
 * style. Who may post, reply, ask and answer comes from the group's permissions (src/comms/presets.ts).
 */
import type { GroupMode, Post } from './types';

/** What a new post is in each style (forum threads and announcements stay what they were, so notifications don't change). */
export const POST_KIND: Record<GroupMode, Post['kind']> = { chat: 'message', forum: 'thread', broadcast: 'announcement', qa: 'thread' };

/** The message box's hint: "Message Room Parents", "Announce to Royals Announcements". */
export function boxHint(mode: GroupMode, name: string, asking: boolean): string {
  if (asking) return 'Ask a question…';
  return mode === 'chat' ? `Message ${name}` : mode === 'broadcast' ? `Announce to ${name}` : `Post to ${name}`;
}

/** What an empty group says: what's missing, and a nudge only for people who may write there. */
export function emptyNote(mode: GroupMode, canWrite: boolean): string {
  const [none, nudge] = {
    chat: ['No messages yet.', 'Say hello!'],
    forum: ['Nothing posted yet.', 'Start a conversation!'],
    broadcast: ['No announcements yet.', ''],
    qa: ['No questions yet.', 'Ask the first one!'],
  }[mode];
  return canWrite && nudge ? `${none} ${nudge}` : none;
}

/** In Q&A, a question's replies are its answers. */
export const answered = (mode: GroupMode, p: Pick<Post, 'kind'>) => mode === 'qa' && p.kind === 'question';

/** "1 reply", "3 answers". */
export const repliesLabel = (n: number, answers: boolean) =>
  `${n} ${answers ? (n === 1 ? 'answer' : 'answers') : (n === 1 ? 'reply' : 'replies')}`;

/**
 * Discussion Boards and Q&A questions are about the replies, so a post there with none yet shows Reply (or Answer) under
 * it to whoever may write one; in a chat, replying is in the long press.
 */
export const offersFirstReply = (mode: GroupMode, p: Pick<Post, 'kind'>) => mode === 'forum' || answered(mode, p);
