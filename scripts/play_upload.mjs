#!/usr/bin/env node
// Puts a signed App Bundle on a Google Play testing track (the "Google Play build" workflow runs it).
//   GOOGLE_ACCESS_TOKEN=… [SCHOOL=<id>] [PLAY_TRACK=alpha] node scripts/play_upload.mjs <file.aab>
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
 * One edit: upload the bundle, make it the track's release, commit. A listing that was never published only takes
 * draft releases, so the release is then saved as a draft for someone to roll out in Play Console.
 */
export async function publish({ token, packageName, bundle, track = 'alpha', fetch = globalThis.fetch }) {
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
  const release = async (status) => {
    await call(`Putting it on the ${track} track`, `${edits}/${id}/tracks/${track}`,
      { method: 'PUT', body: JSON.stringify({ track, releases: [{ status, versionCodes: [String(versionCode)] }] }) });
    await call('Saving the release', `${edits}/${id}:commit`, { method: 'POST' });
  };
  try {
    await release('completed');
    return { versionCode, status: 'completed' };
  } catch (e) {
    if (!/draft app/i.test(e.message)) throw e;
    await release('draft');
    return { versionCode, status: 'draft' };
  }
}

async function main() {
  const [file] = process.argv.slice(2);
  const token = process.env.GOOGLE_ACCESS_TOKEN;
  if (!file || !token) throw new Error('Usage: GOOGLE_ACCESS_TOKEN=… node scripts/play_upload.mjs <file.aab>');
  const school = process.env.SCHOOL || 'khroyals';
  const { expo } = JSON.parse(readFileSync(new URL(`../schools/${school}/app.json`, import.meta.url), 'utf8'));
  const track = process.env.PLAY_TRACK || 'alpha';
  const { versionCode, status } = await publish({ token, packageName: expo.android.package, bundle: readFileSync(file), track });
  console.log(status === 'completed'
    ? `✓ version code ${versionCode} is on the ${track} track`
    : `::warning::Version code ${versionCode} is saved as a DRAFT: the app has never been published. In Play Console open Testing → Closed testing, review the release and roll it out.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(`::error::${e.message}`); process.exit(1); });
}
