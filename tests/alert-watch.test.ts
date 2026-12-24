/**
 * What the app shows about critical alerts when reads fail, come back late or in the wrong order, or someone else signs
 * in (src/alerts/watch.ts), and that every screen goes through it (src/alerts/liveAlerts.ts).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import type { AlertAnswer, CriticalAlert } from '../src/api/types';
import {
  ANSWERS_WAIT_MS, LOOK_WAIT_MS, RETRY_SECONDS, activeAlerts, alertWatch, alertsClear, asOf, unansweredAlerts, unverified,
} from '../src/alerts/watch';

const alert = (id: string, ended = false): CriticalAlert => ({
  id, kind: 'weather', title: `Drill ${id}`, body: '', createdBy: null, createdAt: '2026-12-01T15:00:00Z',
  endedAt: ended ? '2026-12-01T16:00:00Z' : null, endedBy: null, endNote: null,
});
const answer = (alertId: string, userId = 'teacher'): AlertAnswer => ({ alertId, userId, status: 'safe', note: null, updatedAt: '2026-12-01T15:05:00Z' });

/** A device whose reads come back when the test says so, in any order. */
function device() {
  type Read<T> = { ok: (v: T) => Promise<void>; fail: () => Promise<void> };
  const alerts: Read<CriticalAlert[]>[] = [], answers: Read<AlertAnswer[]>[] = [];
  const timers = new Map<number, { fn: () => void; ms: number }>();
  const d = { account: 'teacher' as string | null, now: Date.parse('2026-12-01T15:00:00Z'), n: 0 };
  const settle = () => new Promise<void>((r) => setImmediate(r));
  const read = <T>(list: Read<T>[]) => () => new Promise<T>((resolve, reject) => {
    list.push({ ok: (v) => { resolve(v); return settle(); }, fail: () => { reject(new Error('Network request failed')); return settle(); } });
  });
  const watch = alertWatch({
    account: () => d.account, alerts: read(alerts), answers: read(answers), now: () => d.now,
    later: (fn, ms) => { const id = ++d.n; timers.set(id, { fn, ms }); return () => { timers.delete(id); }; },
  });
  const news: string[] = [];
  watch.subscribe((c) => { c.started.forEach((a) => news.push(`started ${a.id}`)); c.cleared.forEach((a) => news.push(`cleared ${a.id}`)); });
  /** Lets the timers of this length run. */
  const after = async (ms: number) => { for (const [id, t] of [...timers]) if (t.ms === ms) { timers.delete(id); t.fn(); } await settle(); };
  const waits = () => [...timers.values()].map((t) => t.ms).sort((a, b) => a - b);
  const active = () => activeAlerts(watch.state()).map((a) => a.id);
  const asking = () => unansweredAlerts(watch.state()).map((a) => a.id);
  return { d, watch, alerts, answers, news, after, waits, active, asking };
}
type Device = ReturnType<typeof device>;
/** One whole look at the school. */
async function look(x: Device, list: CriticalAlert[], mine: AlertAnswer[] = []) {
  x.watch.refresh();
  await x.answers.at(-1)!.ok(mine);
  await x.alerts.at(-1)!.ok(list);
}

test('nothing is known before the first look: that is not "no alerts"', async () => {
  const x = device();
  x.watch.refresh();
  assert.equal(x.watch.state().checkedAt, null);
  assert.equal(alertsClear(x.watch.state()), false, 'a splash page waits');
  await x.answers[0].ok([]);
  await x.alerts[0].ok([]);
  assert.equal(x.watch.state().checkedAt, x.d.now);
  assert.ok(alertsClear(x.watch.state()), 'the school said there is none');
  assert.equal(unverified(x.watch.state()), null);
  assert.deepEqual(x.waits(), [], 'nothing left to try again');
});

test("a failed first look says it couldn't check, tries again by itself and then shows the alert", async () => {
  const x = device();
  x.watch.refresh();
  await x.answers[0].fail();
  await x.alerts[0].fail();
  const st = x.watch.state();
  assert.ok(st.failed);
  assert.equal(st.checkedAt, null);
  assert.equal(alertsClear(st), false);
  assert.match(unverified(st)!, /may be an active alert it can't show/);
  assert.deepEqual(x.waits(), [RETRY_SECONDS[0] * 1000]);
  await x.after(RETRY_SECONDS[0] * 1000);
  await x.answers[1].ok([]);
  await x.alerts[1].ok([alert('a')]);
  assert.deepEqual(x.asking(), ['a']);
  assert.equal(unverified(x.watch.state()), null);
});

test('failed looks keep the last confirmed alert and its time, waiting longer between tries', async () => {
  const x = device();
  await look(x, [alert('a')]);
  const confirmed = x.d.now;
  for (const s of [...RETRY_SECONDS, RETRY_SECONDS.at(-1)!]) {
    x.d.now += 60_000;
    x.watch.refresh();
    await x.answers.at(-1)!.fail();
    await x.alerts.at(-1)!.fail();
    assert.deepEqual(x.waits(), [s * 1000]);
    assert.deepEqual(x.asking(), ['a']);
    assert.equal(x.watch.state().checkedAt, confirmed);
  }
  assert.ok(unverified(x.watch.state(), x.d.now)!.includes(`As of ${asOf(confirmed, x.d.now)}, the alert shown was active.`));
  assert.match(asOf(confirmed, confirmed + 3 * 86_400_000), /^\w{3}, Dec 1, /, 'another day says which');
  await look(x, []);
  assert.equal(unverified(x.watch.state()), null);
  x.watch.refresh();
  await x.answers.at(-1)!.fail();
  await x.alerts.at(-1)!.fail();
  assert.deepEqual(x.waits(), [RETRY_SECONDS[0] * 1000], 'a look that worked starts the waits over');
  assert.match(unverified(x.watch.state())!, /no alert was active/);
});

test('the alert shows when your answers fail to load, and right away when they are slow', async () => {
  const x = device();
  x.watch.refresh();
  await x.alerts[0].ok([alert('a')]);
  assert.deepEqual(x.active(), ['a'], 'on Alerts and the Main Page at once');
  assert.deepEqual(x.asking(), [], 'an alert you may have answered waits a moment before it fills the screen');
  await x.after(ANSWERS_WAIT_MS);
  assert.deepEqual(x.asking(), ['a'], 'but only a moment');
  await x.answers[0].fail();
  assert.deepEqual(x.asking(), ['a']);
  assert.ok(x.watch.state().answersFailed);
  assert.equal(x.watch.state().failed, false, 'the alerts themselves are sure');
  await x.after(RETRY_SECONDS[0] * 1000);
  await x.alerts[1].ok([alert('a')]);
  await x.answers[1].ok([answer('a')]);
  assert.deepEqual(x.asking(), []);
});

test("a look that hangs counts as failed, and still counts if its answer comes", async () => {
  const x = device();
  await look(x, []);
  x.watch.refresh();
  await x.answers[1].ok([]);
  await x.after(LOOK_WAIT_MS);
  assert.match(unverified(x.watch.state())!, /can't check with the school/);
  assert.deepEqual(x.waits(), [RETRY_SECONDS[0] * 1000]);
  await x.alerts[1].ok([alert('a')]);
  assert.deepEqual(x.asking(), ['a']);
  assert.equal(unverified(x.watch.state()), null);
});

test('replies in either order: an old one never hides a newer alert', async () => {
  for (const oldFirst of [true, false]) {
    const x = device();
    await look(x, []);
    x.watch.refresh(); x.watch.refresh();
    const [older, newer] = x.alerts.slice(-2);
    if (oldFirst) { await older.ok([]); await newer.ok([alert('a')]); } else { await newer.ok([alert('a')]); await older.ok([]); }
    assert.deepEqual(x.asking(), ['a'], oldFirst ? 'in order' : 'the old reply came last');
    assert.deepEqual(x.news, ['started a'], 'told once');
  }
});

test('replies in either order: an old one never brings back an alert that is over', async () => {
  for (const oldFirst of [true, false]) {
    const x = device();
    await look(x, [alert('a')]);
    x.watch.refresh(); x.watch.refresh();
    const [older, newer] = x.alerts.slice(-2);
    if (oldFirst) { await older.ok([alert('a')]); await newer.ok([alert('a', true)]); } else { await newer.ok([alert('a', true)]); await older.ok([alert('a')]); }
    assert.deepEqual(x.active(), []);
    assert.deepEqual(x.news, ['cleared a'], 'one all clear');
    await look(x, [alert('a', true)]);
    assert.deepEqual(x.news, ['cleared a']);
  }
});

test('an old failure never marks a newer look as failed, and an old success never hides a newer failure', async () => {
  const x = device();
  await look(x, []);
  x.watch.refresh(); x.watch.refresh();
  let [older, newer] = x.alerts.slice(-2);
  await newer.ok([alert('a')]);
  await older.fail();
  assert.equal(x.watch.state().failed, false);
  x.watch.refresh(); x.watch.refresh();
  [older, newer] = x.alerts.slice(-2);
  await newer.fail();
  await older.ok([alert('a'), alert('b')]);
  assert.deepEqual(x.active(), ['a', 'b'], 'the latest the school confirmed');
  assert.ok(x.watch.state().failed, 'but the latest look failed');
});

test('several alerts at once each ask in turn, and one all clear leaves the others up', async () => {
  const x = device();
  await look(x, [alert('b'), alert('a')]);
  assert.deepEqual(x.asking(), ['b', 'a']);
  x.watch.answered(answer('b'));
  assert.deepEqual(x.asking(), ['a']);
  assert.deepEqual(x.active(), ['b', 'a'], 'an answered alert is still active');
  await look(x, [alert('b', true), alert('a')], [answer('b')]);
  assert.deepEqual(x.asking(), ['a']);
  assert.deepEqual(x.news, ['cleared b']);
});

test('your answer counts at once, and answers asked for before it never undo it', async () => {
  const x = device();
  await look(x, [alert('a')]);
  x.watch.refresh();
  x.watch.answered(answer('a'));
  assert.deepEqual(x.asking(), []);
  await x.answers.at(-1)!.ok([]);
  assert.deepEqual(x.asking(), [], 'asked before you answered');
  x.watch.refresh();
  await x.answers.at(-1)!.fail();
  assert.deepEqual(x.asking(), [], 'a failed read keeps it');
  x.watch.answered(answer('a', 'someone-else'));
  assert.equal(x.watch.state().answers.length, 1);
});

test("another account never sees the last one's alerts, answers or late replies", async () => {
  const x = device();
  await look(x, [alert('a')], [answer('a')]);
  x.watch.refresh();
  x.d.account = 'other';
  assert.deepEqual(x.active(), [], 'even before the app has noticed');
  await x.alerts.at(-1)!.ok([alert('a')]);
  await x.answers.at(-1)!.ok([answer('a')]);
  assert.equal(x.watch.state().account, 'other');
  assert.equal(x.watch.state().checkedAt, null, "the last person's reply isn't this one's");
  await look(x, [alert('a')]);
  assert.deepEqual(x.asking(), ['a'], 'they answer for themselves');
  assert.deepEqual(x.news, [], "an alert already going on when they signed in isn't news");
  // Signed out, or a parent: nothing is asked and nothing is held back for them.
  x.d.account = null;
  const reads = x.alerts.length;
  await x.watch.refresh();
  assert.equal(x.alerts.length, reads);
  assert.ok(alertsClear(x.watch.state()));
  // The same person back again: what was asked before they signed out doesn't count.
  x.d.account = 'teacher';
  x.watch.refresh();
  x.d.account = null; x.watch.sync(); x.d.account = 'teacher'; x.watch.sync();
  await x.alerts.at(-1)!.ok([alert('a')]);
  assert.equal(x.watch.state().checkedAt, null);
});

test('every active alert is read however many newer ones have ended, and screens read alerts only through the watcher', () => {
  const api = readFileSync('src/api/alerts.ts', 'utf8');
  assert.match(api, /order\('ended_at', \{ ascending: false, nullsFirst: true \}\)\.limit\(limit\)/, 'active ones come first');
  assert.match(api, /rows\.length === limit && rows\.every\(\(r\) => !r\.ended_at\)\) rows = [^;]*\.is\('ended_at', null\)/, 'and all of them');
  const files = ['app', 'src'].flatMap((dir) => readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f)).map((f) => `${dir}/${f}`));
  const direct = files.filter((f) => /\b(listAlerts|myAlertAnswers|subscribeAlerts)\b/.test(readFileSync(f, 'utf8'))).sort();
  assert.deepEqual(direct, ['src/alerts/liveAlerts.ts', 'src/api/alerts.ts', 'src/api/connect.ts']);
  // The full-screen alert reaches substitutes on duty too, so the Main Page's way back to it isn't only for staff.
  const home = readFileSync('app/(tabs)/apps.tsx', 'utf8');
  assert.match(home, /const active = activeAlerts\(alerts\);/);
  assert.match(home, /\{alerts\.failed && \(/);
});
