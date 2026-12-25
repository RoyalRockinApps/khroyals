/**
 * How a change reaches a school's live project (.github/workflows/supabase.yml, scripts/supabase_setup.mjs): checked,
 * rehearsed on staging, then live in the school's own environment. The script runs here against a pretend Supabase.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SCHOOLS } from '../schools/index.js';

const ROOT = join(__dirname, '..');
const read = (f: string) => readFileSync(join(ROOT, f), 'utf8');
const live = SCHOOLS.map((id) => JSON.parse(read(`schools/${id}/app.json`)).expo.extra.supabaseUrl as string);

const deploy = (args: string[], env: Record<string, string>, pretend = {}) => new Promise<{ code: number; out: string }>((done) => {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(SUPABASE|DEMO|DEV_REDIRECT|WEB_PORTAL|SCHOOL)/.test(k)));
  execFile(process.execPath, ['--import', join(ROOT, 'tests/fixtures/pretend-supabase.mjs'), join(ROOT, 'scripts/supabase_setup.mjs'), '--deploy', ...args],
    { env: { ...clean, SUPABASE_ACCESS_TOKEN: 'made-up', PRETEND: JSON.stringify(pretend), ...env } as unknown as NodeJS.ProcessEnv },
    (e, stdout, stderr) => done({ code: e ? Number(e.code) : 0, out: stdout + stderr }));
});
const asked = (out: string) => out.split('\n').filter((l) => l.startsWith('> '));

test('a change goes live only after the checks and the rehearsal passed, each school in its own environment', () => {
  const flow = read('.github/workflows/supabase.yml'), job = (name: string) => new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  \\w+:\\n|$)`).exec(flow)![1];
  assert.match(flow, /\npermissions:\n {2}contents: read\n/);
  assert.match(job('checks'), /npm run typecheck[\s\S]*npm test/);
  assert.match(job('rehearsal'), /needs: checks\n[\s\S]*environment: staging\n[\s\S]*--deploy --staging/);
  assert.match(job('deploy'), /needs: \[checks, rehearsal\]\n[\s\S]*environment: live-\$\{\{ matrix\.school \}\}/);
  // Only the live job sees a school's token, and nothing from npm runs beside it.
  assert.deepEqual([...job('rehearsal').matchAll(/secrets\.(\w+)/g)].map((m) => m[1]), ['SUPABASE_ACCESS_TOKEN_STAGING']);
  assert.doesNotMatch(job('checks'), /secrets[.[]/);
  assert.doesNotMatch(job('deploy'), /npm (ci|install|run)/);
  for (const id of SCHOOLS) assert.match(job('deploy'), new RegExp(`- school: ${id}\\n`));
});

test("the rehearsal refuses a school's own project, before asking it anything", async () => {
  const runs = await Promise.all([
    deploy(['--staging'], {}),
    ...live.flatMap((url) => [deploy(['--staging'], { SUPABASE_URL: `${url}/` }), deploy(['--staging'], { SUPABASE_URL: 'https://staging.supabase.co', SUPABASE_PROJECT_REF: new URL(url).hostname.split('.')[0] })]),
  ]);
  for (const { code, out } of runs) { assert.equal(code, 1); assert.deepEqual(asked(out), []); }
});

test('a rehearsal touches only the staging project', async () => {
  const { code, out } = await deploy(['--staging'], { SUPABASE_URL: 'https://madeupstaging.supabase.co' });
  assert.equal(code, 0, out);
  assert.match(out, /✓ all \d+ functions are on and start/);
  for (const line of asked(out)) assert.match(line, /madeupstaging/);
});

test("a function that isn't on, or never starts, fails the deploy by name", async () => {
  const [off, boot] = await Promise.all([deploy([], {}, { off: ['tickets'] }), deploy([], {}, { boot: ['send-push'] })]);
  assert.deepEqual([off.code, boot.code], [1, 1]);
  assert.match(off.out, /Not running: tickets/);
  assert.match(boot.out, /Not running: send-push \(503\)/);
});
