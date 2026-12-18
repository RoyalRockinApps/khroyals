/** The whitelist's pasted rows (src/admin/whitelistText.ts) and support mode's minutes left (src/support/time.ts). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseWhitelist } from '../src/admin/whitelistText';
import { minutesLeft } from '../src/support/time';

test('whitelist paste: email anywhere, names in order, a role word, header and duplicates skipped', () => {
  const { rows, problems } = parseWhitelist([
    'Email,First,Last,Role',
    'JDoe@Example.com, Jane, Doe, Teacher',
    'Sam\tSmith\tsam@example.com\tsub',
    '"pat@example.com"',
    'jdoe@example.com, Again',
    '',
  ].join('\n'));
  assert.deepEqual(problems, []);
  assert.deepEqual(rows, [
    { email: 'jdoe@example.com', firstName: 'Jane', lastName: 'Doe', role: 'teacher' },
    { email: 'sam@example.com', firstName: 'Sam', lastName: 'Smith', role: 'substitute' },
    { email: 'pat@example.com', firstName: '', lastName: '' },
  ]);
  assert.deepEqual(parseWhitelist('Jane Doe\nok@example.com').problems, ['Line 1: no email address']);
});

test('support mode: whole minutes left, rounded up; nothing once over', () => {
  const now = Date.parse('2026-12-17T15:00:00Z');
  assert.equal(minutesLeft('2026-12-17T16:00:00Z', now), 60);
  assert.equal(minutesLeft('2026-12-17T15:00:10Z', now), 1);
  assert.equal(minutesLeft('2026-12-17T14:59:00Z', now), null);
  assert.equal(minutesLeft(null, now), null);
});

test("step 7's whitelist comes from ROADMAP.md's Beta testers: only set kinds and admin roles are given; support mode is marked", async () => {
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { betaTesters } = await import('../scripts/clean_start_setup.mjs');
  const people = betaTesters(readFileSync(join(__dirname, '..', 'ROADMAP.md'), 'utf8')) as
    { email: string; first: string; last: string; role: string | null; tier: string | null; support: boolean }[];
  assert.ok(people.length >= 10);
  assert.ok(people.every((p) => /^[^@\s]+@[^@\s]+\.[a-z]+$/.test(p.email)));
  const by = (first: string) => people.find((p) => p.first === first)!;
  assert.deepEqual([by('Rachel').role, by('Rachel').tier], ['admin', 'director']);
  assert.deepEqual([by('Brenton').role, by('Brenton').tier], ['staff', 'administrator']);
  assert.ok(by('Pat').support && !by('Pat').role);
  // Ben is the director the wipe keeps (step 6): already signed up, so the whitelist gives him no role; once Rachel is
  // Director he becomes a parent with support mode, like Pat.
  assert.deepEqual([by('Ben').role, by('Ben').tier, by('Ben').support], [null, null, true]);
  assert.equal(people.filter((p) => p.tier === 'director').length, 1);
  assert.ok(people.filter((p) => !p.role && !p.support).every((p) => !p.tier));
});
