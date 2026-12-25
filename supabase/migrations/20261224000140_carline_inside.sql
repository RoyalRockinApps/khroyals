-- The car line for the children waiting inside, and "I'm on my way" from the car.
--
-- carline_inside: staff show a class or some grades on a screen where the children line up, each child in line (green), on the
-- way (yellow: "I'm on my way") or nobody yet (red). It leaves out children who have gone home, are absent, or are staying for an
-- activity or extended care, unless their car is here or coming. Names, grades and pickup numbers only: never who is coming, in
-- what, or anything the office keeps about a pickup.
--
-- car_carline_on_my_way / car_carline_not_coming: Android Auto's car pass says it too. The car works out the minutes and sends
-- only those, as the phone does; where the car is never leaves it.

create function public.carline_inside(p_section text default null, p_grades int[] default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d date := app.school_today();
begin
  if not app.is_staff() then raise exception 'The pickup display is for school staff.' using errcode = '42501'; end if;
  if (p_section is null) = (coalesce(cardinality(p_grades), 0) = 0) then raise exception 'Choose a class, or the grades to show.'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', y.id, 'name', y.name, 'grade', y.grade, 'number', y.number, 'since', y.since, 'eta', y.eta,
        'state', case when y.since is not null then 'line' when y.eta is not null then 'coming' else 'none' end) order by y.last, y.first)
    from (
      select s.id, trim(s.first_name || ' ' || s.last_name) as name, s.grade, n.number, s.first_name as first, s.last_name as last,
             c.arrived_at as since, w.eta
      from profiles s
      left join pickup_numbers n on n.student_id = s.id
      left join carline_pickups c on c.student_id = s.id and c.day = d and c.status = 'waiting'
      left join carline_on_way w on w.student_id = s.id and w.day = d and w.eta > now() - interval '30 minutes'
      where s.school_role = 'student'
        and (s.grade = any (p_grades) or s.id in (select m.profile_id from roster_members m join rosters r on r.id = m.roster_id
                                                  where r.id = p_section and r.kind = 'section'))) y
    cross join lateral (select app.student_state(y.id, d) as state) t
    where t.state <> 'home'
      and (y.since is not null or y.eta is not null or (t.state <> 'absent' and app.staying_for(y.id, d) is null))), '[]'::jsonb);
end $$;

/** As in …_family_role.sql, with when you said you'd get there, whether you can say it now, and the spot (to work out the minutes in the car). */
create or replace function public.car_carline_status(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := app.use_car_pass(p_token); win jsonb := app.carline_window();
begin
  return jsonb_build_object(
    'line', win,
    'canSay', win->>'state' = 'open' or (win->>'state' = 'early' and (win->>'opensAt')::timestamptz <= now() + interval '1 hour'),
    'spot', case when app.setting('carline_latitude') is not null and app.setting('carline_longitude') is not null then
              jsonb_build_object('lat', app.setting('carline_latitude')::float8, 'lng', app.setting('carline_longitude')::float8) end,
    'children', coalesce((
      select jsonb_agg(jsonb_build_object(
               'name', trim(p.first_name),
               'number', n.number,
               'status', coalesce(c.status, 'none'),
               'eta', trim(to_char(o.eta at time zone 'America/Chicago', 'FMHH12:MI AM')),
               'position', case when c.status = 'waiting' then (
                 select count(*) from carline_pickups w
                 where w.day = app.school_today() and w.status = 'waiting' and w.arrived_at <= c.arrived_at) end)
             order by p.first_name)
      from app.pickup_children(u) k(student_id) join profiles p on p.id = k.student_id
      left join pickup_numbers n on n.student_id = p.id
      left join carline_on_way o on o.student_id = p.id and o.driver_id = u and o.day = app.school_today() and o.eta > now() - interval '30 minutes'
      left join lateral (
        select * from carline_pickups x
        where x.student_id = k.student_id and x.day = app.school_today() and x.status in ('waiting', 'picked_up')
        order by (x.status = 'waiting') desc, x.arrived_at desc limit 1) c on true
      where p.school_role = 'student'), '[]'::jsonb));
end $$;

/** The car: "I'm on my way", there in this many minutes. Saying it again updates the time. */
create function public.car_carline_on_my_way(p_token text, p_minutes int) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform app.use_car_pass(p_token);
  perform public.carline_on_my_way(null, now() + make_interval(mins => greatest(p_minutes, 0)), 'estimate');
  return public.car_carline_status(p_token);
end $$;

/** The car: not coming after all. */
create function public.car_carline_not_coming(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform app.use_car_pass(p_token);
  perform public.carline_on_my_way_cancel(null);
  return public.car_carline_status(p_token);
end $$;

revoke all on function public.carline_inside(text, int[]) from public, anon;
grant execute on function public.carline_inside(text, int[]) to authenticated, service_role;
revoke all on function public.car_carline_on_my_way(text, int), public.car_carline_not_coming(text) from public;
grant execute on function public.car_carline_on_my_way(text, int), public.car_carline_not_coming(text) to anon, authenticated, service_role;
