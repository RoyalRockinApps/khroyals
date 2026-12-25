/** storage: internal API implementation. Screens import the connect facade. */
import { run, sb } from './client';
import { wasRefused } from './errors';

let turn = 0;   // goes up when the account leaves: links asked for before are dropped
export function clearSignedUrls() { turn++; avatarSigned.clear(); photoUrls.clear(); }

type PhotoBucket = 'avatars' | 'marketplace' | 'volunteer' | 'boards' | 'announcements';

export async function uploadJpeg(bucket: PhotoBucket, path: string, base64: string) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  await run(sb().storage.from(bucket).upload(path, bytes.buffer, { contentType: 'image/jpeg' }));
}

export async function removeStoredPhoto(bucket: PhotoBucket, path?: string | null) {
  if (path && !/^https?:/.test(path)) await run(sb().storage.from(bucket).remove([path]));
}

/** After a save that failed, the photo uploaded for it: deleted only if the school's database refused, since a save whose answer was lost may be using it. */
export async function dropUnsavedPhoto(bucket: PhotoBucket, path: string, error: unknown) {
  if (wasRefused(error)) await removeStoredPhoto(bucket, path).catch(() => {});
}

/** Roll back an upload if attaching it to its record is refused. Old files are removed only after attachment. */
export async function replacePhoto(path: string, base64: string, attach: () => Promise<unknown>, oldPath?: string | null) {
  await uploadJpeg('avatars', path, base64);
  try { await attach(); }
  catch (error) { await dropUnsavedPhoto('avatars', path, error); throw error; }
  // A cleanup failure must not report a successful profile change as a failed save.
  await removeStoredPhoto('avatars', oldPath).catch(() => {});
}

// Private photos: storage paths become signed links. `until` is when a link stops working (a minute early); one is
// renewed well before that, keeps showing while the renewal can't get through, and is never handed out after it.
type SignedLink = { url: string; until: number };
const HOUR = 3600_000;
const linkUntil = (asked: number, seconds: number) => asked + seconds * 1000 - 60_000;

// Profile photos.
export const avatarSigned = new Map<string, SignedLink>();
const AVATAR_SECONDS = 24 * 3600, AVATAR_RENEW = 4 * HOUR;

export const avatarUrl = (path: string | null | undefined) => {
  if (!path || /^https?:/.test(path)) return path ?? '';
  const link = avatarSigned.get(path);
  return link && link.until > Date.now() ? link.url : '';
};

export async function signAvatars(paths: (string | null | undefined)[]) {
  const need = [...new Set(paths.filter((x): x is string =>
    !!x && !/^https?:/.test(x) && (avatarSigned.get(x)?.until ?? 0) < Date.now() + AVATAR_RENEW))];
  if (!need.length) return;
  const asked = turn, at = Date.now();
  const { data } = await sb().storage.from('avatars').createSignedUrls(need, AVATAR_SECONDS);
  if (asked !== turn) return;
  for (const d of data ?? []) if (d.path && d.signedUrl) avatarSigned.set(d.path, { url: d.signedUrl, until: linkUntil(at, AVATAR_SECONDS) });
}

export const photoUrls = new Map<string, SignedLink>();
const PHOTO_SECONDS = 3600, PHOTO_RENEW = HOUR / 6;

/** Signed URLs for photos in a private bucket, by path, cached for most of their hour. A photo without a working link is left out. */
export async function signedPhotoUrls(bucket: PhotoBucket, paths: string[]): Promise<Record<string, string>> {
  const key = (p: string) => `${bucket}/${p}`;
  const need = [...new Set(paths)].filter((p) => (photoUrls.get(key(p))?.until ?? 0) < Date.now() + PHOTO_RENEW);
  if (need.length) {
    const asked = turn, at = Date.now();
    const { data } = await sb().storage.from(bucket).createSignedUrls(need, PHOTO_SECONDS);
    if (asked !== turn) return {};
    for (const d of data ?? []) if (d.path && d.signedUrl) photoUrls.set(key(d.path), { url: d.signedUrl, until: linkUntil(at, PHOTO_SECONDS) });
  }
  const now = Date.now();
  return Object.fromEntries(paths.flatMap((p) => { const link = photoUrls.get(key(p)); return link && link.until > now ? [[p, link.url]] : []; }));
}

/** Signed URLs for marketplace photos (the bucket is private). */
export const marketPhotoUrls = (paths: string[]) => signedPhotoUrls('marketplace', paths);
