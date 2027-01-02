#!/usr/bin/env node
// Puts a signed App Bundle on a Google Play testing track (the "Google Play build" workflow runs it).
//   GOOGLE_ACCESS_TOKEN=… [SCHOOL=<id>] [PLAY_TRACK=alpha] [PLAY_RELEASE=now] node scripts/play_upload.mjs <file.aab>
// It's saved as a draft for someone to roll out in Play Console, unless PLAY_RELEASE=now gives it to the track's testers.
// Google calls the closed testing track "alpha".
// The token is a short-lived one for the service account that may release this app (scripts/play_access.sh).
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const API = 'https://androidpublisher.googleapis.com';

/** Google's own words from an error reply, or the reply itself. */
function reason(text) {
  try { return JSON.parse(text).error.message; } catch { return text.slice(0, 500); }
}

/**
 * One edit: upload the bundle, put it on the track, commit. As a draft it takes the place of an older draft only: what
 * the testers have now stays. With `now` it goes to them, except that a listing never published only takes drafts.
 */
export async function publish({ token, packageName, bundle, track = 'alpha', now = false, fetch = globalThis.fetch }) {
  const call = async (what, url, { headers, ...init }) => {
    const r = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...headers } });
    const text = await r.text();
    if (!r.ok) throw new Error(`${what} failed (${r.status}): ${reason(text)}`);
    return text ? JSON.parse(text) : {};
  };
  const edits = `${API}/androidpublisher/v3/applications/${packageName}/edits`;
  const { id } = await call('Opening the app in Google Play', edits, { method: 'POST', body: '{}' });
  const { versionCode } = await call('Uploading the bundle', `${API}/upload/androidpublisher/v3/applications/${packageName}/edits/${id}/bundles?uploadType=media`,
    { method: 'POST', body: bundle, headers: { 'Content-Type': 'application/octet-stream' } });
  const { releases = [] } = await call(`Reading the ${track} track`, `${edits}/${id}/tracks/${track}`, { method: 'GET' });
  const release = async (status) => {
    const kept = status === 'draft' ? releases.filter((r) => r.status !== 'draft') : [];
    await call(`Putting it on the ${track} track`, `${edits}/${id}/tracks/${track}`,
      { method: 'PUT', body: JSON.stringify({ track, releases: [...kept, { status, versionCodes: [String(versionCode)] }] }) });
    await call('Saving the release', `${edits}/${id}:commit`, { method: 'POST' });
    return { versionCode, status };
  };
  if (!now) return release('draft');
  try {
    return await release('completed');
  } catch (e) {
    if (!/draft app/i.test(e.message)) throw e;
    return release('draft');
  }
}

async function main() {
  const [file] = process.argv.slice(2);
  const token = process.env.GOOGLE_ACCESS_TOKEN;
  if (!file || !token) throw new Error('Usage: GOOGLE_ACCESS_TOKEN=… node scripts/play_upload.mjs <file.aab>');
  const school = process.env.SCHOOL || 'khroyals';
  const { expo } = JSON.parse(readFileSync(new URL(`../schools/${school}/app.json`, import.meta.url), 'utf8'));
  const track = process.env.PLAY_TRACK || 'alpha';
  const now = process.env.PLAY_RELEASE === 'now';
  const { versionCode, status } = await publish({ token, packageName: expo.android.package, bundle: readFileSync(file), track, now });
  if (status === 'completed') console.log(`✓ version code ${versionCode} is released to the ${track} track's testers`);
  else console.log(`${now ? '::warning::The app has never been published, so Google only takes a draft. ' : '✓ '}Version code ${versionCode} is a draft on the ${track} track. To release it: Play Console → Testing → Closed testing.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(`::error::${e.message}`); process.exit(1); });
}
