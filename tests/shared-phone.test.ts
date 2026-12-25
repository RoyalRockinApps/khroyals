/**
 * A phone may be shared, so everything the app keeps for an account goes when the account leaves (src/accountCleanup.ts;
 * agent-tests/shared-phone.spec.cjs runs it with the real modules). This lists every place the app stores something: a
 * new one has to say here why the next person on the phone may not see it, and be cleared if they could.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const files = ['src', 'app'].flatMap((d) => (readdirSync(join(root, d), { recursive: true }) as string[]).map((f) => join(d, f)))
  .filter((f) => /\.tsx?$/.test(f)).map((f) => f.replaceAll('\\', '/'));

/** Cleared by src/accountCleanup.ts, or by src/api/session.ts as the account changes. */
const CLEARED: Record<string, string> = {
  'src/accountCleanup.ts': 'AsyncStorage.setItem(OWNER, \'\')',
  'src/api/session.ts': 'forgetDirectory()',
  'src/homeSnapshot.ts': 'clearHomeSnapshot',
  'src/comms/localInbox.ts': 'clearLocalNotifications',
  'src/sports/recent.ts': 'forgetRecentActivities',
  'src/carline/carPass.ts': 'forgetCarPass',
  'src/carline/autoCheckIn.ts': 'pauseAutoCheckIn',
};
/** Nothing of anyone's: how this phone shows the app, or kept per person. */
const HARMLESS: Record<string, string> = {
  'src/remembered.ts': 'which cards are open',
  'src/staffView.ts': 'the Standard / Staff switch',
  'src/alerts/loudness.ts': 'that the phone was asked about Do Not Disturb',
  'src/tour/tour.ts': 'who has seen the tour, by id',
  'src/api/deviceKey.ts': 'the secret of this device, replaced at each sign-in',
  'src/api/deviceKey.web.ts': 'the same, on the web',
  'src/api/vault.ts': 'the encrypted place the others keep theirs in, and its key',
  'src/api/vault.web.ts': 'the same, on the web',
  'src/api/supabase.ts': 'the sign-in itself, which Supabase removes',
  'app/tv.tsx': 'a TV\'s own key to today\'s car line board, typed in by staff: no account\'s, over with the line',
};

test('everything stored on the phone is cleared when the account leaves, or is nothing of theirs', () => {
  const stores = files.filter((f) => /AsyncStorage|SecureStore|localStorage|sessionStorage|indexedDB|\bvault\.|storage: vault/.test(read(f)));
  assert.deepEqual(stores.sort(), [...Object.keys(CLEARED), ...Object.keys(HARMLESS)].sort(),
    'Clear it in src/accountCleanup.ts and list it here, or say here why the next person may keep it.');
  const cleanup = read('src/accountCleanup.ts') + read('src/api/session.ts');
  for (const [file, how] of Object.entries(CLEARED)) assert.ok(cleanup.includes(how), `${file}: ${how} is called when an account leaves`);
});

test('anything that says something about a person is kept encrypted (src/api/vault.ts)', () => {
  // Plain storage is for switches and bare ids; what else goes in it has to be nothing of anyone's.
  const PLAIN: Record<string, string> = {
    'src/accountCleanup.ts': "the account's id", 'src/carline/carPass.ts': "the account's id", 'src/carline/autoCheckIn.ts': "the account's id",
    'src/sports/recent.ts': 'ids of activities opened', 'src/remembered.ts': 'a switch', 'src/staffView.ts': 'a switch',
    'src/alerts/loudness.ts': 'a switch', 'src/tour/tour.ts': 'a switch per account',
  };
  const plain = files.filter((f) => /async-storage/.test(read(f)) && !f.startsWith('src/api/vault.'));
  assert.deepEqual(plain.sort(), Object.keys(PLAIN).sort(), 'Keep it with src/api/vault.ts, or say here why it needs no protection.');
  assert.match(read('src/api/supabase.ts'), /auth: \{ storage: vault,/);
});

test('nothing on an Android phone goes into a backup or straight to a new phone', () => {
  const app = JSON.parse(read('app.json')).expo;
  assert.equal(app.android.allowBackup, false);
  assert.ok(app.plugins.includes('./plugins/withoutBackups'));
  const { refuseBackups, RULES } = require('../plugins/withoutBackups.js');
  assert.deepEqual(refuseBackups({ $: { 'android:allowBackup': 'true' } }).$, {
    'android:allowBackup': 'false', 'android:fullBackupContent': 'false', 'android:dataExtractionRules': '@xml/no_backup_rules' });
  for (const part of ['cloud-backup', 'device-transfer']) {
    const rules = RULES.slice(RULES.indexOf(`<${part}>`), RULES.indexOf(`</${part}>`));
    for (const domain of ['file', 'database', 'sharedpref', 'root']) assert.ok(rules.includes(`<exclude domain="${domain}" path="."/>`), `${part}: ${domain}`);
    assert.doesNotMatch(rules, /<include/);
  }
});

test('the account changes in one place, which clears what it kept and tells the cleanup', () => {
  const s = read('src/api/session.ts');
  assert.equal(s.match(/\baccountId = /g)?.length, 1, 'only become() sets it');
  const become = s.slice(s.indexOf('function become'), s.indexOf('\n}\n', s.indexOf('function become')));
  for (const call of ['clearSession()', 'clearHomeSnapshot()', 'forgetDirectory()', 'leavers.forEach']) assert.ok(become.includes(call), call);
  // Without a connection Supabase first says nobody is signed in: only SIGNED_OUT or another account is believed.
  assert.match(s, /if \(uid \|\| event === 'SIGNED_OUT'\) become\(uid\)/);
});

test('the app watches for it, and starts every screen fresh', () => {
  const layout = read('app/_layout.tsx');
  assert.match(layout, /useEffect\(\(\) => watchAccounts\(\), \[\]\)/);
  assert.match(layout, /<Fragment key=\{turn\}>/);
  assert.match(layout, /if \(turn\) router\.dismissTo\('\/'\)/, 'back to the one set of tabs (dismissAll and replace stacked a second one)');
  const fresh = layout.slice(layout.indexOf('<Fragment key={turn}>'), layout.indexOf('</Fragment>'));
  for (const part of ['{stack}', '<SplashGate', '<TourOverlay', '<UsageTracker']) assert.ok(fresh.includes(part), `${part} starts fresh`);
});
