/**
 * Report and block (Apple's guideline 1.2; migration …_report_block.sql). Anyone reports a message in any chat with a
 * reason, and the people who run Connect (`groups.manage`) remove it or dismiss the report. Anyone blocks a person:
 * their messages are hidden here in every chat (`useBlocked`, `notBlocked`) and the server keeps their notifications
 * away. Internal API implementation; screens import the connect facade.
 */
import { useEffect, useState } from 'react';
import { live, rpc } from './client';
import { current } from './session';

import type { ReportKind, ReportReason } from '../comms/reportKinds';

export { REPORT_KINDS, REPORT_REASONS, reasonLabel, type ReportKind, type ReportReason } from '../comms/reportKinds';

export type ContentReport = {
  id: string; kind: ReportKind; targetId: string; authorId: string | null; body: string; place: string;
  reason: ReportReason; note: string | null; status: 'open' | 'removed' | 'dismissed'; reporterId: string | null;
  createdAt: string; handledBy: string | null; handledAt: string | null; handledNote: string | null; gone: boolean;
};

const demo = () => new Error('This needs the school server; this build is running on demo data.');

export async function reportMessage(kind: ReportKind, id: string, reason: ReportReason, note = ''): Promise<void> {
  if (!live) throw demo();
  await rpc('content_report', { p_kind: kind, p_id: id, p_reason: reason, p_note: note.trim() || null });
}

/** Open reports, and the last 30 days' handled ones (`groups.manage`). */
export async function contentReports(all = false): Promise<ContentReport[]> {
  if (!live || !current) return [];
  return ((await rpc('content_reports_list', { p_all: all })) as unknown as ContentReport[]) ?? [];
}

/** Remove the message (and answer every report of it), or dismiss the report. */
export async function resolveReport(id: string, remove: boolean, note = ''): Promise<void> {
  if (!live) throw demo();
  await rpc('content_report_resolve', { p_id: id, p_remove: remove, p_note: note.trim() || null });
}

// ---- Blocks: kept here for every chat on screen, loaded once per sign-in. ----

let blocked = new Set<string>();
let loadedFor: string | null = null;
const listeners = new Set<(b: Set<string>) => void>();
const tell = () => listeners.forEach((f) => f(blocked));

async function loadBlocks(): Promise<void> {
  const who = current?.id ?? null;
  if (!live || !who || loadedFor === who) return;
  loadedFor = who;
  try {
    const list = ((await rpc('my_blocks')) as unknown as string[]) ?? [];
    if (loadedFor === who) { blocked = new Set(list); tell(); }
  } catch { if (loadedFor === who) loadedFor = null; }
}

/** The account has left this phone: its blocks go with it (the next person's load when a chat opens). */
export function forgetBlocks() { loadedFor = null; blocked = new Set(); tell(); }

/** The people this person blocked (an empty set until it loads, and in demo builds). */
export function useBlocked(): Set<string> {
  const [b, setB] = useState(blocked);
  useEffect(() => {
    listeners.add(setB);
    loadBlocks();
    return () => { listeners.delete(setB); };
  }, []);
  return b;
}

/** Leaves out messages from people this person blocked (their own always stay). */
export const notBlocked = <T extends { authorId?: string | null }>(list: T[], b: Set<string>): T[] =>
  (b.size ? list.filter((m) => !m.authorId || !b.has(m.authorId)) : list);

export async function blockPerson(person: string, on: boolean): Promise<void> {
  if (!live) throw demo();
  await rpc('block_person', { p_person: person, p_on: on });
  blocked = new Set(blocked);
  if (on) blocked.add(person); else blocked.delete(person);
  tell();
}
