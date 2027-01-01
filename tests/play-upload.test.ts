/** The "Google Play build" workflow's upload: what it sends Google, and who may ask Google for the token. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const load = () => import('../scripts/play_upload.mjs');

/** Google's replies, in order of asking; what was asked is kept. */
function google(commit: { status: number; message?: string }[]) {
  const asked: { method: string; url: string; body?: unknown; auth: string }[] = [];
  const fetch = async (url: string, init: any) => {
    asked.push({ method: init.method, url, body: init.body, auth: init.headers.Authorization });
    const reply = (status: number, data: unknown) => ({ ok: status < 300, status, text: async () => JSON.stringify(data) });
    if (url.endsWith(':commit')) {
      const c = commit.shift()!;
      return reply(c.status, c.message ? { error: { message: c.message } } : {});
    }
    if (url.includes('/bundles')) return reply(200, { versionCode: 10002 });
    return reply(200, { id: 'edit1' });
  };
  return { asked, fetch };
}

const send = async (g: ReturnType<typeof google>) =>
  (await load()).publish({ token: 't', packageName: 'com.example.app', bundle: Buffer.from('aab'), fetch: g.fetch as any });

test('the bundle goes up and becomes the internal testing release', async () => {
  const g = google([{ status: 200 }]);
  assert.deepEqual(await send(g), { versionCode: 10002, status: 'completed' });
  assert.deepEqual(g.asked.map((a) => `${a.method} ${a.url.split('/applications/com.example.app/')[1]}`),
    ['POST edits', 'POST edits/edit1/bundles?uploadType=media', 'PUT edits/edit1/tracks/internal', 'POST edits/edit1:commit']);
  assert.deepEqual(JSON.parse(g.asked[2].body as string), { track: 'internal', releases: [{ status: 'completed', versionCodes: ['10002'] }] });
  assert.ok(g.asked.every((a) => a.auth === 'Bearer t'));
});

test('a listing never published takes it as a draft; any other refusal fails with Google\'s words', async () => {
  const draft = google([{ status: 400, message: 'Only releases with status draft may be created on draft app.' }, { status: 200 }]);
  assert.deepEqual(await send(draft), { versionCode: 10002, status: 'draft' });
  assert.match(draft.asked.at(-2)!.body as string, /"status":"draft"/);
  await assert.rejects(send(google([{ status: 403, message: 'The caller does not have permission' }])), /403.*does not have permission/);
});

test('only the upload job can ask Google for a token, only on main, and no key is kept', () => {
  const yml = read('.github/workflows/play.yml');
  assert.equal(yml.match(/id-token: write/g)?.length, 1);
  const upload = yml.slice(yml.indexOf('\n  upload:'));
  assert.match(upload, /id-token: write/);
  assert.match(upload, /github\.ref == 'refs\/heads\/main'/);
  assert.match(upload, /environment: google-play-\$\{\{ inputs\.school \}\}/);
  assert.doesNotMatch(upload, /npm (ci|install)/);
  assert.doesNotMatch(yml, /credentials_json|serviceAccountJson/);
  assert.match(read('scripts/play_access.sh'), /repository_id == .*environment == .*ref == 'refs\/heads\/main'/);
});
