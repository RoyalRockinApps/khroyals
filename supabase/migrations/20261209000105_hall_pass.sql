-- Hall Pass and student schedules (Classes → Hall Pass, app/attendance/hall-pass.tsx; Classes → Student schedules,
-- app/attendance/schedules.tsx).
--
-- Student schedules: where each student should be, when and with whom. A student's week is their class sections' meeting
-- times (section_meetings, with the class's teacher and room) plus blocks of their own (student_schedule_blocks:
-- speech at 1:00 with Ms. Lopez in Room 110, lunch, reading help), which the office (people.family or checkin.manage)
-- loads from a spreadsheet saved as CSV (student_schedule_import: a student's rows replace their blocks) or adds one by
-- one. Staff, a substitute on duty for one of the student's classes, the student and their parents (never Family
-- accounts) read it.
--
-- Hall Pass: a teacher sends a student who is checked in to their class (marked present or late today), or who was
-- handed to them on an earlier pass, to another teacher or staff member (or a substitute on duty). The other person is
-- told at once, both see a timer while the student is on the way, the other person confirms the student arrived, and
-- the sender is told. The sender (or the office) calls it off if the student never left. One open pass per student; a
-- pass still open when its day ends stops counting (the next one sent closes it). Staff only: never students, parents or Family accounts.

-- ======================================================================
-- Student schedules
-- ======================================================================

create table public.student_schedule_blocks (
  id         uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles (id) on delete cascade,
  weekdays   int[] not null check (cardinality(weekdays) between 1 and 5 and weekdays <@ array[1, 2, 3, 4, 5]),  -- 1 Monday … 5 Friday
  start_time time not null,
  end_time   time not null check (end_time > start_time),
  activity   text not null check (char_length(trim(activity)) between 1 and 60),
  place      text not null default '' check (char_length(place) <= 40),
  staff_id   uuid references public.profiles (id) on delete set null,     -- who they're with, when it's someone at school
  with_name  text not null default '' check (char_length(with_name) <= 60), -- …or the name as the file gave it
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.student_schedule_blocks (student_id);
create index on public.student_schedule_blocks (staff_id);

/** Who loads and changes student schedules: the office. */
create function app.edits_student_schedules(u uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(app.has_permission('people.family', u) or app.has_permission('checkin.manage', u), false)
$$;

/** Who reads a student's schedule: staff, a substitute on duty for one of their classes, the student, their parents. */
create function app.sees_student_schedule(s uuid, u uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(app.is_staff(u) or s = u
      or (app.is_guardian_of(s, u) and not app.is_family(u))
      or exists (select 1 from roster_members m where m.profile_id = s and app.on_duty_for(m.roster_id, u)), false)
$$;

alter table public.student_schedule_blocks enable row level security;
create policy "staff, the student and their parents" on public.student_schedule_blocks for select to authenticated
  using (app.sees_student_schedule(student_id));
grant select on public.student_schedule_blocks to authenticated;
revoke insert, update, delete on public.student_schedule_blocks from anon, authenticated;
grant all on public.student_schedule_blocks to service_role;

/** A person at school to put on a schedule or a hall pass: staff, or a substitute. */
create function app.school_person(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(app.school_role(u) in ('admin', 'teacher', 'staff', 'substitute'), false)
$$;

/**
 * Who a schedule's "with" names: an email address, a full name, or a title and last name ("Mrs. Taylor"), matched
 * against staff and substitutes; null when it isn't exactly one of them.
 */
create function app.schedule_person(t text) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare v text := trim(coalesce(t, '')); ids uuid[]; last text;
begin
  if v = '' then return null; end if;
  if v like '%@%' then
    select array_agg(u.id) into ids from auth.users u where lower(u.email) = lower(v) and app.school_person(u.id);
  else
    select array_agg(p.id) into ids from profiles p
      where app.norm_name(p.first_name || p.last_name) = app.norm_name(v) and app.school_person(p.id);
    if coalesce(cardinality(ids), 0) = 0 then
      last := regexp_replace(lower(v), '^(mr|mrs|ms|miss|mx|dr|coach|pastor|sr|br)\.?\s+', '');
      if last <> lower(v) then
        select array_agg(p.id) into ids from profiles p where app.norm_name(p.last_name) = app.norm_name(last) and app.school_person(p.id);
      end if;
    end if;
  end if;
  return case when cardinality(ids) = 1 then ids[1] end;
end $$;

/** "HH:MM" from a file, or null when it isn't a time. */
create function app.schedule_time(t text) returns time
language sql immutable as $$
  select case when t ~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$' then t::time end
$$;

/** Add or change one of a student's blocks. Returns its id. */
create function public.student_schedule_block_save(p_id uuid, p_student uuid, p_weekdays int[], p_start time, p_end time,
  p_activity text, p_place text default '', p_staff uuid default null, p_with text default '') returns uuid
language plpgsql security definer set search_path = public as $$
declare bid uuid; days int[];
begin
  if not app.edits_student_schedules() then raise exception 'Only the office changes student schedules.' using errcode = '42501'; end if;
  if not exists (select 1 from profiles where id = p_student and school_role = 'student') then raise exception 'Choose a student.'; end if;
  days := (select array_agg(distinct x order by x) from unnest(coalesce(p_weekdays, '{}')) x);
  if days is null or not (days <@ array[1, 2, 3, 4, 5]) then raise exception 'Pick the days (Monday to Friday).'; end if;
  if p_start is null or p_end is null or p_end <= p_start then raise exception 'It ends after it starts.'; end if;
  if char_length(trim(coalesce(p_activity, ''))) not between 1 and 60 then raise exception 'Say what it is, like "Speech" or "Lunch".'; end if;
  if char_length(trim(coalesce(p_place, ''))) > 40 then raise exception 'Keep the place to 40 characters.'; end if;
  if char_length(trim(coalesce(p_with, ''))) > 60 then raise exception 'Keep the name to 60 characters.'; end if;
  if p_staff is not null and not app.school_person(p_staff) then raise exception 'Choose someone on the staff.'; end if;
  if p_id is null then
    insert into student_schedule_blocks (student_id, weekdays, start_time, end_time, activity, place, staff_id, with_name, created_by)
    values (p_student, days, p_start, p_end, trim(p_activity), trim(coalesce(p_place, '')), p_staff,
            case when p_staff is null then trim(coalesce(p_with, '')) else '' end, auth.uid())
    returning id into bid;
  else
    update student_schedule_blocks set weekdays = days, start_time = p_start, end_time = p_end, activity = trim(p_activity),
      place = trim(coalesce(p_place, '')), staff_id = p_staff, with_name = case when p_staff is null then trim(coalesce(p_with, '')) else '' end
    where id = p_id and student_id = p_student returning id into bid;
    if bid is null then raise exception 'That schedule block is gone.'; end if;
  end if;
  return bid;
end $$;

create function public.student_schedule_block_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not app.edits_student_schedules() then raise exception 'Only the office changes student schedules.' using errcode = '42501'; end if;
  delete from student_schedule_blocks where id = p_id;
end $$;

/**
 * The office loads schedules from a file (the app reads the CSV into rows: line, student, grade, weekdays, start, end,
 * activity, place, with). Students are matched by name (and grade, when given); "with" by email, name or title and last
 * name, else kept as written. Each student in the file gets exactly the file's rows: their blocks before are replaced.
 * Rows that don't match go back in `missed` with the reason, and nothing of theirs changes.
 */
create function public.student_schedule_import(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r jsonb; ids uuid[]; days int[]; t1 time; t2 time; what text; place text; who text; staff uuid; gr int;
  good jsonb := '[]'; missed jsonb := '[]'; reason text; students uuid[] := '{}'; n int := 0;
begin
  if not app.edits_student_schedules() then raise exception 'Only the office loads student schedules.' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'The file has no schedule rows.'; end if;
  if jsonb_array_length(p_rows) > 5000 then raise exception 'Load up to 5,000 rows at a time.'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    reason := null;
    gr := case when r->>'grade' ~ '^-?[0-9]{1,2}$' then (r->>'grade')::int end;
    select array_agg(p.id) into ids from profiles p
      where p.school_role = 'student' and app.norm_name(p.first_name || p.last_name) = app.norm_name(r->>'student')
        and (gr is null or p.grade = gr);
    days := (select array_agg(distinct x::int order by x::int) from jsonb_array_elements_text(case when jsonb_typeof(r->'weekdays') = 'array'
      then r->'weekdays' else '[]' end) x where x ~ '^[1-5]$');
    t1 := app.schedule_time(r->>'start'); t2 := app.schedule_time(r->>'end');
    what := trim(coalesce(r->>'activity', '')); place := trim(coalesce(r->>'place', '')); who := trim(coalesce(r->>'with', ''));
    if coalesce(trim(r->>'student'), '') = '' then reason := 'No student named';
    elsif coalesce(cardinality(ids), 0) = 0 then reason := 'No student by that name' || case when gr is not null then ' in that grade' else '' end;
    elsif cardinality(ids) > 1 then reason := 'More than one student has that name; add their grade';
    elsif days is null then reason := 'No school days (Monday to Friday)';
    elsif t1 is null or t2 is null or t2 <= t1 then reason := 'The times don''t work (it ends after it starts)';
    elsif char_length(what) not between 1 and 60 then reason := 'Say what it is, in up to 60 characters';
    elsif char_length(place) > 40 then reason := 'The place is over 40 characters';
    elsif char_length(who) > 60 then reason := 'The name is over 60 characters';
    end if;
    if reason is not null then
      missed := missed || jsonb_build_array(jsonb_build_object('line', r->'line', 'student', coalesce(r->>'student', ''), 'reason', reason));
    else
      staff := app.schedule_person(who);
      good := good || jsonb_build_array(jsonb_build_object('student', ids[1], 'weekdays', to_jsonb(days), 'start', t1, 'end', t2,
        'activity', what, 'place', place, 'staff', staff, 'with', case when staff is null then who else '' end));
      students := students || ids[1];
    end if;
  end loop;
  delete from student_schedule_blocks where student_id = any (students);
  insert into student_schedule_blocks (student_id, weekdays, start_time, end_time, activity, place, staff_id, with_name, created_by)
  select (g->>'student')::uuid, (select array_agg(x::int) from jsonb_array_elements_text(g->'weekdays') x), (g->>'start')::time,
         (g->>'end')::time, g->>'activity', g->>'place', (g->>'staff')::uuid, g->>'with', auth.uid()
  from jsonb_array_elements(good) g;
  get diagnostics n = row_count;
  return jsonb_build_object('students', (select count(distinct x) from unnest(students) x), 'blocks', n, 'missed', missed);
end $$;

/**
 * One student's week, for the people who read it: their classes' meeting times (with the teacher and room) and their own
 * blocks, each with its weekdays, by the time it starts. `canEdit`: the office, who changes the blocks.
 */
create function public.student_schedule(p_student uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from profiles where id = p_student and school_role = 'student') then raise exception 'That student isn''t here.'; end if;
  if not app.sees_student_schedule(p_student) then raise exception 'You can''t see that student''s schedule.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'student', (select jsonb_build_object('id', p.id, 'name', trim(p.first_name || ' ' || p.last_name), 'grade', p.grade)
                from profiles p where p.id = p_student),
    'canEdit', app.edits_student_schedules(),
    'items', coalesce((select jsonb_agg(x order by x->>'start', x->>'title') from (
        select jsonb_build_object('kind', 'class', 'id', sm.id, 'sectionId', r.id, 'title', r.name, 'weekdays', to_jsonb(sm.weekdays),
          'start', to_char(sm.start_time, 'HH24:MI'), 'end', to_char(sm.end_time, 'HH24:MI'), 'place', sm.room,
          'with', case when r.lead_id is not null then app.checkin_name(r.lead_id) else '' end, 'withId', r.lead_id) as x
        from roster_members m join rosters r on r.id = m.roster_id and r.kind = 'section' join section_meetings sm on sm.section_id = r.id
        where m.profile_id = p_student
        union all
        select jsonb_build_object('kind', 'block', 'id', b.id, 'sectionId', null, 'title', b.activity, 'weekdays', to_jsonb(b.weekdays),
          'start', to_char(b.start_time, 'HH24:MI'), 'end', to_char(b.end_time, 'HH24:MI'), 'place', b.place,
          'with', case when b.staff_id is not null then app.checkin_name(b.staff_id) else b.with_name end, 'withId', b.staff_id)
        from student_schedule_blocks b where b.student_id = p_student) q), '[]'::jsonb));
end $$;

/** For staff and the office: every student, with how many blocks of their own they have (names and grades only). */
create function public.student_schedules_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (app.is_staff() or app.edits_student_schedules()) then raise exception 'Student schedules are for staff.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', trim(p.first_name || ' ' || p.last_name), 'grade', p.grade,
      'blocks', (select count(*) from student_schedule_blocks b where b.student_id = p.id))
    order by p.grade nulls last, p.last_name, p.first_name)
    from profiles p where p.school_role = 'student'), '[]'::jsonb);
end $$;

/**
 * Where a student should be at a moment (`now`: what's going on, a block of their own before a class it overlaps) and
 * where they're due next that day, each with its time, place and who it's with. Nothing on a day without school.
 */
create function app.student_where(s uuid, p_at timestamptz default now()) returns jsonb
language sql stable security definer set search_path = public as $$
  with clock as (select (p_at at time zone 'America/Chicago')::date as d, (p_at at time zone 'America/Chicago')::time as t),
  items as (
    select 1 as rank, r.name as title, sm.start_time, sm.end_time, sm.room as place, r.lead_id as with_id,
           case when r.lead_id is not null then app.checkin_name(r.lead_id) else '' end as with_name
    from clock c, roster_members m join rosters r on r.id = m.roster_id and r.kind = 'section' join section_meetings sm on sm.section_id = r.id
    where m.profile_id = s and extract(isodow from c.d)::int = any (sm.weekdays)
    union all
    select 0, b.activity, b.start_time, b.end_time, b.place, b.staff_id,
           case when b.staff_id is not null then app.checkin_name(b.staff_id) else b.with_name end
    from clock c, student_schedule_blocks b
    where b.student_id = s and extract(isodow from c.d)::int = any (b.weekdays)
  ),
  shown as (
    select i.*, jsonb_build_object('title', i.title, 'start', to_char(i.start_time, 'HH24:MI'), 'end', to_char(i.end_time, 'HH24:MI'),
      'place', i.place, 'with', i.with_name, 'withId', i.with_id) as j
    from items i
  )
  select case when app.no_school(c.d) then jsonb_build_object('now', null, 'next', null) else jsonb_build_object(
    'now', (select j from shown where start_time <= c.t and end_time > c.t order by rank, start_time desc limit 1),
    'next', (select j from shown where start_time > c.t order by start_time, rank limit 1)) end
  from clock c
$$;

-- ======================================================================
-- Hall Pass
-- ======================================================================

create table public.hall_passes (
  id           uuid primary key default gen_random_uuid(),
  student_id   uuid not null references public.profiles (id) on delete cascade,
  from_id      uuid not null references public.profiles (id) on delete cascade,
  to_id        uuid not null references public.profiles (id) on delete cascade,
  section_id   text references public.rosters (id) on delete set null,   -- the class they left, when there is one
  place        text not null default '' check (char_length(place) <= 60),
  note         text not null default '' check (char_length(note) <= 200),
  minutes      int not null default 5 check (minutes between 1 and 30),  -- how long the walk should take
  day          date not null default app.school_today(),
  sent_at      timestamptz not null default now(),
  arrived_at   timestamptz,
  cancelled_at timestamptz,
  cancelled_by uuid references public.profiles (id) on delete set null,
  check (to_id <> from_id),
  check (arrived_at is null or cancelled_at is null)
);
create unique index hall_passes_one_open on public.hall_passes (student_id) where arrived_at is null and cancelled_at is null;
create index on public.hall_passes (from_id, day);
create index on public.hall_passes (to_id, day);
create index on public.hall_passes (day);

alter table public.hall_passes enable row level security;
create policy "its sender, its receiver and the office" on public.hall_passes for select to authenticated
  using (from_id = auth.uid() or to_id = auth.uid() or app.has_permission('checkin.manage'));
grant select on public.hall_passes to authenticated;
revoke insert, update, delete on public.hall_passes from anon, authenticated;
grant all on public.hall_passes to service_role;

/** Who has the student now: whoever confirmed their latest arrival today. */
create function app.hall_pass_holder(s uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select to_id from hall_passes where student_id = s and day = app.school_today() and arrived_at is not null
  order by arrived_at desc limit 1
$$;

/** The class sections a person has students in front of today: the ones they lead, and the ones they sub for now. */
create function app.hall_pass_sections(u uuid default auth.uid()) returns setof text
language sql stable security definer set search_path = public as $$
  select r.id from rosters r where r.kind = 'section' and (r.lead_id = u or app.on_duty_for(r.id, u))
$$;

/**
 * Whether a person may send a student on a hall pass: the student is at school today (not checked out or gone home)
 * and either checked in to one of their classes (present or late) or handed to them on an earlier pass today.
 */
create function app.sends_hall_pass(s uuid, u uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(app.school_person(u) and not app.left_school(s, app.school_today()) and app.gone_home(s, app.school_today()) is null
     and (app.hall_pass_holder(s) is not distinct from u and u is not null or exists (
       select 1 from app.hall_pass_sections(u) sec
       where s in (select app.section_students(sec)) and app.attendance_state(sec, s, app.school_today()) in ('present', 'late'))), false)
$$;

/** Who a hall pass can go to: teachers, staff and admins, and a substitute on duty now. */
create function app.takes_hall_pass(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(app.is_staff(u) or (app.school_role(u) = 'substitute' and app.on_duty(u)), false)
$$;

/** A pass as the app shows it, for its sender and its receiver. */
create function app.hall_pass_json(h public.hall_passes) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', h.id, 'studentId', h.student_id,
    'student', (select trim(first_name || ' ' || last_name) from profiles where id = h.student_id),
    'grade', (select grade from profiles where id = h.student_id),
    'fromId', h.from_id, 'from', app.checkin_name(h.from_id), 'toId', h.to_id, 'to', app.checkin_name(h.to_id),
    'section', (select name from rosters where id = h.section_id), 'place', h.place, 'note', h.note, 'minutes', h.minutes,
    'sentAt', h.sent_at, 'arrivedAt', h.arrived_at, 'cancelledAt', h.cancelled_at,
    'cancelledBy', case when h.cancelled_by is not null then app.checkin_name(h.cancelled_by) end,
    'open', h.arrived_at is null and h.cancelled_at is null and h.day = app.school_today(),
    'direction', case when h.from_id = auth.uid() then 'out' when h.to_id = auth.uid() then 'in' else 'office' end)
$$;

/**
 * A teacher sends a student to someone else: they're told at once (with where and about how long), and both see the
 * pass with a timer until the student arrives. Returns the pass's id.
 */
create function public.hall_pass_send(p_student uuid, p_to uuid, p_place text default '', p_note text default '', p_minutes int default 5)
returns uuid
language plpgsql security definer set search_path = public as $$
declare h hall_passes%rowtype; open_to uuid; sec text; who text;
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
  -- A pass from an earlier day that nobody closed doesn't hold the student.
  update hall_passes set cancelled_at = now() where student_id = p_student and arrived_at is null and cancelled_at is null and day < app.school_today();
  select to_id into open_to from hall_passes where student_id = p_student and arrived_at is null and cancelled_at is null;
  if found then raise exception 'They''re already on a hall pass to %.', app.checkin_name(open_to); end if;
  select sec_id into sec from (
    select x as sec_id from app.hall_pass_sections() x
    where p_student in (select app.section_students(x)) and app.attendance_state(x, p_student, app.school_today()) in ('present', 'late')
    order by x limit 1) q;
  insert into hall_passes (student_id, from_id, to_id, section_id, place, note, minutes)
  values (p_student, auth.uid(), p_to, sec, trim(coalesce(p_place, '')), trim(coalesce(p_note, '')), p_minutes)
  returning * into h;
  who := (select trim(first_name || ' ' || last_name) from profiles where id = p_student);
  perform app.notify_user(p_to, '🚶 Hall pass: ' || who,
    'On the way from ' || app.checkin_name(auth.uid()) || coalesce(nullif(' to ' || h.place, ' to '), '') || ' · about ' || h.minutes
      || case when h.minutes = 1 then ' minute' else ' minutes' end || coalesce(nullif(' · ' || h.note, ' · '), ''),
    jsonb_build_object('hallPassId', h.id));
  return h.id;
end $$;

/** The person the student went to confirms they arrived; the sender is told. */
create function public.hall_pass_arrived(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare h hall_passes%rowtype; mins int;
begin
  select * into h from hall_passes where id = p_id for update;
  if not found or h.to_id <> auth.uid() then raise exception 'That hall pass isn''t to you.' using errcode = '42501'; end if;
  if h.cancelled_at is not null then raise exception 'That hall pass was called off.'; end if;
  if h.arrived_at is not null then return; end if;
  if h.day <> app.school_today() then raise exception 'That hall pass was for another day.'; end if;
  update hall_passes set arrived_at = now() where id = p_id returning * into h;
  mins := greatest(1, ceil(extract(epoch from h.arrived_at - h.sent_at) / 60)::int);
  perform app.notify_user(h.from_id, '✅ ' || (select trim(first_name || ' ' || last_name) from profiles where id = h.student_id) || ' arrived',
    app.checkin_name(h.to_id) || ' confirmed at ' || to_char(h.arrived_at at time zone 'America/Chicago', 'FMHH12:MI AM')
      || ' (' || mins || case when mins = 1 then ' minute' else ' minutes' end || ' on the way).',
    jsonb_build_object('hallPassId', h.id));
end $$;

/** The sender (or the office) calls a pass off before the student arrives (they never left, or came back); the receiver is told. */
create function public.hall_pass_cancel(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare h hall_passes%rowtype;
begin
  select * into h from hall_passes where id = p_id for update;
  if not found or not (h.from_id = auth.uid() or app.has_permission('checkin.manage')) then
    raise exception 'Only the teacher who sent it calls off a hall pass.' using errcode = '42501';
  end if;
  if h.arrived_at is not null then raise exception 'They already arrived.'; end if;
  if h.cancelled_at is not null then return; end if;
  update hall_passes set cancelled_at = now(), cancelled_by = auth.uid() where id = p_id;
  perform app.notify_user(h.to_id, '↩️ Hall pass called off',
    (select trim(first_name || ' ' || last_name) from profiles where id = h.student_id) || ' isn''t coming: '
      || app.checkin_name(auth.uid()) || ' called off the hall pass.',
    jsonb_build_object('hallPassId', h.id));
end $$;

/**
 * Today's hall passes the person sent or was sent, the open ones first (the oldest on top), then the rest newest first,
 * with the server's clock (`now`) so timers on the phone agree.
 */
create function public.hall_passes_mine() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('now', now(), 'passes', coalesce((select jsonb_agg(app.hall_pass_json(h)
      order by (h.arrived_at is null and h.cancelled_at is null) desc,
               case when h.arrived_at is null and h.cancelled_at is null then h.sent_at end,
               coalesce(h.arrived_at, h.cancelled_at, h.sent_at) desc)
    from hall_passes h where h.day = app.school_today() and (h.from_id = auth.uid() or h.to_id = auth.uid())), '[]'::jsonb))
$$;

/**
 * The students a person can send now: the ones checked in to their classes today and the ones handed to them, each with
 * the class, an open pass if they're on one, and where their schedule says they should be now and next.
 */
create function public.hall_pass_students() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not app.school_person(auth.uid()) then raise exception 'Hall passes are for teachers and staff.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', trim(p.first_name || ' ' || p.last_name), 'grade', p.grade,
      'sectionId', q.sec, 'section', (select name from rosters where id = q.sec), 'handed', q.sec is null,
      'onPass', (select app.checkin_name(h.to_id) from hall_passes h where h.student_id = p.id and h.arrived_at is null
                 and h.cancelled_at is null and h.day = app.school_today()),
      'where', app.student_where(p.id))
    order by q.sec nulls first, p.last_name, p.first_name)
    from (
      select distinct on (s) s, sec from (
        select s, sec from app.hall_pass_sections() sec, app.section_students(sec) s
        where app.attendance_state(sec, s, app.school_today()) in ('present', 'late')
        union all
        select distinct h.student_id, null from hall_passes h where h.day = app.school_today() and h.to_id = auth.uid() and h.arrived_at is not null
          and app.hall_pass_holder(h.student_id) = auth.uid()
      ) x order by s, sec nulls last
    ) q join profiles p on p.id = q.s
    where not app.left_school(p.id, app.school_today()) and app.gone_home(p.id, app.school_today()) is null), '[]'::jsonb);
end $$;

/** Who a hall pass can go to (names and roles only): teachers, staff and admins, and substitutes on duty now. */
create function public.hall_pass_people() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not app.school_person(auth.uid()) then raise exception 'Hall passes are for teachers and staff.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', trim(p.first_name || ' ' || p.last_name), 'role', p.school_role)
      order by p.last_name, p.first_name)
    from profiles p where p.id <> auth.uid() and app.takes_hall_pass(p.id)), '[]'::jsonb);
end $$;

-- ======================================================================
-- Needs you today: students on the way to you (staff_today, as before plus hallPasses).
-- ======================================================================

create or replace function public.staff_today(p_day date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  d date := coalesce(p_day, app.school_today());
  me uuid := auth.uid();
  school_day boolean;
  mine text[];      -- the class sections they lead
  covered text[];   -- …that a sub has that day
begin
  if not app.is_staff() then return '{}'::jsonb; end if;
  school_day := extract(isodow from d) <= 5 and not exists (
    select 1 from events where group_id is null and category in ('No School', 'Teacher In-Service', 'E-Learning')
      and d between starts_on and coalesce(ends_on, starts_on));
  select coalesce(array_agg(id), '{}') into mine from rosters where kind = 'section' and lead_id = me;
  select coalesce(array_agg(distinct ss.section_id), '{}') into covered
    from sub_assignment_sections ss join sub_assignments a on a.id = ss.assignment_id
    where ss.section_id = any (mine) and d between a.starts_on and a.ends_on;

  return jsonb_strip_nulls(jsonb_build_object(
    -- Students on a hall pass to them, still on the way.
    'hallPasses', (select count(*) from hall_passes h where h.to_id = me and h.day = d and h.arrived_at is null and h.cancelled_at is null),
    -- Their classes whose roll nobody has started (not on a no-school day, nor where a sub takes it).
    'roll', case when school_day and cardinality(mine) > 0 then (
      select count(*) from unnest(mine) as s(id) cross join lateral app.attendance_counts(s.id, d) as c(v)
      where not s.id = any (covered) and (c.v->>'students')::int > 0 and (c.v->>'unmarked')::int = (c.v->>'students')::int) end,
    'subCovering', case when cardinality(covered) > 0 then cardinality(covered) end,
    -- Parents' reports for the day: their students' (teachers); the ones still to mark seen (the office).
    'absencesToday', case when cardinality(mine) > 0 then (
      select count(*) from absence_reports r where r.status = 'reported' and d between r.starts_on and r.ends_on
        and app.teaches(me, r.student_id)) end,
    'absencesToSee', case when app.has_permission('checkin.manage') then (
      select count(*) from absence_reports r where r.status = 'reported' and r.seen_at is null and r.ends_on >= d) end,
    -- Conversations with their students' parents with something new for them.
    'parentMessages', case when cardinality(mine) > 0 or exists (select 1 from family_threads where teacher_id = me) then (
      select count(*) from family_threads t left join family_thread_reads r on r.thread_id = t.id and r.user_id = me
      where t.teacher_id = me and t.last_message_at > coalesce(r.read_at, '-infinity')) end,
    'questionsAssigned', (select count(*) from school_questions where assignee_id = me and status in ('new', 'assigned')),
    'questionsToRoute', case when app.has_permission('questions.manage') then (
      select count(*) from school_questions where status = 'new' and assignee_id is null) end,
    'feedbackNew', case when app.has_permission('feedback.triage') then (select count(*) from feedback where status = 'new') end,
    'accountsWaiting', case when app.has_permission('people.approve') then (select count(*) from profiles where school_role is null) end,
    'familyRequests', case when app.has_permission('people.family') then (select count(*) from family_requests where status = 'pending') end,
    -- Lunch visitors that day: every one for the office, or the ones coming to see their students.
    'lunchVisitors', (select count(*) from lunch_visits v where v.day = d and v.status = 'booked'
      and (app.has_permission('lunch.manage') or app.has_permission('checkin.manage') or app.teaches(me, v.student_id))),
    -- Days in the last two weeks of help opportunities they lead where a volunteer who said yes is still unmarked.
    'volunteerToMark', (
      select count(*) from volunteer_signups s
      join volunteer_opportunities o on o.id = s.opportunity_id and o.kind = 'help' and o.status = 'open' and o.lead_id = me
      cross join lateral generate_series(greatest(o.starts_on, d - 14), least(coalesce(o.ends_on, o.starts_on), d - 1), interval '1 day') g
      where not exists (select 1 from volunteer_attendance a where a.opportunity_id = o.id and a.user_id = s.user_id and a.day = g::date))
  ));
end $$;

revoke all on function app.edits_student_schedules(uuid), app.sees_student_schedule(uuid, uuid), app.school_person(uuid),
  app.schedule_person(text), app.schedule_time(text), app.student_where(uuid, timestamptz), app.hall_pass_holder(uuid),
  app.hall_pass_sections(uuid), app.sends_hall_pass(uuid, uuid), app.takes_hall_pass(uuid), app.hall_pass_json(public.hall_passes)
  from public, anon;
grant execute on function app.edits_student_schedules(uuid), app.sees_student_schedule(uuid, uuid), app.school_person(uuid),
  app.schedule_person(text), app.schedule_time(text), app.student_where(uuid, timestamptz), app.hall_pass_holder(uuid),
  app.hall_pass_sections(uuid), app.sends_hall_pass(uuid, uuid), app.takes_hall_pass(uuid), app.hall_pass_json(public.hall_passes)
  to authenticated, service_role;
revoke all on function public.student_schedule_block_save(uuid, uuid, int[], time, time, text, text, uuid, text),
  public.student_schedule_block_delete(uuid), public.student_schedule_import(jsonb), public.student_schedule(uuid),
  public.student_schedules_list(), public.hall_pass_send(uuid, uuid, text, text, int), public.hall_pass_arrived(uuid),
  public.hall_pass_cancel(uuid), public.hall_passes_mine(), public.hall_pass_students(), public.hall_pass_people() from public, anon;
grant execute on function public.student_schedule_block_save(uuid, uuid, int[], time, time, text, text, uuid, text),
  public.student_schedule_block_delete(uuid), public.student_schedule_import(jsonb), public.student_schedule(uuid),
  public.student_schedules_list(), public.hall_pass_send(uuid, uuid, text, text, int), public.hall_pass_arrived(uuid),
  public.hall_pass_cancel(uuid), public.hall_passes_mine(), public.hall_pass_students(), public.hall_pass_people() to authenticated, service_role;
