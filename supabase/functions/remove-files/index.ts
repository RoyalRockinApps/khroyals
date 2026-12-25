/**
 * Deletes the stored files no record uses any more (app.unused_files): ones the app couldn't delete itself, because
 * the phone lost its connection or somebody else had uploaded them. pg_cron wakes it every ten minutes when something
 * is due (app.kick_remove_files). It needs no caller secret: it only deletes what the database listed and has just
 * checked is unused, so calling it can't pick a file. Its answer is counts, never names. The database takes a file off
 * the list once it's really gone from Storage, and hands back the ones that aren't later.
 * Deploy with JWT verification off (scripts/supabase_setup.mjs does it).
 */
import { createClient } from 'npm:@supabase/supabase-js@2.118.0';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

Deno.serve(async () => {
  let removed = 0, failed = 0;
  // Up to 1,000 files a time; the next run takes the rest.
  for (let round = 0; round < 10; round++) {
    const { data, error } = await db.rpc('unused_files_claim', { p_limit: 100 });
    if (error) return Response.json({ error: 'The list of files could not be read.', removed, failed }, { status: 503 });
    const files = (data ?? []) as { bucket: string; path: string }[];
    if (!files.length) break;
    for (const bucket of new Set(files.map((f) => f.bucket))) {
      const paths = files.filter((f) => f.bucket === bucket).map((f) => f.path);
      const gone = await db.storage.from(bucket).remove(paths)
        .then((r) => ({ n: r.data?.length ?? 0, problem: r.error?.message ?? null }), (e) => ({ n: 0, problem: String(e) }));
      removed += gone.n;
      failed += paths.length - gone.n;
      if (gone.problem) await db.rpc('unused_files_failed', { p_bucket: bucket, p_paths: paths, p_error: gone.problem });
    }
  }
  return Response.json({ removed, failed });
});
