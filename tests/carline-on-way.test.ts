/** src/carline/onTheWay.ts: "I'm on my way" on the car line, when it shows, the estimate without Apple Maps, and the labels. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ON_WAY_EARLY_MINUTES, ON_WAY_KEEP_MINUTES, canSayOnTheWay, comingIn, comingOrder, estimateMinutes, metresBetween, minutesUntil,
} from '../src/carline/onTheWay';
import { insideChoice, insideGroups, insideWords } from '../src/carline/inside';

const NOW = Date.parse('2026-12-07T20:00:00Z');   // 2:00 PM in Huntsville
const at = (mins: number) => new Date(NOW + mins * 60_000).toISOString();

test('the button shows while the line is open and in the hour before it opens', () => {
  assert.equal(canSayOnTheWay({ state: 'open' }, NOW), true);
  assert.equal(canSayOnTheWay({ state: 'closed' }, NOW), false);
  assert.equal(canSayOnTheWay(undefined, NOW), false);
  assert.equal(canSayOnTheWay({ state: 'early', opensAt: at(45) }, NOW), true, '2:45 opening: from 1:45');
  assert.equal(canSayOnTheWay({ state: 'early', opensAt: at(60) }, NOW), true);
  assert.equal(canSayOnTheWay({ state: 'early', opensAt: at(61) }, NOW), false);
});

test('the estimate without Apple Maps errs late', () => {
  assert.equal(estimateMinutes(0), 1, 'already here: a minute to pull in');
  assert.equal(estimateMinutes(1000), 4, '1 km as the crow flies');
  const far = metresBetween({ lat: 34.7264, lng: -86.6177 }, { lat: 34.80, lng: -86.6177 });
  assert.ok(Math.abs(far - 8195) < 20, `about 5.1 miles (${Math.round(far)} m)`);
  assert.equal(estimateMinutes(far), 14);
  assert.ok(estimateMinutes(30_000) < 60 && estimateMinutes(30_000) > 30, 'faster roads past town');
  assert.equal(estimateMinutes(-5), 1);
});

test('the time reads as minutes to go, then "Any minute"', () => {
  assert.equal(comingIn(at(6), NOW), '6 min');
  assert.equal(comingIn(at(5.2), NOW), '6 min', 'rounded up');
  assert.equal(comingIn(at(0), NOW), 'Any minute');
  assert.equal(comingIn(at(-4), NOW), 'Any minute');
  assert.equal(minutesUntil(at(-4), NOW), 0);
  assert.equal(comingIn(at(65), NOW), '1 h 5 min');
  assert.equal(comingIn(at(120), NOW), '2 h');
});

test('soonest first, and half an hour past its time it drops off', () => {
  const rows = [{ id: 'a', eta: at(9) }, { id: 'b', eta: at(2) }, { id: 'c', eta: at(-29) }, { id: 'd', eta: at(-31) }];
  assert.deepEqual(comingOrder(rows, NOW).map((r) => r.id), ['c', 'b', 'a']);
});

test('the server keeps the same rules', () => {
  const dir = join(__dirname, '../supabase/migrations');
  const sql = readFileSync(join(dir, readdirSync(dir).find((f) => f.endsWith('_carline_on_my_way.sql'))!), 'utf8');
  assert.equal(ON_WAY_EARLY_MINUTES, 60);
  assert.match(sql, /opensAt'\)::timestamptz > now\(\) \+ interval '1 hour'/);
  assert.equal(ON_WAY_KEEP_MINUTES, 30);
  assert.equal(sql.match(/eta > now\(\) - interval '30 minutes'/g)?.length, 2, 'the parent view and the board');
  assert.match(sql, /check \(source in \('maps', 'estimate'\)\)/);
  assert.doesNotMatch(sql.split('create table public.carline_on_way')[1].split(');')[0], /lat|lng|accuracy|distance/, 'no location kept');
});

test('Android Auto works out the same time, and sends only the minutes', () => {
  const dir = join(__dirname, '../modules/car-line/android/src/main/java/expo/modules/carline');
  const kt = readFileSync(join(dir, 'OnTheWay.kt'), 'utf8'), ts = readFileSync(join(__dirname, '../src/carline/onTheWay.ts'), 'utf8');
  for (const name of ['ROAD_FACTOR', 'TOWN_M', 'TOWN_SPEED', 'ROAD_SPEED']) {
    const value = (src: string) => Number(src.match(new RegExp(`const (?:val )?${name} = ([\\d.]+)`))![1]);
    assert.equal(value(kt), value(ts), name);
  }
  assert.match(readFileSync(join(dir, 'CarPass.kt'), 'utf8'), /"car_carline_on_my_way", JSONObject\(\)\.put\("p_minutes", minutes\)\)\)/);
});

test('the display for students: cars in line first, then on the way, with words as well as colors', () => {
  const row = (name: string, state: 'line' | 'coming' | 'none', x: { since?: string; eta?: string } = {}) => ({ name, state, since: x.since ?? null, eta: x.eta ?? null });
  const rows = [row('Ava', 'none'), row('Ben', 'coming', { eta: at(9) }), row('Cy', 'line', { since: at(-1) }), row('Dee', 'coming', { eta: at(2) }), row('Eli', 'line', { since: at(-5) })];
  assert.deepEqual(insideGroups(rows).map((g) => [g.state, g.rows.map((r) => r.name)]), [['line', ['Eli', 'Cy']], ['coming', ['Dee', 'Ben']], ['none', ['Ava']]]);
  assert.deepEqual(insideGroups([rows[0]]).map((g) => g.state), ['none'], 'no empty headings');
  assert.deepEqual([rows[2], rows[3], rows[0]].map((r) => insideWords(r, NOW)), ['Go to the car line', '2 min', 'Not yet']);
  assert.deepEqual(insideChoice(undefined, '-3,4,x'), { grades: [-3, 4] });
  assert.deepEqual(insideChoice('sec-1', '4'), { section: 'sec-1' });
  for (const none of [insideChoice(), insideChoice('', ''), insideChoice(undefined, 'x')]) assert.equal(none, null);
});
