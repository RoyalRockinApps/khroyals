/**
 * An app's gear (src/ManageButton.tsx) only goes in the header when there's something behind it. On iOS 26 the header
 * draws a glass circle around every right-hand item, so a gear that renders nothing showed as a blank circle.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(__dirname, '..');
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? files(p) : p.endsWith('.tsx') ? [p] : [];
});

test('no header shows a gear unconditionally: use manageHeader, or a condition that only passes with something to manage', () => {
  const always = /headerRight:\s*\(\)\s*=>\s*\(?\s*<ManageButton\b/;
  const offenders = files(join(ROOT, 'app')).concat(files(join(ROOT, 'src')))
    .filter((f) => always.test(readFileSync(f, 'utf8')))
    .map((f) => relative(ROOT, f));
  assert.deepEqual(offenders, []);
});

test('manageHeader leaves the header button out when there is nothing to manage', async () => {
  const source = readFileSync(join(ROOT, 'src/ManageButton.tsx'), 'utf8');
  assert.match(source, /export function manageHeader\([^)]*\)[^{]*\{\s*return items\.length \? \(\) => <ManageButton [^;]*: undefined;/);
});
