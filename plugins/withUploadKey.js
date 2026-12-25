/**
 * Android: a build for Google Play is signed with the school's upload key instead of the development key that every other
 * build uses. The key is named only while building (ANDROID_UPLOAD_STORE and its passwords, scripts/play_build.sh), so
 * nothing about it is written into the project. Google signs what people install with its own key (Play App Signing).
 */
const { withAppBuildGradle } = require('expo/config-plugins');

const KEY = `
        upload {
            if (System.getenv('ANDROID_UPLOAD_STORE')) {
                storeFile file(System.getenv('ANDROID_UPLOAD_STORE'))
                storePassword System.getenv('ANDROID_UPLOAD_STORE_PASSWORD')
                keyAlias System.getenv('ANDROID_UPLOAD_KEY_ALIAS')
                keyPassword System.getenv('ANDROID_UPLOAD_KEY_PASSWORD') ?: System.getenv('ANDROID_UPLOAD_STORE_PASSWORD')
            }
        }`;
const PICK = "signingConfig System.getenv('ANDROID_UPLOAD_STORE') ? signingConfigs.upload : signingConfigs.debug";

/** In the generated app/build.gradle: the upload key, and the release build using it when it's named. */
function signWithUploadKey(gradle) {
  if (gradle.includes('ANDROID_UPLOAD_STORE')) return gradle;
  const release = /(buildTypes \{[\s\S]*?\n {8}release \{[\s\S]*?)signingConfig signingConfigs\.debug/;
  if (!/\n {4}signingConfigs \{/.test(gradle) || !release.test(gradle)) {
    throw new Error("withUploadKey: android/app/build.gradle isn't laid out as expected; a Play build would carry the development key");
  }
  return gradle.replace(/(\n {4}signingConfigs \{)/, `$1${KEY}`).replace(release, `$1${PICK}`);
}

const withUploadKey = (config) => withAppBuildGradle(config, (c) => {
  c.modResults.contents = signWithUploadKey(c.modResults.contents);
  return c;
});

module.exports = withUploadKey;
module.exports.signWithUploadKey = signWithUploadKey;
