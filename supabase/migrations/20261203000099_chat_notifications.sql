-- Chat notifications: the class chat (a teacher board's parent chat), the team chat (an activity's parent chat) and an
-- opportunity's Volunteer chat tell the people in them about new messages, as Connect groups do.
--
-- * The people in a chat (app.chat_people) are its members, not everyone allowed to look in: a class's teacher, the
--   board's staff editors and the class's parents; a team's coaches and its parents; an opportunity's leader and the
--   people who said yes. Directors who can open every chat aren't told about each message.
-- * Each person has a read mark and a mute per chat (chat_marks). Sending marks the chat read for the sender.
-- * The notification buzzes their phone and opens the chat; it isn't on the bell page or in its count, since
--   Messages (the chat icon beside the bell) counts what's new in each chat. my_notifications leaves them out.
-- * Messages close together are one notification: while someone hasn't opened the chat, a new message within an hour
--   of the last one updates their notification ("3 new messages · …") instead of pushing again.
-- * A mute (an hour, 8 hours, a week, or until they unmute) keeps a chat off their phone; Messages still counts it.
-- * Opening a chat marks it read (and its notifications opened).
--
-- The notices come from the send functions, never a trigger on the messages: sample data writes messages directly
-- and must tell nobody.

create table public.chat_marks (
  kind             text not null check (kind in ('board', 'team', 'volunteer')),
  chat_id          uuid not null,
  user_id          uuid not null references public.profiles (id) on delete cascade,
  read_at          timestamptz,
  push_muted_until timestamptz,
  primary key (kind, chat_id, user_id)
);
create index on public.chat_marks (user_id);
alter table public.chat_marks enable row level security;
create policy "your own" on public.chat_marks for select to authenticated using (user_id = auth.uid());
grant select on public.chat_marks to authenticated;
grant all on public.chat_marks to service_role;

-- A person's own notifications, newest first (a chat looks up the one to add to).
create index on public.notifications (user_id, created_at desc) where audience = 'user';

/** A chat's marks go with the board, activity or opportunity. */
create function app.forget_chat() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from chat_marks where kind = tg_argv[0] and chat_id = old.id;
  return old;
end $$;
create trigger forget_chat after delete on public.boards for each row execute function app.forget_chat('board');
create trigger forget_chat after delete on public.sports for each row execute function app.forget_chat('team');
create trigger forget_chat after delete on public.volunteer_opportunities for each row execute function app.forget_chat('volunteer');

/** Who may open a chat (and so mark it read): the same rules as reading its messages. */
create function app.reads_chat(p_kind text, p_chat uuid, u uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public as $$
  select case p_kind
    when 'board' then app.in_board_chat(p_chat, u)
    when 'team' then app.in_team_chat(p_chat, u)
    when 'volunteer' then app.in_volunteer_chat(p_chat, u) or app.has_permission('groups.manage', u)
    else false end
$$;

/** The people in a chat, who are told about its messages and may mute it. */
create function app.chat_people(p_kind text, p_chat uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  -- A class's: its teacher, the board's staff editors and the class's parents (never Family accounts). Teacher boards only.
  select teacher_id from boards where p_kind = 'board' and id = p_chat and teacher_id is not null
  union
  select e.user_id from board_editors e
  where p_kind = 'board' and e.board_id = p_chat and app.is_staff(e.user_id) and not app.is_substitute(e.user_id)
    and exists (select 1 from boards where id = p_chat and teacher_id is not null)
  union
  select g.guardian_id from app.board_students(p_chat) s join guardians g on g.student_id = s
  where p_kind = 'board' and not app.is_family(g.guardian_id) and exists (select 1 from boards where id = p_chat and teacher_id is not null)
  union
  -- A team's: its coaches and directors, and the parents of the students on it.
  select c.user_id from sport_coaches c where p_kind = 'team' and c.sport_id = p_chat and app.is_staff(c.user_id)
  union
  select g.guardian_id from app.team_students(p_chat) t join guardians g on g.student_id = t
  where p_kind = 'team' and not app.is_family(g.guardian_id)
  union
  -- An opportunity's: its leader and the people who said yes (or are bringing something).
  select lead_id from volunteer_opportunities where p_kind = 'volunteer' and id = p_chat and lead_id is not null
  union
  select user_id from volunteer_signups where p_kind = 'volunteer' and opportunity_id = p_chat
$$;

/** How many messages from others in the last 30 days the person hasn't read. */
create function app.chat_unread(p_kind text, p_chat uuid, u uuid) returns int
language sql stable security definer set search_path = public as $$
  with mark as (
    select greatest(coalesce((select read_at from chat_marks where kind = p_kind and chat_id = p_chat and user_id = u), '-infinity'),
                    now() - interval '30 days') as at
  )
  select (case p_kind
    when 'board' then (select count(*) from board_chat_messages m, mark
                       where m.board_id = p_chat and m.created_at > mark.at and m.author_id is distinct from u)
    when 'team' then (select count(*) from sport_chat_messages m, mark
                      where m.sport_id = p_chat and m.created_at > mark.at and m.author_id is distinct from u)
    when 'volunteer' then (select count(*) from volunteer_messages m, mark
                           where m.opportunity_id = p_chat and m.created_at > mark.at and m.author_id is distinct from u)
    else 0 end)::int
$$;

/**
 * Tells the people in a chat about the message the caller just sent, and marks the chat read for the caller. Someone
 * with an unopened entry for this chat from the last hour, newer than their read mark, has it updated instead
 * ("3 new messages · Rosa R.: …") without another push.
 */
create function app.chat_notify(p_kind text, p_chat uuid, p_title text, p_body text) returns void
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  key jsonb := jsonb_build_object('chat', p_kind, 'chatId', p_chat);
  line text := app.short_name(me) || ': ' || left(trim(p_body), 140);
  p uuid; n_id uuid; n_count int;
begin
  insert into chat_marks (kind, chat_id, user_id, read_at) values (p_kind, p_chat, me, now())
  on conflict (kind, chat_id, user_id) do update set read_at = excluded.read_at;
  for p in select x from app.chat_people(p_kind, p_chat) x where x is distinct from me loop
    select n.id, coalesce((n.data->>'count')::int, 1) into n_id, n_count from notifications n
    where n.audience = 'user' and n.user_id = p and n.data @> key and n.created_at > now() - interval '1 hour'
      and n.created_at > coalesce((select m.read_at from chat_marks m where m.kind = p_kind and m.chat_id = p_chat and m.user_id = p), '-infinity')
      and not exists (select 1 from notification_opens o where o.notification_id = n.id and o.user_id = p)
    order by n.created_at desc limit 1;
    if found then
      update notifications set title = p_title, body = (n_count + 1) || ' new messages · ' || line,
        data = data || jsonb_build_object('count', n_count + 1), created_at = now(), created_by = me
      where id = n_id;
    else
      perform app.notify_user(p, p_title, line, key);
    end if;
  end loop;
end $$;

-- ----------------------------------------------------------------------
-- Sending tells the chat (the rest of each function as it was)
-- ----------------------------------------------------------------------

create or replace function public.board_chat_send(p_board uuid, p_body text) returns public.board_chat_messages
language plpgsql security definer set search_path = public as $$
declare r board_chat_messages%rowtype; b text := trim(coalesce(p_body, ''));
begin
  if not app.in_board_chat(p_board) then
    raise exception 'The chat is for the class''s parents and its teacher.' using errcode = '42501';
  end if;
  if b = '' then raise exception 'Write a message first.'; end if;
  if char_length(b) > 1000 then raise exception 'Keep a message to 1,000 characters.'; end if;
  if (select count(*) from board_chat_messages where author_id = auth.uid() and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'That''s a lot of messages at once. Wait a minute and try again.';
  end if;
  insert into board_chat_messages (board_id, author_id, body) values (p_board, auth.uid(), b) returning * into r;
  perform app.chat_notify('board', p_board, '💬 ' || app.board_label(p_board) || ' · Parent chat', b);
  return r;
end $$;

create or replace function public.sport_chat_send(p_sport uuid, p_body text) returns public.sport_chat_messages
language plpgsql security definer set search_path = public as $$
declare r sport_chat_messages%rowtype; b text := trim(coalesce(p_body, ''));
begin
  if not app.in_team_chat(p_sport) then
    raise exception 'The chat is for the team''s parents and its coaches or directors.' using errcode = '42501';
  end if;
  if b = '' then raise exception 'Write a message first.'; end if;
  if char_length(b) > 1000 then raise exception 'Keep a message to 1,000 characters.'; end if;
  if (select count(*) from sport_chat_messages where author_id = auth.uid() and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'That''s a lot of messages at once. Wait a minute and try again.';
  end if;
  insert into sport_chat_messages (sport_id, author_id, body) values (p_sport, auth.uid(), b) returning * into r;
  perform app.chat_notify('team', p_sport, app.sport_label(p_sport) || ' · Parent chat', b);
  return r;
end $$;

create or replace function public.volunteer_send(p_opportunity uuid, p_body text) returns public.volunteer_messages
language plpgsql security definer set search_path = public as $$
declare r volunteer_messages%rowtype;
begin
  if not app.in_volunteer_chat(p_opportunity) then
    raise exception 'Say Yes! to join the conversation.' using errcode = '42501';
  end if;
  if not exists (select 1 from volunteer_opportunities where id = p_opportunity and status = 'open') then
    raise exception 'This opportunity was deleted.';
  end if;
  insert into volunteer_messages (opportunity_id, author_id, body) values (p_opportunity, auth.uid(), trim(p_body)) returning * into r;
  perform app.chat_notify('volunteer', p_opportunity,
    '💬 ' || (select title from volunteer_opportunities where id = p_opportunity), r.body);
  return r;
end $$;

-- ----------------------------------------------------------------------
-- Reading, unread counts and muting
-- ----------------------------------------------------------------------

/** The caller has read the chat up to now: its notifications count as opened too. */
create function public.chat_read(p_kind text, p_chat uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not app.reads_chat(p_kind, p_chat) then return; end if;
  insert into chat_marks (kind, chat_id, user_id, read_at) values (p_kind, p_chat, auth.uid(), now())
  on conflict (kind, chat_id, user_id) do update set read_at = excluded.read_at;
  insert into notification_opens (notification_id, user_id)
  select n.id, auth.uid() from notifications n
  where n.audience = 'user' and n.user_id = auth.uid() and n.data @> jsonb_build_object('chat', p_kind, 'chatId', p_chat)
  on conflict do nothing;
end $$;

/**
 * Mute a chat on your phone for p_minutes (null: until you turn it back on; 0: unmute). Only the people in it get its
 * notifications, so only they mute it. Returns when it ends ('infinity' for until turned back on, null when unmuted).
 */
create function public.chat_mute(p_kind text, p_chat uuid, p_minutes int default null) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare until timestamptz;
begin
  if p_minutes is not null and (p_minutes < 0 or p_minutes > 60 * 24 * 31) then raise exception 'Choose how long to mute it for.'; end if;
  if not exists (select 1 from app.chat_people(p_kind, p_chat) x where x = auth.uid()) then
    raise exception 'You''re not in this chat.' using errcode = '42501';
  end if;
  until := case when p_minutes is null then 'infinity'::timestamptz when p_minutes > 0 then now() + make_interval(mins => p_minutes) end;
  insert into chat_marks (kind, chat_id, user_id, push_muted_until) values (p_kind, p_chat, auth.uid(), until)
  on conflict (kind, chat_id, user_id) do update set push_muted_until = excluded.push_muted_until;
  return until;
end $$;

/** One chat as the caller sees it: whether they're in it, how many messages are new, and their mute. Null if they can't open it. */
create function public.chat_status(p_kind text, p_chat uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  with me as (select exists (select 1 from app.chat_people(p_kind, p_chat) x where x = auth.uid()) as member)
  select jsonb_build_object(
    'member', me.member,
    'unread', case when me.member then app.chat_unread(p_kind, p_chat, auth.uid()) else 0 end,
    'mutedUntil', (select push_muted_until from chat_marks
                   where kind = p_kind and chat_id = p_chat and user_id = auth.uid() and push_muted_until > now()))
  from me where app.reads_chat(p_kind, p_chat)
$$;

/** Every chat the caller is in that has new messages (for the dots on the way in). */
create function public.my_chat_unread() returns table (kind text, chat_id uuid, unread int)
language sql stable security definer set search_path = public as $$
  with recent as (
    select 'board'::text as kind, board_id as chat_id from board_chat_messages
    where created_at > now() - interval '30 days' and author_id is distinct from auth.uid()
    union
    select 'team', sport_id from sport_chat_messages where created_at > now() - interval '30 days' and author_id is distinct from auth.uid()
    union
    select 'volunteer', opportunity_id from volunteer_messages where created_at > now() - interval '30 days' and author_id is distinct from auth.uid()
  ), counted as (
    select r.kind, r.chat_id, app.chat_unread(r.kind, r.chat_id, auth.uid()) as unread from recent r
    where exists (select 1 from app.chat_people(r.kind, r.chat_id) x where x = auth.uid())
  )
  select kind, chat_id, unread from counted where unread > 0
$$;

revoke all on function app.reads_chat(text, uuid, uuid), app.chat_people(text, uuid), app.chat_unread(text, uuid, uuid),
  app.chat_notify(text, uuid, text, text), app.forget_chat() from public, anon, authenticated;
revoke all on function public.chat_read(text, uuid), public.chat_mute(text, uuid, int), public.chat_status(text, uuid),
  public.my_chat_unread() from public, anon;
grant execute on function public.chat_read(text, uuid), public.chat_mute(text, uuid, int), public.chat_status(text, uuid),
  public.my_chat_unread() to authenticated, service_role;

-- ----------------------------------------------------------------------
-- The bell: a chat's messages are counted in Messages, so they stay off the bell page and its count (my_unread_count
-- reads this list). They still push: delivery goes by app.notification_for and app.wants_push.
-- ----------------------------------------------------------------------

create or replace function public.my_notifications(p_limit int default 50) returns setof public.notifications
language sql stable security definer set search_path = public as $$
  select n.* from notifications n
  where app.notification_for(n, auth.uid())
    and not (n.data ? 'chatId')
    and not exists (select 1 from notification_dismissals d where d.notification_id = n.id and d.user_id = auth.uid())
  order by n.created_at desc
  limit least(greatest(coalesce(p_limit, 50), 1), 200)
$$;

-- ----------------------------------------------------------------------
-- Pushes: a muted chat stays off the phone; Volunteer chats follow the Volunteering setting
-- ----------------------------------------------------------------------

create or replace function app.wants_push(n public.notifications, u uuid, at timestamptz default now()) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare st user_settings%rowtype; t time; school boolean := n.audience in ('everyone', 'roles') or n.data ? 'announcementId';
begin
  if n.data ? 'alertId' then return true; end if;
  if school and n.urgent then return true; end if;
  if n.group_id is not null and not school and exists (
    select 1 from memberships m where m.group_id = n.group_id and m.user_id = u and m.push_muted_until > at
  ) then
    return false;
  end if;
  if n.data ? 'chatId' and exists (
    select 1 from chat_marks c where c.kind = n.data->>'chat' and c.chat_id = (n.data->>'chatId')::uuid and c.user_id = u and c.push_muted_until > at
  ) then
    return false;
  end if;
  select * into st from user_settings where user_id = u;
  if not found then return true; end if;
  if school and not st.push_school then return false; end if;
  if n.data ? 'reply' then
    if not st.push_replies then return false; end if;
  elsif n.audience = 'group' and not st.push_groups then return false;
  end if;
  if n.data ? 'listingId' and not st.push_marketplace then return false; end if;
  if (n.data ? 'opportunityId' or n.data->>'chat' = 'volunteer') and not st.push_volunteer then return false; end if;
  if st.quiet_start is not null then
    t := (at at time zone 'America/Chicago')::time;
    if (st.quiet_start <= st.quiet_end and t >= st.quiet_start and t < st.quiet_end)
       or (st.quiet_start > st.quiet_end and (t >= st.quiet_start or t < st.quiet_end)) then
      return false;
    end if;
  end if;
  return true;
end $$;

-- Everyone in a chat with messages has read it up to now, so nothing old shows as new.
insert into chat_marks (kind, chat_id, user_id, read_at)
select c.kind, c.chat_id, x, now()
from (select distinct 'board'::text as kind, board_id as chat_id from board_chat_messages
      union select distinct 'team', sport_id from sport_chat_messages
      union select distinct 'volunteer', opportunity_id from volunteer_messages) c,
     lateral app.chat_people(c.kind, c.chat_id) x
on conflict do nothing;
