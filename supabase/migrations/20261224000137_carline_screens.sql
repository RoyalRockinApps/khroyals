-- The car line board on a TV, without anyone signing in on it.
--
-- The TV's page (app/tv.tsx, src/carline/tv.ts) asks for a code (carline_screen_start) and shows it. A car line lead or
-- the office types it in Car line settings (carline_screen_pair), and from then on the TV may read the board
-- (carline_screen_view) with the key it was given, which only it has. That key opens nothing else, ever: the same rows
-- as carline_board() and carline_coming() without ids or distances, the hours, the festive touches and the No School
-- days. It ends with that day's line, or when staff end it; the next day the TV shows a new code.

create table app.carline_screens (
  id uuid primary key default gen_random_uuid(),
  key_hash text not null unique,
  code_hash text,
  code_expires timestamptz not null,
  name text,
  paired_by uuid references public.profiles(id) on delete set null,
  paired_at timestamptz,
  day date,
  ended_at timestamptz
);
create index on app.carline_screens (paired_by);
alter table app.carline_screens enable row level security;
revoke all on app.carline_screens from public, anon, authenticated;
grant all on app.carline_screens to service_role;

/** Today's line, for the board (staff's and a paired TV's): who may read it is checked by the functions that call this. */
create function app.carline_board_rows() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'studentId', c.student_id, 'status', c.status, 'via', c.via,
      'arrivedAt', c.arrived_at, 'pickedUpAt', c.picked_up_at, 'distanceM', c.distance_m,
      'number', n.number, 'name', trim(s.first_name || ' ' || s.last_name), 'grade', s.grade,
      'parent', trim(g.first_name || ' ' || g.last_name),
      'vehicle', c.vehicle->>'label', 'vehicleColor', c.vehicle->>'color', 'vehicleKind', c.vehicle->>'kind',
      'birthday', app.is_birthday(d.birthday),
      'pickedUpBy', trim(coalesce(b.first_name, '') || ' ' || coalesce(b.last_name, '')))
      order by c.arrived_at), '[]'::jsonb)
    from carline_pickups c
    join profiles s on s.id = c.student_id
    left join student_details d on d.student_id = c.student_id
    left join pickup_numbers n on n.student_id = c.student_id
    left join profiles g on g.id = c.guardian_id
    left join profiles b on b.id = c.picked_up_by
    where c.day = app.school_today() and c.status in ('waiting', 'picked_up')
$$;

/** Who's on the way today, the same way. */
create function app.carline_coming_rows() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', w.id, 'studentId', w.student_id, 'number', n.number, 'name', trim(s.first_name || ' ' || s.last_name),
      'grade', s.grade, 'driver', trim(g.first_name || ' ' || g.last_name),
      'vehicle', w.vehicle->>'label', 'vehicleColor', w.vehicle->>'color', 'vehicleKind', w.vehicle->>'kind',
      'eta', w.eta, 'source', w.source, 'updatedAt', w.updated_at)
      order by w.eta, s.last_name, s.first_name), '[]'::jsonb)
    from carline_on_way w
    join profiles s on s.id = w.student_id
    join profiles g on g.id = w.driver_id
    left join pickup_numbers n on n.student_id = w.student_id
    where w.day = app.school_today() and w.eta > now() - interval '30 minutes'
$$;

create or replace function public.carline_board() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (app.is_staff() or app.on_duty()) then raise exception 'The car line board is for school staff.' using errcode = '42501'; end if;
  return app.carline_board_rows();
end $$;

create or replace function public.carline_coming() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (app.is_staff() or app.on_duty()) then raise exception 'The car line board is for school staff.' using errcode = '42501'; end if;
  return app.carline_coming_rows();
end $$;

/**
 * The latest a screen paired at this time may show the line: an hour after it closes (while cars still wait), midnight
 * when it was opened for the day, and always ten minutes, so a TV can be tried on a day without a car line.
 */
create function app.carline_screen_until(p_paired timestamptz, p_now timestamptz default now()) returns timestamptz
language plpgsql stable security definer set search_path = public as $$
declare
  w jsonb := app.carline_window(p_now);
  d date := (p_now at time zone 'America/Chicago')::date;
  closes timestamptz := (d + coalesce(app.setting('carline_end'), '15:30')::time) at time zone 'America/Chicago';
  waiting boolean := exists (select 1 from carline_pickups c where c.day = d and c.status = 'waiting');
  least_time timestamptz := p_paired + interval '10 minutes';
begin
  if coalesce((w ->> 'openedNow')::boolean, false) then
    return greatest(least_time, (d + 1)::timestamp at time zone 'America/Chicago');
  end if;
  if w ->> 'state' <> 'closed' or (waiting and p_now > closes and p_now <= closes + interval '1 hour') then
    return greatest(least_time, closes + interval '1 hour');
  end if;
  return least_time;
end $$;

create function app.carline_screen_on(s app.carline_screens) returns boolean
language sql stable security definer set search_path = public as $$
  select s.paired_at is not null and s.ended_at is null and s.day = app.school_today()
     and now() < app.carline_screen_until(s.paired_at)
$$;

/** A TV asks to show the board: its key (it alone gets it, once) and the 6-digit code to show, good for ten minutes. */
create function public.carline_screen_start() returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  k text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  code text; h text;
begin
  delete from app.carline_screens where (paired_at is null and code_expires < now()) or paired_at < now() - interval '2 days';
  if (select count(*) from app.carline_screens where paired_at is null) >= 50 then
    raise exception 'Too many screens are asking for a code. Try again in a few minutes.';
  end if;
  loop
    code := lpad(((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))::bit(48)::bigint) % 1000000)::text, 6, '0');
    h := encode(sha256(convert_to(code, 'UTF8')), 'hex');
    exit when not exists (select 1 from app.carline_screens where paired_at is null and code_hash = h);
  end loop;
  insert into app.carline_screens (key_hash, code_hash, code_expires)
  values (encode(sha256(convert_to(k, 'UTF8')), 'hex'), h, now() + interval '10 minutes');
  return jsonb_build_object('key', k, 'code', code);
end $$;

/**
 * What the TV with this key shows: { state: 'waiting' } until its code is typed, the board while it's on ('left': the
 * seconds it may stay up if it loses the connection), else { state: 'ended' }.
 */
create function public.carline_screen_view(p_key text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s app.carline_screens; today date := app.school_today();
begin
  select * into s from app.carline_screens where key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex');
  if found and s.paired_at is null and s.ended_at is null and s.code_expires > now() then
    return jsonb_build_object('state', 'waiting');
  end if;
  if not found or not app.carline_screen_on(s) then return jsonb_build_object('state', 'ended'); end if;
  return jsonb_build_object('state', 'on', 'left', ceil(extract(epoch from app.carline_screen_until(s.paired_at) - now())),
    'board', (select coalesce(jsonb_agg(r - 'studentId' - 'distanceM' - 'pickedUpBy'), '[]'::jsonb) from jsonb_array_elements(app.carline_board_rows()) r),
    'coming', (select coalesce(jsonb_agg(r - 'studentId'), '[]'::jsonb) from jsonb_array_elements(app.carline_coming_rows()) r),
    'config', public.carline_config() - 'latitude' - 'longitude' - 'radius' - 'canEdit',
    'breaks', coalesce((select jsonb_agg(jsonb_build_object('title', e.title, 'date', e.starts_on, 'end', e.ends_on) order by e.starts_on)
                          from events e where e.group_id is null and e.category = 'No School'
                           and e.starts_on between today - 21 and today + 21), '[]'::jsonb));
end $$;

/** Car line leads and the office: the screens showing the line now. */
create function public.carline_screens() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not app.can_run_carline() then
    raise exception 'Only car line leads and the office can show the car line on a TV.' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'pairedAt', s.paired_at,
                     'pairedBy', trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, ''))) order by s.paired_at)
                   from app.carline_screens s left join profiles p on p.id = s.paired_by where app.carline_screen_on(s)), '[]'::jsonb);
end $$;

/** Car line leads and the office: let the screen showing this code show the line, today. The code works once. */
create function public.carline_screen_pair(p_code text, p_name text default null) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare s app.carline_screens;
begin
  if not app.can_run_carline() then
    raise exception 'Only car line leads and the office can show the car line on a TV.' using errcode = '42501';
  end if;
  update app.carline_screens set paired_at = now(), paired_by = auth.uid(), day = app.school_today(), code_hash = null,
         name = coalesce(nullif(left(trim(coalesce(p_name, '')), 40), ''), 'TV')
   where paired_at is null and ended_at is null and code_expires > now()
     and code_hash = encode(sha256(convert_to(regexp_replace(coalesce(p_code, ''), '\D', '', 'g'), 'UTF8')), 'hex')
  returning * into s;
  if not found then raise exception 'No screen is showing that code. It changes every 10 minutes: type the one on the TV now.'; end if;
  perform app.audit(null, 'carline.screen_paired', s.id::text, jsonb_build_object('name', s.name));
  return public.carline_screens();
end $$;

/** Car line leads and the office: stop a screen showing the line, at once. */
create function public.carline_screen_end(p_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare s app.carline_screens;
begin
  if not app.can_run_carline() then
    raise exception 'Only car line leads and the office can show the car line on a TV.' using errcode = '42501';
  end if;
  update app.carline_screens set ended_at = now() where id = p_id and paired_at is not null and ended_at is null returning * into s;
  if found then perform app.audit(null, 'carline.screen_ended', s.id::text, jsonb_build_object('name', s.name)); end if;
  return public.carline_screens();
end $$;

revoke all on function app.carline_board_rows(), app.carline_coming_rows(), app.carline_screen_until(timestamptz, timestamptz),
  app.carline_screen_on(app.carline_screens) from public, anon, authenticated;
revoke all on function public.carline_screen_start(), public.carline_screen_view(text), public.carline_screens(),
  public.carline_screen_pair(text, text), public.carline_screen_end(uuid) from public, anon;
grant execute on function public.carline_screen_start(), public.carline_screen_view(text) to anon, authenticated, service_role;
grant execute on function public.carline_screens(), public.carline_screen_pair(text, text), public.carline_screen_end(uuid)
  to authenticated, service_role;
