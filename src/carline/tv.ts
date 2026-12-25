/**
 * The car line on a TV nobody signs in on (app/tv.tsx): ask the school for a code, show it until a car line lead or the
 * office types it in the app, then show the board and look again every few seconds. When its time is over (the line has
 * closed, or staff ended it) it goes back to a code, a new one with a new key, so an old key is never let in again.
 * If the school can't be reached, the board stays up and says since when, but never past the time it was given: children's
 * names don't stay on a screen after the line. One question at a time, so answers can't arrive out of order.
 * No app imports, so tests run it (tests/carline-tv.test.ts).
 */
export type TvView<L> = { state: 'waiting' } | { state: 'ended' } | ({ state: 'on'; left: number } & L);

export type TvState<L> =
  /** Asking for a code; `trouble`: the school can't be reached. */
  | { at: 'starting'; trouble: boolean }
  | { at: 'code'; code: string; trouble: boolean }
  | { at: 'board'; line: L; checkedAt: number; failed: boolean };

/** How often a TV looks, and how long it waits for an answer. */
export const TV_LOOK_MS = 5_000;
export const TV_WAIT_MS = 15_000;

type Later = (fn: () => void, ms: number) => () => void;
const timer: Later = (fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); };

export function tvScreen<L extends object>({ start, view, keep, now = Date.now, later = timer }: {
  start: () => Promise<{ key: string; code: string }>;
  view: (key: string) => Promise<TvView<L>>;
  /** Where the key is kept, so a page that reloads goes on showing the board. */
  keep: { read: () => Promise<string | null>; write: (key: string | null) => Promise<unknown> };
  now?: () => number;
  later?: Later;
}) {
  let state: TvState<L> = { at: 'starting', trouble: false };
  const watchers = new Set<() => void>();
  let key: string | null = null, code: string | null = null, until = 0;
  let read = false;
  let run = 0;   // goes up when the page opens or leaves: anything asked before is dropped
  let next: (() => void) | null = null;

  const set = (to: TvState<L>) => { state = to; [...watchers].forEach((w) => w()); };
  const inTime = <T>(asked: Promise<T>) => new Promise<T>((ok, no) => {
    const stop = later(() => no(new Error("The school didn't answer in time.")), TV_WAIT_MS);
    asked.then((x) => { stop(); ok(x); }, (e) => { stop(); no(e); });
  });
  const forget = () => { key = code = null; keep.write(null).catch(() => {}); };

  /** One question to the school. Whether to ask the next at once. */
  async function step(mine: number): Promise<boolean> {
    try {
      if (!read) {
        const kept = await keep.read().catch(() => null);
        if (mine !== run) return false;
        read = true; key = kept;
      }
      if (!key) {
        const got = await inTime(start());
        if (mine !== run) return false;
        ({ key, code } = got);
        keep.write(key).catch(() => {});
        set({ at: 'code', code: got.code, trouble: false });
        return false;
      }
      const got = await inTime(view(key));
      if (mine !== run) return false;
      if (got.state === 'on') {
        const { state: _, left, ...line } = got;
        code = null; until = now() + left * 1000;
        set({ at: 'board', line: line as unknown as L, checkedAt: now(), failed: false });
        return false;
      }
      if (got.state === 'waiting' && code) { set({ at: 'code', code, trouble: false }); return false; }
      // Over, or a page that reloaded while it showed a code (only the TV ever had it): a new key and code.
      forget();
      set({ at: 'starting', trouble: false });
      return true;
    } catch {
      if (mine !== run) return false;
      if (state.at === 'board' && now() < until) set({ ...state, failed: true });
      else if (state.at === 'code') set({ ...state, trouble: true });
      else set({ at: 'starting', trouble: true });
      return false;
    }
  }
  async function go(mine: number) {
    const again = await step(mine);
    if (mine !== run) return;
    next = later(() => { next = null; go(mine); }, again ? 0 : TV_LOOK_MS);
  }

  return {
    state: () => state,
    subscribe(cb: () => void): () => void { watchers.add(cb); return () => { watchers.delete(cb); }; },
    /** Starts looking; the answer stops it. */
    open(): () => void {
      const mine = ++run;
      go(mine);
      return () => { run++; next?.(); next = null; };
    },
  };
}
