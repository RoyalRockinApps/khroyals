-- What became of a push after Expo took it (ROADMAP item 10). Expo's first answer (a ticket) only means it will try; whether
-- Apple or Google took the push comes later, in a receipt the app never asked for. So a push that Apple refused counted as
-- sent, a phone that had dropped the app kept its place, and a revoked push key would have gone unnoticed until an emergency.
-- Now every ticket is kept and its receipt read (send-push): within a minute or so for critical alerts, after 15 minutes for the rest.

/** One push to one phone. Private: only the delivery worker writes it, and only an alert's senders see what came of it. */
create table app.push_receipts (
  id              uuid primary key default gen_random_uuid(),
  ticket_id       text unique,                    -- Expo's receipt id; none when Expo refused the push outright
  notification_id uuid not null references public.notifications (id) on delete cascade,
  user_id         uuid references public.profiles (id) on delete cascade,
  platform        text,
  token           text,                           -- the phone, forgotten once its answer is in
  alert           boolean not null default false, -- a critical alert's (its all clear and calls for help too)
  sent_at         timestamptz not null default now(),
  check_at        timestamptz,                    -- when to ask next; null once settled
  -- passed: Apple or Google took it for the phone (not that it rang, or that anyone saw it). unknown: no answer within a day.
  status          text not null default 'waiting' check (status in ('waiting', 'passed', 'failed', 'unknown')),
  error           text
);
create index on app.push_receipts (check_at) where status = 'waiting';
create index on app.push_receipts (notification_id, user_id);
create index on app.push_receipts (platform, sent_at);
create index on app.push_receipts (sent_at);
revoke all on app.push_receipts from public, anon, authenticated;
grant all on app.push_receipts to service_role;

create index on public.notifications ((data ->> 'alertId')) where data ? 'alertId';

/** Tells whoever looks after the app (IT, administrators, directors) that part of it stopped working: once a day per kind. */
create function app.tell_system_trouble(p_kind text, p_title text, p_body text) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  if exists (select 1 from notifications where data ->> 'systemTrouble' = p_kind and created_at > now() - interval '1 day') then return; end if;
  for u in select * from app.permission_holders('feedback.triage') loop
    perform app.notify_user(u, p_title, p_body, jsonb_build_object('systemTrouble', p_kind));
  end loop;
end $$;

/** The phones whose pushes Apple or Google is refusing because the school's push key is wrong or revoked ('ios', 'android').
 *  One phone with an old build isn't that: others on the same platform get theirs around the same time. */
create function app.push_broken() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(b.platform order by b.platform), '{}') from (
    select platform, max(sent_at) as at from app.push_receipts
     where platform is not null and status = 'failed' and error in ('InvalidCredentials', 'MismatchSenderId') and sent_at > now() - interval '7 days'
     group by platform) b
  where not exists (select 1 from app.push_receipts r where r.platform = b.platform and r.status = 'passed' and r.sent_at > b.at - interval '1 hour')
$$;

-- A critical alert goes first: it used to wait its turn behind whatever else was queued.
create or replace function public.push_claim() returns setof public.notifications
language plpgsql security definer set search_path = public as $$
declare n notifications%rowtype;
begin
  update notifications set status = 'failed', error = 'Push expired before delivery.', push_claim_id = null
    where (status = 'queued' or (status = 'sending' and coalesce(push_claim_until, '-infinity') < now()))
      and (created_at < now() - interval '15 minutes' or push_attempts >= 5);
  select * into n from notifications
    where created_at >= now() - interval '15 minutes' and push_attempts < 5
      and ((status = 'queued' and push_retry_after <= now())
        or (status = 'sending' and coalesce(push_claim_until, '-infinity') < now()))
    order by data ? 'alertId' desc, created_at limit 1 for update skip locked;
  if not found then return; end if;
  update notifications set status = 'sending', push_claim_id = gen_random_uuid(),
    push_claim_until = now() + interval '2 minutes', push_attempts = push_attempts + 1, error = null,
    push_remaining = coalesce(push_remaining, array(select distinct token from app.push_targets(n.id)))
    where id = n.id returning * into n;
  return next n;
end $$;

/** A batch went to Expo. p_results: what it said about each phone, [{token, ticket, error}], kept with the checkpoint so a
 *  worker that stops halfway loses neither. (A worker from before this passes none.) */
drop function public.push_progress(uuid, uuid, text[], int, text);
create function public.push_progress(p_id uuid, p_claim uuid, p_processed text[], p_sent int, p_error text default null, p_results jsonb default '[]')
returns boolean language plpgsql security definer set search_path = public as $$
declare is_alert boolean;
begin
  update notifications set
    push_remaining = array(select x from unnest(push_remaining) x where not (x = any(p_processed))),
    sent_count = sent_count + greatest(0, least(p_sent, cardinality(p_processed))),
    push_delivery_error = coalesce(p_error, push_delivery_error), push_claim_until = now() + interval '2 minutes'
    where id = p_id and status = 'sending' and push_claim_id = p_claim and push_claim_until > now()
    returning data ? 'alertId' into is_alert;
  if not found then return false; end if;
  insert into app.push_receipts (ticket_id, notification_id, user_id, platform, token, alert, check_at, status, error)
  select r.ticket, p_id, t.user_id, t.platform, case when r.ticket is not null then r.token end, is_alert,
         case when r.ticket is not null then now() + case when is_alert then interval '15 seconds' else interval '15 minutes' end end,
         case when r.ticket is not null then 'waiting' when r.error is not null then 'failed' else 'unknown' end,
         case when r.ticket is null then r.error end
    from jsonb_to_recordset(coalesce(p_results, '[]')) as r(token text, ticket text, error text)
    left join push_tokens t on t.token = r.token
   where r.token = any (p_processed)
  on conflict (ticket_id) do nothing;
  if exists (select 1 from jsonb_to_recordset(coalesce(p_results, '[]')) as r(error text) where r.error in ('InvalidCredentials', 'MismatchSenderId')) then
    perform app.tell_push_broken();
  end if;
  return true;
end $$;

/** Pushes to a whole platform are being refused: tell the people who can fix it. */
create function app.tell_push_broken() returns void
language plpgsql security definer set search_path = public as $$
declare p text;
begin
  foreach p in array app.push_broken() loop
    perform app.tell_system_trouble('push-' || p,
      '⚠️ Notifications aren''t reaching ' || case p when 'ios' then 'iPhones' when 'android' then 'Android phones' else p end,
      case p when 'ios' then 'Apple' when 'android' then 'Google' else 'The phone service' end || ' is refusing the school''s push key, so those phones get '
        || 'nothing while the app is closed, critical alerts included. The key needs replacing in the school''s Expo project.');
  end loop;
end $$;

/** The receipts due to be asked for, and when to ask again if there's no answer yet: critical alerts every 30 seconds at first. */
create function public.push_receipts_claim(p_limit int default 1000) returns setof text
language plpgsql security definer set search_path = public as $$
begin
  -- Expo forgets a receipt after a day.
  update app.push_receipts set status = 'unknown', check_at = null, token = null where status = 'waiting' and sent_at < now() - interval '23 hours';
  delete from app.push_receipts where sent_at < now() - interval '30 days';
  return query
    with due as (
      select r.id from app.push_receipts r where r.status = 'waiting' and r.check_at <= now()
       order by r.alert desc, r.check_at limit greatest(1, least(coalesce(p_limit, 1000), 1000)) for update skip locked)
    update app.push_receipts r
       set check_at = now() + case when r.alert and r.sent_at > now() - interval '10 minutes' then interval '30 seconds' else interval '15 minutes' end
      from due where r.id = due.id returning r.ticket_id;
end $$;

/**
 * What Apple or Google did with them: [{ticket, error}], no error when they took it. Each is settled once.
 * - DeviceNotRegistered: the app is gone from that phone, so it stops counting (unless it registered again since).
 * - A wrong or revoked push key: the people who can fix it are told.
 * - Anything passing (too many at once, a service having trouble): a critical alert that's still on goes to that phone again,
 *   within the same 15 minutes and 5 tries as any push.
 */
create function public.push_receipts_save(p_results jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; broken boolean := false;
begin
  for r in
    select q.id, q.notification_id, q.user_id, q.token, q.alert, q.sent_at, x.error
      from jsonb_to_recordset(coalesce(p_results, '[]')) as x(ticket text, error text)
      join app.push_receipts q on q.ticket_id = x.ticket and q.status = 'waiting' for update of q
  loop
    n := n + 1;
    update app.push_receipts set status = case when r.error is null then 'passed' else 'failed' end, error = r.error, check_at = null, token = null
     where id = r.id;
    continue when r.error is null;
    update notifications set sent_count = greatest(sent_count - 1, 0) where id = r.notification_id;
    if r.error = 'DeviceNotRegistered' then
      delete from push_tokens where token = r.token and updated_at <= r.sent_at;
    elsif r.error in ('InvalidCredentials', 'MismatchSenderId') then
      broken := true;
    elsif r.error <> 'MessageTooBig' and r.alert then
      update notifications m set
        push_remaining = array(select distinct x from unnest(coalesce(m.push_remaining, '{}') || r.token) x),
        status = case when m.status = 'sending' then 'sending' else 'queued' end, push_retry_after = now() + interval '15 seconds'
       where m.id = r.notification_id and m.created_at > now() - interval '15 minutes' and m.push_attempts < 5
         and exists (select 1 from push_tokens t where t.token = r.token and t.user_id = r.user_id)
         and not (m.data ? 'critical' and exists (select 1 from critical_alerts a where a.id::text = m.data ->> 'alertId' and a.ended_at is not null));
    end if;
  end loop;
  if broken then perform app.tell_push_broken(); end if;
  return n;
end $$;

-- The every-minute wake-up looks for receipts due too.
create or replace function app.retry_push() returns void
language plpgsql security definer set search_path = public as $$
declare url text := app.setting('functions_url');
begin
  if url is null or not (exists (select 1 from notifications
      where (status = 'queued' and push_retry_after <= now())
         or (status = 'sending' and coalesce(push_claim_until, '-infinity') < now()))
    or exists (select 1 from app.push_receipts where status = 'waiting' and check_at <= now())) then return; end if;
  perform net.http_post(url := url || '/send-push', body := '{}'::jsonb, headers := '{"Content-Type": "application/json"}'::jsonb);
exception when others then raise warning 'push retry failed: %', sqlerrm;
end $$;

/**
 * How far a critical alert's push got for each person (whoever sent it isn't here: their own phone gets none):
 *   passed   Apple or Google took it for their phone    waiting  on its way, or no word yet
 *   unknown  nobody ever said                           failed   it didn't get through
 *   none     they had no phone set up for pushes
 * Their best phone counts. A phone being tried again is waiting.
 */
create function app.alert_phones(p_alert uuid) returns table (user_id uuid, phone text)
language sql stable security definer set search_path = public as $$
  with a as (select id, title, created_by from critical_alerts where id = p_alert),
  sent as (   -- the alert itself (and each substitute's copy of it), not its calls for help or its all clear
    select n.id, n.audience, n.user_id, n.roles, n.status, n.push_remaining from notifications n, a
     where n.data ? 'alertId' and n.data ->> 'alertId' = p_alert::text and n.data ? 'critical'
       and n.created_by is not distinct from a.created_by and n.title not like '🆘%'),
  people as (
    select p.id, s.id as notice, s.status, s.push_remaining
      from sent s join profiles p on case when s.audience = 'user' then p.id = s.user_id else p.school_role = any (s.roles) end
     where p.id is distinct from (select created_by from a))
  select p.id, case
      when exists (select 1 from app.push_receipts r where r.notification_id = p.notice and r.user_id = p.id and r.status = 'passed') then 'passed'
      when p.status in ('queued', 'sending') and exists (select 1 from push_tokens t where t.user_id = p.id
             and (p.push_remaining is null or t.token = any (p.push_remaining))) then 'waiting'
      when exists (select 1 from app.push_receipts r where r.notification_id = p.notice and r.user_id = p.id and r.status = 'waiting') then 'waiting'
      when exists (select 1 from app.push_receipts r where r.notification_id = p.notice and r.user_id = p.id and r.status = 'unknown') then 'unknown'
      when exists (select 1 from app.push_receipts r where r.notification_id = p.notice and r.user_id = p.id) then 'failed'
      when p.status = 'failed' and exists (select 1 from push_tokens t where t.user_id = p.id) then 'failed'
      else 'none' end
    from people p
$$;

-- The senders' roll call says how far the push got, beside who has answered. The two are never the same thing.
create or replace function public.critical_alert_status(p_alert uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare sent timestamptz := (select created_at from critical_alerts where id = p_alert);
begin
  perform app.require_permission('alerts.send');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', trim(p.first_name || ' ' || p.last_name), 'role', p.school_role,
      'offDuty', coalesce(p.school_role = 'substitute', false) and not app.on_duty(p.id),
      'status', coalesce(r.status, 'none'), 'note', r.note, 'updatedAt', r.updated_at, 'phone', h.phone,
      'lat', r.lat, 'lng', r.lng, 'accuracy', r.accuracy_m, 'locatedAt', r.located_at,
      'bssid', r.bssid, 'ssid', r.ssid, 'place', case when r.bssid is not null then app.ap_place(r.bssid) end,
      'locationError', r.location_error, 'consent', c.allowed)
      order by case coalesce(r.status, 'none') when 'help' then 0 when 'none' then 1 else 2 end, p.last_name, p.first_name)
    from profiles p
    left join critical_alert_responses r on r.alert_id = p_alert and r.user_id = p.id
    left join location_consents c on c.user_id = p.id
    left join (select x.user_id, min(x.phone) as phone from app.alert_phones(p_alert) x group by x.user_id) h on h.user_id = p.id
    where r.user_id is not null
       or p.id in (select * from app.alert_staff())
       or (p.school_role = 'substitute' and app.subbing_at(p.id, sent))), '[]'::jsonb);
end $$;

/** For admins with alerts.send: how many other people an alert goes to now, and how many of them have a phone that can get its
 *  push: set up, and on a platform (`broken`) that isn't refusing the school's pushes. */
create or replace function public.alert_reach() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare broken text[] := app.push_broken();
begin
  perform app.require_permission('alerts.send');
  return (
    select jsonb_build_object('people', count(*),
      'phones', count(*) filter (where exists (select 1 from push_tokens t where t.user_id = s.id and not coalesce(t.platform = any (broken), false))),
      'broken', to_jsonb(broken))
    from app.alert_staff() s(id) where s.id <> auth.uid()
  );
end $$;

revoke all on function app.tell_system_trouble(text, text, text), app.push_broken(), app.tell_push_broken(), app.alert_phones(uuid)
  from public, anon, authenticated;
revoke all on function public.push_progress(uuid, uuid, text[], int, text, jsonb), public.push_receipts_claim(int), public.push_receipts_save(jsonb)
  from public, anon, authenticated;
grant execute on function public.push_progress(uuid, uuid, text[], int, text, jsonb), public.push_receipts_claim(int), public.push_receipts_save(jsonb)
  to service_role;
