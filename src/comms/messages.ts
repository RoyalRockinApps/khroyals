/**
 * Messages: every conversation the person is in (my_conversations), for the chat icon beside the bell and its screen
 * (app/messages). One list for the whole app, loaded one request at a time: when the tabs come back into view, when
 * the bell's count is asked for again (a notification arriving, the app coming back to the front, reading a chat),
 * and when the Messages screen opens.
 */
import { useEffect, useState } from 'react';
import { myConversations, type Conversation, type ConversationKind } from '../api/connect';
import { newConversations } from './conversations';

let list: Conversation[] | null = null;
const listeners = new Set<(l: Conversation[] | null) => void>();
let loading: Promise<void> | null = null;
let again = false;
let timer: ReturnType<typeof setTimeout> | null = null;

function set(l: Conversation[] | null) {
  list = l;
  listeners.forEach((f) => f(l));
}

/** Load the list now. Asked again while it loads, it loads once more afterwards. */
export function loadMessages(): Promise<void> {
  if (timer) { clearTimeout(timer); timer = null; }
  if (loading) { again = true; return loading; }
  loading = (async () => {
    do {
      again = false;
      try { set(await myConversations()); } catch { /* keep the last list */ }
    } while (again);
  })().finally(() => { loading = null; });
  return loading;
}

/** Someone signed in or out: forget the last person's list at once, then load theirs. */
export function clearMessages() {
  set(null);
  loadMessages();
}

/** Load it soon: several asks close together load it once. */
export function refreshMessages(delayMs = 2000) {
  if (timer) return;
  timer = setTimeout(() => { timer = null; loadMessages(); }, delayMs);
}

/** Show these conversations read straight away, while their marks are saved (src/comms/markRead.ts). */
export function markReadNow(items: { kind: ConversationKind; id: string }[]) {
  if (!list) return;
  const keys = new Set(items.map((c) => `${c.kind}:${c.id}`));
  set(list.map((c) => (keys.has(`${c.kind}:${c.id}`) ? { ...c, unread: 0 } : c)));
}

/** The list (null until it first loads). */
export function useConversations(): Conversation[] | null {
  const [l, setL] = useState(list);
  useEffect(() => {
    listeners.add(setL);
    setL(list);
    if (list === null) loadMessages();
    return () => { listeners.delete(setL); };
  }, []);
  return l;
}

/** For the chat icon's red count. */
export const useNewConversations = (): number => newConversations(useConversations());
