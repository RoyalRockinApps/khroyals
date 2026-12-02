/**
 * How a chat is laid out, worked out from its messages (oldest first): a line for each new day, and runs of messages one
 * person sent close together, so their name and the time show once at the top of a run and the bubble's tail and their
 * picture only beside its last message. No app imports, so tests run it (tests/chat.test.ts).
 */

export type ChatItem = { id: string; authorId: string | null; createdAt: string };

export type ChatRow<M extends ChatItem> =
  | { kind: 'day'; key: string; label: string }
  | { kind: 'message'; key: string; m: M; first: boolean; last: boolean };

/** A person's messages within this many minutes of their last one stay in one run. */
export const RUN_MINUTES = 5;

const dayKey = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** "Today", "Yesterday", the weekday within the last week, else "Mon, Nov 30" (with the year when it isn't this one). */
export function dayLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const days = Math.round((midnight(now) - midnight(d)) / 86_400_000);   // rounded: a day can be 23 or 25 hours
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days > 1 && days < 7) return d.toLocaleDateString('en-US', { weekday: 'long' });
  return d.toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' as const } : {}),
  });
}

/** "4:30 PM". */
export const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

/** Whether `b` carries on `a`'s run: the same person (never an anonymous one), the same day, a few minutes later. */
function sameRun(a: ChatItem, b: ChatItem) {
  if (a.authorId == null || a.authorId !== b.authorId || dayKey(a.createdAt) !== dayKey(b.createdAt)) return false;
  const gap = +new Date(b.createdAt) - +new Date(a.createdAt);
  return gap >= 0 && gap <= RUN_MINUTES * 60_000;
}

/** The rows to draw, top to bottom: day lines and messages, each message marked as the first and/or last of its run. */
export function chatRows<M extends ChatItem>(messages: M[], now = new Date()): ChatRow<M>[] {
  const rows: ChatRow<M>[] = [];
  messages.forEach((m, i) => {
    const prev = messages[i - 1];
    const next = messages[i + 1];
    const newDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt);
    if (newDay) rows.push({ kind: 'day', key: `day:${dayKey(m.createdAt)}`, label: dayLabel(m.createdAt, now) });
    rows.push({ kind: 'message', key: m.id, m, first: !prev || !sameRun(prev, m), last: !next || !sameRun(m, next) });
  });
  return rows;
}

/** Oldest first, newest at the bottom, whatever order they came in (a group's posts come pinned first, newest first). */
export const oldestFirst = <M extends ChatItem>(messages: M[]) =>
  [...messages].sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt));
