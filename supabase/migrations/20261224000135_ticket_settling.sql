-- Tickets: a seat is let go only once Stripe says its payment page is closed, a payment never gets a seat someone else has,
-- and two people at the door can't let the same ticket in twice (ROADMAP items 18, 32, 33 and 34).
--
-- Before: a hold simply ran out (or the buyer cancelled) while its payment page could still be paid, or had been and the
-- news was late, so a seat could be sold twice. Now an order with a payment page (stripe_session) keeps its seats until the
-- tickets function has the page's outcome from Stripe: it closes the page when the buyer leaves, takes Stripe's webhook, and
-- asks again by itself (app.kick_tickets) about any page past its time. Should a payment still come through for seats that
-- were let go, it takes them if they're free; if not, the order is 'refund': no tickets, and the buyer, the activity's
-- leaders and the people who manage activities are told to expect or make the refund (in Stripe, as before).

alter table public.ticket_orders drop constraint ticket_orders_status_check;
alter table public.ticket_orders add constraint ticket_orders_status_check check (status in ('pending', 'paid', 'cancelled', 'refund'));
alter table public.ticket_orders add column asked_at timestamptz;   -- when Stripe was last asked about a page past its time
create index on public.ticket_orders (expires_at) where status = 'pending' and stripe_session is not null;

/** Whether an order's seats are its own: paid, being paid for, or with a payment page Stripe hasn't said is closed. */
create function app.ticket_order_holds(o public.ticket_orders) returns boolean
language sql stable set search_path = public as $$
  select o.status = 'paid' or (o.status = 'pending' and (o.expires_at > now() or o.stripe_session is not null))
$$;

create or replace function app.tickets_taken(t uuid) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from tickets k join ticket_orders o on o.id = k.order_id where k.type_id = t and app.ticket_order_holds(o)
$$;

/** One buyer or payment at a time per event, so the last seats are counted once. Everything that gives out seats starts here. */
create function app.lock_ticket_types(e uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform 1 from ticket_types where event_id = e order by id for update;
end $$;

-- As in …_input_limits.sql, with the event's kinds locked first, and an earlier order whose payment page may still be open
-- left alone (the tickets function has settled it by now, or its seats stay held).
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
  perform app.lock_ticket_types(p_event);
  update ticket_orders set status = 'cancelled' where event_id = p_event and buyer_id = auth.uid() and status = 'pending' and stripe_session is null;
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

/** The order's payment page, before the buyer gets its link. False when the order was let go meanwhile: no link then. */
drop function public.ticket_order_checkout(uuid, text, timestamptz);
create function public.ticket_order_checkout(p_order uuid, p_session text, p_expires_at timestamptz) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update ticket_orders set stripe_session = p_session, expires_at = greatest(expires_at, p_expires_at)
   where id = p_order and status = 'pending' and coalesce(stripe_session, p_session) = p_session;
  return found;
end $$;

/** The buyer leaves checkout without paying. With a payment page, its seats go once the page is closed (the tickets function). */
create or replace function public.ticket_order_cancel(p_order uuid) returns void
language sql security definer set search_path = public as $$
  update ticket_orders set status = case when stripe_session is null then 'cancelled' else status end, expires_at = least(expires_at, now())
   where id = p_order and buyer_id = auth.uid() and status = 'pending'
$$;

/** The buyer starts over: their unpaid orders for the event, let go as above. The ones with a payment page to close first. */
create function public.ticket_orders_let_go(p_event uuid) returns uuid[]
language plpgsql security definer set search_path = public as $$
declare ids uuid[];
begin
  perform public.ticket_order_cancel(id) from ticket_orders where event_id = p_event and buyer_id = auth.uid() and status = 'pending';
  select array_agg(id order by created_at) into ids from ticket_orders
   where event_id = p_event and buyer_id = auth.uid() and status = 'pending' and stripe_session is not null;
  return coalesce(ids, '{}');
end $$;

/** Payment pages to ask Stripe about: one order's, or those past their time that no webhook settled, the longest unasked first. */
create function public.ticket_orders_unsettled(p_order uuid default null) returns table (order_id uuid, session text)
language plpgsql security definer set search_path = public as $$
begin
  return query update ticket_orders o set asked_at = now()
   where o.status = 'pending' and o.stripe_session is not null and case when p_order is not null then o.id = p_order
     else o.id in (select x.id from ticket_orders x where x.status = 'pending' and x.stripe_session is not null and x.expires_at < now() - interval '2 minutes'
                     and coalesce(x.asked_at, '-infinity') < now() - interval '4 minutes' order by x.asked_at nulls first, x.expires_at limit 20) end
  returning o.id, o.stripe_session;
end $$;

/** How the order stands, for its buyer. One with a payment page is pending until Stripe says how it ended. */
create or replace function public.ticket_order_status(p_order uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('status', case when o.status = 'pending' and not app.ticket_order_holds(o) then 'cancelled' else o.status end,
    'tickets', (select count(*) from tickets where order_id = o.id), 'title', o.event_title)
  from ticket_orders o where o.id = p_order and o.buyer_id = auth.uid()
$$;

/** Paid (or free). Once per order, and only for seats that are still there. */
create or replace function app.ticket_order_complete(o uuid, p_session text, p_payment text) returns void
language plpgsql security definer set search_path = public as $$
declare r ticket_orders; n int; gone boolean := false; what text;
begin
  perform app.lock_ticket_types(event_id) from ticket_orders where id = o;
  select * into r from ticket_orders where id = o for update;
  if not found or r.status in ('paid', 'refund') then return; end if;
  -- Let go before the payment came through: someone else may have its seats by now.
  if not app.ticket_order_holds(r) then
    select exists (select 1 from ticket_types t join (select type_id, count(*) c from tickets where order_id = o group by 1) mine on mine.type_id = t.id
                    where t.capacity is not null and app.tickets_taken(t.id) + mine.c > t.capacity) into gone;
  end if;
  update ticket_orders set status = case when gone then 'refund' else 'paid' end, paid_at = now(),
    stripe_session = coalesce(p_session, stripe_session), stripe_payment = coalesce(p_payment, stripe_payment)
  where id = o;
  select count(*) into n from tickets where order_id = o;
  what := n || case when n = 1 then ' ticket' else ' tickets' end;
  if r.buyer_id is not null then
    insert into notifications (audience, user_id, title, body, data, urgent, created_by)
    values ('user', r.buyer_id, case when gone then '🎟️ Sold out: ' else '🎟️ Your tickets: ' end || r.event_title,
      case when gone then 'Your payment came through after the last seats were sold, so you have no tickets. The school will refund your $' || to_char(r.total_cents / 100.0, 'FM999990.00') || '.'
           else what || ' · ' || app.sport_when(r.event_starts_at) || '. They''re in My Tickets.' end,
      jsonb_build_object('ticketOrderId', o), true, null);
  end if;
  if gone and r.event_id is not null then
    insert into notifications (audience, user_id, title, body, data, urgent, created_by)
    select 'user', u, '🎟️ Refund needed: ' || r.event_title, 'A payment of $' || to_char(r.total_cents / 100.0, 'FM999990.00') || ' for ' || what
        || ' came through after they sold out. No tickets were given; refund it in Stripe.',
      jsonb_build_object('ticketSalesEvent', r.event_id), true, null
    from (select user_id as u from sport_coaches where sport_id = app.event_sport(r.event_id)
          union select * from app.permission_holders('sports.manage')) who where u is distinct from r.buyer_id;
  end if;
  perform app.audit(null, case when gone then 'tickets.refund_due' else 'tickets.paid' end, o::text,
    jsonb_build_object('event', r.event_id, 'tickets', n, 'total', r.total_cents));
end $$;

/** The event's leaders: who bought tickets, newest first; `refundDue`: paid after they sold out, so no tickets. */
create or replace function public.ticket_sales(p_event uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not app.runs_tickets(p_event) then
    raise exception 'Only the activity''s coaches and directors can see its ticket sales.' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'buyer', app.checkin_name(o.buyer_id), 'totalCents', o.total_cents,
      'paidAt', o.paid_at, 'refundDue', o.status = 'refund', 'tickets', (select string_agg(x.n || ' ' || x.type_name, ', ' order by x.type_name)
        from (select type_name, count(*) as n from tickets where order_id = o.id group by type_name) x),
      'admitted', (select count(*) from tickets where order_id = o.id and admitted_at is not null),
      'count', (select count(*) from tickets where order_id = o.id)) order by o.paid_at desc)
    from ticket_orders o where o.event_id = p_event and o.status in ('paid', 'refund')), '[]'::jsonb);
end $$;

/** The event's leaders at the door: admit a ticket by its scanned code (or the short code typed). The ticket's own row
 *  decides: of two people scanning it at the same moment, one lets it in and the other is told it's used. */
create or replace function public.ticket_admit(p_event uuid, p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c text := lower(regexp_replace(coalesce(p_code, ''), '[^0-9a-fA-F]', '', 'g')); k tickets; o ticket_orders; counts jsonb;
begin
  if not app.runs_tickets(p_event) then
    raise exception 'Only the activity''s coaches and directors can check its tickets.' using errcode = '42501';
  end if;
  if char_length(c) = 32 then
    select * into k from tickets where code = c;
  elsif char_length(c) >= 8 then   -- typed: the short code under the QR code, for this event's tickets
    select x.* into k from tickets x join ticket_orders xo on xo.id = x.order_id where xo.event_id = p_event and x.code like c || '%' limit 1;
  end if;
  if k.id is null then return jsonb_build_object('ok', false, 'message', ('Not a ' || app.brand('app_name') || ' ticket.')); end if;
  select * into o from ticket_orders where id = k.order_id;
  if o.event_id is distinct from p_event then
    return jsonb_build_object('ok', false, 'message', 'This ticket is for ' || o.event_title || '.', 'holder', app.checkin_name(o.buyer_id), 'type', k.type_name);
  end if;
  if o.status <> 'paid' then return jsonb_build_object('ok', false, 'message', 'This ticket wasn''t paid for.'); end if;
  update tickets set admitted_at = now(), admitted_by = auth.uid() where id = k.id and admitted_at is null;
  if not found then
    select * into k from tickets where id = k.id;
    return jsonb_build_object('ok', false, 'message', 'Already used at ' || app.checkin_time(k.admitted_at) || '.',
      'holder', app.checkin_name(o.buyer_id), 'type', k.type_name);
  end if;
  select jsonb_build_object('admitted', count(*) filter (where t.admitted_at is not null), 'sold', count(*)) into counts
  from tickets t join ticket_orders x on x.id = t.order_id where x.event_id = p_event and x.status = 'paid';
  return jsonb_build_object('ok', true, 'holder', app.checkin_name(o.buyer_id), 'type', k.type_name) || counts;
end $$;

/** Every five minutes: wake the tickets function when a payment page's time is up and nobody has said how it ended. */
create function app.kick_tickets() returns void
language plpgsql security definer set search_path = public as $$
declare url text := app.setting('functions_url');
begin
  if url is null or not exists (select 1 from ticket_orders
    where status = 'pending' and stripe_session is not null and expires_at < now() - interval '2 minutes') then return; end if;
  perform net.http_post(url := url || '/tickets/settle', body := '{}'::jsonb, headers := '{"Content-Type": "application/json"}'::jsonb);
exception when others then raise warning 'tickets kick failed: %', sqlerrm;
end $$;
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('settle-tickets', '*/5 * * * *', 'select app.kick_tickets()');
  end if;
exception when others then raise notice 'pg_cron not available: %', sqlerrm; end $$;

revoke all on function app.ticket_order_holds(public.ticket_orders), app.lock_ticket_types(uuid), app.kick_tickets() from public, anon, authenticated;
revoke all on function public.ticket_order_checkout(uuid, text, timestamptz), public.ticket_orders_unsettled(uuid) from public, anon, authenticated;
grant execute on function public.ticket_order_checkout(uuid, text, timestamptz), public.ticket_orders_unsettled(uuid) to service_role;
revoke all on function public.ticket_orders_let_go(uuid) from public, anon;
grant execute on function public.ticket_orders_let_go(uuid) to authenticated, service_role;
