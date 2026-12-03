/**
 * The chat on screen right now (a class, team or Volunteer chat, or a group), so a push about it doesn't pop up while the
 * person is reading it: the message shows in the chat itself, and the chat marks itself read (`useChatStatus`,
 * `useMarkRead`). For a group that's only its new posts: replies sit behind a long press in Group Chat, and a notice the
 * school sends to a group's members isn't in the group at all, so those still pop up. Alerts and announcements always do.
 */
let open: string | null = null;

const key = (kind: string, id: string) => `${kind}:${id}`;

/** The person is reading this chat (or group); the returned function says they've left it. */
export function setOpenChat(kind: string, id: string): () => void {
  const k = key(kind, id);
  open = k;
  return () => { if (open === k) open = null; };
}

/** Is this notification (its `data`) about the chat or group on screen? */
export function aboutOpenChat(data: unknown): boolean {
  if (!open) return false;
  const d = data as Record<string, unknown> | null | undefined;
  if (!d || d.alertId || d.announcementId || d.level) return false;
  if (typeof d.chat === 'string' && typeof d.chatId === 'string') return key(d.chat, d.chatId) === open;
  // A new post in the group on screen (not a reply, and not a notice sent to its members).
  return typeof d.groupId === 'string' && typeof d.postId === 'string' && !d.commentId && !d.reply && key('group', d.groupId) === open;
}
