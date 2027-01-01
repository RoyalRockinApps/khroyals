#!/usr/bin/env bash
# Build the Android App Bundle (.aab) Google Play takes, signed with the school's upload key.
#
#   [SCHOOL=wca] ANDROID_UPLOAD_STORE=/path/upload.jks ANDROID_UPLOAD_KEY_ALIAS=upload \
#   ANDROID_UPLOAD_STORE_PASSWORD=… APP_BUILD_NUMBER=400 scripts/play_build.sh
#
# Make the key once per school and keep it out of the repo (DEVELOPING.md → Google Play). APP_BUILD_NUMBER is the
# version code: Play refuses one it has seen, so each upload needs a higher one. The "Google Play build" workflow runs
# this with its own number, then sends the file to internal testing (play_upload.mjs). Needs Java 17 and the Android SDK.
# This script itself uploads nothing.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${ANDROID_UPLOAD_STORE:?Set ANDROID_UPLOAD_STORE to the file with the upload key}"
: "${ANDROID_UPLOAD_KEY_ALIAS:?Set ANDROID_UPLOAD_KEY_ALIAS to the name of the key in it}"
: "${ANDROID_UPLOAD_STORE_PASSWORD:?Set ANDROID_UPLOAD_STORE_PASSWORD}"
: "${APP_BUILD_NUMBER:?Set APP_BUILD_NUMBER, higher than any version code Play has}"
export ANDROID_UPLOAD_STORE="$(cd "$(dirname "$ANDROID_UPLOAD_STORE")" && pwd)/$(basename "$ANDROID_UPLOAD_STORE")" CI=1
[ -f "$ANDROID_UPLOAD_STORE" ] || { echo "No key at $ANDROID_UPLOAD_STORE" >&2; exit 1; }

school="${SCHOOL:-khroyals}"
npx expo prebuild --platform android --clean --no-install
(cd android && ./gradlew bundleRelease --no-daemon ${GRADLE_ARGS:-})

mkdir -p out
aab="out/$school-1.$APP_BUILD_NUMBER.aab"
cp android/app/build/outputs/bundle/release/app-release.aab "$aab"
# Play refuses the development key, and only after the upload: look here first.
signer="$(keytool -printcert -jarfile "$aab")"
if grep -q "CN=Android Debug" <<<"$signer" || ! grep -q "SHA256:" <<<"$signer"; then
  echo "The bundle isn't signed with the upload key" >&2; exit 1
fi
grep -m1 "SHA256:" <<<"$signer"
echo "Built $aab (version code $APP_BUILD_NUMBER). Upload it in the Play Console → Testing → Internal testing."
