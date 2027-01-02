/** The "Google Play build" workflow's upload: what it sends Google, and who may ask Google for the token. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const load = () => import('../scripts/play_upload.mjs');

/** Google's replies, in order of asking; what was asked is kept. */
function google(commit: { status: number; message?: string }[], releases?: unknown[]) {
  const asked: { method: string; url: string; body?: unknown; auth: string }[] = [];
  const fetch = async (url: string, init: any) => {
    asked.push({ method: init.method, url, body: init.body, auth: init.headers.Authorization });
    const reply = (status: number, data: unknown) => ({ ok: status < 300, status, text: async () => JSON.stringify(data) });
    if (url.endsWith(':commit')) {
      const c = commit.shift()!;
      return reply(c.status, c.message ? { error: { message: c.message } } : {});
    }
    if (url.includes('/bundles')) return reply(200, { versionCode: 10002 });
    if (init.method === 'GET') return reply(200, { track: 'alpha', releases });
    return reply(200, { id: 'edit1' });
  };
  return { asked, fetch };
}

const send = async (g: ReturnType<typeof google>, now = false) =>
  (await load()).publish({ token: 't', packageName: 'com.example.app', bundle: Buffer.from('aab'), now, fetch: g.fetch as any });

const put = (g: ReturnType<typeof google>) => JSON.parse(g.asked.filter((a) => a.method === 'PUT').at(-1)!.body as string).releases;

test('the bundle goes up as a draft: an older draft gives way, and what the testers have stays', async () => {
  const live = { status: 'completed', versionCodes: ['10000'] };
  const g = google([{ status: 200 }], [{ status: 'draft', versionCodes: ['10001'] }, live]);
  assert.deepEqual(await send(g), { versionCode: 10002, status: 'draft' });
  assert.deepEqual(g.asked.map((a) => `${a.method} ${a.url.split('/applications/com.example.app/')[1]}`),
    ['POST edits', 'POST edits/edit1/bundles?uploadType=media', 'GET edits/edit1/tracks/alpha', 'PUT edits/edit1/tracks/alpha', 'POST edits/edit1:commit']);
  assert.deepEqual(put(g), [live, { status: 'draft', versionCodes: ['10002'] }]);
  assert.ok(g.asked.every((a) => a.auth === 'Bearer t'));
  const first = google([{ status: 200 }]);   // nothing on the track yet
  await send(first);
  assert.deepEqual(put(first), [{ status: 'draft', versionCodes: ['10002'] }]);
});

test('only when asked does it go to the testers; a listing never published takes it as a draft; refusals use Google\'s words', async () => {
  const g = google([{ status: 200 }], [{ status: 'completed', versionCodes: ['10000'] }]);
  assert.deepEqual(await send(g, true), { versionCode: 10002, status: 'completed' });
  assert.deepEqual(put(g), [{ status: 'completed', versionCodes: ['10002'] }]);
  const draft = google([{ status: 400, message: 'Only releases with status draft may be created on draft app.' }, { status: 200 }]);
  assert.deepEqual(await send(draft, true), { versionCode: 10002, status: 'draft' });
  await assert.rejects(send(google([{ status: 403, message: 'The caller does not have permission' }])), /403.*does not have permission/);
});

test('every push to main makes one, always as a draft', () => {
  const yml = read('.github/workflows/play.yml');
  assert.match(yml, /\non:\n {2}push:\n {4}branches: \[main\]\n {2}workflow_dispatch:/);
  assert.match(yml, /PLAY_RELEASE: \$\{\{ inputs\.release && 'now' \|\| 'draft' \}\}/);
  assert.match(yml, /release:\n[^\n]*\n {8}type: boolean\n {8}default: false/);
  assert.doesNotMatch(yml, /pull_request/);
  assert.equal(yml.match(/inputs\.school(?! \|\| 'khroyals')/g), null, 'a push has no inputs');
});

test('only the upload job can ask Google for a token, only on main, and no key is kept', () => {
  const yml = read('.github/workflows/play.yml');
  assert.equal(yml.match(/id-token: write/g)?.length, 1);
  const upload = yml.slice(yml.indexOf('\n  upload:'));
  assert.match(upload, /id-token: write/);
  assert.match(upload, /github\.ref == 'refs\/heads\/main'/);
  assert.match(upload, /environment: google-play-\$\{\{ inputs\.school \|\| 'khroyals' \}\}/);
  assert.doesNotMatch(upload, /npm (ci|install)/);
  assert.doesNotMatch(yml, /credentials_json|serviceAccountJson/);
  assert.match(read('scripts/play_access.sh'), /repository_id == .*environment == .*ref == 'refs\/heads\/main'/);
});
