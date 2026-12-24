-- Limits on what a signed-in person can write that the app's screens keep to but the server didn't, so a request
-- made without the app could: break a group's feed or the Connect tab for everyone (a value the app can't read),
-- send an urgent announcement as any member, load pictures from another website into people's phones, or flood a
-- chat. Only signed-in writes are checked; the server's own (seed, sample data, cron) are as before.

create or replace function app.check_post() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  -- The app sends photos and files as `files` (checked by app.chat_files). `attachments` is the old shape, only the
  -- demo data has any, and older apps stop loading the whole feed on a value they don't know.
  new.attachments := '[]';
  -- An announcement rings through "mentions only": in any other style of group, only the people who run it send one.
  if new.kind = 'announcement' and not app.is_moderator(new.group_id)
     and (select settings->>'mode' from groups where id = new.group_id) is distinct from 'broadcast' then
    raise exception 'Only the people who run this group post announcements.' using errcode = '42501';
  end if;
  if char_length(new.body) > 10000 then raise exception 'Keep a message to 10,000 characters.'; end if;
  if char_length(coalesce(new.title, '')) > 200 then raise exception 'Keep the title to 200 characters.'; end if;
  if new.author_id is not null
     and (select count(*) from posts where author_id = new.author_id and created_at > now() - interval '1 minute') >= 30 then
    raise exception 'That''s a lot of messages at once. Wait a minute and send again.';
  end if;
  return new;
end $$;
create trigger check_post before insert on public.posts for each row execute function app.check_post();

create or replace function app.check_comment() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if char_length(new.body) > 5000 then raise exception 'Keep a reply to 5,000 characters.'; end if;
  if new.parent_comment_id is not null
     and not exists (select 1 from comments where id = new.parent_comment_id and post_id = new.post_id) then
    raise exception 'That reply isn''t on this post.';
  end if;
  if (select count(*) from comments where author_id = new.author_id and created_at > now() - interval '1 minute') >= 30 then
    raise exception 'That''s a lot of replies at once. Wait a minute and send again.';
  end if;
  return new;
end $$;
create trigger check_comment before insert on public.comments for each row execute function app.check_comment();

create or replace function app.check_reaction() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and char_length(new.emoji) > 16 then raise exception 'React with an emoji.'; end if;
  return new;
end $$;
create trigger check_reaction before insert on public.reactions for each row execute function app.check_reaction();

create or replace function app.check_poll_option() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if trim(new.label) = '' or char_length(new.label) > 200 then raise exception 'Keep each answer to 1–200 characters.'; end if;
  if (select count(*) from poll_options where post_id = new.post_id) >= 20 then raise exception 'A poll holds up to 20 answers.'; end if;
  return new;
end $$;
create trigger check_poll_option before insert on public.poll_options for each row execute function app.check_poll_option();

-- A group's settings, as the app reads them (groupSettingsSchema in src/api/schemas.ts): one bad value would stop
-- every member's Connect tab from loading.
create or replace function app.group_settings_ok(s jsonb) returns boolean language sql immutable set search_path = '' as $$
  select coalesce(
        jsonb_typeof(s) = 'object'
    and s->>'mode' in ('chat', 'forum', 'broadcast', 'qa')
    and s->>'visibility' in ('public', 'school', 'private', 'hidden')
    and s->>'joinPolicy' in ('assigned', 'open', 'request', 'invite')
    and jsonb_typeof(s->'permissions') = 'object'
    and (select bool_and(coalesce(s->'permissions'->>k in ('nobody', 'owners', 'moderators', 'members', 'subscribers'), false))
           from unnest(array['viewContent', 'post', 'comment', 'react', 'askQuestion', 'answerQuestion', 'attachFiles',
                             'createPolls', 'pin', 'seeMemberList', 'directMessageMembers', 'mentionEveryone']) k)
    and jsonb_typeof(s->'requirePostApproval') = 'boolean' and jsonb_typeof(s->'requireQuestionApproval') = 'boolean'
    and jsonb_typeof(s->'allowAnonymousQuestions') = 'boolean' and jsonb_typeof(s->'locked') = 'boolean'
    and jsonb_typeof(s->'retainDeletedContent') = 'boolean' and jsonb_typeof(s->'membersCanLeave') = 'boolean'
    and jsonb_typeof(s->'slowModeSeconds') = 'number'
    and jsonb_typeof(s->'autoCloseCommentsAfterDays') in ('number', 'null')
    and (not s ? 'lockReason' or jsonb_typeof(s->'lockReason') = 'string')
    and (coalesce(jsonb_typeof(s->'quietHours'), 'null') = 'null'
         or (jsonb_typeof(s->'quietHours'->'start') = 'string' and jsonb_typeof(s->'quietHours'->'end') = 'string'
             and jsonb_typeof(s->'quietHours'->'appliesTo') = 'array'
             and s->'quietHours'->'appliesTo' <@ '["owner", "moderator", "member", "subscriber"]'::jsonb))
    and s->>'contentFilter' in ('off', 'standard', 'strict')
    and s->>'notificationDefault' in ('all', 'mentions', 'digest', 'none'), false)
$$;

create or replace function app.check_group() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if (tg_op = 'INSERT' or new.settings is distinct from old.settings) and not app.group_settings_ok(new.settings) then
    raise exception 'One of the group''s settings isn''t valid.';
  end if;
  return new;
end $$;
create trigger check_group before insert or update of settings on public.groups for each row execute function app.check_group();

revoke all on function app.check_post(), app.check_comment(), app.check_reaction(), app.check_poll_option(),
  app.check_group() from public, anon, authenticated;

-- Rows written before these checks that the app couldn't show.
update public.posts set attachments = '[]'
 where attachments is distinct from '[]'::jsonb
   and not coalesce(jsonb_typeof(attachments) = 'array' and not exists (
         select 1 from jsonb_array_elements(case when jsonb_typeof(attachments) = 'array' then attachments else '[]' end) a
          where coalesce(a->>'type', '') not in ('image', 'file', 'link') or jsonb_typeof(a->'url') is distinct from 'string'), false);

create or replace function public.ticket_order_start(p_event uuid, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e sport_events; te ticketed_events; it jsonb; ty ticket_types; q int; total int := 0; n int := 0; o uuid; lines jsonb := '[]'::jsonb;
  title text; taken int;
begin
  if not app.can_buy_tickets() then raise exception 'Tickets are for parents, staff and family.' using errcode = '42501'; end if;
  select * into e from sport_events where id = p_event;
  if not found then raise exception 'That event is gone.'; end if;
  if not app.ticket_sales_open(p_event) then raise exception 'Tickets for this event aren''t on sale.'; end if;
  select * into te from ticketed_events where event_id = p_event;
  update ticket_orders set status = 'cancelled' where event_id = p_event and buyer_id = auth.uid() and status = 'pending';
  title := app.ticket_event_title(p_event);
  insert into ticket_orders (event_id, event_title, event_starts_at, buyer_id) values (p_event, title, e.starts_at, auth.uid()) returning id into o;
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    q := coalesce((it->>'quantity')::int, 0);
    if q = 0 then continue; end if;
    if q < 0 then raise exception 'Choose how many tickets.'; end if;
    -- Before making any: a huge number would create that many rows before the total below is checked.
    if q > coalesce(te.max_per_order, 10) then raise exception 'Up to % tickets at a time.', coalesce(te.max_per_order, 10); end if;
    select * into ty from ticket_types where id = (it->>'typeId')::uuid and event_id = p_event for update;   -- one buyer at a time per kind
    if not found then raise exception 'That kind of ticket isn''t sold anymore.'; end if;
    taken := app.tickets_taken(ty.id);
    if ty.capacity is not null and taken + q > ty.capacity then
      raise exception 'Only % % % left.', greatest(ty.capacity - taken, 0), ty.name, case when ty.capacity - taken = 1 then 'ticket' else 'tickets' end;
    end if;
    insert into tickets (order_id, type_id, type_name, price_cents) select o, ty.id, ty.name, ty.price_cents from generate_series(1, q);
    total := total + q * ty.price_cents;
    n := n + q;
    lines := lines || jsonb_build_object('name', ty.name, 'priceCents', ty.price_cents, 'quantity', q);
  end loop;
  if n = 0 then raise exception 'Choose how many tickets.'; end if;
  if n > coalesce(te.max_per_order, 10) then raise exception 'Up to % tickets at a time.', coalesce(te.max_per_order, 10); end if;
  update ticket_orders set total_cents = total where id = o;
  if total = 0 then perform app.ticket_order_complete(o, null, null); end if;
  return jsonb_build_object('orderId', o, 'title', title, 'startsAt', e.starts_at, 'totalCents', total, 'lines', lines, 'free', total = 0,
    'email', (select email from auth.users where id = auth.uid()));
end $$;
