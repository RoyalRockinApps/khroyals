-- Car line: "I'm on my way". Anyone who may check a child in (app.pickup_children(): parents, the family the office
-- linked, today's approved pickup people, an accepted pickup transfer) tells the school they're coming, with when they'll
-- arrive. The phone works out the time (Apple Maps' driving time on an iPhone, else an estimate from the distance) and
-- sends only that time: never where the person is. It refreshes it while the Car Line screen is open.
--
-- It isn't a check-in: nobody is put in the line, and the radius check stays with carline_announce / carline_arrived.
-- Checking in (by hand or automatically) clears it, as does cancelling it; it drops off half an hour after its time and
-- is gone the next school day. Staff (and a sub on duty) see who's coming, soonest first (carline_coming), on the duty
-- board and the big screen; the person and the child's other pickup people see it in the parent view (carline_on_way_mine).
-- Nothing is sent.

create table public.carline_on_way (
  id         uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles (id) on delete cascade,
  driver_id  uuid not null references public.profiles (id) on delete cascade,
  day        date not null default app.school_today(),
  eta        timestamptz not null,
  source     text not null check (source in ('maps', 'estimate')),   -- Apple Maps' driving time, or the app's estimate
  vehicle    jsonb,                                                   -- what staff look for, as app.vehicle_snapshot keeps it
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (student_id, day)
);

alter table public.carline_on_way enable row level security;
create policy "on the way: children you pick up, staff, or a sub on duty" on public.carline_on_way for select to authenticated
  using (app.can_pick_up(student_id) or app.is_staff() or app.on_duty());
revoke all on public.carline_on_way from anon;
revoke insert, update, delete on public.carline_on_way from authenticated;
grant select on public.carline_on_way to authenticated;
grant all on public.carline_on_way to service_role;
alter publication supabase_realtime add table public.carline_on_way;

/** Today's "on the way" for the children this person picks up: theirs (`mine`) and anyone else's coming for them. */
create function public.carline_on_way_mine() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'studentId', w.student_id, 'driverId', w.driver_id, 'driver', trim(p.first_name || ' ' || p.last_name),
      'mine', w.driver_id = auth.uid(), 'eta', w.eta, 'source', w.source, 'updatedAt', w.updated_at)
      order by w.eta), '[]'::jsonb)
  from carline_on_way w join profiles p on p.id = w.driver_id
  where w.day = app.school_today() and w.eta > now() - interval '30 minutes' and app.can_pick_up(w.student_id)
$$;

/**
 * "I'm on my way" (and each refresh of the time): these children (all the ones you pick up when null), arriving at
 * `p_eta`, in `p_vehicle` (else your default). From an hour before the car line opens until it closes. Children already
 * in line or picked up today, or handed to someone else today, are left out. Saying it again updates the time.
 */
create function public.carline_on_my_way(p_students uuid[], p_eta timestamptz, p_source text, p_vehicle uuid default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare w jsonb := app.carline_window(); kids uuid[]; e timestamptz; snap jsonb;
begin
  if coalesce(app.school_role(), 'student') = 'student' then
    raise exception 'Only parents and pickup people can say they''re on the way.' using errcode = '42501';
  end if;
  if p_students is not null and exists (select 1 from unnest(p_students) s where not app.can_pick_up(s)) then
    raise exception 'You can only say you''re coming for children you pick up.' using errcode = '42501';
  end if;
  kids := coalesce(p_students, array(select * from app.pickup_children()));
  if cardinality(kids) = 0 then raise exception 'No children are linked to your account yet.'; end if;
  if w->>'state' = 'closed' then raise exception 'The car line is closed right now.'; end if;
  if w->>'state' = 'early' and (w->>'opensAt')::timestamptz > now() + interval '1 hour' then
    raise exception 'You can say you''re on the way from %, an hour before the car line opens.',
      trim(to_char(((w->>'opensAt')::timestamptz - interval '1 hour') at time zone 'America/Chicago', 'FMHH12:MI AM'));
  end if;
  if p_source is null or p_source not in ('maps', 'estimate') then raise exception 'Unknown arrival time.'; end if;
  if p_eta is null then raise exception 'When will you get there?'; end if;
  e := greatest(p_eta, now());
  if e > now() + interval '3 hours' then
    raise exception 'That''s more than 3 hours away. Say you''re on the way once you''re closer.';
  end if;
  snap := app.vehicle_snapshot(app.pickup_vehicle(p_vehicle));

  delete from carline_on_way where day < app.school_today();
  insert into carline_on_way as o (student_id, driver_id, eta, source, vehicle)
    select distinct k, auth.uid(), e, p_source, snap from unnest(kids) k
    where not exists (select 1 from carline_pickups c where c.student_id = k and c.day = app.school_today()
                        and c.status in ('waiting', 'picked_up'))
      and not exists (select 1 from pickup_transfers t where t.student_id = k and t.day = app.school_today()
                        and t.status = 'accepted' and t.to_id <> auth.uid())
  on conflict (student_id, day) do update
    set driver_id = excluded.driver_id, eta = excluded.eta, source = excluded.source, vehicle = excluded.vehicle,
        updated_at = now(), started_at = case when o.driver_id = excluded.driver_id then o.started_at else now() end;
  return public.carline_on_way_mine();
end $$;

/** Not coming after all: takes back your "on the way" for these children (all of yours when null). */
create function public.carline_on_my_way_cancel(p_students uuid[] default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if app.school_role() is null then raise exception 'Sign in to use the car line.' using errcode = '42501'; end if;
  delete from carline_on_way
   where driver_id = auth.uid() and day = app.school_today() and (p_students is null or student_id = any (p_students));
end $$;

/** Staff (and a sub on duty): who's on the way today, soonest first, with pickup numbers and what they're driving. */
create function public.carline_coming() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (app.is_staff() or app.on_duty()) then raise exception 'The car line board is for school staff.' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', w.id, 'studentId', w.student_id, 'number', n.number, 'name', trim(s.first_name || ' ' || s.last_name),
      'grade', s.grade, 'driver', trim(g.first_name || ' ' || g.last_name),
      'vehicle', w.vehicle->>'label', 'vehicleColor', w.vehicle->>'color', 'vehicleKind', w.vehicle->>'kind',
      'eta', w.eta, 'source', w.source, 'updatedAt', w.updated_at)
      order by w.eta, s.last_name, s.first_name)
    from carline_on_way w
    join profiles s on s.id = w.student_id
    join profiles g on g.id = w.driver_id
    left join pickup_numbers n on n.student_id = w.student_id
    where w.day = app.school_today() and w.eta > now() - interval '30 minutes'), '[]'::jsonb);
end $$;

/** Checking in (by hand, automatically or from the car) ends "on the way" for that child. */
create function app.carline_on_way_arrived() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from carline_on_way where student_id = new.student_id and day = new.day;
  return null;
end $$;
create trigger carline_on_way_arrived after insert on public.carline_pickups
  for each row execute function app.carline_on_way_arrived();

revoke all on function app.carline_on_way_arrived() from public, anon, authenticated;
revoke all on function public.carline_on_way_mine(), public.carline_on_my_way(uuid[], timestamptz, text, uuid),
  public.carline_on_my_way_cancel(uuid[]), public.carline_coming() from public, anon;
grant execute on function public.carline_on_way_mine(), public.carline_on_my_way(uuid[], timestamptz, text, uuid),
  public.carline_on_my_way_cancel(uuid[]), public.carline_coming() to authenticated, service_role;
