/**
 * A screen's copy of today's car line, for the phone and the big screen (useFreshLine.ts runs it). What it shows is
 * always the newest the school has said, and it knows when that was:
 * - Looks can come back in any order. One asked for before what's already shown is dropped, and so is one asked for
 *   before something you just did (Picked up, Undo, Check In), so a slow reply never puts a child back in the line.
 * - A look that fails, or takes too long, keeps what's on screen, says since when, and tries again by itself.
 * - While live updates are cut off it looks every 15 seconds instead, until they're back.
 * - Everything belongs to one account and is dropped the moment someone else is signed in.
 * No app imports, so tests run it (tests/carline-fresh.test.ts).
 */
import { LOOK_WAIT_MS, RETRY_SECONDS } from '../alerts/watch';
import { clock } from './time';

export type Fresh<T> = {
  /** The line as last confirmed; null until the school has answered once. */
  data: T | null;
  /** When the school was asked for what's shown. */
  checkedAt: number | null;
  /** The latest look got no answer, and why. */
  failed: boolean; error: unknown;
  /** Changes are coming in live. */
  connected: boolean;
};

/** How often to look while live updates are cut off. */
export const POLL_MS = 15_000;

type Later = (fn: () => void, ms: number) => () => void;
const timer: Later = (fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); };

export function freshLine<T extends object>({ account, empty, load, now = Date.now, later = timer }: {
  /** The signed-in person's id, or null. */
  account: () => string | null;
  /** What each part is until it's known. */
  empty: T;
  /**
   * Asks the school. `had`: what's on screen. `full`: the screen was just opened, so read the parts that rarely change
   * too. Parts left out (or undefined) keep what's on screen.
   */
  load: (had: T | null, full: boolean) => Promise<Partial<T>>;
  now?: () => number;
  later?: Later;
}) {
  let state: Fresh<T> = { data: null, checkedAt: null, failed: false, error: null, connected: false };
  const watchers = new Set<() => void>();
  let who = account();
  let running = false, full = true;
  let looks = 0, shown = 0, missed = 0, tries = 0;
  let next: (() => void) | null = null;

  const set = (to: Partial<Fresh<T>>) => { state = { ...state, ...to }; [...watchers].forEach((w) => w()); };
  const rest = () => { next?.(); next = null; };

  /** Drops everything if someone else is signed in now (looks under way included). True if so. */
  function sync(): boolean {
    const id = account();
    if (id === who) return false;
    const fresh = who === null;   // the profile just arrived: nothing here is anyone else's
    who = id;
    if (fresh) return false;
    rest(); tries = 0; full = true;
    shown = missed = looks;
    set({ data: null, checkedAt: null, failed: false, error: null });
    return true;
  }

  /** The next look by itself: soon after one that failed, or every so often without live updates. */
  function plan() {
    if (!running || next) return;
    if (!state.failed) tries = 0;
    const ms = state.failed ? RETRY_SECONDS[Math.min(tries++, RETRY_SECONDS.length - 1)] * 1000 : state.connected ? null : POLL_MS;
    if (ms !== null) next = later(() => { next = null; refresh(); }, ms);
  }

  /** Asks the school again. Never fails. */
  async function refresh(): Promise<void> {
    sync();
    const asker = who, look = ++looks, at = now(), whole = full;
    rest();
    /** Whether this look is still about the person signed in and newer than what's shown. */
    const counts = () => !sync() && (asker === null || asker === who) && look > shown;
    const miss = (error: unknown) => {
      if (!counts()) return;
      missed = Math.max(missed, look);
      set({ failed: true, error });
      plan();
    };
    const tooLong = later(() => miss(new Error("The school didn't answer in time.")), LOOK_WAIT_MS);
    try {
      const got = await load(state.data, whole);
      tooLong();
      if (!counts()) return;
      shown = look;
      if (whole) full = false;
      const known = Object.fromEntries(Object.entries(got).filter(([, v]) => v !== undefined)) as Partial<T>;
      const failed = missed > look;
      set({ data: { ...(state.data ?? empty), ...known }, checkedAt: at, failed, error: failed ? state.error : null });
      if (!failed) rest();
      plan();
    } catch (e) {
      tooLong();
      miss(e);
    }
  }

  return {
    state: () => state,
    subscribe(cb: () => void): () => void { watchers.add(cb); return () => { watchers.delete(cb); }; },
    sync, refresh,
    /** Something you did just reached the school: show it now, drop looks asked for before it, and look again. */
    changed(update?: (d: T) => T): Promise<void> {
      if (!sync()) {
        shown = looks;
        if (update && state.data) set({ data: update(state.data) });
      }
      return refresh();
    },
    /** Live updates came back, or were cut off (then look now, to find out whether the school can be reached at all). */
    connection(up: boolean) {
      if (up === state.connected) return;
      set({ connected: up });
      if (!up && running) refresh();
    },
    /** On while the screen is in front. */
    run(on: boolean) {
      running = on;
      if (on) { full = true; return; }
      rest();
      if (state.connected) set({ connected: false });
    },
  };
}

type Known = Pick<Fresh<unknown>, 'checkedAt' | 'failed' | 'connected'>;

/** How current the line on screen is: 'live', 'checked' (no live updates, looking every so often) or 'stale'. */
export function freshness(f: Known): { state: 'live' | 'checked' | 'stale'; label: string } {
  const at = f.checkedAt === null ? '' : clock(new Date(f.checkedAt).toISOString());
  if (f.failed) return { state: 'stale', label: 'Not updating' };   // staleNote says since when
  return f.connected || !at ? { state: 'live', label: 'Live' } : { state: 'checked', label: `As of ${at}` };
}

/** What to say over a line that couldn't be checked; null while it can. */
export function staleNote(f: Known): string | null {
  if (!f.failed || f.checkedAt === null) return null;
  return `The app can't reach the school right now. This is the car line as of ${clock(new Date(f.checkedAt).toISOString())}, and it may have changed. It keeps trying.`;
}
