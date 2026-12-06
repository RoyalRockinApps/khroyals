/** src/carline/onTheWay.ts: "I'm on my way" on the car line, when it shows, the estimate without Apple Maps, and the labels. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ON_WAY_EARLY_MINUTES, ON_WAY_KEEP_MINUTES, canSayOnTheWay, comingIn, comingOrder, estimateMinutes, metresBetween, minutesUntil,
} from '../src/carline/onTheWay';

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
