-- Who's taking this child? Checking at release.
--
-- Pickup code: an adult who may pick up today shows a QR code from their app (pickup_code; it changes every few minutes, so a
-- picture of one is no use), and staff releasing a child scan it: is this person on the child's list? Staff can also say they
-- checked a photo ID or know the person. Either way who checked, who came and when is kept with the release.
--
-- "Evaluate": the office marks a child whose pickup needs care, custody mostly, with a line on what to do. Nobody can release that
-- child, in the car line, at a check-out list or at the office, without signing off on who takes them; the triggers below refuse
-- it on every path, older apps' too. Only the office reads who is marked, and staff only while they're releasing the child:
-- never parents, students, the big screen or a TV.

create table app.pickup_codes (
  person_id  uuid primary key references public.profiles (id) on delete cascade,
  code       text not null unique,
  expires_at timestamptz not null
);
create table app.pickup_flags (
  student_id uuid primary key references public.profiles (id) on delete cascade,
  note       text not null check (char_length(note) between 1 and 300),
  set_by     uuid references public.profiles (id) on delete set null,
  set_at     timestamptz not null default now()
);
create table app.release_checks (
  id          uuid primary key default gen_random_uuid(),
  student_id  uuid not null references public.profiles (id) on delete cascade,
  person_id   uuid references public.profiles (id) on delete set null,
  how         text not null check (how in ('code', 'photo_id', 'know')),
  checked_by  uuid references public.profiles (id) on delete set null,
  checked_at  timestamptz not null default clock_timestamp(),
  place       text check (place in ('carline', 'event', 'office')),   -- set, with ref, once the child was released
  ref         uuid
);
create index on app.pickup_flags (set_by);
create index on app.release_checks (student_id, checked_at desc);
create index on app.release_checks (person_id);
create index on app.release_checks (checked_by);
create index on app.release_checks (ref) where ref is not null;
alter table app.pickup_codes enable row level security;
alter table app.pickup_flags enable row level security;
alter table app.release_checks enable row level security;
revoke all on app.pickup_codes, app.pickup_flags, app.release_checks from public, anon, authenticated;
grant all on app.pickup_codes, app.pickup_flags, app.release_checks to service_role;

/** As in …_checkin_checkout.sql, with whoever a parent handed today's pickup to (…_pickup_transfers.sql): they may take the child here too. */
create or replace function app.pickup_people(s uuid) returns table (person_id uuid, relation text)
language sql stable security definer set search_path = public as $$
  select g.guardian_id, coalesce(g.relation, 'parent') from guardians g where g.student_id = s and not app.is_family(g.guardian_id)
  union
  select f.family_id, 'family' from family_pickups f where f.student_id = s
  union
  select a.person_id, a.relationship from pickup_authorizations a
  where a.student_id = s and app.school_today() between a.starts_on and coalesce(a.ends_on, app.school_today())
    and coalesce(app.school_role(a.person_id), 'student') <> 'student'
  union
  select t.to_id, 'transfer' from pickup_transfers t
  where t.student_id = s and t.day = app.school_today() and t.status = 'accepted' and app.can_take_pickup(t.to_id)
$$;

/** Who releases this child now: the office, staff while the child waits in today's car line, and whoever runs a list the child is on. */
create function app.releases_child(s uuid, u uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public as $$
  select app.has_permission('checkin.manage', u)
    or (app.is_staff(u) and exists (select 1 from carline_pickups where student_id = s and day = app.school_today() and status = 'waiting'))
    or exists (select 1 from checkout_list_students x where x.student_id = s and app.manages_checkout(x.list_id, u))
$$;

create function app.keeps_pickup_flags() returns boolean
language sql stable security definer set search_path = public as $$
  select app.has_permission('checkin.manage') or app.has_permission('people.family')
$$;

/** The caller's pickup code, for anyone with a child to pick up today: ten minutes at most, a new one from five minutes on. */
create function public.pickup_code() returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare c app.pickup_codes;
begin
  if not exists (select 1 from app.pickup_children()) then
    raise exception 'You have no children to pick up today.' using errcode = '42501';
  end if;
  select * into c from app.pickup_codes where person_id = auth.uid() and expires_at > now() + interval '5 minutes';
  if not found then
    insert into app.pickup_codes (person_id, code, expires_at)
    values (auth.uid(), upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)), now() + interval '10 minutes')
    on conflict (person_id) do update set code = excluded.code, expires_at = excluded.expires_at returning * into c;
  end if;
  return jsonb_build_object('code', c.code, 'until', c.expires_at);
end $$;

/**
 * Staff releasing a child check who has come: by the code on that person's phone, or by choosing them and saying how they know
 * ('photo_id', 'know'). { ok, person: {id, name, relation} }, or { ok: false, message }. It's good for ten minutes, for this
 * staff member and this child. Someone who isn't on the list goes in the activity log.
 */
create function public.release_check(p_student uuid, p_how text, p_code text default null, p_person uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare who uuid := p_person; rel text; kid text := app.checkin_name(p_student); c text := upper(regexp_replace(coalesce(p_code, ''), '^PICKUP-|[^0-9A-Za-z]', '', 'gi'));
begin
  if not app.releases_child(p_student) then
    raise exception 'Only staff releasing this child can check who takes them.' using errcode = '42501';
  end if;
  if p_how is null or p_how not in ('code', 'photo_id', 'know') then raise exception 'Say how you checked.'; end if;
  if p_how = 'code' then
    select person_id into who from app.pickup_codes where code = c and expires_at > now();
    if not found then return jsonb_build_object('ok', false, 'message', 'That code isn''t a pickup code, or it ran out. Ask them to open it again in their app.'); end if;
  elsif who is null then raise exception 'Choose who is taking %.', kid;
  end if;
  select x.relation into rel from app.pickup_people(p_student) x where x.person_id = who
   order by x.relation in ('mother', 'father', 'parent') desc, x.relation limit 1;
  if not found then
    perform app.audit(null, 'release.not_on_list', p_student::text, jsonb_build_object('person', who));
    return jsonb_build_object('ok', false, 'message', app.checkin_name(who) || ' isn''t on ' || kid || '''s pickup list. Keep ' || kid || ' with you and call the office.');
  end if;
  insert into app.release_checks (student_id, person_id, how, checked_by) values (p_student, who, p_how, auth.uid());
  return jsonb_build_object('ok', true, 'person', jsonb_build_object('id', who, 'name', app.checkin_name(who), 'relation', rel));
end $$;

/** Every release: the check just made goes with it, and a child the office marked isn't released without one. */
create function app.release_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare kid uuid := new.student_id; who uuid; at_place text; at_ref uuid; found_id uuid;
begin
  if tg_table_name = 'carline_pickups' then at_place := 'carline'; at_ref := new.id;
  elsif tg_table_name = 'checkout_releases' then at_place := 'event'; at_ref := new.list_id; who := new.released_to;
  else at_place := 'office'; at_ref := new.id; who := new.person_id;
  end if;
  update app.release_checks c set place = at_place, ref = at_ref
   where c.id = (select x.id from app.release_checks x where x.student_id = kid and x.checked_by = auth.uid() and x.ref is null
                   and x.checked_at > now() - interval '10 minutes' and (who is null or x.person_id = who) order by x.checked_at desc limit 1)
  returning c.id into found_id;
  if found_id is null and exists (select 1 from app.pickup_flags where student_id = kid) then
    raise exception 'The office asks you to check who is taking % first. If your app doesn''t show how, send them to the office.', app.checkin_name(kid)
      using errcode = '42501';
  end if;
  return new;
end $$;
create trigger release_guard before update of status on public.carline_pickups
  for each row when (new.status = 'picked_up' and old.status <> 'picked_up') execute function app.release_guard();
create trigger release_guard before insert on public.checkout_releases for each row execute function app.release_guard();
create trigger release_guard before insert on public.school_checks
  for each row when (new.kind = 'out') execute function app.release_guard();

/** Children the office marked whom the caller is releasing now, and what to do. */
create function public.pickup_flags() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('studentId', f.student_id, 'note', f.note)), '[]'::jsonb)
  from app.pickup_flags f where app.releases_child(f.student_id)
$$;

/** The office: mark a child, with what staff should do (an empty note takes the mark off). */
create function public.pickup_flag_set(p_student uuid, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare n text := trim(coalesce(p_note, ''));
begin
  if not app.keeps_pickup_flags() then raise exception 'Only the office can change this.' using errcode = '42501'; end if;
  if not exists (select 1 from profiles where id = p_student and school_role = 'student') then raise exception 'Choose a student.'; end if;
  if char_length(n) > 300 then raise exception 'Keep the note under 300 characters.'; end if;
  if n = '' then
    delete from app.pickup_flags where student_id = p_student;
    if found then perform app.audit(null, 'pickup.unmarked', p_student::text, '{}'::jsonb); end if;
  else
    insert into app.pickup_flags (student_id, note, set_by) values (p_student, n, auth.uid())
    on conflict (student_id) do update set note = excluded.note, set_by = excluded.set_by, set_at = now();
    perform app.audit(null, 'pickup.marked', p_student::text, '{}'::jsonb);   -- never the note: more people read the log
  end if;
end $$;

/** The office: a child's mark, and their last releases: when, where, who took them, how it was checked and by whom. */
create function public.pickup_record(p_student uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not app.keeps_pickup_flags() then raise exception 'Only the office can see this.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'flag', (select jsonb_build_object('note', f.note, 'by', app.checkin_name(f.set_by), 'at', f.set_at) from app.pickup_flags f where f.student_id = p_student),
    'releases', coalesce((select jsonb_agg(jsonb_build_object('at', r.at, 'place', r.place, 'title', r.title, 'how', c.how,
          'person', case when coalesce(c.person_id, r.person) is not null then app.checkin_name(coalesce(c.person_id, r.person)) end,
          'by', case when r.by_id is not null then app.checkin_name(r.by_id) end) order by r.at desc)
      from (select * from (
          select id as ref, picked_up_at as at, 'carline' as place, null::text as title, guardian_id as person, picked_up_by as by_id
            from carline_pickups where student_id = p_student and status = 'picked_up'
          union all
          select x.list_id, x.at, 'event', l.title, x.released_to, x.released_by
            from checkout_releases x join checkout_lists l on l.id = x.list_id where x.student_id = p_student
          union all
          select id, at, 'office', app.checkin_reason(reason), person_id, recorded_by
            from school_checks where student_id = p_student and kind = 'out') every order by at desc limit 40) r
      left join lateral (select k.how, k.person_id from app.release_checks k
                          where k.ref = r.ref and k.place = r.place and k.student_id = p_student order by k.checked_at desc limit 1) c on true), '[]'::jsonb));
end $$;

/** As in …_checkin_checkout.sql, for anyone releasing the child now (the car line too). */
create or replace function public.checkout_people(p_student uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not app.releases_child(p_student) then
    raise exception 'Only the office, or someone checking this student out, can see who may take them.' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.person_id, 'name', app.checkin_name(x.person_id), 'relation', x.relation)
      order by x.rank, app.checkin_name(x.person_id))
    from (select distinct on (person_id) person_id, relation,
            case when relation in ('mother', 'father', 'parent') then 0 when relation = 'family' then 1 else 2 end as rank
          from app.pickup_people(p_student) order by person_id, case when relation in ('mother', 'father', 'parent') then 0 else 1 end) x), '[]'::jsonb);
end $$;

revoke all on function app.releases_child(uuid, uuid), app.keeps_pickup_flags(), app.release_guard() from public, anon, authenticated;
revoke all on function public.pickup_code(), public.release_check(uuid, text, text, uuid), public.pickup_flags(), public.pickup_flag_set(uuid, text),
  public.pickup_record(uuid) from public, anon;
grant execute on function public.pickup_code(), public.release_check(uuid, text, text, uuid), public.pickup_flags(), public.pickup_flag_set(uuid, text),
  public.pickup_record(uuid) to authenticated, service_role;
