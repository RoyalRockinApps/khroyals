/** src/chat/files.ts: chat photos, videos and PDFs match the chat-files bucket and the database's checks and labels. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { CHAT_FILE_MAX_MB, CHAT_FILE_TYPES, CHAT_FILES_MAX, asChatFiles, chatFilePath, filesLabel, previewText } from '../src/chat/files';

const file = readdirSync('supabase/migrations').find((f) => f.endsWith('_chat_extras.sql'))!;
const sql = readFileSync(`supabase/migrations/${file}`, 'utf8');

test('the file types, size and count match the chat-files bucket and app.chat_files', () => {
  const bucket = /values \('chat-files', 'chat-files', false, (\d+),\s*array\[([^\]]*)\]\)/.exec(sql)!;
  assert.equal(Number(bucket[1]), CHAT_FILE_MAX_MB * 1024 * 1024);
  assert.deepEqual([...bucket[2].matchAll(/'([^']+)'/g)].map((m) => m[1]).sort(), Object.keys(CHAT_FILE_TYPES).sort());
  assert.equal(Number(/jsonb_array_length\(f\) > (\d+) then raise exception 'Send up to/.exec(sql)![1]), CHAT_FILES_MAX);
});

test("a file's path: the chat, then the uploader's own folder", () => {
  assert.equal(chatFilePath('board', 'b1', 'u1', 'x.jpg'), 'board/b1/u1/x.jpg');
});

test('labels say what was sent, the same as the notifications (app.chat_files_label)', () => {
  assert.equal(filesLabel([]), null);
  assert.equal(filesLabel([{ kind: 'image', name: 'Photo' }]), '📷 Photo');
  assert.equal(filesLabel([{ kind: 'image', name: 'a' }, { kind: 'image', name: 'b' }]), '📷 2 photos');
  assert.equal(filesLabel([{ kind: 'video', name: 'v' }]), '🎬 Video');
  assert.equal(filesLabel([{ kind: 'pdf', name: 'Rubric.pdf' }]), '📄 Rubric.pdf');
  assert.equal(filesLabel([{ kind: 'pdf', name: 'a' }, { kind: 'image', name: 'b' }]), '📎 2 files');
  for (const label of ["'📷 '", "'🎬 '", "'📄 '", "'📎 '"]) assert.ok(sql.includes(label), `the database says ${label} too`);
  assert.equal(previewText('  Hi ', [{ kind: 'image', name: 'x' }]), 'Hi');
  assert.equal(previewText('', [{ kind: 'video', name: 'x' }]), '🎬 Video');
  assert.equal(previewText(''), '');
});

test('files from the server are read leniently (an older or odd row never breaks a chat)', () => {
  assert.deepEqual(asChatFiles(null), []);
  assert.deepEqual(asChatFiles('nope'), []);
  assert.deepEqual(asChatFiles([{ kind: 'exe', path: 'a' }, { kind: 'image' }, { kind: 'pdf', path: 'p', name: 'Doc.pdf', size: -1 }]),
    [{ kind: 'pdf', path: 'p', name: 'Doc.pdf' }]);
});
