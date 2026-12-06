/**
 * One-hour links to chat files, shared by every message on screen: the paths asked for in the same moment go in one
 * request, and a link is kept until a few minutes before it runs out.
 */
import { useEffect, useState } from 'react';
import { chatFileUrls } from '../api/connect';

const cache = new Map<string, { url: string; until: number }>();
const queue = new Set<string>();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;
const LIFE = 50 * 60 * 1000;

const fresh = (path: string) => { const c = cache.get(path); return !!c && c.until > Date.now(); };

function flush() {
  timer = undefined;
  const batch = [...queue];
  queue.clear();
  if (!batch.length) return;
  chatFileUrls(batch).then((urls) => {
    const until = Date.now() + LIFE;
    for (const [path, url] of Object.entries(urls)) cache.set(path, { url, until });
    listeners.forEach((l) => l());
  }).catch(() => { /* the file shows as loading; opening the chat again asks again */ });
}

function ask(paths: string[]) {
  let added = false;
  for (const p of paths) if (!fresh(p) && !queue.has(p)) { queue.add(p); added = true; }
  if (added && !timer) timer = setTimeout(flush, 30);
}

/** Links to these files, by path (missing until they come). */
export function useChatFileUrls(paths: string[]): Record<string, string> {
  const key = paths.join('|');
  const [, bump] = useState(0);
  useEffect(() => {
    const list = key ? key.split('|') : [];
    if (!list.length) return;
    const l = () => bump((n) => n + 1);
    listeners.add(l);
    ask(list);
    return () => { listeners.delete(l); };
  }, [key]);
  const out: Record<string, string> = {};
  for (const p of paths) { const c = cache.get(p); if (c) out[p] = c.url; }
  return out;
}
