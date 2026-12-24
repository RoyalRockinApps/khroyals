import type { RealtimeChannel } from '@supabase/supabase-js';
import { live, sb } from './client';
import type { Database } from './database.types';

type Change = { table: keyof Database['public']['Tables']; filter?: string; event?: '*' | 'INSERT' | 'UPDATE' | 'DELETE' };

/**
 * Each subscriber owns its channel and cleanup; bursts trigger a single refresh. `onConnect`: refresh again each time the
 * channel (re)connects, for what changed while the connection was down (critical alerts and their answers, the car line).
 * `onStatus`: told whether changes are coming in, each time that's known.
 */
export function subscribeChanges(name: string, changes: Change[], onChange: () => void,
  opts: { onConnect?: boolean; onStatus?: (connected: boolean) => void } = {}): () => void {
  if (!live) return () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  const fire = () => { clearTimeout(timer); timer = setTimeout(onChange, 150); };
  let ch: RealtimeChannel = sb().channel(`${name}-${Math.random().toString(36).slice(2)}`);
  for (const c of changes) {
    ch = ch.on('postgres_changes', { event: c.event ?? '*', schema: 'public', table: c.table, filter: c.filter }, fire);
  }
  ch.subscribe((status) => { if (opts.onConnect && status === 'SUBSCRIBED') fire(); if (!closed) opts.onStatus?.(status === 'SUBSCRIBED'); });
  return () => { closed = true; clearTimeout(timer); sb().removeChannel(ch); };
}
