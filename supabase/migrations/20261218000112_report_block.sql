-- Report and block (Apple's guideline 1.2: an app with things people post needs a way to report offensive content
-- and to block an abusive person). ROADMAP → Phase 4.
--
-- Report: anyone approved reports a message they can read, in any chat (a Connect group's message or reply, a class's,
-- team's or Volunteer chat, Ask the Teacher, Ask the School) with a reason. A copy of the message is kept with the
-- report, so removing it doesn't lose what was reported. The people who run Connect (`groups.manage`) are told at once,
-- with no sender on the notification (the reporter stays private, like Tell Someone), and remove it or dismiss the
-- report (`content_report_resolve`). An anonymous post is reported without the reporter ever learning who wrote it.
--
-- Block: anyone approved blocks a person (`block_person`). Their messages are hidden from the blocker in every chat
-- (the app filters `my_blocks`), and nothing they send reaches the blocker's bell or phone (`app.notification_for`),
-- except critical alerts and school announcements. Blocks are private: only the blocker reads them.

create table public.content_reports (
  id          uuid primary key default gen_random_uuid(),
  reporter_id uuid references public.profiles (id) on delete set null,
  kind        text not null check (kind in ('post', 'comment', 'board', 'team', 'volunteer', 'teacher', 'family', 'question')),
  target_id   uuid not null,
  author_id   uuid references public.profiles (id) on delete set null,
  body        text not null,
  place       text not null,
  reason      text not null check (reason in ('bullying', 'inappropriate', 'spam', 'unsafe', 'other')),
  note        text check (char_length(note) <= 500),
  status      text not null default 'open' check (status in ('open', 'removed', 'dismissed')),
  handled_by  uuid references public.profiles (id) on delete set null,
  handled_at  timestamptz,
  handled_note text check (char_length(handled_note) <= 500),
  created_at  timestamptz not null default now()
);
create index content_reports_open on public.content_reports (created_at desc) where status = 'open';
create unique index content_reports_once on public.content_reports (reporter_id, kind, target_id);
alter table public.content_reports enable row level security;
-- Read only through content_reports_list (moderators) and never by the reporter or the author.
grant all on public.content_reports to service_role;

create table public.user_blocks (
  blocker_id uuid not null references public.profiles (id) on delete cascade,
  blocked_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
alter table public.user_blocks enable row level security;
create policy "own blocks" on public.user_blocks for select using (blocker_id = auth.uid());
grant select on public.user_blocks to authenticated;
grant all on public.user_blocks to service_role;

-- Whether the caller can read the message, by each chat's own read rule.
create function app.sees_message(k text, i uuid, u uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(case k
    when 'post' then (select p.status = 'published' and app.can_view_content(p.group_id, u) from posts p where p.id = i)
    when 'comment' then (select p.status = 'published' and app.can_view_content(p.group_id, u) from comments c join posts p on p.id = c.post_id where c.id = i)
    when 'board' then (select app.reads_chat('board', m.board_id, u) from board_chat_messages m where m.id = i)
    when 'team' then (select app.reads_chat('team', m.sport_id, u) from sport_chat_messages m where m.id = i)
    when 'volunteer' then (select app.reads_chat('volunteer', m.opportunity_id, u) from volunteer_messages m where m.id = i)
    when 'teacher' then (select app.reads_teacher_thread(t.student_id, t.teacher_id, u) from teacher_messages m join teacher_threads t on t.id = m.thread_id where m.id = i)
    when 'family' then (select app.reads_family_thread(t.student_id, t.teacher_id, u) from family_messages m join family_threads t on t.id = m.thread_id where m.id = i)
    when 'question' then (select app.reads_chat('question', m.question_id, u) from school_question_messages m where m.id = i)
  end, false)
$$;

-- Who wrote it (the real author of an anonymous post too: kept for the moderators only), its words, and where.
create function app.report_target(k text, i uuid, out author uuid, out body text, out place text)
language plpgsql stable security definer set search_path = public as $$
begin
  case k
  when 'post' then
    select coalesce(p.author_id, (select a.author_id from app.anonymous_authors a where a.post_id = p.id)),
           concat_ws('. ', nullif(p.title, ''), p.body), 'Group: ' || g.name
    into author, body, place from posts p join groups g on g.id = p.group_id where p.id = i;
  when 'comment' then
    select c.author_id, c.body, 'Reply in group: ' || g.name into author, body, place
    from comments c join posts p on p.id = c.post_id join groups g on g.id = p.group_id where c.id = i;
  when 'board' then
    select m.author_id, m.body, 'Class chat: ' || b.title into author, body, place
    from board_chat_messages m join boards b on b.id = m.board_id where m.id = i;
  when 'team' then
    select m.author_id, m.body, 'Team chat: ' || s.name into author, body, place
    from sport_chat_messages m join sports s on s.id = m.sport_id where m.id = i;
  when 'volunteer' then
    select m.author_id, m.body, 'Volunteer chat: ' || o.title into author, body, place
    from volunteer_messages m join volunteer_opportunities o on o.id = m.opportunity_id where m.id = i;
  when 'teacher' then
    select m.author_id, m.body, 'Ask the Teacher' into author, body, place from teacher_messages m where m.id = i;
  when 'family' then
    select m.author_id, m.body, 'Ask the Teacher (parents)' into author, body, place from family_messages m where m.id = i;
  when 'question' then
    select m.author_id, m.body, 'Ask the School' into author, body, place from school_question_messages m where m.id = i;
  end case;
end $$;

create function app.report_reason_label(r text) returns text language sql immutable as $$
  select case r when 'bullying' then 'Bullying or harassment' when 'inappropriate' then 'Inappropriate'
    when 'spam' then 'Spam' when 'unsafe' then 'Someone may be unsafe' else 'Something else' end
$$;

create function public.content_report(p_kind text, p_id uuid, p_reason text, p_note text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); t record; rid uuid;
begin
  if me is null or app.school_role(me) is null then raise exception 'Only approved accounts can report.'; end if;
  if p_reason is null or p_reason not in ('bullying', 'inappropriate', 'spam', 'unsafe', 'other') then raise exception 'Pick a reason.'; end if;
  if not app.sees_message(p_kind, p_id) then raise exception 'That message isn''t there any more.'; end if;
  select * into t from app.report_target(p_kind, p_id);
  if t.author = me then raise exception 'That''s your own message: remove it instead.'; end if;
  if (select count(*) from content_reports where reporter_id = me and created_at > now() - interval '1 day') >= 20 then
    raise exception 'That''s a lot of reports today. Tell the office if something needs attention now.';
  end if;
  insert into content_reports (reporter_id, kind, target_id, author_id, body, place, reason, note)
  values (me, p_kind, p_id, t.author, coalesce(t.body, ''), coalesce(t.place, ''), p_reason, nullif(trim(p_note), ''))
  on conflict (reporter_id, kind, target_id) do update set reason = excluded.reason, note = excluded.note
  returning id into rid;
  -- No sender on it: the moderators see who reported only in the list.
  insert into notifications (audience, user_id, title, body, data, urgent, created_by)
  select 'user', h, '🚩 A message was reported', app.report_reason_label(p_reason) || ' · ' || coalesce(t.place, ''),
         jsonb_build_object('contentReportId', rid), true, null
  from app.permission_holders('groups.manage') h where h <> me;
  return rid;
end $$;

create function public.content_reports_list(p_all boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform app.require_permission('groups.manage');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id, 'kind', r.kind, 'targetId', r.target_id, 'authorId', r.author_id, 'body', r.body, 'place', r.place,
      'reason', r.reason, 'note', r.note, 'status', r.status, 'reporterId', r.reporter_id, 'createdAt', r.created_at,
      'handledBy', r.handled_by, 'handledAt', r.handled_at, 'handledNote', r.handled_note,
      'gone', not exists (select 1 from app.report_target(r.kind, r.target_id) x where x.place is not null)
    ) order by r.created_at desc)
    from content_reports r where p_all or r.status = 'open' or r.handled_at > now() - interval '30 days'), '[]'::jsonb);
end $$;

create function public.content_report_resolve(p_id uuid, p_remove boolean, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare r content_reports;
begin
  perform app.require_permission('groups.manage');
  select * into r from content_reports where id = p_id for update;
  if not found then raise exception 'That report isn''t there any more.'; end if;
  if p_remove then
    case r.kind
    when 'post' then update posts set status = 'removed' where id = r.target_id;
    when 'comment' then delete from comments where id = r.target_id;
    when 'board' then delete from board_chat_messages where id = r.target_id;
    when 'team' then delete from sport_chat_messages where id = r.target_id;
    when 'volunteer' then delete from volunteer_messages where id = r.target_id;
    when 'teacher' then delete from teacher_messages where id = r.target_id;
    when 'family' then delete from family_messages where id = r.target_id;
    when 'question' then delete from school_question_messages where id = r.target_id;
    end case;
  end if;
  -- Every report of the same message is answered together.
  update content_reports set status = case when p_remove then 'removed' else 'dismissed' end,
    handled_by = auth.uid(), handled_at = now(), handled_note = nullif(trim(p_note), '')
  where kind = r.kind and target_id = r.target_id and status = 'open';
  perform app.audit(null, case when p_remove then 'content.removed' else 'content.report_dismissed' end, r.target_id::text,
    jsonb_build_object('kind', r.kind, 'reason', r.reason, 'author', r.author_id, 'place', r.place, 'body', left(r.body, 500)));
end $$;

create function public.block_person(p_person uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null or app.school_role(me) is null then raise exception 'Only approved accounts can block.'; end if;
  if p_person is null or p_person = me then raise exception 'You can''t block yourself.'; end if;
  if p_on then
    insert into user_blocks (blocker_id, blocked_id) values (me, p_person) on conflict do nothing;
  else
    delete from user_blocks where blocker_id = me and blocked_id = p_person;
  end if;
end $$;

create function public.my_blocks() returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(blocked_id order by created_at), '{}') from user_blocks where blocker_id = auth.uid()
$$;

-- Nothing a blocked person sends reaches the blocker, except critical alerts and school announcements.
create or replace function app.notification_for(n public.notifications, u uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare pref text; sr text;
begin
  sr := app.school_role(u);
  if sr is null or u = n.created_by then return false; end if;
  if n.created_by is not null and not (n.data ? 'alertId' or n.data ? 'announcementId') and n.audience not in ('everyone', 'roles')
     and exists (select 1 from user_blocks b where b.blocker_id = u and b.blocked_id = n.created_by) then
    return false;
  end if;
  if n.audience = 'user' then return u = n.user_id; end if;
  if n.audience = 'everyone' then return true; end if;
  if n.audience = 'roles' then return sr = any (n.roles); end if;
  if not app.can_view_content(n.group_id, u) then return false; end if;
  select notification into pref from memberships where group_id = n.group_id and user_id = u;
  if not found then return false; end if;  -- only members get group pushes
  pref := coalesce(pref, (select settings->>'notificationDefault' from groups where id = n.group_id), 'all');
  return pref = 'all' or (n.urgent and pref <> 'none');
end $$;

revoke all on function app.sees_message(text, uuid, uuid), app.report_target(text, uuid), app.report_reason_label(text),
  public.content_report(text, uuid, text, text), public.content_reports_list(boolean), public.content_report_resolve(uuid, boolean, text),
  public.block_person(uuid, boolean), public.my_blocks() from public, anon;
grant execute on function app.sees_message(text, uuid, uuid), app.report_target(text, uuid), app.report_reason_label(text),
  public.content_report(text, uuid, text, text), public.content_reports_list(boolean), public.content_report_resolve(uuid, boolean, text),
  public.block_person(uuid, boolean), public.my_blocks() to authenticated, service_role;
