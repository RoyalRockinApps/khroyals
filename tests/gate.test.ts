/** src/gate.ts and app/_layout.tsx: only approved accounts get past the welcome screen. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { BROWSE_WHILE_WAITING, browsable, gateFor } from '../src/gate';

test('signed out sees sign-in; signed in but not approved waits; approved gets in', () => {
  assert.equal(gateFor(null), 'out');
  assert.equal(gateFor({ pending: true }), 'waiting');
  assert.equal(gateFor({ pending: false }), 'in');
  assert.equal(gateFor({ pending: false }, true), 'device', 'a computer choosing to link to the phone or take over');
  assert.equal(gateFor({ pending: true }, true), 'waiting');
});

test('the welcome screen covers the whole app, from the root layout', () => {
  const root = readFileSync(join(__dirname, '../app/_layout.tsx'), 'utf8');
  assert.match(root, /useAccountGate\(\)/);
  assert.match(root, /<AccountGate /, 'mounted over every screen');
});

test('waiting for approval, only the public screens can be opened', () => {
  for (const { path } of BROWSE_WHILE_WAITING) {
    const file = join(__dirname, '../app', path);
    assert.ok(existsSync(`${file}.tsx`) || existsSync(join(file, 'index.tsx')), `${path} is a screen`);
  }
  assert.ok(browsable('/calendar'));
  assert.ok(browsable('/royal-news/123'));
  assert.ok(!browsable('/'), 'the tabs stay covered');
  for (const p of ['/groups', '/messages', '/children', '/carline', '/photos', '/calendarx', '/admin']) assert.ok(!browsable(p), p);
  const root = readFileSync(join(__dirname, '../app/_layout.tsx'), 'utf8');
  assert.match(root, /browsable\(path\)/, 'the root layout lifts the welcome screen only on those paths');
});
