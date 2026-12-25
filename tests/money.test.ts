/** src/money.ts: every price, fee and payment typed in the app is read the same strict way. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { amountHint, dollars, readDollars } from '../src/money';
import { parseDollars } from '../src/schoolForms/payments';
import { readTicketRows, reviewTickets, toCents } from '../src/tickets/labels';

const any = { max: Infinity };

test('plain dollars and cents, a leading $ and thousands separators are read', () => {
  const good: [string, number][] = [['0', 0], ['7', 700], ['7.5', 750], ['7.05', 705], ['$7.50', 750], ['$ 12', 1200], [' 25 ', 2500], ['1,200', 120000],
    ['1,234,567.89', 123456789], ['1200', 120000], ['0.01', 1], ['0.29', 29], ['1.10', 110], ['007', 700]];
  for (const [text, cents] of good) assert.equal(readDollars(text, any), cents, text);
});

test('anything that could mean two amounts is not an amount', () => {
  for (const text of ['7,50', '12,50', '1,2', '1,2345', '12,34,567', '1200,000', ',500', '1.200,50', '1 200', '1 2.50', '1$5', '5$', '$$5', '-5', '+5', '7.555', '7.',
    '.50', '1e3', '0x10', 'ten', 'NaN', '', ' ', '$', '٧']) assert.equal(readDollars(text, any), null, JSON.stringify(text));
});

test('every amount shown reads back as the same cents, and the limits hold', () => {
  for (const cents of [0, 1, 9, 10, 29, 99, 100, 101, 5999, 123456, 9_999_999]) assert.equal(readDollars(dollars(cents), any), cents);
  assert.equal(readDollars('10', { min: 1000, max: 1000 }), 1000);
  assert.equal(readDollars('10.01', { max: 1000 }), null);
  assert.equal(readDollars('9.99', { min: 1000, max: 2000 }), null);
  assert.deepEqual([toCents('1,000'), toCents('1000.01'), parseDollars('0'), parseDollars('0.01')], [100000, null, null, 1]);
});

test('the amount shows under the box as it will be saved', () => {
  const limits = { min: 1, max: 100_000 };
  assert.deepEqual(amountHint('', limits), {});
  assert.deepEqual(amountHint('12.', limits), {}, 'still typing');
  assert.deepEqual(amountHint('1200', { max: 1_000_000 }), { hint: '$1,200.00' });
  assert.deepEqual(amountHint('0', { max: 100 }), { hint: 'Free' });
  assert.match(amountHint('12,50', limits).error!, /like 25 or 25\.50/);
  assert.equal(amountHint('5000', limits).error, 'From $0.01 to $1,000.00');
});

test('nothing else in the app turns typed text into cents', () => {
  const files = ['app', 'src'].flatMap((d) => (readdirSync(join(__dirname, '..', d), { recursive: true }) as string[]).map((f) => join(d, f)))
    .filter((f) => /\.tsx?$/.test(f) && f !== join('src', 'money.ts'));
  assert.deepEqual(files.filter((f) => /(parseFloat|Number)\([^)]*\)\s*\*\s*100\b/.test(readFileSync(join(__dirname, '..', f), 'utf8'))), [], 'use readDollars (src/money.ts)');
});

test('a kind of ticket without a price is never published as free', () => {
  const row = (name: string, price: string, limit = '') => ({ name, price, limit });
  assert.match(readTicketRows([row('Adult', '10'), row('Student', '')]).problem!, /price for Student: 0 if it's free.*remove it/);
  assert.match(readTicketRows([row('Student', '  ', '50')]).problem!, /price for Student/);
  assert.match(readTicketRows([row('', '10')]).problem!, /a name/);
  assert.match(readTicketRows([row('', '', '50')]).problem!, /a name/);
  assert.match(readTicketRows([row('Adult', '7,50')]).problem!, /Adult's price in dollars/);
  assert.match(readTicketRows([row('Adult', '1,500')]).problem!, /\$1,000 at most/);
  for (const limit of ['0', '1.5', 'ten']) assert.match(readTicketRows([row('Adult', '10', limit)]).problem!, /limit is a number/);
  const read = readTicketRows([{ id: 'a', ...row(' Adult ', '$10', '200') }, row('Under 5', '0'), row('', '')]);
  assert.deepEqual(read, { types: [{ id: 'a', name: 'Adult', priceCents: 1000, capacity: 200 }, { id: undefined, name: 'Under 5', priceCents: 0, capacity: null }] });
  assert.equal(reviewTickets(read.types!), 'Adult: $10, up to 200\nUnder 5: Free, no limit');
});
