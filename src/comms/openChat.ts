/**
 * The chat on screen right now (class, team or Volunteer), so a push about it doesn't pop up while the person is
 * reading it: the message shows in the chat itself, and the chat marks its bell entry read (`useChatStatus`).
 */
let open: string | null = null;

const key = (kind: string, id: string) => `${kind}:${id}`;

/** The person is reading this chat; the returned function says they've left it. */
export function setOpenChat(kind: string, id: string): () => void {
  const k = key(kind, id);
  open = k;
  return () => { if (open === k) open = null; };
}

/** Is this notification (its `data`) about the chat on screen? */
export function aboutOpenChat(data: unknown): boolean {
  const d = data as { chat?: unknown; chatId?: unknown } | null | undefined;
  return !!open && typeof d?.chat === 'string' && typeof d?.chatId === 'string' && key(d.chat, d.chatId) === open;
}
