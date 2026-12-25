-- Emails that were interrupted, or refused for a passing reason, go out after all (ROADMAP item 11). One being sent when the
-- function stopped stayed 'sending' forever, and one the email service was too busy for stayed 'failed': a parent never got
-- the pickup email, or a person the notice that their authenticator was reset. Now each try is a claim that runs out, and
-- failures are tried again, always under the same message id (the queue's id, which Resend remembers for a day), so a try
-- whose answer was lost never sends the email twice.

alter table app.email_queue
  add column sender      text,             -- fixed at the first try: a repeat has to be the same message
  add column attempts    int not null default 0,
  add column first_try   timestamptz,
  add column claim_id    uuid,
  add column claim_until timestamptz;

/** How long after its n-th try failed an email goes again. Ten tries, about 16 hours in all: inside the day Resend remembers it. */
create function app.email_retry_after(p_attempts int) returns interval language sql immutable as $$
  select (array['1 minute', '2 minutes', '5 minutes', '15 minutes', '30 minutes', '1 hour', '2 hours', '4 hours', '8 hours']::interval[])[p_attempts]
$$;

/** The ones that can't be sent, told to the people who look after the app (once a day; no names or addresses). */
create function app.tell_emails_failed(p_error text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform app.tell_system_trouble('email', '⚠️ Some emails couldn''t be sent',
    'The school''s email service said: ' || coalesce(nullif(left(trim(regexp_replace(p_error, '[^[:space:]"''(<]+@[^[:space:]"'')>]+', '…', 'g')), 160), ''), 'nothing')
      || '. Pickup confirmations and account notices go this way, so check its settings with whoever looks after it.');
end $$;

/** A try is over for good: too many of them, or a day since the first (a repeat after that could send it twice). */
create function app.email_give_up() returns void
language plpgsql security definer set search_path = public as $$
declare why text; n int;
begin
  with gone as (
    update app.email_queue set status = 'failed', claim_id = null, claim_until = null, error = coalesce(error, 'Interrupted each time it was sent.')
     where ((status = 'sending' and coalesce(claim_until, '-infinity') < now()) or (status = 'queued' and attempts > 0))
       and (attempts >= 10 or first_try < now() - interval '23 hours')
    returning error)
  select count(*), max(error) into n, why from gone;
  if n > 0 then perform app.tell_emails_failed(why); end if;
end $$;

-- What's been stuck since before this: one interrupted lately goes out in a few minutes. Older ones, and ones already marked
-- failed, stay as they are: news from days ago would only confuse.
update app.email_queue set status = 'failed', error = coalesce(error, 'Interrupted while it was being sent.')
 where status = 'sending' and send_after < now() - interval '2 hours';
update app.email_queue set claim_until = now() + interval '5 minutes' where status = 'sending';

/** A pickup taken back tells nobody, even one whose email is being tried right now: if that try fails, it isn't tried again. */
create or replace function app.pickup_reopened() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'picked_up' and new.status <> 'picked_up' then
    update app.email_queue set status = 'cancelled', claim_id = null, claim_until = null where pickup_id = new.id and status in ('queued', 'sending');
  end if;
  return new;
end $$;

/** Claim the emails that are due (oldest first) for five minutes, so two runs never send one at the same time. Ones whose
 *  last claim ran out come back. */
drop function public.email_claim(int);
create function public.email_claim(p_limit int default 20)
returns table (id uuid, to_email text, subject text, body text, sender text, claim uuid)
language plpgsql security definer set search_path = public as $$
begin
  perform app.email_give_up();
  return query
    update app.email_queue q set status = 'sending', attempts = q.attempts + 1, first_try = coalesce(q.first_try, now()),
      claim_id = gen_random_uuid(), claim_until = now() + interval '5 minutes',
      sender = coalesce(q.sender, app.setting('email_from'), app.brand('connect_name') || ' <noreply@keytrainlearning.com>')
    where q.id in (select x.id from app.email_queue x
                    where (x.status = 'queued' and x.send_after <= now())
                       or (x.status = 'sending' and coalesce(x.claim_until, '-infinity') < now())
                    order by x.send_after limit greatest(1, least(coalesce(p_limit, 20), 100)) for update skip locked)
    returning q.id, q.to_email, q.subject, q.body, q.sender, q.claim_id;
end $$;

/**
 * How a try went. No error: it's sent, whoever's try it was. An error is tried again later, unless it's p_final (the address
 * itself is refused, say), there have been enough, or it was called off. False when there's nothing to write down: another
 * run has it by now.
 */
drop function public.email_done(uuid, text);
create function public.email_done(p_id uuid, p_error text default null, p_claim uuid default null, p_final boolean default false) returns boolean
language plpgsql security definer set search_path = public as $$
declare m app.email_queue;
begin
  if p_error is null then
    update app.email_queue set status = 'sent', error = null, sent_at = coalesce(sent_at, now()), claim_id = null, claim_until = null
     where id = p_id;
    return found;
  end if;
  update app.email_queue set claim_id = null, claim_until = null, error = left(p_error, 400),
      status = case when p_final then 'failed' else 'queued' end,
      send_after = now() + coalesce(app.email_retry_after(attempts), '0')
   where id = p_id and status = 'sending' and (p_claim is null or claim_id = p_claim) returning * into m;
  if not found then return exists (select 1 from app.email_queue where id = p_id and status = 'cancelled'); end if;
  if p_final then perform app.tell_emails_failed(p_error); else perform app.email_give_up(); end if;
  return true;
end $$;

/** Run every minute: wake the send-email function when something is due, or a try was cut short. */
create or replace function app.kick_email() returns void
language plpgsql security definer set search_path = public as $$
declare url text := app.setting('functions_url');
begin
  if url is null or not exists (select 1 from app.email_queue where (status = 'queued' and send_after <= now())
    or (status = 'sending' and coalesce(claim_until, '-infinity') < now())) then return; end if;
  begin
    perform net.http_post(url := url || '/send-email', body := '{}'::jsonb, headers := '{"Content-Type": "application/json"}'::jsonb);
  exception when others then
    raise warning 'email kick failed: %', sqlerrm;
  end;
end $$;

revoke all on function app.email_retry_after(int), app.tell_emails_failed(text), app.email_give_up() from public, anon, authenticated;
revoke all on function public.email_claim(int), public.email_done(uuid, text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.email_claim(int), public.email_done(uuid, text, uuid, boolean) to service_role;
