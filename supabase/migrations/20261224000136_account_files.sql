-- Deleting an account takes its files too (ROADMAP item 13). The clean-up of files no record uses
-- (…_unused_files.sql) covered the gallery, doctors' notes, turned-in work and the Folder. Now it also covers profile,
-- child and activity photos, Marketplace photos, volunteer covers, board photos, splash pages and the files in chats: when
-- the record goes (with its account, listing, message, …) or takes another file, the old one is deleted within minutes.
-- What the school keeps (a colleague's album, a message in Ask the Teacher) keeps its file.

-- Finding a chat's file by its path.
create index on public.posts using gin (files jsonb_path_ops);
create index on public.board_chat_messages using gin (files jsonb_path_ops);
create index on public.sport_chat_messages using gin (files jsonb_path_ops);
create index on public.volunteer_messages using gin (files jsonb_path_ops);
create index on public.teacher_messages using gin (files jsonb_path_ops);
create index on public.family_messages using gin (files jsonb_path_ops);
create index on public.profiles (avatar_url) where avatar_url is not null;

/**
 * Whether a record uses this file (a gallery photo's thumbnail, "<file>_t.jpg", goes with its photo). A bucket or a kind
 * of chat that isn't listed always counts as used, so nothing here ever deletes from it: list one only with every place
 * that keeps its paths.
 */
create or replace function app.file_used(p_bucket text, p_path text) returns boolean
language sql stable security definer set search_path = public as $$
  select case p_bucket
    when 'gallery' then exists (select 1 from gallery_photos where path = regexp_replace(p_path, '_t\.jpg$', '.jpg'))
    when 'absence-notes' then exists (select 1 from absence_reports where doctor_note = p_path)
    when 'assignment-files' then exists (select 1 from assignment_files where path = p_path)
    when 'folder-files' then exists (select 1 from folder_note_attachments where path = p_path)
    when 'avatars' then exists (select 1 from profiles where avatar_url = p_path)
                     or exists (select 1 from sports where photo_path = p_path)
    when 'marketplace' then exists (select 1 from market_listings where photo_path = p_path)
    when 'volunteer' then exists (select 1 from volunteer_opportunities where image = p_path)
                       or exists (select 1 from volunteer_events where image = p_path)
    when 'boards' then exists (select 1 from board_items where image = p_path)
    when 'announcements' then exists (select 1 from announcements where p_path in (splash_image, splash_photo))
    when 'chat-files' then case split_part(p_path, '/', 1)
      when 'group' then exists (select 1 from posts where files @> jsonb_build_array(jsonb_build_object('path', p_path)))
      when 'board' then exists (select 1 from board_chat_messages where files @> jsonb_build_array(jsonb_build_object('path', p_path)))
      when 'team' then exists (select 1 from sport_chat_messages where files @> jsonb_build_array(jsonb_build_object('path', p_path)))
      when 'volunteer' then exists (select 1 from volunteer_messages where files @> jsonb_build_array(jsonb_build_object('path', p_path)))
      when 'teacher' then exists (select 1 from teacher_messages where files @> jsonb_build_array(jsonb_build_object('path', p_path)))
      when 'parents' then exists (select 1 from family_messages where files @> jsonb_build_array(jsonb_build_object('path', p_path)))
      else true
    end
    else true
  end
$$;

-- As in the first four buckets: the app never deletes a file a record still uses.
create policy "files in use stay" on storage.objects as restrictive for delete to authenticated
  using (bucket_id not in ('avatars', 'marketplace', 'volunteer', 'boards', 'announcements', 'chat-files')
         or not app.file_used(bucket_id, name));

create trigger file_dropped after delete or update of avatar_url on public.profiles
  for each row execute function app.file_dropped('avatars', 'avatar_url');
create trigger file_dropped after delete or update of photo_path on public.sports
  for each row execute function app.file_dropped('avatars', 'photo_path');
create trigger file_dropped after delete or update of photo_path on public.market_listings
  for each row execute function app.file_dropped('marketplace', 'photo_path');
create trigger file_dropped after delete or update of image on public.volunteer_opportunities
  for each row execute function app.file_dropped('volunteer', 'image');
create trigger file_dropped after delete or update of image on public.volunteer_events
  for each row execute function app.file_dropped('volunteer', 'image');
create trigger file_dropped after delete or update of image on public.board_items
  for each row execute function app.file_dropped('boards', 'image');
create trigger file_dropped after delete or update of splash_image on public.announcements
  for each row execute function app.file_dropped('announcements', 'splash_image');
create trigger file_dropped_photo after delete or update of splash_photo on public.announcements
  for each row execute function app.file_dropped('announcements', 'splash_photo');

/** A message went, or lost some of its files. */
create function app.chat_files_dropped() returns trigger
language plpgsql security definer set search_path = public as $$
declare kept jsonb := '[]';
begin
  if tg_op = 'UPDATE' then kept := new.files; end if;
  insert into app.unused_files (bucket, path, next_try)
  select 'chat-files', f->>'path', now() + interval '2 minutes'
  from jsonb_array_elements(old.files) f
  where f->>'path' is not null and not kept @> jsonb_build_array(jsonb_build_object('path', f->>'path'))
  on conflict (bucket, path) do nothing;
  return null;
end $$;
revoke all on function app.chat_files_dropped() from public, anon, authenticated;
create trigger file_dropped after delete or update of files on public.posts
  for each row when (old.files <> '[]') execute function app.chat_files_dropped();
create trigger file_dropped after delete or update of files on public.board_chat_messages
  for each row when (old.files <> '[]') execute function app.chat_files_dropped();
create trigger file_dropped after delete or update of files on public.sport_chat_messages
  for each row when (old.files <> '[]') execute function app.chat_files_dropped();
create trigger file_dropped after delete or update of files on public.volunteer_messages
  for each row when (old.files <> '[]') execute function app.chat_files_dropped();
create trigger file_dropped after delete or update of files on public.teacher_messages
  for each row when (old.files <> '[]') execute function app.chat_files_dropped();
create trigger file_dropped after delete or update of files on public.family_messages
  for each row when (old.files <> '[]') execute function app.chat_files_dropped();

/**
 * Daily: files uploaded more than a day ago that no record uses (the phone lost its connection before saving, or
 * before it could clean up). A bucket with more than 500 of them is left alone, with a warning: that many means
 * something is wrong with the records, not that many lost connections.
 */
create or replace function app.find_unused_files() returns int
language plpgsql security definer set search_path = public as $$
declare b text; found text[]; n int := 0;
begin
  foreach b in array array['gallery', 'absence-notes', 'assignment-files', 'folder-files',
                           'avatars', 'marketplace', 'volunteer', 'boards', 'announcements', 'chat-files'] loop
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
