/**
 * Mark as read without opening: Messages' Mark all read and a conversation's long press, and the same on the Connect
 * tab's groups. Each is marked the way opening it would (`markConversationRead`, so its notifications count as opened
 * too); the list shows them read at once, then it and the bell's count reload from the server.
 */
import { markConversationRead, type ConversationKind } from '../api/connect';
import { loadMessages, markReadNow } from './messages';
import { refreshUnread } from './unread';

export async function markRead(items: { kind: ConversationKind; id: string }[]): Promise<void> {
  if (!items.length) return;
  markReadNow(items);
  const done = await Promise.allSettled(items.map((c) => markConversationRead(c.kind, c.id)));
  refreshUnread();
  await loadMessages();
  const failed = done.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failed) throw failed.reason;
}
