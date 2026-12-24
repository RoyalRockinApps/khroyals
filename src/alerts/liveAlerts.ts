/**
 * The app's one look at critical alerts (watch.ts), shared by every screen that shows them or waits for them: the
 * full-screen alert, Alerts, the Main Page, splash pages and the location question. It asks the school at sign-in, on
 * every change and reconnect, whenever the app comes back to the front, and again by itself after a look that failed.
 * Read alerts through this, never with listAlerts on a screen.
 */
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import {
  isSchoolStaff, isSubstitute, listAlerts, live, me, myAlertAnswers, onAuthChange, onPeopleChange, session, subscribeAlerts,
  type AlertAnswer,
} from '../api/connect';
import type { AlertChanges } from './changes';
import { alertWatch } from './watch';

const watch = alertWatch({
  // Substitutes get alerts only while on duty: the database shows them none otherwise.
  account: () => { const p = me(); return p && (isSchoolStaff(p) || isSubstitute(p)) ? p.id : null; },
  alerts: () => listAlerts(),
  answers: () => myAlertAnswers(),
});

function start(): () => void {
  if (!live) return () => {};
  const check = () => {
    watch.sync();
    (me() ? watch.refresh() : session().then(watch.refresh)).catch(() => { /* onPeopleChange, once the profile is in */ });
  };
  check();
  const offAuth = onAuthChange(check);
  // The profile arrived late, or the person's role changed.
  const offPeople = onPeopleChange(() => { if (watch.sync()) check(); });
  const offLive = subscribeAlerts(check);
  const offApp = AppState.addEventListener('change', (st) => { if (st === 'active') check(); });
  return () => { offAuth(); offPeople(); offLive(); offApp.remove(); };
}

let followers = 0;
let stop: (() => void) | null = null;

/** Told of every change, with the alerts that just started or got their all clear. */
export function followAlerts(cb: (changes: AlertChanges) => void): () => void {
  const off = watch.subscribe(cb);
  if (++followers === 1) stop = start();
  return () => { off(); if (--followers === 0) { stop?.(); stop = null; } };
}

/** What's known about alerts now, kept up to date. */
export const useAlerts = () => useSyncExternalStore(followAlerts, watch.state, watch.state);
export const alertsNow = watch.state;
export const refreshAlerts = watch.refresh;
/** Your answer reached the school. */
export function alertAnswered(answer: AlertAnswer) { watch.answered(answer); watch.refresh(); }
