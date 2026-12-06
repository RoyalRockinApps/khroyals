/** src/schoolForms/attachments.ts: what can go on a bulletin or note, matching the storage bucket, and links. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { ATTACH_MAX_MB, ATTACH_TYPES, attachmentLine, cleanLink, fitPicture, linesUnder, linkName, pictureShape, splitAttachments } from '../src/schoolForms/attachments';

test("the file types and size match the folder-files bucket", () => {
  const file = readdirSync('supabase/migrations').find((f) => f.endsWith('_folder_attachments.sql'))!;
  const sql = readFileSync(`supabase/migrations/${file}`, 'utf8');
  const bucket = /values \('folder-files', 'folder-files', false, (\d+), array\[([^\]]*)\]\)/.exec(sql)!;
  assert.equal(Number(bucket[1]), ATTACH_MAX_MB * 1024 * 1024);
  assert.deepEqual([...bucket[2].matchAll(/'([^']+)'/g)].map((m) => m[1]).sort(), Object.keys(ATTACH_TYPES).sort());
});

test('links: made whole, https only, and named after their site', () => {
  assert.equal(cleanLink('www.example.com/spirit-week'), 'https://www.example.com/spirit-week');
  assert.equal(cleanLink('http://example.org'), 'https://example.org');
  assert.equal(cleanLink('  https://example.org/a?b=1  '), 'https://example.org/a?b=1');
  assert.equal(cleanLink('not a link'), null);
  assert.equal(cleanLink('example'), null);
  assert.equal(cleanLink(''), null);
  assert.equal(linkName('https://www.example.com/spirit-week?x=1'), 'www.example.com');
});

test('pictures lead; the rest in order; a line for the paper', () => {
  const list = [{ kind: 'link' as const }, { kind: 'image' as const }, { kind: 'pdf' as const }, { kind: 'image' as const }];
  const { pictures, others } = splitAttachments(list);
  assert.equal(pictures.length, 2);
  assert.deepEqual(others.map((x) => x.kind), ['link', 'pdf']);
  assert.equal(attachmentLine(list), '2 pictures · 1 PDF · 1 link');
  assert.equal(attachmentLine([]), '');
});

test('a picture fills its paper in the Folder, whole: full width when short enough, else full height', () => {
  // A flyer (1000 × 1400) in a paper's 294 × 364 room: as tall as the room, never cut off.
  const flyer = pictureShape({ width: 1000, height: 1400 })!;
  assert.deepEqual(fitPicture(294, 364, flyer), { width: 260, height: 364 });
  // A wide photo takes the full width and leaves room under it for the note's words.
  const photo = pictureShape({ width: 1400, height: 1000 })!;
  assert.deepEqual(fitPicture(294, 364, photo), { width: 294, height: 210 });
  assert.equal(linesUnder(364 - 210, 23), 6);
  // Under a flyer that fills the room, no words; one line alone isn't worth showing.
  assert.equal(linesUnder(0, 21), 0);
  assert.equal(linesUnder(40, 21), 0);
  assert.equal(linesUnder(52, 21), 2);
  // Nothing to draw until there's room, and a picture whose shape isn't known waits for it.
  assert.deepEqual(fitPicture(0, 300, flyer), { width: 0, height: 0 });
  assert.equal(pictureShape({ width: null, height: null }), null);
});
