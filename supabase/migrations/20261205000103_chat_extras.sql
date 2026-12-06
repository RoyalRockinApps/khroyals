-- More to send from a chat's + (ChatComposer's onMore): photos, videos and PDFs in every chat (Connect's Group Chat, a
-- class's and a team's parent chats, Volunteer chats, and Ask the Teacher's conversations, both kinds), and in Group Chat
-- an event people answer Going / Maybe / Can't go, and a sign-up list ("Who's bringing what?") whose lines people take.
--
-- Files are in the private 'chat-files' bucket at "<kind>/<chat id>/<uploader>/<file>" (kind: group, board, team,
-- volunteer, teacher, parents; up to 50 MB; the types in both src/chat/files.ts and the bucket, tests/chat-files.test.ts).
-- Whoever reads the chat reads its files (app.reads_chat_files), and only someone who writes in it uploads, to their own folder
-- (app.writes_chat_files; in a group that's the group's attachFiles setting). A message keeps its files as a JSON list
-- (`files` on the chat tables, `attachments` on posts) checked by app.chat_files: each one uploaded first, by the sender,
-- to that chat. A message may now be files alone.
--
-- Events and sign-up lists are posts with their details in post_events / signup_slots (the post's title is the name, so
-- an app from before shows them as a message with a heading: their kind stays one it knows, and a group's files go in
-- posts.files, not the attachments older apps read). They follow the group's poll setting (createPolls), and answering
-- or taking a line is like reacting ('react'). Who's going and who took a line show to the group, as reactions do.
-- They stay in the chat: an event here isn't on the group's calendar (that's moderators', app.can_edit_calendar).
-- Nothing new is sent: the post itself notifies as before.

-- ======================================================================
-- Files
-- ======================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chat-files', 'chat-files', false, 52428800,
        array['image/jpeg', 'image/png', 'video/mp4', 'video/quicktime', 'application/pdf'])
on conflict (id) do nothing;

/** The chat's id in a 'chat-files' path ("<kind>/<chat id>/<uploader>/<file>"), or null. */
create function app.chat_folder_id(object_name text) returns uuid
language plpgsql immutable as $$
begin
  return ((storage.foldername(object_name))[2])::uuid;
exception when others then
  return null;
end $$;

/** Whoever reads a chat: a group's members, a class's or team's parent chat, a Volunteer chat, an Ask the Teacher conversation. */
create function app.reads_chat_files(k text, c uuid, u uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(case k
    when 'group' then app.can_view_content(c, u)
    when 'board' then app.in_board_chat(c, u)
    when 'team' then app.in_team_chat(c, u)
    when 'volunteer' then app.in_volunteer_chat(c, u) or app.has_permission('groups.manage', u)
    when 'teacher' then exists (select 1 from teacher_threads t where t.id = c and app.reads_teacher_thread(t.student_id, t.teacher_id, u))
    when 'parents' then exists (select 1 from family_threads t where t.id = c and app.reads_family_thread(t.student_id, t.teacher_id, u))
  end, false)
$$;

/** Who sends files in a chat: in a group, whoever the group lets attach files; elsewhere, whoever writes in it. */
create function app.writes_chat_files(k text, c uuid, u uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(case k
    when 'group' then (app.can(c, 'attachFiles', u)->>'allowed')::boolean
    when 'board' then app.in_board_chat(c, u)
    when 'team' then app.in_team_chat(c, u)
    when 'volunteer' then app.in_volunteer_chat(c, u)
    when 'teacher' then exists (select 1 from teacher_threads t where t.id = c and u in (t.student_id, t.teacher_id)
                                and app.teaches(t.teacher_id, t.student_id))
    when 'parents' then exists (select 1 from family_threads t where t.id = c and app.writes_family_thread(t.student_id, t.teacher_id, u))
  end, false)
$$;

create policy "chat files: the chat's people read them" on storage.objects for select to authenticated
  using (bucket_id = 'chat-files' and app.reads_chat_files((storage.foldername(name))[1], app.chat_folder_id(name)));
create policy "chat files: people in the chat upload to their own folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'chat-files' and (storage.foldername(name))[3] = auth.uid()::text
              and app.writes_chat_files((storage.foldername(name))[1], app.chat_folder_id(name)));
create policy "chat files: the uploader removes theirs" on storage.objects for delete to authenticated
  using (bucket_id = 'chat-files' and (storage.foldername(name))[3] = auth.uid()::text);

/**
 * The files for a message the caller is sending in a chat: a JSON list (up to 6) of {kind: 'image' | 'video' | 'pdf',
 * path, name?, width?, height?, size?, duration?}, each one uploaded first by the caller to that chat's folder. Returns
 * the list as it's kept.
 */
create function app.chat_files(k text, c uuid, f jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a jsonb; kind text; p text; kept jsonb := '[]'; prefix text := k || '/' || c || '/' || auth.uid() || '/';
begin
  if f is null or jsonb_typeof(f) = 'null' then return '[]'; end if;
  if jsonb_typeof(f) <> 'array' then raise exception 'Send a photo, a video or a PDF.'; end if;
  if jsonb_array_length(f) > 6 then raise exception 'Send up to 6 photos, videos or files at a time.'; end if;
  for a in select * from jsonb_array_elements(f) loop
    kind := a->>'kind';
    p := a->>'path';
    if kind is null or kind not in ('image', 'video', 'pdf') then raise exception 'Send a photo, a video or a PDF.'; end if;
    if p is null or left(p, length(prefix)) <> prefix or position('..' in p) > 0 or char_length(p) > 300
       or not exists (select 1 from storage.objects where bucket_id = 'chat-files' and name = p) then
      raise exception 'Upload the file first.';
    end if;
    kept := kept || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'kind', kind, 'path', p,
      'name', left(coalesce(nullif(trim(a->>'name'), ''), case kind when 'image' then 'Photo' when 'video' then 'Video' else 'PDF' end), 120),
      'width', case when a->>'width' ~ '^\d{1,5}$' then nullif((a->>'width')::int, 0) end,
      'height', case when a->>'height' ~ '^\d{1,5}$' then nullif((a->>'height')::int, 0) end,
      'size', case when a->>'size' ~ '^\d{1,9}$' then nullif((a->>'size')::int, 0) end,
      'duration', case when a->>'duration' ~ '^\d{1,5}(\.\d+)?$' then round((a->>'duration')::numeric, 1) end)));
  end loop;
  return kept;
end $$;

/** What a message of files alone says in a notification or a preview: "📷 Photo", "🎬 2 videos", "📄 PDF", "📎 3 files". */
create function app.chat_files_label(f jsonb) returns text
language sql immutable set search_path = public as $$
  select case
    when f is null or jsonb_typeof(f) <> 'array' or jsonb_array_length(f) = 0 then null
    when (select bool_and(x->>'kind' = 'image') from jsonb_array_elements(f) x) then
      '📷 ' || case when jsonb_array_length(f) = 1 then 'Photo' else jsonb_array_length(f) || ' photos' end
    when (select bool_and(x->>'kind' = 'video') from jsonb_array_elements(f) x) then
      '🎬 ' || case when jsonb_array_length(f) = 1 then 'Video' else jsonb_array_length(f) || ' videos' end
    when jsonb_array_length(f) = 1 and f->0->>'kind' = 'pdf' then '📄 ' || coalesce(f->0->>'name', 'PDF')
    else '📎 ' || jsonb_array_length(f) || ' files'
  end
$$;

-- Every chat's messages keep their files; a message may be files alone.
alter table public.board_chat_messages add column files jsonb not null default '[]';
alter table public.sport_chat_messages add column files jsonb not null default '[]';
alter table public.volunteer_messages add column files jsonb not null default '[]';
alter table public.teacher_messages add column files jsonb not null default '[]';
alter table public.family_messages add column files jsonb not null default '[]';

alter table public.board_chat_messages drop constraint board_chat_messages_body_check;
alter table public.board_chat_messages add constraint board_chat_messages_body_check check (jsonb_typeof(files) = 'array'
  and char_length(trim(body)) <= 1000 and (trim(body) <> '' or jsonb_array_length(files) > 0));
alter table public.sport_chat_messages drop constraint sport_chat_messages_body_check;
alter table public.sport_chat_messages add constraint sport_chat_messages_body_check check (jsonb_typeof(files) = 'array'
  and char_length(trim(body)) <= 1000 and (trim(body) <> '' or jsonb_array_length(files) > 0));
alter table public.volunteer_messages drop constraint volunteer_messages_body_check;
alter table public.volunteer_messages add constraint volunteer_messages_body_check check (jsonb_typeof(files) = 'array'
  and char_length(trim(body)) <= 1000 and (trim(body) <> '' or jsonb_array_length(files) > 0));
alter table public.teacher_messages drop constraint teacher_messages_body_check;
alter table public.teacher_messages add constraint teacher_messages_body_check check (jsonb_typeof(files) = 'array'
  and char_length(trim(body)) <= 2000 and (trim(body) <> '' or jsonb_array_length(files) > 0));
alter table public.family_messages drop constraint family_messages_body_check;
alter table public.family_messages add constraint family_messages_body_check check (jsonb_typeof(files) = 'array'
  and char_length(trim(body)) <= 2000 and (trim(body) <> '' or jsonb_array_length(files) > 0));

-- ----------------------------------------------------------------------
-- Sending with files: a third (Ask the Teacher: fourth) argument. The old ones send none, for older app versions.
-- ----------------------------------------------------------------------

create function public.board_chat_send(p_board uuid, p_body text, p_files jsonb) returns public.board_chat_messages
language plpgsql security definer set search_path = public as $$
declare r board_chat_messages%rowtype; b text := trim(coalesce(p_body, '')); f jsonb;
begin
  if not app.in_board_chat(p_board) then
    raise exception 'The chat is for the class''s parents and its teacher.' using errcode = '42501';
  end if;
  f := app.chat_files('board', p_board, p_files);
  if b = '' and jsonb_array_length(f) = 0 then raise exception 'Write a message first.'; end if;
  if char_length(b) > 1000 then raise exception 'Keep a message to 1,000 characters.'; end if;
  if (select count(*) from board_chat_messages where author_id = auth.uid() and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'That''s a lot of messages at once. Wait a minute and try again.';
  end if;
  insert into board_chat_messages (board_id, author_id, body, files) values (p_board, auth.uid(), b, f) returning * into r;
  perform app.chat_notify('board', p_board, '💬 ' || app.board_label(p_board) || ' · Parent chat',
    coalesce(nullif(b, ''), app.chat_files_label(f)));
  return r;
end $$;

create or replace function public.board_chat_send(p_board uuid, p_body text) returns public.board_chat_messages
language plpgsql security definer set search_path = public as $$
declare r board_chat_messages%rowtype;
begin
  select * into r from public.board_chat_send(p_board, p_body, '[]'::jsonb);
  return r;
end $$;

create function public.sport_chat_send(p_sport uuid, p_body text, p_files jsonb) returns public.sport_chat_messages
language plpgsql security definer set search_path = public as $$
declare r sport_chat_messages%rowtype; b text := trim(coalesce(p_body, '')); f jsonb;
begin
  if not app.in_team_chat(p_sport) then
    raise exception 'The chat is for the team''s parents and its coaches or directors.' using errcode = '42501';
  end if;
  f := app.chat_files('team', p_sport, p_files);
  if b = '' and jsonb_array_length(f) = 0 then raise exception 'Write a message first.'; end if;
  if char_length(b) > 1000 then raise exception 'Keep a message to 1,000 characters.'; end if;
  if (select count(*) from sport_chat_messages where author_id = auth.uid() and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'That''s a lot of messages at once. Wait a minute and try again.';
  end if;
  insert into sport_chat_messages (sport_id, author_id, body, files) values (p_sport, auth.uid(), b, f) returning * into r;
  perform app.chat_notify('team', p_sport, app.sport_label(p_sport) || ' · Parent chat', coalesce(nullif(b, ''), app.chat_files_label(f)));
  return r;
end $$;

create or replace function public.sport_chat_send(p_sport uuid, p_body text) returns public.sport_chat_messages
language plpgsql security definer set search_path = public as $$
declare r sport_chat_messages%rowtype;
begin
  select * into r from public.sport_chat_send(p_sport, p_body, '[]'::jsonb);
  return r;
end $$;

create function public.volunteer_send(p_opportunity uuid, p_body text, p_files jsonb) returns public.volunteer_messages
language plpgsql security definer set search_path = public as $$
declare r volunteer_messages%rowtype; b text := trim(coalesce(p_body, '')); f jsonb;
begin
  if not app.in_volunteer_chat(p_opportunity) then
    raise exception 'Say Yes! to join the conversation.' using errcode = '42501';
  end if;
  if not exists (select 1 from volunteer_opportunities where id = p_opportunity and status = 'open') then
    raise exception 'This opportunity was deleted.';
  end if;
  f := app.chat_files('volunteer', p_opportunity, p_files);
  if b = '' and jsonb_array_length(f) = 0 then raise exception 'Write a message first.'; end if;
  if char_length(b) > 1000 then raise exception 'Keep a message to 1,000 characters.'; end if;
  insert into volunteer_messages (opportunity_id, author_id, body, files) values (p_opportunity, auth.uid(), b, f) returning * into r;
  perform app.chat_notify('volunteer', p_opportunity,
    '💬 ' || (select title from volunteer_opportunities where id = p_opportunity), coalesce(nullif(b, ''), app.chat_files_label(f)));
  return r;
end $$;

create or replace function public.volunteer_send(p_opportunity uuid, p_body text) returns public.volunteer_messages
language plpgsql security definer set search_path = public as $$
declare r volunteer_messages%rowtype;
begin
  select * into r from public.volunteer_send(p_opportunity, p_body, '[]'::jsonb);
  return r;
end $$;

/** Ask the Teacher with files; files only go in a conversation that's started (they're kept under its id). */
create function public.teacher_send(p_student uuid, p_teacher uuid, p_body text, p_files jsonb) returns public.teacher_messages
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); th teacher_threads%rowtype; r teacher_messages%rowtype; other uuid; b text := trim(coalesce(p_body, ''));
        f jsonb;
begin
  if me = p_student then
    if app.school_role() is distinct from 'student' then raise exception 'Ask the Teacher is for students.' using errcode = '42501'; end if;
    if not app.teaches(p_teacher, p_student) then raise exception 'You can message the teachers of your classes.' using errcode = '42501'; end if;
    other := p_teacher;
  elsif me = p_teacher then
    if not app.teaches(p_teacher, p_student) then raise exception 'You can message the students in your classes.' using errcode = '42501'; end if;
    other := p_student;
  else
    raise exception 'Only the student and the teacher write here.' using errcode = '42501';
  end if;
  if char_length(b) > 2000 then raise exception 'Keep a message to 2,000 characters.'; end if;
  insert into teacher_threads (student_id, teacher_id) values (p_student, p_teacher) on conflict (student_id, teacher_id) do nothing;
  select * into th from teacher_threads where student_id = p_student and teacher_id = p_teacher for update;
  f := app.chat_files('teacher', th.id, p_files);
  if b = '' and jsonb_array_length(f) = 0 then raise exception 'Write a message first.'; end if;
  insert into teacher_messages (thread_id, author_id, body, files) values (th.id, me, b, f) returning * into r;
  update teacher_threads set last_message_at = r.created_at,
    student_read_at = case when me = p_student then r.created_at else student_read_at end,
    teacher_read_at = case when me = p_teacher then r.created_at else teacher_read_at end
  where id = th.id;
  perform app.notify_user(other, '✉️ ' || app.short_name(me), left(coalesce(nullif(b, ''), app.chat_files_label(f)), 140),
    jsonb_build_object('teacherThreadId', th.id));
  return r;
end $$;

create or replace function public.teacher_send(p_student uuid, p_teacher uuid, p_body text) returns public.teacher_messages
language plpgsql security definer set search_path = public as $$
declare r teacher_messages%rowtype;
begin
  select * into r from public.teacher_send(p_student, p_teacher, p_body, '[]'::jsonb);
  return r;
end $$;

/** Parents and a teacher with files; files only go in a conversation that's started (they're kept under its id). */
create function public.family_send(p_student uuid, p_teacher uuid, p_body text, p_files jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); th uuid; sent timestamptz; child text; who uuid; b text := trim(coalesce(p_body, '')); f jsonb;
begin
  if me = p_teacher then
    if not app.teaches(p_teacher, p_student) then
      raise exception 'You can message the families of the students in your classes.' using errcode = '42501';
    end if;
    if app.family_names(p_student) is null then raise exception 'This student''s parents aren''t in the app yet.'; end if;
  elsif app.is_guardian_of(p_student, me) then
    if not app.teaches(p_teacher, p_student) then
      raise exception 'You can message the teachers of your child''s classes.' using errcode = '42501';
    end if;
  else
    raise exception 'Only the child''s parents and the teacher write here.' using errcode = '42501';
  end if;
  if char_length(b) > 2000 then raise exception 'Keep a message to 2,000 characters.'; end if;

  insert into family_threads (student_id, teacher_id) values (p_student, p_teacher) on conflict (student_id, teacher_id) do nothing;
  select id into th from family_threads where student_id = p_student and teacher_id = p_teacher for update;
  f := app.chat_files('parents', th, p_files);
  if b = '' and jsonb_array_length(f) = 0 then raise exception 'Write a message first.'; end if;
  insert into family_messages (thread_id, author_id, body, files) values (th, me, b, f) returning created_at into sent;
  update family_threads set last_message_at = sent where id = th;
  insert into family_thread_reads (thread_id, user_id, read_at) values (th, me, sent)
    on conflict (thread_id, user_id) do update set read_at = excluded.read_at;

  select first_name into child from profiles where id = p_student;
  for who in select p_teacher union select g.guardian_id from guardians g where g.student_id = p_student and not app.is_family(g.guardian_id) loop
    if who <> me then
      perform app.notify_user(who, '✉️ ' || app.short_name(me) || ' · about ' || child,
        left(coalesce(nullif(b, ''), app.chat_files_label(f)), 140), jsonb_build_object('familyThreadId', th));
    end if;
  end loop;
  return th;
end $$;

create or replace function public.family_send(p_student uuid, p_teacher uuid, p_body text) returns uuid
language plpgsql security definer set search_path = public as $$
begin
  return public.family_send(p_student, p_teacher, p_body, '[]'::jsonb);
end $$;

-- The two conversations' screens get each message's files.
create or replace function public.teacher_thread(p_thread uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', t.id, 'studentId', t.student_id, 'teacherId', t.teacher_id,
    'studentName', trim(s.first_name || ' ' || s.last_name), 'teacherName', trim(p.first_name || ' ' || p.last_name),
    'canWrite', auth.uid() in (t.student_id, t.teacher_id) and app.teaches(t.teacher_id, t.student_id),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'authorId', m.author_id, 'body', m.body, 'files', m.files,
                                                              'createdAt', m.created_at) order by m.created_at)
                          from teacher_messages m where m.thread_id = t.id), '[]'::jsonb))
  from teacher_threads t join profiles s on s.id = t.student_id join profiles p on p.id = t.teacher_id
  where t.id = p_thread and app.reads_teacher_thread(t.student_id, t.teacher_id)
$$;

create or replace function public.family_thread(p_thread uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', t.id, 'studentId', t.student_id, 'teacherId', t.teacher_id,
    'studentName', trim(s.first_name || ' ' || s.last_name), 'teacherName', trim(p.first_name || ' ' || p.last_name),
    'parents', app.family_names(t.student_id),
    'canWrite', app.writes_family_thread(t.student_id, t.teacher_id),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'authorId', m.author_id,
        'authorName', coalesce(trim(a.first_name || ' ' || a.last_name), 'Someone'), 'fromTeacher', m.author_id = t.teacher_id,
        'body', m.body, 'files', m.files, 'createdAt', m.created_at) order by m.created_at)
      from family_messages m left join profiles a on a.id = m.author_id where m.thread_id = t.id), '[]'::jsonb))
  from family_threads t join profiles s on s.id = t.student_id join profiles p on p.id = t.teacher_id
  where t.id = p_thread and app.reads_family_thread(t.student_id, t.teacher_id)
$$;

-- ======================================================================
-- Group Chat: events and sign-up lists
-- ======================================================================

-- A post's photos, videos and PDFs (app.chat_files); `attachments` stays as it was for apps from before.
alter table public.posts add column files jsonb not null default '[]' check (jsonb_typeof(files) = 'array');

/** An event posted in a group's chat (its name is the post's title). */
create table public.post_events (
  post_id    uuid primary key references public.posts (id) on delete cascade,
  starts_on  date not null,
  start_time time,
  end_time   time,
  location   text check (char_length(location) <= 120),
  check (end_time is null or (start_time is not null and end_time > start_time))
);

create table public.post_event_rsvps (
  post_id    uuid not null references public.post_events (post_id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  answer     text not null check (answer in ('going', 'maybe', 'no')),
  updated_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

/** A sign-up list's lines (its name is the post's title): what's needed, and how many people can take each. */
create table public.signup_slots (
  id       uuid primary key default gen_random_uuid(),
  post_id  uuid not null references public.posts (id) on delete cascade,
  label    text not null check (char_length(trim(label)) between 1 and 80),
  spots    int not null default 1 check (spots between 1 and 50),
  position int not null default 0
);
create index on public.signup_slots (post_id, position);

create table public.signup_claims (
  slot_id    uuid not null references public.signup_slots (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (slot_id, user_id)
);

/** The day a sign-up list is for, when its maker gave one ("When is it for?"); it puts the lines people take on their Planner. */
create table public.signup_lists (
  post_id uuid primary key references public.posts (id) on delete cascade,
  for_day date not null
);

alter table public.post_events enable row level security;
alter table public.post_event_rsvps enable row level security;
alter table public.signup_slots enable row level security;
alter table public.signup_claims enable row level security;
alter table public.signup_lists enable row level security;
create policy "whoever reads the post" on public.post_events for select to authenticated using (app.can_read_post(post_id));
create policy "whoever reads the post" on public.post_event_rsvps for select to authenticated using (app.can_read_post(post_id));
create policy "whoever reads the post" on public.signup_slots for select to authenticated using (app.can_read_post(post_id));
create policy "whoever reads the post" on public.signup_lists for select to authenticated using (app.can_read_post(post_id));
create policy "whoever reads the post" on public.signup_claims for select to authenticated
  using (exists (select 1 from signup_slots s where s.id = slot_id and app.can_read_post(s.post_id)));
grant select on public.post_events, public.post_event_rsvps, public.signup_slots, public.signup_claims, public.signup_lists to authenticated;
revoke insert, update, delete on public.post_events, public.post_event_rsvps, public.signup_slots, public.signup_claims, public.signup_lists
  from anon, authenticated;
grant all on public.post_events, public.post_event_rsvps, public.signup_slots, public.signup_claims, public.signup_lists to service_role;

-- create_post gains photos, videos and PDFs (app.chat_files), an event and a sign-up list.
drop function public.create_post(uuid, text, text, text, boolean, jsonb, text[]);

/**
 * Post in a group. `p_files` are files uploaded to the group's chat folder (app.chat_files); `p_poll_options` makes a
 * poll; `p_event` ({startsOn, startTime?, endTime?, location?}) an event and `p_slots` ([{label, spots?}]) a sign-up
 * list, each named by `p_title`; `p_list_day` is the day a list is for, if it has one. (`p_attachments` is kept as it
 * was; the app doesn't send it.)
 */
create function public.create_post(
  p_group uuid, p_kind text, p_body text, p_title text default null, p_anonymous boolean default false,
  p_attachments jsonb default '[]', p_poll_options text[] default null, p_event jsonb default null, p_slots jsonb default null,
  p_files jsonb default null, p_list_day date default null
) returns public.posts
language plpgsql security definer set search_path = public as $$
declare d jsonb; s jsonb; anon boolean; row posts%rowtype; i int; k text; files jsonb; sl jsonb; extra text;
        day date; t1 time; t2 time; place text;
begin
  extra := case when p_poll_options is not null then 'poll' when p_event is not null then 'event' when p_slots is not null then 'signup' end;
  k := case when extra = 'poll' then 'poll' else p_kind end;
  if extra in ('event', 'signup') then
    if coalesce(trim(p_title), '') = '' then
      raise exception '%', case extra when 'event' then 'Give the event a name.' else 'Give the list a name.' end;
    end if;
  elsif coalesce(trim(p_body), '') = '' and coalesce(trim(p_title), '') = ''
        and coalesce(jsonb_array_length(case when jsonb_typeof(p_files) = 'array' then p_files end), 0) = 0 then
    raise exception 'Write something first.';
  end if;
  d := app.can(p_group, case when p_kind = 'question' then 'askQuestion' else 'post' end);
  perform app.require(d);
  if (jsonb_typeof(p_attachments) = 'array' and jsonb_array_length(p_attachments) > 0)
     or (jsonb_typeof(p_files) = 'array' and jsonb_array_length(p_files) > 0) then
    perform app.require(app.can(p_group, 'attachFiles'));
  end if;
  if extra is not null then perform app.require(app.can(p_group, 'createPolls')); end if;
  files := app.chat_files('group', p_group, p_files);

  if extra = 'event' then
    if coalesce(p_event->>'startsOn', '') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Pick the event''s day.'; end if;
    day := (p_event->>'startsOn')::date;
    if day < app.school_today() then raise exception 'Pick a day that hasn''t passed.'; end if;
    t1 := case when p_event->>'startTime' ~ '^\d{2}:\d{2}$' then (p_event->>'startTime')::time end;
    t2 := case when p_event->>'endTime' ~ '^\d{2}:\d{2}$' then (p_event->>'endTime')::time end;
    if t2 is not null and (t1 is null or t2 <= t1) then raise exception 'The event ends after it starts.'; end if;
    place := nullif(left(trim(coalesce(p_event->>'location', '')), 120), '');
  elsif extra = 'signup' then
    if jsonb_typeof(p_slots) <> 'array' or jsonb_array_length(p_slots) = 0 then raise exception 'Add at least one thing to sign up for.'; end if;
    if jsonb_array_length(p_slots) > 30 then raise exception 'Keep a list to 30 lines.'; end if;
    for sl in select * from jsonb_array_elements(p_slots) loop
      if trim(coalesce(sl->>'label', '')) = '' then raise exception 'Fill in each line, or take out the empty ones.'; end if;
    end loop;
    if p_list_day < app.school_today() then raise exception 'Pick a day that hasn''t passed.'; end if;
  end if;

  select settings into s from groups where id = p_group;
  anon := p_anonymous and p_kind = 'question' and coalesce((s->>'allowAnonymousQuestions')::boolean, false);
  -- A file's path names who uploaded it.
  if anon and jsonb_array_length(files) > 0 then
    raise exception 'An anonymous question can''t carry photos or files: they would show who asked.';
  end if;
  insert into posts (group_id, author_id, kind, title, body, attachments, files, status)
  values (p_group, case when anon then null else auth.uid() end, k,
          nullif(case when extra in ('event', 'signup') then left(trim(p_title), 120) else trim(p_title) end, ''), coalesce(p_body, ''),
          coalesce(p_attachments, '[]'), files,
          case when coalesce((d->>'needsApproval')::boolean, false) then 'pending' else 'published' end)
  returning * into row;
  if anon then insert into app.anonymous_authors values (row.id, auth.uid()); end if;
  if p_poll_options is not null then
    for i in 1 .. array_length(p_poll_options, 1) loop
      insert into poll_options (post_id, label, position) values (row.id, p_poll_options[i], i);
    end loop;
  end if;
  if extra = 'event' then
    insert into post_events (post_id, starts_on, start_time, end_time, location) values (row.id, day, t1, t2, place);
  elsif extra = 'signup' then
    i := 0;
    for sl in select * from jsonb_array_elements(p_slots) loop
      i := i + 1;
      insert into signup_slots (post_id, label, spots, position)
      values (row.id, left(trim(sl->>'label'), 80),
              case when sl->>'spots' ~ '^\d{1,3}$' then greatest(1, least(50, (sl->>'spots')::int)) else 1 end, i);
    end loop;
    if p_list_day is not null then insert into signup_lists (post_id, for_day) values (row.id, p_list_day); end if;
  end if;
  return row;
end $$;

/** Going, Maybe or Can't go to an event in a group's chat (null takes the answer back), until its day is over. */
create function public.event_rsvp(p_post uuid, p_answer text) returns void
language plpgsql security definer set search_path = public as $$
declare e post_events%rowtype; g uuid;
begin
  select * into e from post_events where post_id = p_post;
  if not found or not app.can_read_post(p_post) then raise exception 'Event not found.'; end if;
  select group_id into g from posts where id = p_post;
  perform app.require(app.can(g, 'react'));
  if e.starts_on < app.school_today() then raise exception 'This event is over.'; end if;
  if p_answer is null then
    delete from post_event_rsvps where post_id = p_post and user_id = auth.uid();
    return;
  end if;
  if p_answer not in ('going', 'maybe', 'no') then raise exception 'Answer Going, Maybe or Can''t go.'; end if;
  insert into post_event_rsvps (post_id, user_id, answer) values (p_post, auth.uid(), p_answer)
  on conflict (post_id, user_id) do update set answer = excluded.answer, updated_at = now();
end $$;

/** Take a line on a sign-up list while it has a spot left (and, for a list with a day, until that day is over). */
create function public.signup_claim(p_slot uuid) returns void
language plpgsql security definer set search_path = public as $$
declare sl signup_slots%rowtype; g uuid;
begin
  select * into sl from signup_slots where id = p_slot for update;
  if not found or not app.can_read_post(sl.post_id) then raise exception 'That line isn''t on the list anymore.'; end if;
  select group_id into g from posts where id = sl.post_id;
  perform app.require(app.can(g, 'react'));
  if exists (select 1 from signup_claims where slot_id = p_slot and user_id = auth.uid()) then return; end if;
  if (select for_day from signup_lists where post_id = sl.post_id) < app.school_today() then
    raise exception 'This list''s day has passed.';
  end if;
  if (select count(*) from signup_claims where slot_id = p_slot) >= sl.spots then
    raise exception 'Somebody just took the last spot.';
  end if;
  insert into signup_claims (slot_id, user_id) values (p_slot, auth.uid());
end $$;

/** Give a line back; the list's author and the group's moderators take someone else off it. */
create function public.signup_unclaim(p_slot uuid, p_user uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare sl signup_slots%rowtype; post posts%rowtype; who uuid := coalesce(p_user, auth.uid());
begin
  select * into sl from signup_slots where id = p_slot;
  if not found or not app.can_read_post(sl.post_id) then raise exception 'That line isn''t on the list anymore.'; end if;
  select * into post from posts where id = sl.post_id;
  if who <> auth.uid() and post.author_id is distinct from auth.uid() and not app.is_moderator(post.group_id) then
    raise exception 'Only the person who made the list takes someone else off it.' using errcode = '42501';
  end if;
  delete from signup_claims where slot_id = p_slot and user_id = who;
end $$;

/**
 * The events' and sign-up lists' details for posts on screen, by post id: an event's day, times, place, how many are
 * going / maybe / can't go, who's going and the caller's answer; a list's day (if it has one) and its lines with who
 * took each.
 */
create function public.post_extras(p_posts uuid[]) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(p.id::text, jsonb_strip_nulls(jsonb_build_object(
    'event', (select jsonb_build_object(
        'startsOn', e.starts_on, 'startTime', to_char(e.start_time, 'HH24:MI'), 'endTime', to_char(e.end_time, 'HH24:MI'),
        'location', e.location,
        'going', (select count(*) from post_event_rsvps r where r.post_id = p.id and r.answer = 'going'),
        'maybe', (select count(*) from post_event_rsvps r where r.post_id = p.id and r.answer = 'maybe'),
        'no', (select count(*) from post_event_rsvps r where r.post_id = p.id and r.answer = 'no'),
        'goingNames', (select coalesce(jsonb_agg(app.short_name(r.user_id) order by r.updated_at), '[]')
                       from post_event_rsvps r where r.post_id = p.id and r.answer = 'going'),
        'mine', (select r.answer from post_event_rsvps r where r.post_id = p.id and r.user_id = auth.uid()))
      from post_events e where e.post_id = p.id),
    'listDay', (select l.for_day from signup_lists l where l.post_id = p.id),
    'slots', (select jsonb_agg(jsonb_build_object('id', sl.id, 'label', sl.label, 'spots', sl.spots,
        'people', (select coalesce(jsonb_agg(jsonb_build_object('id', c.user_id, 'name', app.short_name(c.user_id)) order by c.created_at), '[]')
                   from signup_claims c where c.slot_id = sl.id)) order by sl.position)
      from signup_slots sl where sl.post_id = p.id)))), '{}'::jsonb)
  from posts p
  where p.id = any (p_posts) and app.can_read_post(p.id)
    and (exists (select 1 from post_events e where e.post_id = p.id) or exists (select 1 from signup_slots sl where sl.post_id = p.id))
$$;

/**
 * The caller's plans from group chats, for the Planner: events from p_from to p_to they answered Going or Maybe, and
 * the lines they took on sign-up lists whose day falls then (a list with no day: for 30 days after it was posted). Only
 * posts they can still read (not in a group they left or one that's archived). Their own answers only, never anyone else's.
 */
create function public.my_chat_plans(p_from date, p_to date) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by x->>'day' nulls first, x->>'startTime' nulls first, x->>'title'), '[]'::jsonb)
  from (
    select jsonb_strip_nulls(jsonb_build_object(
        'kind', 'event', 'key', 'e:' || p.id, 'postId', p.id, 'groupId', g.id, 'group', g.name, 'title', p.title,
        'day', e.starts_on, 'startTime', to_char(e.start_time, 'HH24:MI'), 'endTime', to_char(e.end_time, 'HH24:MI'),
        'location', e.location, 'answer', r.answer)) as x
    from post_event_rsvps r
    join post_events e on e.post_id = r.post_id
    join posts p on p.id = r.post_id
    join groups g on g.id = p.group_id
    where r.user_id = auth.uid() and r.answer in ('going', 'maybe') and e.starts_on between p_from and p_to
      and p.status = 'published' and app.can_read_post(p.id)
    union all
    select jsonb_strip_nulls(jsonb_build_object(
        'kind', 'line', 'key', 'l:' || sl.id, 'postId', p.id, 'groupId', g.id, 'group', g.name, 'title', p.title,
        'day', l.for_day, 'label', sl.label))
    from signup_claims c
    join signup_slots sl on sl.id = c.slot_id
    join posts p on p.id = sl.post_id
    join groups g on g.id = p.group_id
    left join signup_lists l on l.post_id = p.id
    where c.user_id = auth.uid() and p.status = 'published' and app.can_read_post(p.id)
      and (l.for_day between p_from and p_to or (l.for_day is null and p.created_at > now() - interval '30 days'))
  ) plans
$$;

-- A post of files alone says what they are in its notification.
create or replace function app.notify_post() returns trigger
language plpgsql security definer set search_path = public as $$
declare g groups%rowtype; who text;
begin
  if new.status <> 'published' or (tg_op = 'UPDATE' and old.status = 'published') then return new; end if;
  select * into g from groups where id = new.group_id;
  select nullif(trim(first_name || ' ' || last_name), '') into who from profiles where id = new.author_id;
  insert into notifications (audience, group_id, post_id, title, body, data, urgent, created_by)
  values ('group', new.group_id, new.id,
          g.icon || ' ' || g.name,
          coalesce(who || ': ', '') || left(coalesce(nullif(new.title, ''), nullif(new.body, ''), app.chat_files_label(new.files), ''), 160),
          jsonb_build_object('groupId', new.group_id, 'postId', new.id),
          new.kind = 'announcement',
          new.author_id);
  return new;
end $$;

revoke all on function app.chat_folder_id(text), app.reads_chat_files(text, uuid, uuid), app.writes_chat_files(text, uuid, uuid),
  app.chat_files(text, uuid, jsonb), app.chat_files_label(jsonb) from public, anon;
grant execute on function app.chat_folder_id(text), app.reads_chat_files(text, uuid, uuid), app.writes_chat_files(text, uuid, uuid),
  app.chat_files(text, uuid, jsonb), app.chat_files_label(jsonb) to authenticated, service_role;
revoke all on function public.board_chat_send(uuid, text, jsonb), public.sport_chat_send(uuid, text, jsonb),
  public.volunteer_send(uuid, text, jsonb), public.teacher_send(uuid, uuid, text, jsonb), public.family_send(uuid, uuid, text, jsonb),
  public.create_post(uuid, text, text, text, boolean, jsonb, text[], jsonb, jsonb, jsonb, date), public.event_rsvp(uuid, text),
  public.signup_claim(uuid), public.signup_unclaim(uuid, uuid), public.post_extras(uuid[]), public.my_chat_plans(date, date)
  from public, anon;
grant execute on function public.board_chat_send(uuid, text, jsonb), public.sport_chat_send(uuid, text, jsonb),
  public.volunteer_send(uuid, text, jsonb), public.teacher_send(uuid, uuid, text, jsonb), public.family_send(uuid, uuid, text, jsonb),
  public.create_post(uuid, text, text, text, boolean, jsonb, text[], jsonb, jsonb, jsonb, date), public.event_rsvp(uuid, text),
  public.signup_claim(uuid), public.signup_unclaim(uuid, uuid), public.post_extras(uuid[]), public.my_chat_plans(date, date)
  to authenticated, service_role;

-- Messages: a last message that's only photos or files reads as what they are ("📷 Photo").
/**
 * The caller's conversations, newest first (at most p_limit): each one's kind, id (what it opens), title, emoji (a
 * group's or activity's), a line about it when there's more to say than its kind, its last message (who, what, when;
 * 'You' for the caller's own, null for someone not named), how many messages are new and whether they muted it. Group
 * previews come from published posts only, named by the post's author (null when anonymous).
 */
create or replace function public.my_conversations(p_limit int default 100)
returns table (kind text, id uuid, title text, icon text, about text, last_at timestamptz, last_author text, last_body text,
               unread int, muted boolean)
language sql stable security definer set search_path = public as $$
  with convs as (
    -- Connect groups they're in and may read (not hidden, not archived)
    select 'group'::text as kind, g.id, g.name as title, g.icon, null::text as about, p.created_at as last_at, p.author_id as last_by,
           coalesce(nullif(trim(p.title), ''), nullif(p.body, ''), app.chat_files_label(p.files)) as last_body, coalesce(m.push_muted_until > now(), false) as muted
    from memberships m join groups g on g.id = m.group_id
    cross join lateral (select x.created_at, x.author_id, x.title, x.body, x.files from posts x
                        where x.group_id = g.id and x.status = 'published' order by x.created_at desc limit 1) p
    where m.user_id = auth.uid() and m.hidden_at is null and g.archived_at is null and p.created_at > now() - interval '90 days'
      and app.can_view_content(g.id, auth.uid())   -- as the posts' own read rule (app.can_read_post)
    union all
    -- A class's parent chat
    select 'board', r.board_id, app.board_label(r.board_id), null, null, lm.created_at, lm.author_id, coalesce(nullif(lm.body, ''), app.chat_files_label(lm.files)),
           coalesce(c.push_muted_until > now(), false)
    from (select distinct board_id from board_chat_messages where created_at > now() - interval '90 days') r
    cross join lateral (select x.created_at, x.author_id, x.body, x.files from board_chat_messages x
                        where x.board_id = r.board_id order by x.created_at desc limit 1) lm
    left join chat_marks c on c.kind = 'board' and c.chat_id = r.board_id and c.user_id = auth.uid()
    where app.in_chat('board', r.board_id, auth.uid())
    union all
    -- An activity's parent chat
    select 'team', r.sport_id, s.name, s.icon, null, lm.created_at, lm.author_id, coalesce(nullif(lm.body, ''), app.chat_files_label(lm.files)),
           coalesce(c.push_muted_until > now(), false)
    from (select distinct sport_id from sport_chat_messages where created_at > now() - interval '90 days') r
    join sports s on s.id = r.sport_id
    cross join lateral (select x.created_at, x.author_id, x.body, x.files from sport_chat_messages x
                        where x.sport_id = r.sport_id order by x.created_at desc limit 1) lm
    left join chat_marks c on c.kind = 'team' and c.chat_id = r.sport_id and c.user_id = auth.uid()
    where app.in_chat('team', r.sport_id, auth.uid())
    union all
    -- A Volunteer opportunity's chat
    select 'volunteer', o.id, o.title, null, null, lm.created_at, lm.author_id, coalesce(nullif(lm.body, ''), app.chat_files_label(lm.files)), coalesce(c.push_muted_until > now(), false)
    from (select distinct opportunity_id from volunteer_messages where created_at > now() - interval '90 days') r
    join volunteer_opportunities o on o.id = r.opportunity_id
    cross join lateral (select x.created_at, x.author_id, x.body, x.files from volunteer_messages x
                        where x.opportunity_id = o.id order by x.created_at desc limit 1) lm
    left join chat_marks c on c.kind = 'volunteer' and c.chat_id = o.id and c.user_id = auth.uid()
    where app.in_chat('volunteer', o.id, auth.uid())
    union all
    -- Ask the Teacher: the student and the teacher (never the student's parents, who only read it)
    select 'teacher', t.id,
           case when t.student_id = auth.uid() then trim(tp.first_name || ' ' || tp.last_name) else trim(sp.first_name || ' ' || sp.last_name) end,
           null, null, lm.created_at, lm.author_id, coalesce(nullif(lm.body, ''), app.chat_files_label(lm.files)), false
    from teacher_threads t join profiles tp on tp.id = t.teacher_id join profiles sp on sp.id = t.student_id
    cross join lateral (select x.created_at, x.author_id, x.body, x.files from teacher_messages x
                        where x.thread_id = t.id order by x.created_at desc limit 1) lm
    where auth.uid() in (t.student_id, t.teacher_id) and t.last_message_at > now() - interval '90 days'
    union all
    -- Parents and a teacher about a child (guardians, never Family accounts)
    select 'parents', t.id,
           case when t.teacher_id = auth.uid() then trim(sp.first_name || ' ' || sp.last_name) || '''s parents'
                else trim(tp.first_name || ' ' || tp.last_name) end,
           null,
           case when t.teacher_id = auth.uid() then app.family_names(t.student_id) else 'About ' || sp.first_name end,
           lm.created_at, lm.author_id, coalesce(nullif(lm.body, ''), app.chat_files_label(lm.files)), false
    from family_threads t join profiles tp on tp.id = t.teacher_id join profiles sp on sp.id = t.student_id
    cross join lateral (select x.created_at, x.author_id, x.body, x.files from family_messages x
                        where x.thread_id = t.id order by x.created_at desc limit 1) lm
    where (t.teacher_id = auth.uid() or app.is_guardian_of(t.student_id)) and t.last_message_at > now() - interval '90 days'
    union all
    -- Ask the School: questions they asked, and ones given to them to answer
    select 'question', q.id, q.subject, null,
           case when q.asker_id <> auth.uid() then 'From ' || app.short_name(q.asker_id) end,
           lm.created_at, lm.author_id, lm.body, false
    from school_questions q
    cross join lateral (select x.created_at, x.author_id, x.body from school_question_messages x
                        where x.question_id = q.id order by x.created_at desc limit 1) lm
    where auth.uid() in (q.asker_id, q.assignee_id) and lm.created_at > now() - interval '90 days'
  )
  select c.kind, c.id, c.title, c.icon, c.about, c.last_at,
         case when c.last_by = auth.uid() then 'You' when c.last_by is not null then app.short_name(c.last_by) end,
         left(c.last_body, 200),
         case c.kind
           when 'teacher' then (select count(*)::int from teacher_messages m join teacher_threads t on t.id = m.thread_id
                                where m.thread_id = c.id and m.author_id is distinct from auth.uid()
                                  and m.created_at > greatest(coalesce(case when t.student_id = auth.uid() then t.student_read_at else t.teacher_read_at end,
                                                                       '-infinity'), now() - interval '30 days'))
           when 'parents' then (select count(*)::int from family_messages m
                                where m.thread_id = c.id and m.author_id is distinct from auth.uid()
                                  and m.created_at > greatest(coalesce((select read_at from family_thread_reads r
                                                                        where r.thread_id = c.id and r.user_id = auth.uid()), '-infinity'),
                                                              now() - interval '30 days'))
           else app.chat_unread(c.kind, c.id, auth.uid()) end,
         c.muted
  from convs c
  order by c.last_at desc
  limit greatest(1, least(coalesce(p_limit, 100), 200))
$$;
