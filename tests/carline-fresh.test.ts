import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { settled } from '../src/carline/board';
import { POLL_MS, freshLine, freshness, staleNote } from '../src/carline/freshLine';
import { untilLineChanges } from '../src/carline/time';

type Line = { rows: string[]; extra: string };
const settle = () => new Promise((r) => setImmediate(r));

/** The real core with looks answered by hand, in any order, and a clock moved by hand. */
function screen(who: string | null = 'staff') {
  const s = { who, now: Date.parse('2026-12-14T21:00:00Z') };
  const looks: { full: boolean; had: Line | null; answer: (p: Partial<Line>) => Promise<unknown>; fail: () => Promise<unknown> }[] = [];
  let timers: { at: number; fn: () => void }[] = [];
  const line = freshLine<Line>({
    account: () => s.who, empty: { rows: [], extra: 'none' }, now: () => s.now,
    load: (had, full) => new Promise((ok, no) => {
      looks.push({ had, full, answer: (p) => { ok(p); return settle(); }, fail: () => { no(new Error('Network request failed')); return settle(); } });
    }),
    later: (fn, ms) => { const t = { at: s.now + ms, fn }; timers.push(t); return () => { timers = timers.filter((x) => x !== t); }; },
  });
  /** Moves the clock, running whatever comes due. */
  const pass = async (ms: number) => {
    s.now += ms;
    for (const t of timers.filter((x) => x.at <= s.now)) { timers = timers.filter((x) => x !== t); t.fn(); }
    await settle();
  };
  line.run(true); line.connection(true);
  return { s, line, looks, pass, rows: () => line.state().data?.rows };
}

test('a reply asked for before what is shown is dropped, whatever order they come back in', async () => {
  const { line, looks, rows } = screen();
  line.refresh(); line.refresh();
  await looks[1].answer({ rows: ['Ava picked up'] });
  await looks[0].answer({ rows: ['Ava waiting'] });
  assert.deepEqual(rows(), ['Ava picked up']);
  assert.equal(line.state().failed, false);
});

test('a confirmed pickup shows at once, and looks asked for before it never undo it', async () => {
  const { line, looks, rows } = screen();
  line.refresh();
  await looks[0].answer({ rows: ['Ava waiting'] });
  line.refresh();                                                     // asked before the tap went through
  line.changed((d) => ({ ...d, rows: ['Ava picked up'] }));
  assert.deepEqual(rows(), ['Ava picked up'], 'without waiting for the next look');
  await looks[1].answer({ rows: ['Ava waiting'] });
  assert.deepEqual(rows(), ['Ava picked up']);
  await looks[2].answer({ rows: ['Ava picked up', 'Ben waiting'] });  // the look after it counts
  assert.deepEqual(rows(), ['Ava picked up', 'Ben waiting']);
});

test('a failed look keeps the line with its time, tries again by itself, and says when it is current again', async () => {
  const { s, line, looks, pass, rows } = screen();
  line.refresh();
  assert.equal(staleNote(line.state()), null, 'nothing to say before the first answer');
  await looks[0].answer({ rows: ['Ava waiting'] });
  const at = line.state().checkedAt;
  assert.equal(freshness(line.state()).label, 'Live');
  await pass(60_000);
  line.refresh();
  await looks[1].fail();
  assert.deepEqual(rows(), ['Ava waiting']);
  assert.equal(line.state().checkedAt, at, 'still the time it was confirmed');
  assert.deepEqual(freshness(line.state()), { state: 'stale', label: 'Not updating' });
  assert.match(staleNote(line.state())!, /car line as of \d+:\d\d [AP]M, and it may have changed/);
  await pass(4_999);
  assert.equal(looks.length, 2);
  await pass(1);
  assert.equal(looks.length, 3, 'after 5 seconds');
  await looks[2].fail();
  await pass(5_000);
  assert.equal(looks.length, 3, 'then less often');
  await pass(5_000);
  await looks[3].answer({ rows: [] });
  assert.deepEqual([rows(), line.state().failed, line.state().checkedAt, staleNote(line.state())], [[], false, s.now, null]);
  await pass(600_000);
  assert.equal(looks.length, 4, 'live again: no more looks by itself');
});

test('a look nobody answers counts as failed after 10 seconds, and its answer is still used', async () => {
  const { line, looks, pass, rows } = screen();
  line.refresh();
  await pass(10_000);
  assert.equal(line.state().failed, true);
  await looks[0].answer({ rows: ['Ava waiting'] });
  assert.deepEqual([rows(), line.state().failed], [['Ava waiting'], false]);
});

test('an old look that fails says nothing about a newer one that worked', async () => {
  const { line, looks } = screen();
  line.refresh(); line.refresh();
  await looks[1].answer({ rows: [] });
  await looks[0].fail();
  assert.equal(line.state().failed, false);
});

test('without live updates it looks at once, then every 15 seconds, and stops when they are back', async () => {
  const { line, looks, pass } = screen();
  line.refresh();
  await looks[0].answer({ rows: [] });
  line.connection(false);
  assert.equal(looks.length, 2, 'finds out right away whether the school can be reached');
  await looks[1].answer({ rows: [] });
  assert.match(freshness(line.state()).label, /^As of /, 'not called live');
  await pass(POLL_MS);
  assert.equal(looks.length, 3);
  await looks[2].answer({ rows: [] });
  line.connection(true);
  line.refresh();   // subscribeCarline asks again on every reconnect
  await looks[3].answer({ rows: [] });
  await pass(POLL_MS * 4);
  assert.equal(looks.length, 4);
  assert.equal(freshness(line.state()).label, 'Live');
});

test('someone else signing in never sees the last person\'s line, even from a look under way', async () => {
  const { s, line, looks, rows } = screen('rosa');
  line.refresh();
  await looks[0].answer({ rows: ['Ava'] });
  line.refresh();
  s.who = 'dan';
  await looks[1].answer({ rows: ['Ava'] });
  assert.equal(rows(), undefined);
  line.refresh();
  assert.equal(looks[2].full, true, 'everything is read again for them');
  await looks[2].answer({ rows: ['Ben'] });
  assert.deepEqual(rows(), ['Ben']);
});

test('a profile that arrives during the first look keeps its answer', async () => {
  const { s, line, looks, rows } = screen(null);
  line.refresh();
  s.who = 'rosa';
  await looks[0].answer({ rows: ['Ava'] });
  assert.deepEqual(rows(), ['Ava']);
});

test('parts that could not be read keep what is on screen, and the slow parts are read until they are in', async () => {
  const { line, looks } = screen();
  line.refresh(); line.refresh();
  assert.deepEqual(looks.map((l) => l.full), [true, true], 'the second overtakes the first, so it reads everything too');
  await looks[1].answer({ rows: ['Ava'], extra: 'vehicles' });
  line.refresh();
  assert.equal(looks[2].full, false);
  await looks[2].answer({ rows: [], extra: undefined });
  assert.deepEqual(line.state().data, { rows: [], extra: 'vehicles' });
  line.run(false); line.run(true); line.refresh();
  assert.equal(looks[3].full, true, 'back on the screen');
});

test('nothing runs while the screen is not in front', async () => {
  const { line, looks, pass } = screen();
  line.refresh();
  await looks[0].fail();
  line.run(false);
  await pass(600_000);
  assert.equal(looks.length, 1);
});

test('the board moves a confirmed pickup down, and back up when it is undone', () => {
  const row = { id: 'a', status: 'waiting' as const, arrivedAt: '', pickedUpAt: null, pickedUpBy: '' }, other = { ...row, id: 'b' };
  const [a, b] = settled([row, other], { id: 'a', status: 'picked_up', pickedUpAt: '2026-12-14T21:00:00Z' }, 'Ms. Vela');
  assert.deepEqual([a.status, a.pickedUpAt, a.pickedUpBy], ['picked_up', '2026-12-14T21:00:00Z', 'Ms. Vela']);
  assert.equal(b, other);
  assert.deepEqual(settled([a], { id: 'a', status: 'waiting', pickedUpAt: null }, 'Ms. Vela'), [row]);
});

test('the phone looks again when the line opens and closes, on the school\'s clock', () => {
  const at = (iso: string) => Date.parse(iso), min = 60_000;
  const early = { end: '15:30', line: { state: 'early' as const, opensAt: '2026-12-14T20:45:00Z' } };
  assert.equal(untilLineChanges(early, at('2026-12-14T20:00:00Z')), 45 * min + 1000);
  assert.equal(untilLineChanges(early, at('2026-12-14T20:46:00Z')), 15_000, 'a fast phone clock asks again until the school agrees');
  const open = { end: '15:30', line: { state: 'open' as const } };
  assert.equal(untilLineChanges(open, at('2026-12-14T21:00:30Z')), 29.5 * min + 1000, '3:30 Central in winter');
  assert.equal(untilLineChanges(open, at('2026-10-14T20:00:00Z')), 30 * min + 1000, 'and in daylight saving time');
  assert.equal(untilLineChanges({ end: '15:30', line: { state: 'open', openedNow: true } }, at('2026-12-14T21:00:00Z')), null);
  assert.equal(untilLineChanges({ end: '15:30', line: { state: 'closed' } }, at('2026-12-14T22:00:00Z')), null);
});

test('every screen of the line keeps its replies in order', () => {
  for (const f of ['app/carline.tsx', 'app/carline-board.tsx']) {
    const src = readFileSync(f, 'utf8');
    assert.match(src, /useFreshLine\(EMPTY, read\w+\)/, f);
    assert.doesNotMatch(src, /subscribeCarline/, `${f} follows changes through useFreshLine`);
  }
  assert.match(readFileSync('src/carplay/controller.ts', 'utf8'), /if \(look <= shown\) return;/);
});
