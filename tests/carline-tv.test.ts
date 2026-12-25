/** src/carline/tv.ts: a TV shows a code, then the board, and never a child's name past the time it was given. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isTvPage } from '../src/gate';
import { TV_LOOK_MS, TV_WAIT_MS, tvScreen, type TvView } from '../src/carline/tv';

type L = { board: string[] };
const settle = () => new Promise((r) => setImmediate(r));

/** The real rules with a school answered by hand, a clock moved by hand, and the browser's storage. */
function tv(stored: { key: string | null } = { key: null }) {
  const school = { now: 0, made: 0, asked: [] as string[], answer: null as null | ((key: string) => Promise<TvView<L>>), down: false };
  let timers: { at: number; fn: () => void }[] = [];
  const t = tvScreen<L>({
    start: async () => { if (school.down) throw new Error('Network request failed'); school.made++; return { key: `key${school.made}`, code: `00000${school.made}` }; },
    view: async (key) => { school.asked.push(key); if (school.down) throw new Error('Network request failed'); return school.answer ? school.answer(key) : { state: 'waiting' }; },
    keep: { read: async () => stored.key, write: async (k) => { stored.key = k; } },
    now: () => school.now,
    later: (fn, ms) => { const x = { at: school.now + ms, fn }; timers.push(x); return () => { timers = timers.filter((y) => y !== x); }; },
  });
  const pass = async (ms: number) => {
    const end = school.now + ms;
    for (;;) {
      await settle();
      const due = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      timers = timers.filter((x) => x !== due); school.now = Math.max(school.now, due.at); due.fn();
    }
    school.now = end;
    await settle();
  };
  return { t, school, pass, stored, timers: () => timers.length };
}
const on = (left: number, ...board: string[]) => async (): Promise<TvView<L>> => ({ state: 'on', left, board });

test('a TV shows a code, then the board once someone types it, and a new code with a new key when the line is over', async () => {
  const { t, school, pass, stored } = tv();
  t.open(); await pass(0);
  assert.deepEqual(t.state(), { at: 'code', code: '000001', trouble: false });
  await pass(TV_LOOK_MS);
  assert.deepEqual(t.state(), { at: 'code', code: '000001', trouble: false }, 'the same code while it waits');
  school.answer = on(3600, 'Ava');
  await pass(TV_LOOK_MS);
  assert.deepEqual(t.state(), { at: 'board', line: { board: ['Ava'] }, checkedAt: school.now, failed: false });
  assert.equal(stored.key, 'key1');
  school.answer = async (key) => (key === 'key1' ? { state: 'ended' } : { state: 'waiting' });
  await pass(TV_LOOK_MS);
  assert.deepEqual(t.state(), { at: 'code', code: '000002', trouble: false });
  assert.equal(stored.key, 'key2', 'the old key is never used again');
});

test('a page that reloads goes on with the board, but starts over if it was only showing a code', async () => {
  const a = tv({ key: 'kept' });
  a.school.answer = on(3600, 'Ava');
  a.t.open(); await a.pass(0);
  assert.equal(a.t.state().at, 'board');
  assert.equal(a.school.made, 0);
  const b = tv({ key: 'kept' });
  b.t.open(); await b.pass(0);
  assert.deepEqual(b.t.state(), { at: 'code', code: '000001', trouble: false }, 'nobody can read the old code any more');
});

test("without a connection the board says so, and comes down by the time it was given", async () => {
  const { t, school, pass } = tv();
  school.answer = on(60, 'Ava');
  t.open(); await pass(TV_LOOK_MS);
  const at = school.now;
  school.down = true;
  await pass(TV_LOOK_MS);
  assert.deepEqual(t.state(), { at: 'board', line: { board: ['Ava'] }, checkedAt: at, failed: true });
  await pass(60_000);
  assert.deepEqual(t.state(), { at: 'starting', trouble: true }, "children's names don't stay up");
  school.down = false; school.answer = on(60, 'Ben');
  await pass(TV_LOOK_MS);
  assert.equal(t.state().at, 'board', 'it comes back by itself');
});

test('a school that never answers is a failed look, and an answer after the page closed changes nothing', async () => {
  const { t, school, pass, timers } = tv();
  t.open(); await pass(0);
  let late: (v: TvView<L>) => void = () => {};
  school.answer = () => new Promise((r) => { late = r; });
  await pass(TV_LOOK_MS + TV_WAIT_MS);
  assert.deepEqual(t.state(), { at: 'code', code: '000001', trouble: true });
  late({ state: 'on', left: 60, board: ['Ava'] }); await settle();
  assert.equal(t.state().at, 'code');
  const { t: gone, school: s2, pass: p2, timers: left } = tv();
  const close = gone.open(); await p2(0);
  s2.answer = () => new Promise((r) => { late = r; });
  await p2(TV_LOOK_MS);
  close();
  late({ state: 'on', left: 60, board: ['Ava'] }); await settle();
  assert.equal(gone.state().at, 'code');
  assert.ok(left() <= 1 && timers() >= 0);
});

test("the TV's page is the only one the welcome screen lifts for with nobody signed in, and it reads nothing but the TV's own calls", () => {
  assert.ok(isTvPage('/tv', true));
  assert.ok(!isTvPage('/tv', false), 'never in the phone app');
  for (const p of ['/', '/tv/x', '/tvs', '/carline-board', '/carline', '/admin']) assert.ok(!isTvPage(p, true), p);
  const page = readFileSync('app/tv.tsx', 'utf8');
  assert.match(page, /import \{ carlineScreenStart, carlineScreenView, live \} from '\.\.\/src\/api\/connect';/);
  const drawing = readFileSync('src/carline/BigBoard.tsx', 'utf8');
  assert.doesNotMatch(drawing, /import \{[^}]*\} from '\.\.\/api\/connect'/, 'the drawing takes only types from the app');
});
