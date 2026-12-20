// Cross the app's actual RPC and upload adapters with a synthetic object store.
// Keep a distinct record of attachments the simulated server has committed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./support/fixture.cjs');
const { regression } = require('./support/check.cjs');
const { workTypeOf, WORK_TYPES } = require('../src/assignments/fileTypes.ts');
const years = require('../src/gallery/years.ts');

const ok = data => ({ error: null, data });
const fail = message => ({ data: null, error: { message } });
const page = { name: 'Example.pdf', mimeType: 'application/pdf', body: new ArrayBuffer(8), size: 8 };
const picture = { full: 'AQI=', thumb: 'Aw==', width: 2, height: 1, caption: 'Synthetic photo' };

function files({ user = 'fixture', failUpload, save = 'ok', previous = null, failDelete = false } = {}) {
  const uploads = [], removed = [], calls = [], links = [], attached = new Set();
  const stored = new Set(previous ? [previous] : []);
  const supabase = {
    storage: { from: bucket => ({
      async upload(path, body, options) {
        uploads.push({ bucket, path, bytes: body.byteLength, type: options.contentType });
        if (failUpload === uploads.length) return fail('Upload interrupted');
        if (stored.has(path)) return fail('Already exists');
        stored.add(path);
        return ok({ path });
      },
      async remove(paths) {
        removed.push(...paths);
        if (failDelete) return fail('Cleanup unavailable');
        for (const path of paths) stored.delete(path);
        return ok([]);
      },
      async createSignedUrl(path, seconds) {
        links.push({ bucket, path, seconds });
        return stored.has(path) ? ok({ signedUrl: 'local-' + path }) : fail('Unavailable');
      },
      async createSignedUrls(paths, seconds) {
        links.push({ bucket, paths, seconds });
        // Providers may reorder results and return a separate error per file.
        return ok([...paths].reverse().map(path => stored.has(path)
          ? { path, signedUrl: 'local-' + path } : { path, error: 'Unavailable' }));
      },
    }) },
    async rpc(name, args) {
      calls.push({ name, args });
      if (save === 'reject') return fail('Record rejected');
      let result;
      if (name === 'gallery_add_photos') {
        for (const photo of args.p_photos) {
          attached.add(photo.path);
          attached.add(photo.path.replace(/\.jpg$/, '_t.jpg'));
        }
        result = args.p_photos.length;
      } else if (name === 'assignment_file_add') {
        attached.add(args.p_path);
        result = { id: 'file', assignment_id: args.p_assignment, student_id: user, path: args.p_path,
          name: args.p_name, mime_type: args.p_mime, size_bytes: args.p_size, created_at: '2026-12-01T00:00:00Z' };
      } else if (name === 'absence_attach_note' || name === 'assignment_file_remove') {
        if (args.p_path) attached.add(args.p_path);
        result = previous;
      } else throw Error('Unexpected fixture call ' + name);
      if (save === 'lost-reply') throw new TypeError('Network request failed');
      return ok(result);
    },
  };
  const client = fixture('src/api/client.ts', { './supabase': { supabase } });
  const imports = { './client': client, './session': { current: user ? { id: user } : null } };
  const notes = fixture('src/api/absences.ts', imports);
  const work = fixture('src/api/assignments.ts', { ...imports,
    './realtime': {}, '../assignments/fileTypes': { WORK_TYPES } });
  let sequence = 0;
  const gallery = fixture('src/api/gallery.ts', { ...imports, '../gallery/years': years }, {
    Date: class extends Date { static now() { return 1800000000000 + sequence++; } },
    Math: Object.assign(Object.create(Math), { random: () => 0.5 }),
  });
  return { notes, work, gallery, uploads, removed, calls, links, attached, stored };
}

test('Supported assignment extensions round-trip in upper and lower case', () => {
  for (const [mime, { ext }] of Object.entries(WORK_TYPES)) {
    for (const suffix of [ext, ext.toUpperCase()]) assert.equal(workTypeOf(null, 'Project.' + suffix), mime);
  }
  assert.equal(workTypeOf('application/octet-stream', 'unknown.dat'), null);
});

test('Gallery year changes on July 1 and includes the following June', () => {
  for (const year of [2026, 2027, 2028]) {
    assert.equal(years.schoolYearOf(year + '-06-30'), year);
    assert.equal(years.schoolYearOf(year + '-07-01'), year + 1);
  }
});

const operations = [
  ['note', f => f.notes.attachDoctorNote('report', page), 'absence-notes', 'absence_attach_note'],
  ['schoolwork', f => f.work.turnInWork('assignment', page), 'assignment-files', 'assignment_file_add'],
  ['gallery', f => f.gallery.addGalleryPhotos('album', [picture]), 'gallery', 'gallery_add_photos'],
];

for (const [i, [label, submit, bucket, operation]] of operations.entries()) {
  test(label + ' requires a signed-in account before storage or RPC', async () => {
    const f = files({ user: null });
    await assert.rejects(submit(f), /Sign in first/);
    assert.deepEqual([f.uploads, f.calls], [[], []]);
  });

  test(label + ' uploads only to its intended bucket and links the saved objects', async () => {
    const f = files();
    await submit(f);
    assert.deepEqual(f.calls.map(c => c.name), [operation]);
    assert.deepEqual(f.stored, f.attached);
    assert.equal(f.stored.size, label === 'gallery' ? 2 : 1);
    for (const upload of f.uploads) {
      assert.equal(upload.bucket, bucket);
      assert.ok(upload.path.startsWith('fixture/'));
      assert.equal(upload.type, label === 'gallery' ? 'image/jpeg' : page.mimeType);
      assert.ok(upload.bytes > 0);
    }
    assert.deepEqual(f.removed, []);
  });

  test(label + ' stops before recording a failed upload', async () => {
    const f = files({ failUpload: 1 });
    await assert.rejects(submit(f), /Upload interrupted/);
    assert.equal(f.stored.size, 0);
    assert.deepEqual(f.calls, []);
  });

  test(label + ' cleans up an explicitly rejected save without touching the old file', async () => {
    const f = files({ save: 'reject', previous: 'existing' });
    await assert.rejects(submit(f), /Record rejected/);
    assert.equal(f.calls[0].name, operation);
    assert.deepEqual(f.stored, new Set(['existing']));
    assert.deepEqual(f.removed, f.uploads.map(x => x.path));
  });

  regression('R43' + 'abc'[i], label + ' keeps committed files when the acknowledgement is lost',
    0, label === 'gallery' ? 2 : 1, async () => {
      const f = files({ save: 'lost-reply' });
      await assert.rejects(submit(f), /Network request failed/);
      assert.equal(f.calls[0].name, operation);
      assert.equal(f.attached.size, label === 'gallery' ? 2 : 1);
      return [...f.attached].filter(path => !f.stored.has(path)).length;
    });
}

test('Assignment preview URLs last five minutes and batch downloads preserve request order', async () => {
  const { work, links, stored } = files();
  stored.add('a'); stored.add('b');
  assert.equal(await work.workFileUrl('a'), 'local-a');
  assert.deepEqual(await work.workFileUrls(['b', 'a']), ['local-b', 'local-a']);
  assert.deepEqual(links, [
    { bucket: 'assignment-files', path: 'a', seconds: 300 },
    { bucket: 'assignment-files', paths: ['b', 'a'], seconds: 600 },
  ]);
});

test('A missing file stops a batch download and an empty batch signs nothing', async () => {
  const { work, stored, links } = files();
  assert.deepEqual(await work.workFileUrls([]), []);
  assert.equal(links.length, 0);
  stored.add('a');
  await assert.rejects(work.workFileUrls(['a', 'missing']), /every file/);
  await assert.rejects(work.workFileUrl('missing'), /open the file/);
});

test('A replacement note removes only its predecessor and generates a five-minute preview', async () => {
  const f = files({ previous: 'older-note' });
  await f.notes.attachDoctorNote('report', page);
  const path = f.uploads[0].path;
  assert.deepEqual(f.removed, ['older-note']);
  assert.equal(await f.notes.doctorNoteUrl(path), 'local-' + path);
  assert.deepEqual(f.links, [{ bucket: 'absence-notes', path, seconds: 300 }]);
  await assert.rejects(f.notes.doctorNoteUrl('older-note'), /open/);
});

test('A full-image failure midway through a batch removes both parts of the completed pair', async () => {
  const f = files({ failUpload: 3 });
  const progress = [];
  await assert.rejects(f.gallery.addGalleryPhotos('album', [picture, picture], n => progress.push(n)), /Upload interrupted/);
  assert.deepEqual(progress, [1]);
  assert.equal(f.stored.size, 0);
  assert.deepEqual(f.calls, []);
});

for (const index of [1, 2]) {
  regression(index === 1 ? 'R42a' : 'R42b', 'No orphan image after thumbnail ' + index + ' fails',
    [], ['full'], async () => {
      const f = files({ failUpload: 2 * index });
      await assert.rejects(f.gallery.addGalleryPhotos('album', [picture, picture]), /Upload interrupted/);
      assert.deepEqual(f.calls, []);
      assert.equal(f.uploads.length, 2 * index);
      assert.match(f.uploads.at(-1).path, /_t\.jpg$/);
      return [...f.stored].map(path => path === f.uploads.at(-2).path ? 'full' : 'other');
    });
}

for (const note of [true, false]) {
  const name = note ? 'doctor’s note' : 'assignment';
  const remove = f => note ? f.notes.removeDoctorNote('report') : f.work.removeWork('file');
  test('Withdrawing a ' + name + ' removes the stored file after the row changes', async () => {
    const f = files({ previous: 'fixture/file' });
    await remove(f);
    assert.equal(f.calls.length, 1);
    assert.deepEqual(f.removed, ['fixture/file']);
    assert.equal(f.stored.size, 0);
  });
  regression(note ? 'R44a' : 'R44b', 'A failed ' + name + ' deletion must not silently finish',
    'handled', 'left behind', async () => {
      const f = files({ previous: 'fixture/file', failDelete: true });
      try { await remove(f); }
      catch (e) { assert.match(e.message, /Cleanup unavailable/); return 'handled'; }
      assert.equal(f.calls.length, 1);
      assert.deepEqual(f.removed, ['fixture/file']);
      return f.stored.has('fixture/file') ? 'left behind' : 'handled';
    });
}
