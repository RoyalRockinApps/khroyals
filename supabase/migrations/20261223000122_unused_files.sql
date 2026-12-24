-- Files nobody uses any more leave Storage, whoever dropped them and whatever happened to their connection
-- (ROADMAP items 42 to 44). Four buckets: the photo gallery, doctors' notes, turned-in work and the Folder's files.
--
--   * A file a record still uses can't be deleted by the app, on any version of it: an app whose save went through
--     but whose answer was lost used to delete the file it had just attached.
--   * When a record lets go of its file (removed, replaced, or gone with its assignment, album, note or account), the
--     file goes on a list in the same transaction. The app still deletes it right away when it can; the remove-files
--     Edge Function deletes the rest (one a phone lost its connection on, or that another person uploaded).
--   * Once a day, files uploaded more than a day ago that no record ever used join the list.

/** Files waiting to be deleted. Private: only the functions below, and the remove-files Edge Function. */
create table app.unused_files (
  bucket     text not null,
  path       text not null,
  queued_at  timestamptz not null default now(),
  next_try   timestamptz not null default now(),
  tries      int not null default 0,
  last_error text,
  primary key (bucket, path)
);
create index on app.unused_files (next_try);
revoke all on app.unused_files from public, anon, authenticated;

create index on public.absence_reports (doctor_note) where doctor_note is not null;
create index on public.folder_note_attachments (path) where path is not null;

/**
 * Whether a record uses this file (a gallery photo's thumbnail, "<file>_t.jpg", goes with its photo). A bucket that
 * isn't listed always counts as used, so nothing here ever deletes from it: list one only with every place that
 * keeps its paths.
 */
create function app.file_used(p_bucket text, p_path text) returns boolean
language sql stable security definer set search_path = public as $$
  select case p_bucket
    when 'gallery' then exists (select 1 from gallery_photos where path = regexp_replace(p_path, '_t\.jpg$', '.jpg'))
    when 'absence-notes' then exists (select 1 from absence_reports where doctor_note = p_path)
    when 'assignment-files' then exists (select 1 from assignment_files where path = p_path)
    when 'folder-files' then exists (select 1 from folder_note_attachments where path = p_path)
    else true
  end
$$;

-- Deleting from the app: your own files, as before, and never one in use. Storage answers a refused one as not deleted.
drop policy "gallery: remove your own, or files no photo uses" on storage.objects;
create policy "gallery: remove files no photo uses, your own or as staff" on storage.objects for delete to authenticated
  using (bucket_id = 'gallery' and app.school_role() is not null
         and ((storage.foldername(name))[1] = auth.uid()::text or app.is_staff()) and not app.file_used(bucket_id, name));
drop policy "absence notes: the uploader removes theirs" on storage.objects;
create policy "absence notes: the uploader removes theirs once unused" on storage.objects for delete to authenticated
  using (bucket_id = 'absence-notes' and (storage.foldername(name))[1] = auth.uid()::text and not app.file_used(bucket_id, name));
drop policy "assignment files: the student removes theirs" on storage.objects;
create policy "assignment files: the student removes theirs once unused" on storage.objects for delete to authenticated
  using (bucket_id = 'assignment-files' and (storage.foldername(name))[1] = auth.uid()::text and not app.file_used(bucket_id, name));
drop policy "folder files: the uploader removes theirs" on storage.objects;
create policy "folder files: the uploader removes theirs once unused" on storage.objects for delete to authenticated
  using (bucket_id = 'folder-files' and (storage.foldername(name))[1] = auth.uid()::text and not app.file_used(bucket_id, name));

/** A record let go of its file (trigger arguments: the bucket and the column). The app gets two minutes to delete it first. */
create function app.file_dropped() returns trigger
language plpgsql security definer set search_path = public as $$
declare gone text := to_jsonb(old) ->> tg_argv[1];
begin
  if gone is null then return null; end if;
  if tg_op = 'UPDATE' then
    if to_jsonb(new) ->> tg_argv[1] is not distinct from gone then return null; end if;
  end if;
  insert into app.unused_files (bucket, path, next_try)
  select tg_argv[0], f, now() + interval '2 minutes'
  from unnest(case when tg_argv[0] = 'gallery' then array[gone, regexp_replace(gone, '\.jpg$', '_t.jpg')] else array[gone] end) f
  on conflict (bucket, path) do nothing;
  return null;
end $$;
create trigger file_dropped after delete or update of path on public.gallery_photos
  for each row execute function app.file_dropped('gallery', 'path');
create trigger file_dropped after delete or update of doctor_note on public.absence_reports
  for each row execute function app.file_dropped('absence-notes', 'doctor_note');
create trigger file_dropped after delete or update of path on public.assignment_files
  for each row execute function app.file_dropped('assignment-files', 'path');
create trigger file_dropped after delete or update of path on public.folder_note_attachments
  for each row execute function app.file_dropped('folder-files', 'path');

/** Takes off the list what's done: files already gone from Storage, and any a record uses after all. */
create function app.settle_unused_files() returns void
language sql security definer set search_path = public as $$
  delete from app.unused_files f
  where app.file_used(f.bucket, f.path)
     or not exists (select 1 from storage.objects o where o.bucket_id = f.bucket and o.name = f.path)
$$;

/**
 * Daily: files uploaded more than a day ago that no record uses (the phone lost its connection before saving, or
 * before it could clean up). A bucket with more than 500 of them is left alone, with a warning: that many means
 * something is wrong with the records, not that many lost connections.
 */
create function app.find_unused_files() returns int
language plpgsql security definer set search_path = public as $$
declare b text; found text[]; n int := 0;
begin
  foreach b in array array['gallery', 'absence-notes', 'assignment-files', 'folder-files'] loop
    select array_agg(o.name) into found from storage.objects o
    where o.bucket_id = b and o.created_at < now() - interval '1 day' and not app.file_used(b, o.name);
    if coalesce(cardinality(found), 0) > 500 then
      raise warning 'unused files: % in % look unused, so none were listed', cardinality(found), b;
      continue;
    end if;
    insert into app.unused_files (bucket, path) select b, f from unnest(found) f on conflict (bucket, path) do nothing;
    n := n + coalesce(cardinality(found), 0);
  end loop;
  return n;
end $$;

/**
 * remove-files takes the files due now, each checked again: still in Storage and still unused. A file it can't delete
 * comes back after 10 minutes, then 20, 40… up to a day; one it did is taken off once it's really gone from Storage.
 */
create function public.unused_files_claim(p_limit int default 100) returns table (bucket text, path text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform app.settle_unused_files();
  return query
    update app.unused_files f set tries = f.tries + 1,
      next_try = now() + least(interval '10 minutes' * power(2, least(f.tries, 10)), interval '1 day')
    from (select q.bucket, q.path from app.unused_files q where q.next_try <= now()
          order by q.next_try, q.bucket, q.path limit greatest(1, least(p_limit, 500)) for update skip locked) due
    where f.bucket = due.bucket and f.path = due.path
    returning f.bucket, f.path;
end $$;

/** Why Storage wouldn't delete them, for whoever looks into it. */
create function public.unused_files_failed(p_bucket text, p_paths text[], p_error text) returns void
language sql security definer set search_path = public as $$
  update app.unused_files set last_error = left(p_error, 300) where bucket = p_bucket and path = any (p_paths)
$$;

/** Every ten minutes: wake remove-files when something is due. */
create function app.kick_remove_files() returns void
language plpgsql security definer set search_path = public as $$
declare url text := app.setting('functions_url');
begin
  perform app.settle_unused_files();
  if url is null or not exists (select 1 from app.unused_files where next_try <= now()) then return; end if;
  begin
    perform net.http_post(url := url || '/remove-files', body := '{}'::jsonb, headers := '{"Content-Type": "application/json"}'::jsonb);
  exception when others then
    raise warning 'remove-files kick failed: %', sqlerrm;
  end;
end $$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('remove-files', '*/10 * * * *', 'select app.kick_remove_files()');
    perform cron.schedule('find-unused-files', '50 7 * * *', 'select app.find_unused_files()');
  end if;
exception when others then
  raise notice 'could not schedule remove-files: %', sqlerrm;
end $$;

revoke all on function app.file_dropped(), app.settle_unused_files(), app.find_unused_files(), app.kick_remove_files() from public, anon, authenticated;
revoke all on function public.unused_files_claim(int), public.unused_files_failed(text, text[], text) from public, anon, authenticated;
grant execute on function public.unused_files_claim(int), public.unused_files_failed(text, text[], text) to service_role;
