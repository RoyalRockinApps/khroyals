/**
 * What this device knows about critical alerts, kept in one place for every screen that shows them (liveAlerts.ts runs
 * it): the active alerts and the latest ended ones, your own answers, and whether the school could be asked just now.
 * "No alerts" and "couldn't check" are never the same thing:
 * - Alerts and answers are read side by side and each counts on its own, so a failed or slow read of one never hides the other.
 * - A look that fails keeps what the school last confirmed, says since when, and tries again by itself.
 * - Looks can come back in any order. One started before what's already shown is dropped, so an old reply never hides an
 *   alert or brings back one that's over. (Looks still under way are let through in order: waiting for the very last one
 *   would show nothing while answers pour in on a slow connection.)
 * - Everything belongs to one account and is dropped the moment someone else is signed in.
 * No app imports, so tests run it (tests/alert-watch.test.ts).
 */
import type { AlertAnswer, CriticalAlert } from '../api/types';
import { clock } from '../carline/time';
import { alertChanges, type AlertChanges } from './changes';

export type AlertsState = {
  /** Whose these are; null when nobody who gets alerts is signed in. */
  account: string | null;
  /** Every active alert and the latest ended ones, newest first. */
  alerts: CriticalAlert[];
  /** When the school was asked for the alerts shown here; null until it has answered once. */
  checkedAt: number | null;
  /** The latest look at the alerts got no answer. */
  failed: boolean;
  answers: AlertAnswer[];
  /** The latest look at your own answers got no answer. */
  answersFailed: boolean;
  /** Your answers are in, or couldn't be had quickly: an alert without one may fill the screen now. */
  mayAsk: boolean;
  /** Goes up with every look, for what's read along with it (the senders' roll call). */
  looks: number;
};

export const NO_ALERTS: AlertsState = {
  account: null, alerts: [], checkedAt: null, failed: false, answers: [], answersFailed: false, mayAsk: false, looks: 0,
};

/** Seconds until the next try after a failed look, longer each time. */
export const RETRY_SECONDS = [5, 10, 20, 30];
/** How long the first look waits for your answers before an alert you may have answered fills the screen anyway. */
export const ANSWERS_WAIT_MS = 2000;
/** A look still unanswered after this long counts as failed (its answer is still used if it comes). */
export const LOOK_WAIT_MS = 10_000;

type Later = (fn: () => void, ms: number) => () => void;
const timer: Later = (fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); };

export function alertWatch({ account, alerts, answers, now = Date.now, later = timer }: {
  /** The signed-in person's id if they get critical alerts, else null. */
  account: () => string | null;
  alerts: () => Promise<CriticalAlert[]>;
  answers: () => Promise<AlertAnswer[]>;
  now?: () => number;
  later?: Later;
}) {
  let state = NO_ALERTS;
  const watchers = new Set<(changes: AlertChanges) => void>();
  let looks = 0;
  // The newest look shown, and the newest that failed, for the alerts and for the answers.
  let shown = { alerts: 0, answers: 0 }, missed = { alerts: 0, answers: 0 };
  let tries = 0;
  let retry: (() => void) | null = null, waiting: (() => void) | null = null;

  const set = (next: Partial<AlertsState>, changes: AlertChanges = { started: [], cleared: [] }) => {
    state = { ...state, ...next };
    [...watchers].forEach((w) => w(changes));
  };
  const waited = () => { waiting?.(); waiting = null; };
  const rest = () => { retry?.(); retry = null; waited(); };

  /** Drops everything if someone else is signed in now (looks under way included). True if so. */
  function sync(): boolean {
    const id = account();
    if (id === state.account) return false;
    rest(); tries = 0;
    shown = { alerts: looks, answers: looks }; missed = { ...shown };
    set({ ...NO_ALERTS, account: id, looks });
    return true;
  }

  function tryAgain() {
    if (retry || !watchers.size) return;
    retry = later(() => { retry = null; refresh(); }, RETRY_SECONDS[Math.min(tries++, RETRY_SECONDS.length - 1)] * 1000);
  }

  /** Asks the school again. Done once the alerts are in (or couldn't be had); never fails. */
  async function refresh(): Promise<void> {
    sync();
    const who = state.account;
    if (!who) return;
    const look = ++looks, at = now();
    retry?.(); retry = null;
    if (!state.mayAsk) waiting ??= later(() => { waiting = null; if (!sync()) set({ mayAsk: true }); }, ANSWERS_WAIT_MS);
    set({ looks });
    /** Whether this look is still about the person signed in and newer than what's shown. */
    const counts = (what: 'alerts' | 'answers') => !sync() && state.account === who && look > shown[what];

    const mine = answers().then((list) => {
      if (!counts('answers')) return;
      shown.answers = look; waited();
      set({ answers: list, answersFailed: missed.answers > look, mayAsk: true });
    }, () => {
      if (!counts('answers')) return;
      missed.answers = Math.max(missed.answers, look); waited();
      set({ answersFailed: true, mayAsk: true });
    });
    const miss = () => {
      if (!counts('alerts')) return;
      missed.alerts = Math.max(missed.alerts, look);
      set({ failed: true });
    };
    const tooLong = later(() => { miss(); if (state.failed) tryAgain(); }, LOOK_WAIT_MS);
    const theirs = alerts().then((list) => {
      tooLong();
      if (!counts('alerts')) return;
      shown.alerts = look;
      // Not on the first look: what was already going on when the app opened isn't news.
      const changes = state.checkedAt === null ? undefined : alertChanges(new Map(state.alerts.map((a) => [a.id, !!a.endedAt])), list);
      set({ alerts: list, checkedAt: at, failed: missed.alerts > look }, changes);
    }, () => { tooLong(); miss(); });
    Promise.all([mine, theirs]).then(() => {
      if (state.account !== who) return;
      if (state.failed || state.answersFailed) tryAgain(); else tries = 0;
    });
    await theirs;
  }

  return {
    /** What's known for the person signed in now (never someone else's, even before `sync`). */
    state: (): AlertsState => (account() === state.account ? state : NO_ALERTS),
    /** Told of every change, with the alerts that just started or got their all clear. */
    subscribe(cb: (changes: AlertChanges) => void): () => void {
      watchers.add(cb);
      return () => { watchers.delete(cb); if (!watchers.size) rest(); };
    },
    sync, refresh,
    /** Your answer just reached the school: it counts at once, and answers asked for before it don't. */
    answered(answer: AlertAnswer) {
      if (sync() || answer.userId !== state.account) return;
      shown.answers = looks; waited();
      set({ answers: [...state.answers.filter((x) => x.alertId !== answer.alertId), answer], answersFailed: false, mayAsk: true });
    },
  };
}

export const activeAlerts = (st: AlertsState) => st.alerts.filter((a) => !a.endedAt);

/** Active alerts this person hasn't answered, newest first (none until it's known, or can't be, what they answered). */
export const unansweredAlerts = (st: AlertsState) =>
  (st.mayAsk ? activeAlerts(st).filter((a) => !st.answers.some((x) => x.alertId === a.id)) : []);

/** Sure there's no active alert: someone who never gets them, or the school just said there's none. */
export const alertsClear = (st: AlertsState) =>
  !st.account || (st.checkedAt !== null && !st.failed && activeAlerts(st).length === 0);

/** "2:14 PM", with the day when it isn't today's. */
export function asOf(at: number, now = Date.now()) {
  const d = new Date(at);
  const today = d.toDateString() === new Date(now).toDateString();
  return `${today ? '' : `${d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}, `}${clock(d.toISOString())}`;
}

/** What to say when the school couldn't be asked about alerts; null while it can. */
export function unverified(st: AlertsState, now = Date.now()): string | null {
  if (!st.failed) return null;
  if (st.checkedAt === null) {
    return "The app can't check with the school right now, so there may be an active alert it can't show. Check with the office. It keeps trying.";
  }
  const n = activeAlerts(st).length;
  return `The app can't check with the school right now. As of ${asOf(st.checkedAt, now)}, ${
    n === 0 ? 'no alert was active' : n === 1 ? 'the alert shown was active' : 'the alerts shown were active'}. It keeps trying.`;
}
