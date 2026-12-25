-- Tickets: refunds from the app. An activity's leaders refund tickets from Sell tickets, or everyone at once when the event
-- was cancelled; the tickets function sends the money back through Stripe.
--
-- Asking (ticket_refund_start, ticket_refund_event) writes the refund down first and stops the tickets working at the door,
-- with their seats still held. Then the function sends it: 'sent' gives the seats back and tells the buyer; 'refused' (Stripe
-- said no) makes the tickets good again. With no answer it stays 'asked', and the function tries again every few minutes
-- (app.kick_tickets) under the same id, after looking whether Stripe has it, so nobody is paid back twice. 'failed': the bank
-- sent it back days later, and the leaders are told. A payment refunded whole in Stripe itself voids its tickets too.

create table app.ticket_refunds (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.ticket_orders(id) on delete cascade,
  amount_cents int not null check (amount_cents >= 0),
  status text not null default 'asked' check (status in ('asked', 'sent', 'refused', 'failed')),
  stripe_refund text,
  why text,
  asked_by uuid references public.profiles(id) on delete set null,
  asked_at timestamptz not null default clock_timestamp(),
  tried_at timestamptz,
  tries int not null default 0,
  done_at timestamptz
);
create index on app.ticket_refunds (order_id);
create index on app.ticket_refunds (asked_by);
create index on app.ticket_refunds (asked_at) where status = 'asked';
alter table app.ticket_refunds enable row level security;
revoke all on app.ticket_refunds from public, anon, authenticated;
grant all on app.ticket_refunds to service_role;

-- A ticket with one doesn't work any more.
alter table public.tickets add column refund_id uuid references app.ticket_refunds(id);
create index on public.tickets (refund_id) where refund_id is not null;
alter table public.ticket_orders drop constraint ticket_orders_status_check;
alter table public.ticket_orders add constraint ticket_orders_status_check check (status in ('pending', 'paid', 'cancelled', 'refund', 'refunded'));

/** What of an order's payment has gone back, or is on its way. */
create function app.ticket_refunded_cents(o uuid) returns int
language sql stable security definer set search_path = public as $$
  select coalesce(sum(amount_cents), 0)::int from app.ticket_refunds where order_id = o and status <> 'refused'
$$;

-- A refunded ticket's seat is free once the money is on its way (before that it may still turn out to be theirs).
create or replace function app.tickets_taken(t uuid) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from tickets k join ticket_orders o on o.id = k.order_id left join app.ticket_refunds r on r.id = k.refund_id
   where k.type_id = t and app.ticket_order_holds(o) and (k.refund_id is null or r.status = 'asked')
$$;

/** The refund went out (or there was nothing to pay back): the buyer is told, once. */
create function app.ticket_refund_finish(p_refund uuid, p_stripe text) returns void
language plpgsql security definer set search_path = public as $$
declare r app.ticket_refunds; o ticket_orders; n int; what text; due boolean;
begin
  update app.ticket_refunds set status = 'sent', stripe_refund = p_stripe, why = null, done_at = now()
   where id = p_refund and status = 'asked' returning * into r;
  if not found then return; end if;
  select * into o from ticket_orders where id = r.order_id for update;
  due := o.status = 'refund';
  -- Closed once every ticket is refunded and nothing is still being decided (a refusal would make those good again).
  if not exists (select 1 from tickets where order_id = o.id and refund_id is null)
     and not exists (select 1 from app.ticket_refunds where order_id = o.id and status = 'asked') then
    update ticket_orders set status = 'refunded' where id = o.id;
  end if;
  select count(*) into n from tickets where refund_id = r.id;
  what := n || case when n = 1 then ' ticket' else ' tickets' end;
  if o.buyer_id is not null then
    insert into notifications (audience, user_id, title, body, data, urgent, created_by)
    values ('user', o.buyer_id, case when r.amount_cents = 0 then '🎟️ Tickets cancelled: ' else '💳 Refund: ' end || o.event_title,
      case when r.amount_cents = 0 then 'Your ' || what || case when n = 1 then ' no longer works.' else ' no longer work.' end
           else '$' || to_char(r.amount_cents / 100.0, 'FM999990.00') || ' for ' || what || ' is on its way back to the card you paid with. It can take 5 to 10 business days.'
             || case when due then '' when n = 1 then ' The ticket no longer works.' else ' The tickets no longer work.' end end,
      jsonb_build_object('ticketOrderId', o.id), false, null);
  end if;
  perform app.audit(null, 'tickets.refunded', o.id::text, jsonb_build_object('event', o.event_id, 'tickets', n, 'amount', r.amount_cents, 'by', r.asked_by));
end $$;

/** Write down a refund of these tickets of an order (null: all it has left): the refund to send, null when they were free.
    Whoever calls this has checked who's asking. */
create function app.ticket_refund_make(p_order uuid, p_tickets uuid[]) returns uuid
language plpgsql security definer set search_path = public as $$
declare o ticket_orders; ids uuid[]; amount int; rid uuid;
begin
  select * into o from ticket_orders where id = p_order for update;
  if not found or o.status not in ('paid', 'refund') then raise exception 'There''s nothing to refund on that order any more.'; end if;
  select array_agg(id), coalesce(sum(price_cents), 0) into ids, amount from tickets
   where order_id = o.id and refund_id is null and (p_tickets is null or o.status = 'refund' or id = any (p_tickets));
  if ids is null or (p_tickets is not null and o.status = 'paid'
                     and cardinality(ids) <> (select count(distinct x) from unnest(p_tickets) x)) then
    raise exception 'Some of those tickets are refunded already. Look at the list again.';
  end if;
  if amount > 0 and o.stripe_payment is null then
    raise exception 'This order has no card payment to send back. Look for it in Stripe.';
  end if;
  insert into app.ticket_refunds (order_id, amount_cents, asked_by) values (o.id, amount, auth.uid()) returning id into rid;
  update tickets set refund_id = rid where id = any (ids);
  if amount = 0 then perform app.ticket_refund_finish(rid, null); return null; end if;   -- nothing to send
  return rid;
end $$;

/** The event's leaders: refund some of an order's tickets, or all of them (p_tickets null). The tickets function sends it. */
create function public.ticket_refund_start(p_order uuid, p_tickets uuid[] default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare e uuid;
begin
  select event_id into e from ticket_orders where id = p_order;
  if e is null or not app.runs_tickets(e) then
    raise exception 'Only the activity''s coaches and directors can refund its tickets.' using errcode = '42501';
  end if;
  return app.ticket_refund_make(p_order, p_tickets);
end $$;

/** The event was cancelled: its leaders refund every ticket sold. The refunds to send. */
create function public.ticket_refund_event(p_event uuid) returns uuid[]
language plpgsql security definer set search_path = public as $$
declare o uuid; r uuid; ids uuid[] := '{}';
begin
  if not app.runs_tickets(p_event) then
    raise exception 'Only the activity''s coaches and directors can refund its tickets.' using errcode = '42501';
  end if;
  if not coalesce((select cancelled from sport_events where id = p_event), false) then
    raise exception 'Cancel the event first. To refund only some people, refund their orders.';
  end if;
  for o in select x.id from ticket_orders x where x.event_id = p_event and x.status in ('paid', 'refund')
             and exists (select 1 from tickets k where k.order_id = x.id and k.refund_id is null)
             and (x.stripe_payment is not null or not exists (select 1 from tickets k where k.order_id = x.id and k.refund_id is null and k.price_cents > 0))
           order by x.paid_at, x.id loop
    r := app.ticket_refund_make(o, null);
    if r is not null then ids := ids || r; end if;
  end loop;
  return ids;
end $$;

/** Refunds to send: these, or the ones a try didn't settle, the longest untried first. `again`: look in Stripe before sending. */
create function public.ticket_refunds_due(p_refunds uuid[] default null) returns table (refund_id uuid, payment text, amount_cents int, again boolean)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
begin
  return query update app.ticket_refunds r set tried_at = now(), tries = r.tries + 1 from ticket_orders o
   where o.id = r.order_id and r.status = 'asked' and case when p_refunds is not null then r.id = any (p_refunds)
     else r.id in (select x.id from app.ticket_refunds x where x.status = 'asked' and coalesce(x.tried_at, x.asked_at) < now() - interval '2 minutes'
                    order by x.tried_at nulls first, x.asked_at limit 40) end
  returning r.id, o.stripe_payment, r.amount_cents, r.tries > 1;
end $$;

create function public.ticket_refund_sent(p_refund uuid, p_stripe text) returns void
language sql security definer set search_path = public as $$ select app.ticket_refund_finish(p_refund, p_stripe) $$;

/** Stripe said no: nothing was paid back, so the tickets work again (their seats were held). Sell tickets shows why. */
create function public.ticket_refund_refused(p_refund uuid, p_why text) returns void
language plpgsql security definer set search_path = public as $$
declare r app.ticket_refunds;
begin
  update app.ticket_refunds set status = 'refused', why = left(p_why, 300), done_at = now() where id = p_refund and status = 'asked' returning * into r;
  if not found then return; end if;
  update tickets set refund_id = null where refund_id = r.id;
  perform app.audit(null, 'tickets.refund_refused', r.order_id::text, jsonb_build_object('amount', r.amount_cents, 'why', r.why));
end $$;

/** Days later the bank sent it back (a closed card): the tickets stay cancelled, and the leaders find another way. */
create function public.ticket_refund_failed(p_refund uuid, p_why text) returns void
language plpgsql security definer set search_path = public as $$
declare r app.ticket_refunds; o ticket_orders;
begin
  update app.ticket_refunds set status = 'failed', why = left(p_why, 300) where id = p_refund and status in ('asked', 'sent') returning * into r;
  if not found then return; end if;
  select * into o from ticket_orders where id = r.order_id;
  insert into notifications (audience, user_id, title, body, data, urgent, created_by)
  select 'user', u, '💳 Refund came back: ' || o.event_title, 'The bank couldn''t pay $' || to_char(r.amount_cents / 100.0, 'FM999990.00') || ' back to '
      || app.checkin_name(o.buyer_id) || '. The school has the money again; find another way to return it.',
    jsonb_build_object('ticketSalesEvent', o.event_id), true, null
  from (select user_id as u from sport_coaches where sport_id = app.event_sport(o.event_id)
        union select * from app.permission_holders('sports.manage')) who where o.event_id is not null and u is distinct from o.buyer_id;
  perform app.audit(null, 'tickets.refund_failed', o.id::text, jsonb_build_object('amount', r.amount_cents, 'why', r.why));
end $$;

/** A payment refunded whole in Stripe's own dashboard: its tickets stop working as if refunded here. */
create function public.ticket_refunded_outside(p_payment text) returns void
language plpgsql security definer set search_path = public as $$
declare o ticket_orders; rid uuid;
begin
  select * into o from ticket_orders where stripe_payment = p_payment and status in ('paid', 'refund') for update;
  -- Refunds made here cover the paid tickets; free ones left in the same order stay good.
  if not found or not exists (select 1 from tickets where order_id = o.id and refund_id is null and price_cents > 0) then return; end if;
  insert into app.ticket_refunds (order_id, amount_cents) values (o.id, greatest(o.total_cents - app.ticket_refunded_cents(o.id), 0)) returning id into rid;
  update tickets set refund_id = rid where order_id = o.id and refund_id is null;
  perform app.ticket_refund_finish(rid, null);
end $$;

-- As in …_ticket_settling.sql; an order refunded since is never paid again by an old webhook.
create or replace function app.ticket_order_complete(o uuid, p_session text, p_payment text) returns void
language plpgsql security definer set search_path = public as $$
declare r ticket_orders; n int; gone boolean := false; what text;
begin
  perform app.lock_ticket_types(event_id) from ticket_orders where id = o;
  select * into r from ticket_orders where id = o for update;
  if not found or r.status in ('paid', 'refund', 'refunded') then return; end if;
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
        || ' came through after they sold out. No tickets were given; refund it in Sell tickets.',
      jsonb_build_object('ticketSalesEvent', r.event_id), true, null
    from (select user_id as u from sport_coaches where sport_id = app.event_sport(r.event_id)
          union select * from app.permission_holders('sports.manage')) who where u is distinct from r.buyer_id;
  end if;
  perform app.audit(null, case when gone then 'tickets.refund_due' else 'tickets.paid' end, o::text,
    jsonb_build_object('event', r.event_id, 'tickets', n, 'total', r.total_cents));
end $$;

/** How the order stands, for its buyer. */
create or replace function public.ticket_order_status(p_order uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('status', case when o.status = 'pending' and not app.ticket_order_holds(o) then 'cancelled' else o.status end,
    'tickets', (select count(*) from tickets where order_id = o.id and refund_id is null), 'title', o.event_title)
  from ticket_orders o where o.id = p_order and o.buyer_id = auth.uid()
$$;

-- As in …_event_tickets.sql, without the refunded tickets.
create or replace function public.ticket_event(p_event uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare e sport_events; te ticketed_events; leader boolean := app.runs_tickets(p_event);
begin
  select * into e from sport_events where id = p_event;
  if not found then raise exception 'That event is gone.'; end if;
  if not (leader or app.can_buy_tickets()) then raise exception 'Tickets are for parents, staff and family.' using errcode = '42501'; end if;
  select * into te from ticketed_events where event_id = p_event;
  return jsonb_build_object(
    'eventId', e.id, 'title', app.ticket_event_title(e.id), 'startsAt', e.starts_at, 'endsAt', e.ends_at,
    'location', e.location, 'address', e.address, 'cancelled', e.cancelled,
    'onSale', coalesce(te.on_sale, false), 'closesAt', te.closes_at, 'maxPerOrder', coalesce(te.max_per_order, 10),
    'open', app.ticket_sales_open(e.id), 'canBuy', app.can_buy_tickets(), 'leader', leader,
    'types', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'priceCents', t.price_cents, 'capacity', t.capacity,
        'left', case when t.capacity is null then null else greatest(t.capacity - app.tickets_taken(t.id), 0) end,
        'sold', case when leader then (select count(*) from tickets k join ticket_orders o on o.id = k.order_id where k.type_id = t.id and o.status = 'paid' and k.refund_id is null) end,
        'admitted', case when leader then (select count(*) from tickets k where k.type_id = t.id and k.admitted_at is not null and k.refund_id is null) end)
        order by t.position) from ticket_types t where t.event_id = e.id), '[]'::jsonb),
    'mine', (select count(*) from tickets k join ticket_orders o on o.id = k.order_id
             where o.event_id = e.id and o.buyer_id = auth.uid() and o.status = 'paid' and k.refund_id is null),
    'takingsCents', case when leader then (select coalesce(sum(o.total_cents - app.ticket_refunded_cents(o.id)), 0) from ticket_orders o where o.event_id = e.id and o.status = 'paid') end);
end $$;

create or replace function public.my_tickets() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'code', k.code, 'type', k.type_name, 'priceCents', k.price_cents,
      'admittedAt', k.admitted_at, 'orderId', o.id, 'eventId', o.event_id, 'title', o.event_title, 'startsAt', o.event_starts_at,
      'location', ev.location, 'address', ev.address, 'cancelled', coalesce(ev.cancelled, false), 'holder', app.checkin_name(o.buyer_id))
      order by o.event_starts_at, o.id, k.type_name, k.id), '[]'::jsonb)
  from tickets k join ticket_orders o on o.id = k.order_id left join sport_events ev on ev.id = o.event_id
  where o.buyer_id = auth.uid() and o.status = 'paid' and k.refund_id is null and o.event_starts_at > now() - interval '1 day'
$$;

create or replace function app.ticket_pass_data(p_ticket uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', k.id, 'code', k.code, 'type', k.type_name, 'priceCents', k.price_cents, 'eventId', o.event_id,
      'title', o.event_title, 'startsAt', o.event_starts_at, 'endsAt', ev.ends_at, 'location', ev.location, 'address', ev.address,
      'holder', app.checkin_name(o.buyer_id))
  from tickets k join ticket_orders o on o.id = k.order_id left join sport_events ev on ev.id = o.event_id
  where k.id = p_ticket and o.status = 'paid' and k.refund_id is null
$$;

create or replace function public.ticket_for_wallet(p_ticket uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from tickets k join ticket_orders o on o.id = k.order_id where k.id = p_ticket and o.buyer_id = auth.uid() and o.status = 'paid' and k.refund_id is null) then
    raise exception 'That ticket isn''t yours.' using errcode = '42501';
  end if;
  return app.ticket_pass_data(p_ticket);
end $$;

/**
 * The event's leaders: who bought tickets, newest first, with each ticket (`refund`: 'asked' while it's on its way, else how it
 * ended); `refundDue`: paid after they sold out, so no tickets; `refundTrouble`: why the last refund didn't go through.
 */
create or replace function public.ticket_sales(p_event uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not app.runs_tickets(p_event) then
    raise exception 'Only the activity''s coaches and directors can see its ticket sales.' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'buyer', app.checkin_name(o.buyer_id), 'totalCents', o.total_cents,
      'paidAt', o.paid_at, 'refundDue', o.status = 'refund', 'tickets', (select string_agg(x.n || ' ' || x.type_name, ', ' order by x.type_name)
        from (select type_name, count(*) as n from tickets where order_id = o.id group by type_name) x),
      'admitted', (select count(*) from tickets where order_id = o.id and admitted_at is not null and refund_id is null),
      'count', (select count(*) from tickets where order_id = o.id and refund_id is null),
      'refundedCents', app.ticket_refunded_cents(o.id),
      'refundTrouble', (select case when r.status in ('refused', 'failed') then coalesce(r.why, 'Stripe didn''t say why.') end
                          from app.ticket_refunds r where r.order_id = o.id order by r.asked_at desc limit 1),
      'items', (select jsonb_agg(jsonb_build_object('id', k.id, 'type', k.type_name, 'priceCents', k.price_cents, 'admitted', k.admitted_at is not null,
                  'refund', r.status) order by k.type_name, k.id) from tickets k left join app.ticket_refunds r on r.id = k.refund_id where k.order_id = o.id))
      order by o.paid_at desc)
    from ticket_orders o where o.event_id = p_event and o.status in ('paid', 'refund', 'refunded')), '[]'::jsonb);
end $$;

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
  if k.refund_id is not null then
    return jsonb_build_object('ok', false, 'message', 'This ticket was refunded.', 'holder', app.checkin_name(o.buyer_id), 'type', k.type_name);
  end if;
  if o.status <> 'paid' then return jsonb_build_object('ok', false, 'message', 'This ticket wasn''t paid for.'); end if;
  update tickets set admitted_at = now(), admitted_by = auth.uid() where id = k.id and admitted_at is null and refund_id is null;
  if not found then
    select * into k from tickets where id = k.id;
    if k.refund_id is not null then return jsonb_build_object('ok', false, 'message', 'This ticket was refunded.', 'type', k.type_name); end if;
    return jsonb_build_object('ok', false, 'message', 'Already used at ' || app.checkin_time(k.admitted_at) || '.',
      'holder', app.checkin_name(o.buyer_id), 'type', k.type_name);
  end if;
  select jsonb_build_object('admitted', count(*) filter (where t.admitted_at is not null), 'sold', count(*)) into counts
  from tickets t join ticket_orders x on x.id = t.order_id where x.event_id = p_event and x.status = 'paid' and t.refund_id is null;
  return jsonb_build_object('ok', true, 'holder', app.checkin_name(o.buyer_id), 'type', k.type_name) || counts;
end $$;

/** Every five minutes: wake the tickets function about payment pages past their time, and refunds no try has settled. */
create or replace function app.kick_tickets() returns void
language plpgsql security definer set search_path = public as $$
declare url text := app.setting('functions_url');
begin
  if url is null or not (exists (select 1 from ticket_orders
      where status = 'pending' and stripe_session is not null and expires_at < now() - interval '2 minutes')
    or exists (select 1 from app.ticket_refunds where status = 'asked' and coalesce(tried_at, asked_at) < now() - interval '2 minutes')) then return; end if;
  perform net.http_post(url := url || '/tickets/settle', body := '{}'::jsonb, headers := '{"Content-Type": "application/json"}'::jsonb);
exception when others then raise warning 'tickets kick failed: %', sqlerrm;
end $$;

/** As in …_sports.sql, but an event people have paid for is cancelled and refunded first: once it's gone, nobody could. */
create or replace function public.sport_event_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare row sport_events%rowtype;
begin
  select * into row from sport_events where id = p_id;
  if not found then return; end if;
  if not app.can_manage_sport(app.season_sport(row.season_id)) then perform app.require_permission('sports.manage'); end if;
  if coalesce(row.ends_at, row.starts_at) > now() and exists (select 1 from tickets k join ticket_orders o on o.id = k.order_id
       where o.event_id = p_id and o.status in ('paid', 'refund') and k.price_cents > 0 and k.refund_id is null) then
    raise exception 'People have paid for tickets to this. Cancel it instead, then refund them in Sell tickets.';
  end if;
  delete from sport_events where id = p_id;
  if not row.cancelled and row.starts_at > now() then perform app.sport_schedule_note(row, 'removed from the schedule'); end if;
end $$;

revoke all on function app.ticket_refunded_cents(uuid), app.ticket_refund_finish(uuid, text), app.ticket_refund_make(uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.ticket_refunds_due(uuid[]), public.ticket_refund_sent(uuid, text), public.ticket_refund_refused(uuid, text),
  public.ticket_refund_failed(uuid, text), public.ticket_refunded_outside(text) from public, anon, authenticated;
grant execute on function public.ticket_refunds_due(uuid[]), public.ticket_refund_sent(uuid, text), public.ticket_refund_refused(uuid, text),
  public.ticket_refund_failed(uuid, text), public.ticket_refunded_outside(text) to service_role;
revoke all on function public.ticket_refund_start(uuid, uuid[]), public.ticket_refund_event(uuid) from public, anon;
grant execute on function public.ticket_refund_start(uuid, uuid[]), public.ticket_refund_event(uuid) to authenticated, service_role;
