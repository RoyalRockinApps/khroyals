/** Report and block (Apple's guideline 1.2) and Google Play's background location notice. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { REPORT_KINDS, REPORT_REASONS } from '../src/comms/reportKinds';
import { backgroundLocationNotice } from '../src/carline/locationNotice';

const ROOT = join(__dirname, '..');
const read = (f: string) => readFileSync(join(ROOT, f), 'utf8');
const migration = read('supabase/migrations/20261218000112_report_block.sql');
const listIn = (col: string) => [...migration.match(new RegExp(`${col}\\s+text not null[^\\n]*check \\(${col} in \\(([^)]*)\\)`))![1].matchAll(/'(\w+)'/g)].map((m) => m[1]);

test('report kinds and reasons are the same in the app and the database', () => {
  assert.deepEqual(listIn('kind'), [...REPORT_KINDS]);
  assert.deepEqual(listIn('reason'), REPORT_REASONS.map((r) => r.key));
});

test('every chat offers Report and Block on other people\'s messages', () => {
  const files = (dir: string): string[] => readdirSync(join(ROOT, dir), { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx$/.test(e.name) ? [join(dir, e.name)] : []));
  const chats = [...files('app'), ...files('src')].filter((f) => /<ChatBubbles[\s<]/.test(read(f)));
  assert.ok(chats.length >= 6);
  for (const f of chats) {
    for (const use of read(f).split(/<ChatBubbles[\s<]/).slice(1)) assert.match(use.slice(0, use.indexOf('/>')), /reportAs=/, f);
  }
  // A Connect group's own long-press menu has them too, and leaves out the blocked person's messages.
  const group = read('src/comms/GroupChat.tsx');
  assert.match(group, /reportItems\(/);
  assert.match(group, /useBlocked\(\)/);
});

test('Google Play: the background location notice comes before the phone asks, and says what it\'s for', () => {
  const n = backgroundLocationNotice('KH Royals');
  assert.match(n.body, /collects location data/);
  assert.match(n.body, /even when the app is closed or not in use/);
  assert.match(n.body, /car line/);
  const card = read('src/carline/AutoCheckInCard.tsx');
  assert.ok(card.indexOf('await askFirst()') > 0 && card.indexOf('await askFirst()') < card.indexOf('enableAutoCheckIn()', card.indexOf('const toggle')));
  const app = JSON.parse(read('app.json')).expo;
  assert.deepEqual(app.android.blockedPermissions, ['android.permission.FOREGROUND_SERVICE_LOCATION', 'android.permission.SYSTEM_ALERT_WINDOW']);
});
