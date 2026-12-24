/**
 * Files that belong to a record (a doctor's note, turned-in work, photos, a chat's or bulletin's attachments): uploaded
 * first, then saved with it. When something goes wrong in between, whether the files may go depends on what's known:
 *
 *   * an upload failed: nothing was saved, so every file of this try goes, the one that failed included (it may have
 *     arrived without its answer);
 *   * the school's database refused to save it: they go;
 *   * no answer came back (`wasRefused` is false): it may well be saved, so the files stay. `saved` looks at the
 *     record, and if it's there the save worked after all.
 *
 * What the phone can't delete, the school's server does (app.unused_files in …_unused_files.sql: what a record let go
 * of within minutes, uploads never saved after a day), and it never lets a file in use be deleted.
 */
import { run, sb } from './client';
import { wasRefused } from './errors';

export type PutFile = (path: string, body: ArrayBuffer | Blob, contentType: string) => Promise<void>;

/**
 * Uploads with `put`, saves what `upload` answers, and tidies up as above. `saved` reads the record back after an
 * unanswered save: what `save` would have answered, or null when it isn't there.
 */
export async function saveWithFiles<U, T>(bucket: string, upload: (put: PutFile) => Promise<U>, save: (uploaded: U) => Promise<T>,
  saved?: (uploaded: U) => Promise<{ answer: T } | null>): Promise<T> {
  const sent: string[] = [];
  const put: PutFile = async (path, body, contentType) => {
    sent.push(path);
    try {
      await run(sb().storage.from(bucket).upload(path, body, { contentType }));
    } catch (e) {
      if (/already exists/i.test(String((e as Error)?.message))) sent.pop();   // someone's saved file, not this try's
      throw e;
    }
  };
  let uploaded: U;
  try {
    uploaded = await upload(put);
  } catch (e) {
    await removeFiles(bucket, sent);
    throw e;
  }
  try {
    return await save(uploaded);
  } catch (e) {
    if (wasRefused(e)) await removeFiles(bucket, sent);
    else {
      const found = await saved?.(uploaded).catch(() => null);
      if (found) return found.answer;
    }
    throw e;
  }
}

/**
 * Deletes files no record uses. Answers whether they're all gone, and never throws: the change that let go of them is
 * already saved, and the school's server deletes what's left.
 */
export async function removeFiles(bucket: string, paths: string[]): Promise<boolean> {
  if (!paths.length) return true;
  try {
    // Storage lists what it deleted, and leaves out, without an error, what it wouldn't (someone else's file).
    return (await run(sb().storage.from(bucket).remove(paths))).length >= paths.length;
  } catch {
    return false;
  }
}

/** For whoever took a private file back, when `removeFiles` couldn't delete all of it. */
export const FILE_LEFT = 'The file itself is still being deleted: the school’s server finishes that by itself, usually within 15 minutes.';
