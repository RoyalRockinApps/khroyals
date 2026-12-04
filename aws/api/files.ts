/**
 * Files (/storage/v1/…): the bytes are in the school's S3 bucket under <bucket>/<name>, and every file still has its
 * storage.objects row, so the migrations' storage policies decide who may upload, read and remove it, as on Supabase.
 *
 *   POST /storage/v1/upload  { bucket, path, contentType, size }  → { url, fields }: a form POST straight to S3, signed
 *                            for exactly that name and type and at most the bucket's size limit (the row goes in first,
 *                            as the caller, so a policy that refuses the upload refuses it here)
 *   POST /storage/v1/sign    { bucket, paths, expiresIn }          → [{ path, signedUrl, error }] like createSignedUrls:
 *                            links only for files the caller may read
 *   POST /storage/v1/remove  { bucket, paths }                     → [{ name }] removed (S3 follows through the outbox)
 */
import type { Tx } from './db';
import { apiError } from './errors';
import type { Answer } from './rpc';
import { presignPost, presignUrl, type Credentials } from './sigv4';

export type FileStore = { bucket: string; region: string; credentials: () => Credentials; now?: () => Date };

const DEFAULT_LIMIT = 50 * 1024 * 1024;
const SIGNED_MAX = 7 * 24 * 3600;

/** A name a policy can judge and S3 can store: no empty, dot or dot-dot segments, nothing hidden. */
export function validName(name: unknown): name is string {
  return typeof name === 'string' && name.length > 0 && name.length <= 900 && !name.startsWith('/')
    && !/[\u0000-\u001f\u007f\\]/.test(name) && name.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..');
}

/** Whether a type is allowed by a bucket's list ('image/*' style wildcards, as Supabase allows). */
export function typeAllowed(type: string, allowed: string[] | null): boolean {
  if (!allowed?.length) return true;
  return allowed.some((a) => a === type || (a.endsWith('/*') && type.startsWith(a.slice(0, -1))));
}

const host = (s: FileStore) => `${s.bucket}.s3.${s.region}.amazonaws.com`;

type Bucket = { id: string; file_size_limit: number | null; allowed_mime_types: string[] | null };

async function bucketOf(tx: Tx, id: unknown): Promise<Bucket> {
  if (typeof id !== 'string' || !/^[a-z0-9-]{1,63}$/.test(id)) throw apiError(400, 'InvalidBucket', 'Bucket not found');
  const [b] = await tx.query<Bucket>(`select id, file_size_limit::float8 as file_size_limit, allowed_mime_types from storage.buckets where id = $1`, [id]);
  if (!b) throw apiError(404, 'NoSuchBucket', 'Bucket not found');
  return b;
}

export async function fileRequest(tx: Tx, action: string, body: any, store: FileStore): Promise<Answer> {
  const now = store.now ? store.now() : new Date();
  const bucket = await bucketOf(tx, body?.bucket);

  if (action === 'upload') {
    const { path, contentType, size } = body ?? {};
    if (!validName(path)) throw apiError(400, 'InvalidKey', 'Invalid file name');
    if (typeof contentType !== 'string' || !/^[\w.+-]+\/[\w.+-]+$/.test(contentType)) throw apiError(400, 'InvalidMimeType', 'Invalid file type');
    if (!typeAllowed(contentType, bucket.allowed_mime_types)) throw apiError(415, 'InvalidMimeType', `mime type ${contentType} is not supported`);
    const limit = bucket.file_size_limit ?? DEFAULT_LIMIT;
    if (typeof size !== 'number' || size <= 0 || size > limit) throw apiError(413, 'EntityTooLarge', 'The object exceeded the maximum allowed size');
    // As the caller: the bucket's insert policy decides. A name already taken is a 409, as on Supabase.
    await tx.query(`insert into storage.objects (bucket_id, name, metadata) values ($1, $2, $3)`,
      [bucket.id, path, JSON.stringify({ mimetype: contentType, size })]);
    const fields = presignPost({ bucket: store.bucket, key: `${bucket.id}/${path}`, contentType, maxBytes: limit, region: store.region,
      credentials: store.credentials(), date: now, expires: 600 });
    return { status: 200, body: { url: `https://${host(store)}/`, fields, path: `${bucket.id}/${path}` } };
  }

  const paths: unknown = body?.paths;
  if (!Array.isArray(paths) || !paths.length || paths.length > 1000) throw apiError(400, 'InvalidRequest', 'paths must be a list of file names');
  const names = paths.filter(validName);

  if (action === 'sign') {
    const expires = Math.min(Math.max(Number(body?.expiresIn) || 3600, 1), SIGNED_MAX);
    // As the caller: the bucket's select policy decides which of these they may read.
    const visible = new Set((await tx.query<{ name: string }>(
      `select name from storage.objects where bucket_id = $1 and name = any(array(select json_array_elements_text($2::json)))`,
      [bucket.id, JSON.stringify(names)])).map((r) => r.name));
    return {
      status: 200,
      body: paths.map((p) => visible.has(p as string)
        ? { path: p, signedUrl: presignUrl({ method: 'GET', host: host(store), path: `/${bucket.id}/${p}`, region: store.region, service: 's3',
          credentials: store.credentials(), date: now, expires }), error: null }
        : { path: p, signedUrl: null, error: 'Either the object does not exist or you do not have access to it' }),
    };
  }

  if (action === 'remove') {
    // As the caller: the bucket's delete policy decides; aws.file_deleted queues the S3 delete for after the commit.
    const removed = await tx.query<{ name: string }>(
      `delete from storage.objects where bucket_id = $1 and name = any(array(select json_array_elements_text($2::json))) returning name`,
      [bucket.id, JSON.stringify(names)]);
    return { status: 200, body: removed.map((r) => ({ name: r.name, bucket_id: bucket.id })) };
  }

  throw apiError(404, 'NotFound', 'Unknown storage action');
}
