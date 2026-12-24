// Cross the app's actual RPC and upload adapters with a synthetic object store.
// Keep a distinct record of attachments the simulated server has committed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./support/fixture.cjs');
const { workTypeOf, WORK_TYPES } = require('../src/assignments/fileTypes.ts');
const years = require('../src/gallery/years.ts');
const errors = require('../src/api/errors.ts');

const ok = data => ({ error: null, data });
const fail = (message, code) => ({ data: null, error: { message, ...(code && { code }) } });
const lost = () => new TypeError('Network request failed');
const page = { name: 'Example.pdf', mimeType: 'application/pdf', body: new ArrayBuffer(8), size: 8 };
const picture = { full: 'AQI=', thumb: 'Aw==', width: 2, height: 1, caption: 'Synthetic photo' };

// save: 'ok', 'reject' (the database says no) or 'lost-reply' (saved, but no answer came back; 'lost-request': never
// arrived). readBack: whether the record can be read afterward. failUpload stops that upload; arrived keeps its file.
function files({ user = 'fixture', failUpload, arrived = false, save = 'ok', previous = null, failDelete = false, notMine = false, readBack = false } = {}) {
  const uploads = [], removed = [], calls = [], links = [], attached = new Set();
  const stored = new Set(previous ? [previous] : []);
  const reads = [], records = { absence_reports: [], assignment_files: [], gallery_photos: [] };
  const supabase = {
    storage: { from: bucket => ({
      async upload(path, body, options) {
        uploads.push({ bucket, path, bytes: body.byteLength, type: options.contentType });
        if (failUpload === uploads.length) {
          if (arrived) stored.add(path);
          return fail('Upload interrupted');
        }
        if (stored.has(path)) return fail('Already exists');
        stored.add(path);
        return ok({ path });
      },
      async remove(paths) {
        removed.push(...paths);
        if (failDelete) return fail('Cleanup unavailable');
        // Storage answers with what it deleted; someone else's file is left out without an error.
        return ok(notMine ? [] : paths.filter(path => stored.delete(path)).map(name => ({ name })));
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
      if (save === 'reject') return fail('Record rejected', 'P0001');
      if (save === 'lost-request') throw lost();
      let result;
      if (name === 'gallery_add_photos') {
        for (const photo of args.p_photos) {
          attached.add(photo.path);
          attached.add(photo.path.replace(/\.jpg$/, '_t.jpg'));
          records.gallery_photos.push({ id: 'photo', path: photo.path });
        }
        result = args.p_photos.length;
      } else if (name === 'assignment_file_add') {
        attached.add(args.p_path);
        result = { id: 'file', assignment_id: args.p_assignment, student_id: user, path: args.p_path,
          name: args.p_name, mime_type: args.p_mime, size_bytes: args.p_size, created_at: '2026-12-01T00:00:00Z' };
        records.assignment_files.push(result);
      } else if (name === 'absence_attach_note' || name === 'assignment_file_remove') {
        if (args.p_path) attached.add(args.p_path);
        if (args.p_path) records.absence_reports.push({ id: args.p_id, doctor_note: args.p_path });
        result = previous;
      } else throw Error('Unexpected fixture call ' + name);
      if (save === 'lost-reply') throw lost();
      return ok(result);
    },
    from: table => ({ select: () => ({ eq: async (column, value) => {
      reads.push(table);
      if (!readBack) throw lost();
      return ok(records[table].filter(row => row[column] === value));
    } }) }),
  };
  const client = fixture('src/api/client.ts', { './supabase': { supabase } });
  const uploading = fixture('src/api/uploads.ts', { './client': client, './errors': errors });
  const imports = { './client': client, './session': { current: user ? { id: user } : null }, './uploads': uploading };
  const notes = fixture('src/api/absences.ts', imports);
  const work = fixture('src/api/assignments.ts', { ...imports,
    './realtime': {}, '../assignments/fileTypes': { WORK_TYPES } });
  let sequence = 0;
  const gallery = fixture('src/api/gallery.ts', { ...imports, '../gallery/years': years }, {
    Date: class extends Date { static now() { return 1800000000000 + sequence++; } },
    Math: Object.assign(Object.create(Math), { random: () => 0.5 }),
  });
  return { notes, work, gallery, uploading, uploads, removed, calls, links, attached, stored, reads };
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

  test('[R43' + 'abc'[i] + '] ' + label + ' keeps committed files when the acknowledgement is lost', async () => {
    const f = files({ save: 'lost-reply' });
    await assert.rejects(submit(f), /Network request failed/);
    assert.equal(f.calls[0].name, operation);
    assert.equal(f.attached.size, label === 'gallery' ? 2 : 1);
    assert.deepEqual([...f.attached].filter(path => !f.stored.has(path)), []);
    assert.deepEqual(f.removed, [], 'the app does not even ask');
  });

  test(label + ' saved without an answer counts as saved once the record shows it', async () => {
    const expected = await submit(files());
    const f = files({ save: 'lost-reply', readBack: true, previous: label === 'note' ? 'older' : null });
    const answer = await submit(f);
    assert.deepEqual(answer, label === 'schoolwork' ? { ...expected, path: f.uploads[0].path } : expected);
    assert.equal(f.calls.length, 1, 'never sent twice');
    assert.equal(f.reads.length, 1);
    assert.deepEqual(f.removed, []);
  });

  test(label + ' that never arrived says so and leaves its files to the school’s server', async () => {
    const f = files({ save: 'lost-request', readBack: true });
    await assert.rejects(submit(f), /Network request failed/);
    assert.equal(f.reads.length, 1);
    assert.deepEqual(f.removed, [], 'the save may still be on its way');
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

for (const index of [1, 2]) for (const arrived of [false, true]) {
  test('[' + (index === 1 ? 'R42a' : 'R42b') + '] No orphan image after thumbnail ' + index + ' fails'
    + (arrived ? ' but arrived' : ''), async () => {
    const f = files({ failUpload: 2 * index, arrived, previous: 'earlier' });
    await assert.rejects(f.gallery.addGalleryPhotos('album', [picture, picture]), /Upload interrupted/);
    assert.deepEqual(f.calls, []);
    assert.equal(f.uploads.length, 2 * index);
    assert.match(f.uploads.at(-1).path, /_t\.jpg$/);
    assert.deepEqual(f.stored, new Set(['earlier']));
  });
}

test('A name already taken never deletes the file that has it', async () => {
  const f = files({ previous: 'taken' });
  await assert.rejects(f.uploading.saveWithFiles('gallery', async put => {
    await put('new', new ArrayBuffer(1), 'image/jpeg');
    await put('taken', new ArrayBuffer(1), 'image/jpeg');
  }, assert.fail), /Already exists/);
  assert.deepEqual(f.removed, ['new']);
  assert.deepEqual(f.stored, new Set(['taken']));
});

for (const note of [true, false]) {
  const name = note ? 'doctor’s note' : 'assignment';
  const remove = f => note ? f.notes.removeDoctorNote('report') : f.work.removeWork('file');
  test('Withdrawing a ' + name + ' removes the stored file after the row changes', async () => {
    const f = files({ previous: 'fixture/file' });
    assert.equal(await remove(f), true);
    assert.equal(f.calls.length, 1);
    assert.deepEqual(f.removed, ['fixture/file']);
    assert.equal(f.stored.size, 0);
  });
  // The screen then says the file is still being deleted. The school's server does it: tests/db.test.ts "unused files".
  for (const why of ['failDelete', 'notMine']) {
    test('[' + (note ? 'R44a' : 'R44b') + '] A ' + name + ' file that stays behind is reported (' + why + ')', async () => {
      const f = files({ previous: 'fixture/file', [why]: true });
      assert.equal(await remove(f), false);
      assert.equal(f.calls.length, 1);
      assert.deepEqual(f.removed, ['fixture/file']);
      assert.ok(f.stored.has('fixture/file'));
    });
  }
}
