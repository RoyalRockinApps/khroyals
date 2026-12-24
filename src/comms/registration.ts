/**
 * Whether this phone is registered for the school's pushes (push.ts runs it). Critical alerts lean on the answer: a
 * registered phone leaves the ringing to the push, so "ready" has to mean the school said so:
 * - Ready only once the school has confirmed this phone's token for the account signed in now. A registration still on its
 *   way, or one that failed, isn't ready, and the app rings by itself until then.
 * - One that failed is tried again by itself, and each time the app comes back to the front.
 * - Notifications turned off in the phone's settings end it, and the school is told, so nobody sending an alert counts on
 *   this phone; turned on again, the phone registers without being asked.
 * - Everything belongs to one account: when it leaves, answers still on their way no longer count.
 * No app imports, so tests run it (tests/push-registration.test.ts).
 */
export type PushState = 'on' | 'denied' | 'unsupported' | 'not-configured' | 'error';
export type PushResult = { state: PushState; detail?: string };
/** `quiet`: never ask the person anything (tries by itself). `critical`: teachers and staff, who get critical alerts. */
export type PushOptions = { critical?: boolean; quiet?: boolean };

/** Seconds until the next try after a failed one, then every minute: a phone back online shouldn't wait long for alerts. */
export const RETRY_SECONDS = [5, 15, 60];
/** Back in the app sooner than this, a confirmed phone isn't registered again (the school may have dropped its token since). */
export const FRESH_MS = 15 * 60_000;

const LEFT: PushResult = { state: 'error', detail: 'You signed out.' };

type Later = (fn: () => void, ms: number) => () => void;
const timer: Later = (fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); };

export function pushRegistration({ blocked, issue, register, unregister, drop, why, now = Date.now, later = timer }: {
  /** Why this phone can't get pushes (after asking the person, unless `quiet`); null when it can. */
  blocked: (opts: PushOptions) => Promise<PushResult | null>;
  /** This phone's push token. */
  issue: () => Promise<string>;
  /** Tell the school. Done only once it has answered. */
  register: (token: string) => Promise<void>;
  unregister: (token: string) => Promise<void>;
  /** Tell the school this phone shows no notifications (whatever its token: a restart may have forgotten it). */
  drop: () => Promise<void>;
  /** What to tell the person about a failure. */
  why: (e: unknown) => string;
  now?: () => number;
  later?: Later;
}) {
  let turn = 0;                                                    // goes up when the account leaves
  let wanted = false;                                              // someone who gets pushes is signed in
  let token: string | null = null;                                 // sent to the school, confirmed or not
  let confirmed: { token: string; at: number } | null = null;
  let trouble: string | null = null;
  let tries = 0;
  let sends = 0;                                                   // registrations sent to the school
  let dropped: 'no' | 'telling' | 'yes' = 'no';
  let retry: (() => void) | null = null;
  const watchers = new Set<() => void>();

  const ready = () => confirmed !== null && confirmed.token === token;
  const tell = () => [...watchers].forEach((w) => w());
  const rest = () => { retry?.(); retry = null; };
  function tryAgain() {
    if (retry || ready()) return;
    retry = later(() => { retry = null; refresh(); }, RETRY_SECONDS[Math.min(tries++, RETRY_SECONDS.length - 1)] * 1000);
  }

  async function enable(opts: PushOptions = {}): Promise<PushResult> {
    const asked = turn;
    let sent = false;
    wanted = true; rest();
    try {
      const no = await blocked(opts);
      if (asked !== turn) return LEFT;
      if (no) { confirmed = null; trouble = null; tell(); if (no.state === 'denied') tellDropped(); return no; }
      if (opts.quiet && confirmed && ready() && now() - confirmed.at < FRESH_MS) return { state: 'on' };
      const mine = await issue();
      if (asked !== turn) return LEFT;   // the next person registers for themselves
      token = mine; sent = true; sends++; tell();
      if (dropped === 'yes') dropped = 'no';
      await register(mine);
      if (asked !== turn) return LEFT;
      if (mine === token) { confirmed = { token: mine, at: now() }; trouble = null; tries = 0; rest(); tell(); }
      return { state: 'on' };
    } catch (e) {
      if (asked !== turn) return LEFT;
      const detail = why(e);
      // What the school confirmed before still holds: a second try that got no answer takes nothing back.
      if (!ready()) { trouble = detail; tryAgain(); tell(); }
      return { state: 'error', detail };
    } finally {
      // The last account's registration may have reached the school after the next person's, and taken the phone back.
      if (sent && asked !== turn) again();
    }
  }

  /** Once the school knows, not again until this phone registers again. No answer: told again with the next try. */
  function tellDropped() {
    if (dropped !== 'no') return;
    const asked = turn, before = sends;
    dropped = 'telling';
    drop().then(() => true, () => false).then((ok) => {
      if (asked !== turn) return;
      dropped = ok && sends === before ? 'yes' : 'no';
      if (ok) tries = 0;
      // Turned on again meanwhile: this may have reached the school after the new registration, and undone it.
      if (sends !== before) again(); else if (!ok) tryAgain();
    });
  }

  /** Try again without asking anything, if someone who gets pushes is signed in. Never fails. */
  const refresh = async () => { if (wanted) await enable({ quiet: true }); };
  /** The phone's registration may have been undone: it isn't ready until the school confirms it again. */
  const again = () => { confirmed = null; tell(); refresh(); };

  /** The account is leaving this phone (or left it): nothing of its registration counts any more. */
  function leave() {
    turn++; wanted = false; token = null; confirmed = null; trouble = null; tries = 0; dropped = 'no';
    rest(); tell();
  }

  return {
    enable, refresh, again, leave,
    /** Signing out here: tell the school too, even when it never confirmed (the answer may only have been lost). */
    async stop() {
      const mine = token;
      leave();
      if (mine) await unregister(mine).catch(() => {});
    },
    ready,
    /** Why the last try failed, while the phone isn't registered. */
    trouble: () => trouble,
    subscribe(cb: () => void): () => void { watchers.add(cb); return () => { watchers.delete(cb); }; },
  };
}
