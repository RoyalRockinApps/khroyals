/**
 * The settings that keep one person out of another's account. The app is passwordless, so the only proof of who
 * someone is is that they read their email: these check the code and the deploy script keep it that way.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const setup = read('scripts/supabase_setup.mjs');

test('every deploy requires a new account to confirm its email', () => {
  assert.match(setup, /mailer_autoconfirm: false/);
  assert.doesNotMatch(setup, /mailer_autoconfirm: (?!false)/);
  assert.match(setup, /if \(deployOnly\) \{[^}]*await setSessionLimits\(\);/);
  // A new account's code arrives in that email, so the deploy sets it first.
  assert.match(setup, /if \(deployOnly\) \{[^}]*await setEmailTemplates\(\);[^}]*await setSessionLimits\(\);/);
});

test('sign-in links only return to addresses the school controls', () => {
  const list = setup.slice(setup.indexOf('const REDIRECTS'), setup.indexOf("].join(',');", setup.indexOf('const REDIRECTS')));
  assert.ok(list.includes('${app.scheme}://**'));
  for (const open of ['expo.app', 'exp://', 'localhost', 'https://*']) assert.ok(!list.includes(open), open);
});

test('a link can\'t hand the app a sign-in: only a code this device asked for', () => {
  assert.match(read('src/api/supabase.ts'), /flowType: 'pkce'/);
  for (const f of ['src/api/auth.ts', 'app/+native-intent.tsx', 'app/auth.tsx']) assert.doesNotMatch(read(f), /setSession\(/, f);
});
