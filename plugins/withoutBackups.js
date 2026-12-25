/**
 * Android: nothing the app keeps on a phone goes into Google's backups or straight to a new phone. The sign-in and the
 * school's data are encrypted with a key that stays on the phone (src/api/vault.ts), so a copy would be no use there,
 * and the car screen's pass belongs to one phone. A new phone starts clean: sign in, and it all comes from the school.
 * (android.allowBackup, in app.json, turns off the backups; from Android 12 on, moving to a new phone asks these rules.)
 * iPhones need nothing: AsyncStorage leaves its files out of backups, and the keys never leave the phone.
 */
const { mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { AndroidConfig, withAndroidManifest, withDangerousMod } = require('expo/config-plugins');

const NAME = 'no_backup_rules';
const EVERYTHING = ['root', 'file', 'database', 'sharedpref', 'external', 'device_root', 'device_file', 'device_database', 'device_sharedpref'];
const exclude = (indent) => EVERYTHING.map((domain) => `${indent}<exclude domain="${domain}" path="."/>`).join('\n');
const RULES = `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
  <cloud-backup>
${exclude('    ')}
  </cloud-backup>
  <device-transfer>
${exclude('    ')}
  </device-transfer>
</data-extraction-rules>
`;

/** On the manifest's application element. */
function refuseBackups(application) {
  application.$['android:allowBackup'] = 'false';
  application.$['android:fullBackupContent'] = 'false';
  application.$['android:dataExtractionRules'] = `@xml/${NAME}`;
  return application;
}

const withoutBackups = (config) => withDangerousMod(
  withAndroidManifest(config, (c) => {
    refuseBackups(AndroidConfig.Manifest.getMainApplicationOrThrow(c.modResults));
    return c;
  }),
  ['android', (c) => {
    const dir = join(c.modRequest.platformProjectRoot, 'app/src/main/res/xml');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${NAME}.xml`), RULES);
    return c;
  }],
);

module.exports = withoutBackups;
module.exports.refuseBackups = refuseBackups;
module.exports.RULES = RULES;
