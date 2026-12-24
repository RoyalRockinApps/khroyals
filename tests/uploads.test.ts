/**
 * Files saved with a record (src/api/uploads.ts): every upload goes through the shared helpers, which never delete a
 * file after a save that went unanswered. How they behave is in agent-tests/file-lifecycle.spec.cjs; what the school's
 * server deletes, and refuses to, is in tests/db.test.ts ("unused files").
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { wasRefused } from '../src/api/errors';

const API = join(__dirname, '../src/api');
const source = (f: string) => readFileSync(join(API, f), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');

test('only the shared helpers upload to or delete from Storage', () => {
  // announcements.ts uploads a splash graphic before it is sent, and never deletes one.
  const uploads = readdirSync(API).filter((f) => /\.upload\(/.test(source(f)));
  assert.deepEqual(uploads.sort(), ['announcements.ts', 'storage.ts', 'uploads.ts']);
  const removes = readdirSync(API).filter((f) => /storage\s*\.from\([^)]*\)\s*\.remove\(/.test(source(f)));
  assert.deepEqual(removes.sort(), ['storage.ts', 'uploads.ts']);
});

test('after a failed save, a photo is deleted only through dropUnsavedPhoto', () => {
  for (const f of readdirSync(API)) {
    for (const [, body] of source(f).matchAll(/catch \((?:e|error)\) \{([\s\S]*?)\n? *\}/g)) {
      assert.ok(!/removeStoredPhoto\(/.test(body), `${f}: the save may have gone through; use dropUnsavedPhoto`);
    }
  }
});

test('an answer from the database is a refusal; no answer, or a gateway giving up, is not', () => {
  assert.equal(wasRefused(Object.assign(new Error('Upload the file first.'), { code: 'P0001' })), true);
  assert.equal(wasRefused(new TypeError('Network request failed')), false);
  assert.equal(wasRefused(new Error('upstream request timeout')), false);
});

test('every bucket the database cleans is one it knows every use of', () => {
  const sql = readFileSync(join(__dirname, '../supabase/migrations/20261223000122_unused_files.sql'), 'utf8');
  const known = [...sql.matchAll(/when '([a-z-]+)' then exists/g)].map((m) => m[1]);
  const swept = [...(/array\[('gallery'[^\]]*)\] loop/.exec(sql)?.[1] ?? '').matchAll(/'([a-z-]+)'/g)].map((m) => m[1]);
  const watched = [...sql.matchAll(/app\.file_dropped\('([a-z-]+)'/g)].map((m) => m[1]);
  assert.equal(known.length, 4);
  assert.deepEqual(swept, known);
  assert.deepEqual(watched, known);
});
