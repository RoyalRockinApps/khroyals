-- Hall Pass to the school nurse (Classes → Hall Pass → New hall pass).
--
-- The office (people.family or checkin.manage) marks who the school nurse is (profiles.school_nurse; Hall Pass → the
-- header gear → School nurse). When a teacher sends a student to the nurse, the app asks why from a fixed list (sore
-- throat, headache, upset stomach, surface injury, head bump, vomiting, breathing issues, medication), so the nurse gets
-- a heads-up before the student walks in: the reasons lead the nurse's notification and show on the pass. At least one
-- reason or a note is needed. Reasons are only for passes to the nurse, and are read like the rest of the pass: its
-- sender, the nurse and the office (checkin.manage). They're health information: never students, parents or Family
-- accounts. The keys are in both src/hallPass/nurse.ts and the check below (tests/hall-pass.test.ts compares them).
--
-- hall_pass_send takes the reasons as a new last argument; the five-argument one older apps call still works and sends none.

alter table public.profiles add column school_nurse boolean not null default false;

alter table public.hall_passes add column reasons text[] not null default '{}'
  check (reasons <@ array['sore_throat', 'headache', 'upset_stomach', 'surface_injury', 'head_bump', 'vomit', 'breathing', 'medication']::text[]);

/** Whether a person is the school nurse (marked by the office, and still on the staff). */
create function app.is_nurse(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select school_nurse from profiles where id = u), false) and coalesce(app.is_staff(u), false)
$$;

/** Who marks the school nurse: the office. */
create function app.manages_nurses(u uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(app.has_permission('people.family', u) or app.has_permission('checkin.manage', u), false)
$$;

/** A reason in words (the app's NURSE_REASONS labels). */
create function app.nurse_reason_label(k text) returns text
language sql immutable as $$
  select case k
    when 'sore_throat' then 'Sore throat'
    when 'headache' then 'Headache'
    when 'upset_stomach' then 'Upset stomach'
    when 'surface_injury' then 'Surface injury'
    when 'head_bump' then 'Head bump'
    when 'vomit' then 'Vomiting'
    when 'breathing' then 'Breathing issues'
    when 'medication' then 'Medication'
    else k end
$$;

/** A pass as the app shows it (as before, plus the reasons and whether it went to the nurse). */
create or replace function app.hall_pass_json(h public.hall_passes) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', h.id, 'studentId', h.student_id,
    'student', (select trim(first_name || ' ' || last_name) from profiles where id = h.student_id),
    'grade', (select grade from profiles where id = h.student_id),
    'fromId', h.from_id, 'from', app.checkin_name(h.from_id), 'toId', h.to_id, 'to', app.checkin_name(h.to_id),
    'section', (select name from rosters where id = h.section_id), 'place', h.place, 'note', h.note, 'minutes', h.minutes,
    'reasons', to_jsonb(h.reasons), 'toNurse', app.is_nurse(h.to_id),
    'sentAt', h.sent_at, 'arrivedAt', h.arrived_at, 'cancelledAt', h.cancelled_at,
    'cancelledBy', case when h.cancelled_by is not null then app.checkin_name(h.cancelled_by) end,
    'open', h.arrived_at is null and h.cancelled_at is null and h.day = app.school_today(),
    'direction', case when h.from_id = auth.uid() then 'out' when h.to_id = auth.uid() then 'in' else 'office' end)
$$;

/**
 * A teacher sends a student to someone else: they're told at once (with where and about how long), and both see the
 * pass with a timer until the student arrives. To the school nurse, `p_reasons` says why (at least one, or a note);
 * they lead the nurse's notification. `p_reasons` null (older apps) skips that. Returns the pass's id.
 */
create function public.hall_pass_send(p_student uuid, p_to uuid, p_place text, p_note text, p_minutes int, p_reasons text[])
returns uuid
language plpgsql security definer set search_path = public as $$
declare h hall_passes%rowtype; open_to uuid; sec text; who text; nurse boolean; why text;
  all_reasons constant text[] := array['sore_throat', 'headache', 'upset_stomach', 'surface_injury', 'head_bump', 'vomit', 'breathing', 'medication'];
  reasons text[];
begin
  if not app.school_person(auth.uid()) then raise exception 'Hall passes are for teachers and staff.' using errcode = '42501'; end if;
  if not exists (select 1 from profiles where id = p_student and school_role = 'student') then raise exception 'Choose a student.'; end if;
  if not app.sends_hall_pass(p_student) then
    raise exception 'Send a hall pass for a student checked in to your class, or one who came to you.' using errcode = '42501';
  end if;
  if p_to is null or p_to = auth.uid() then raise exception 'Choose who the student is going to.'; end if;
  if not app.takes_hall_pass(p_to) then raise exception 'Send it to a teacher or someone on the staff.'; end if;
  if p_minutes is null or p_minutes not between 1 and 30 then raise exception 'How long should the walk take (1–30 minutes)?'; end if;
  if char_length(trim(coalesce(p_place, ''))) > 60 then raise exception 'Keep the place to 60 characters.'; end if;
  if char_length(trim(coalesce(p_note, ''))) > 200 then raise exception 'Keep the note to 200 characters.'; end if;
  if exists (select 1 from unnest(coalesce(p_reasons, '{}')) r where r is null or r <> all (all_reasons)) then
    raise exception 'Choose the reasons from the list.';
  end if;
  -- The reasons once each, in the list's order.
  reasons := coalesce((select array_agg(k order by i) from unnest(all_reasons) with ordinality t(k, i) where k = any (p_reasons)), '{}');
  nurse := app.is_nurse(p_to);
  if cardinality(reasons) > 0 and not nurse then raise exception 'Reasons are for a hall pass to the school nurse.'; end if;
  if nurse and p_reasons is not null and cardinality(reasons) = 0 and trim(coalesce(p_note, '')) = '' then
    raise exception 'Tell the nurse why they''re coming: choose a reason or write a note.';
  end if;
  -- A pass from an earlier day that nobody closed doesn't hold the student.
  update hall_passes set cancelled_at = now() where student_id = p_student and arrived_at is null and cancelled_at is null and day < app.school_today();
  select to_id into open_to from hall_passes where student_id = p_student and arrived_at is null and cancelled_at is null;
  if found then raise exception 'They''re already on a hall pass to %.', app.checkin_name(open_to); end if;
  select sec_id into sec from (
    select x as sec_id from app.hall_pass_sections() x
    where p_student in (select app.section_students(x)) and app.attendance_state(x, p_student, app.school_today()) in ('present', 'late')
    order by x limit 1) q;
  insert into hall_passes (student_id, from_id, to_id, section_id, place, note, minutes, reasons)
  values (p_student, auth.uid(), p_to, sec, trim(coalesce(p_place, '')), trim(coalesce(p_note, '')), p_minutes, reasons)
  returning * into h;
  who := (select trim(first_name || ' ' || last_name) from profiles where id = p_student);
  if nurse then
    why := (select string_agg(app.nurse_reason_label(k), ', ' order by i) from unnest(h.reasons) with ordinality t(k, i));
    perform app.notify_user(p_to, '🩺 To the nurse: ' || who,
      coalesce(why || ' · ', '') || 'from ' || app.checkin_name(auth.uid()) || ' · about ' || h.minutes
        || case when h.minutes = 1 then ' minute' else ' minutes' end || coalesce(nullif(' · ' || h.note, ' · '), ''),
      jsonb_build_object('hallPassId', h.id));
  else
    perform app.notify_user(p_to, '🚶 Hall pass: ' || who,
      'On the way from ' || app.checkin_name(auth.uid()) || coalesce(nullif(' to ' || h.place, ' to '), '') || ' · about ' || h.minutes
        || case when h.minutes = 1 then ' minute' else ' minutes' end || coalesce(nullif(' · ' || h.note, ' · '), ''),
      jsonb_build_object('hallPassId', h.id));
  end if;
  return h.id;
end $$;

/** Older apps: the same, without reasons. */
create or replace function public.hall_pass_send(p_student uuid, p_to uuid, p_place text default '', p_note text default '', p_minutes int default 5)
returns uuid
language sql security definer set search_path = public as $$
  select public.hall_pass_send(p_student, p_to, p_place, p_note, p_minutes, null::text[])
$$;

/** Who a hall pass can go to (names and roles only), the school nurse first: teachers, staff and admins, and substitutes on duty now. */
create or replace function public.hall_pass_people() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not app.school_person(auth.uid()) then raise exception 'Hall passes are for teachers and staff.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', trim(p.first_name || ' ' || p.last_name), 'role', p.school_role,
      'nurse', app.is_nurse(p.id))
      order by app.is_nurse(p.id) desc, p.last_name, p.first_name)
    from profiles p where p.id <> auth.uid() and app.takes_hall_pass(p.id)), '[]'::jsonb);
end $$;

/** The office: every teacher and staff member, and whether they're the school nurse. */
create function public.hall_pass_nurses() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not app.manages_nurses() then perform app.require_permission('checkin.manage'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', trim(p.first_name || ' ' || p.last_name),
      'role', p.school_role, 'on', p.school_nurse) order by p.school_nurse desc, p.last_name, p.first_name)
    from profiles p where app.is_staff(p.id)), '[]'::jsonb);
end $$;

/** The office: mark a teacher or staff member as the school nurse, or not. */
create function public.hall_pass_set_nurse(p_user uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not app.manages_nurses() then perform app.require_permission('checkin.manage'); end if;
  if coalesce(p_on, false) and not coalesce(app.is_staff(p_user), false) then raise exception 'The school nurse must be on the staff.'; end if;
  update profiles set school_nurse = coalesce(p_on, false) where id = p_user;
  if not found then raise exception 'No such person.'; end if;
  perform app.audit(null, case when p_on then 'nurse.on' else 'nurse.off' end, p_user::text);
end $$;

revoke all on function app.is_nurse(uuid), app.manages_nurses(uuid), app.nurse_reason_label(text) from public, anon;
grant execute on function app.is_nurse(uuid), app.manages_nurses(uuid), app.nurse_reason_label(text) to authenticated, service_role;
revoke all on function public.hall_pass_send(uuid, uuid, text, text, int, text[]), public.hall_pass_nurses(),
  public.hall_pass_set_nurse(uuid, boolean) from public, anon;
grant execute on function public.hall_pass_send(uuid, uuid, text, text, int, text[]), public.hall_pass_nurses(),
  public.hall_pass_set_nurse(uuid, boolean) to authenticated, service_role;
