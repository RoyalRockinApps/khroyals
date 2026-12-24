const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./support/fixture.cjs');
const files = require('../src/chat/files.ts');

const attachments = ['first.pdf', 'second.pdf'].map((name, i) => ({
  key: String(i), name, kind: 'pdf', mimeType: 'application/pdf', body: new ArrayBuffer(2), size: 2,
}));

function chat({ signedIn = true, live = true, failAt, cleanupFails = false } = {}) {
  const uploads = [], removed = [];
  const storage = { from(bucket) {
    assert.equal(bucket, 'chat-files');
    return {
      async upload(path, body, opts) {
        if (uploads.length === failAt) throw Error('Upload interrupted');
        uploads.push({ path, body, opts });
      },
      async remove(paths) {
        removed.push(...paths);
        if (cleanupFails) throw Error('Cleanup failed');
      },
      async createSignedUrls(paths, ttl) {
        assert.equal(ttl, 3600);
        return { data: paths.map((path, i) => ({ path, signedUrl: i ? null : 'local-example' })) };
      },
    };
  } };
  const client = { live, run: async result => (await result) ?? [], sb: () => ({ storage }) };
  const api = fixture('src/api/chatFiles.ts', {
    './session': { current: signedIn ? { id: 'sender' } : null }, './client': client, '../chat/files': files,
    './uploads': fixture('src/api/uploads.ts', { './client': client, './errors': require('../src/api/errors.ts') }),
  });
  return {
    uploads, removed, urls: api.chatFileUrls,
    send: (send, selected = attachments) => api.sendWithFiles('teacher', 'class', selected, send),
  };
}
test('A plain message skips storage entirely', async () => {
  const c = chat();
  assert.equal(await c.send(async payload => { assert.equal(payload, undefined); return 'sent'; }, []), 'sent');
  assert.deepEqual(c.uploads, []);
});
test('Demo and signed-out sessions stop before uploading', async () => {
  for (const [options, reason] of [[{ signedIn: false }, /Sign in/], [{ live: false }, /demo data/]]) {
    const c = chat(options);
    await assert.rejects(c.send(assert.fail), reason);
    assert.deepEqual(c.uploads, []);
  }
});
test('Successful uploads keep selection order, scope paths by chat and sender and omit raw file bytes', async () => {
  const c = chat();
  const message = await c.send(async payload => payload);
  assert.deepEqual(message.map(f => f.name), attachments.map(f => f.name));
  assert.deepEqual(message.map(f => f.path), c.uploads.map(u => u.path));
  assert.equal(new Set(message.map(f => f.path)).size, 2);
  for (const file of message) {
    assert.match(file.path, /^teacher\/class\/sender\/[^/]+\.pdf$/);
    assert.ok(!('body' in file));
  }
  assert.deepEqual(c.removed, []);
});
test('A failed second upload cleans up both, since it may have arrived, and never posts a message', async () => {
  const c = chat({ failAt: 1 });
  await assert.rejects(c.send(assert.fail), /Upload interrupted/);
  assert.equal(c.uploads.length, 1);
  assert.equal(c.removed[0], c.uploads[0].path);
  assert.equal(c.removed[1], c.uploads[0].path.replace('-1.pdf', '-2.pdf'));
  assert.equal(c.removed.length, 2);
});
test('A refused message requests cleanup for every upload and preserves the original error', async () => {
  const c = chat({ cleanupFails: true });
  await assert.rejects(c.send(async () => { throw Object.assign(Error('Message rejected'), { code: 'P0001' }); }), /Message rejected/);
  assert.equal(c.removed.length, 2);
  assert.deepEqual(c.removed, c.uploads.map(u => u.path));
});
test('A message sent without an answer keeps its files: it may be in the chat', async () => {
  const c = chat();
  await assert.rejects(c.send(async () => { throw TypeError('Network request failed'); }), /Network request failed/);
  assert.equal(c.uploads.length, 2);
  assert.deepEqual(c.removed, []);
});
test('A missing signed URL cannot be paired with another attachment', async () => {
  const c = chat();
  assert.deepEqual(await c.urls(['one', 'two']), { one: 'local-example' });
  assert.deepEqual(await c.urls([]), {});
});
