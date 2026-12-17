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
