-- Student records are read live from the school's student information system and never copied here: no grades,
-- scores or attendance are stored.
--
-- Before this, a connector copied each student's attendance, classes and grades into sis_terms, sis_attendance,
-- sis_courses and sis_assignments every night. Now the student-records Edge Function reads a record when someone opens
-- the Student app, as that person (student_record_access decides who may: the student and their parents), and returns
-- it without keeping it. What stays here:
--   sis_students     the link between a student's profile and their id in the school's system (no scores)
--   sis_alerts_sent  which missing-work and grade alerts already went out, by the system's ids (no scores)
--   rosters          the class sections the nightly roster sync keeps ('<source>:<id>'), which permissions use
-- Test accounts' made-up records (scripts/presentation_data.mjs) are kept on their link (sis_students.sample, only for
-- source 'sample'), so the live test accounts still have something to show. student_record, student_course and
-- student_alerts stay as stand-ins for app versions from before this, until nobody uses one.

-- ----------------------------------------------------------------------
-- The stored copy goes
-- ----------------------------------------------------------------------

drop function public.student_alerts(uuid);
drop function app.send_student_alerts();
drop function app.student_alert_items(uuid);
drop function public.student_course(uuid);
drop function public.student_record(uuid);
drop function public.sis_import(jsonb);
drop table public.sis_assignments, public.sis_courses, public.sis_attendance, public.sis_terms;

-- Only the Edge Function reads links (with the service role); nobody reads them through the Data API.
drop policy "the student and their parents" on public.sis_students;
revoke select on public.sis_students from authenticated;
alter table public.sis_students
  drop column school_year, drop column homeroom, drop column advisor, drop column enrolled_on,
  drop column school_days, drop column details, drop column synced_at,
  add column linked_at   timestamptz not null default now(),
  add column alerts_from timestamptz,   -- null until the first alert sweep has counted what's already there as told
  add column sample      jsonb,         -- a made-up record for a test account (the student-records function's shape)
  add constraint sis_students_sample check (sample is null or (source = 'sample' and jsonb_typeof(sample) = 'object')),
  -- Ids are per system: when a school moves from one system to another, the same id can be a different student.
  drop constraint sis_students_sis_id_key,
  add constraint sis_students_source_sis_id unique (source, sis_id);

/**
 * Which profile a student from the school's system is: the link made before from the same system (s->>'source'), the
 * profile id given, or a unique name and birthday; null when it isn't sure (never guessed).
 */
create or replace function app.sis_match(s jsonb) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare hit uuid; n int;
begin
  select student_id into hit from sis_students where source = s->>'source' and sis_id = s->>'sisId';
  if hit is not null then return hit; end if;
  if s->>'profileId' is not null then
    select id into hit from profiles where id = (s->>'profileId')::uuid and school_role = 'student';
    if hit is not null then return hit; end if;
  end if;
  if s->>'birthday' is null then return null; end if;
  select count(*), min(p.id::text)::uuid into n, hit
  from profiles p join student_details d on d.student_id = p.id
  where p.school_role = 'student' and d.birthday = (s->>'birthday')::date
    and app.norm_name(p.first_name) = app.norm_name(s->>'firstName') and app.norm_name(p.last_name) = app.norm_name(s->>'lastName');
  return case when n = 1 then hit end;
end $$;

-- ----------------------------------------------------------------------
-- Which system the school uses (scripts/student_system.mjs sets it)
-- ----------------------------------------------------------------------

/** The school's student information system: { source, name, portalName, portalUrl }, or null when none is set. */
create function app.student_system() returns jsonb
language sql stable security definer set search_path = public as $$
  select nullif(app.setting('student_system'), '')::jsonb
$$;

/**
 * Service role only (scripts/student_system.mjs): the school's student information system, by its source in the
 * student-records function (supabase/functions/student-records/systems.ts), with the name the app shows and the
 * families' portal for what the app doesn't show:
 *   { source, name, portalName?, portalUrl? }   or   { source: 'none' } to disconnect
 * Returns the one set before (null when there was none). Links and class sections are left alone; moving from one
 * system to another is sis_link from the new one, then sis_retire_source.
 */
create function public.sis_system_set(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare before jsonb := app.student_system(); src text := p->>'source';
begin
  if src = 'none' then
    delete from app.settings where key = 'student_system';
    return before;
  end if;
  if src is null or src !~ '^[a-z][a-z0-9_]{0,31}$' or src = 'sample' then raise exception 'Say which system the school uses (source).'; end if;
  if nullif(trim(p->>'name'), '') is null or char_length(p->>'name') > 60 then raise exception 'Give the system''s name (up to 60 characters).'; end if;
  if p->>'portalUrl' is not null and (p->>'portalUrl' !~ '^https://[^\s/]+' or char_length(p->>'portalUrl') > 300) then
    raise exception 'The portal''s address must start with https://.';
  end if;
  if char_length(coalesce(p->>'portalName', '')) > 60 then raise exception 'The portal''s name can be up to 60 characters.'; end if;
  insert into app.settings values ('student_system', jsonb_build_object('source', src, 'name', trim(p->>'name'),
      'portalName', nullif(trim(p->>'portalName'), ''), 'portalUrl', p->>'portalUrl')::text)
  on conflict (key) do update set value = excluded.value;
  return before;
end $$;

/** Service role only: the school's system, as app.student_system() (the student-records function checks its caller with it). */
create function public.sis_system_get() returns jsonb
language sql stable security definer set search_path = public as $$ select app.student_system() $$;

-- ----------------------------------------------------------------------
-- Who reads a record (the student-records function asks as the person)
-- ----------------------------------------------------------------------

/**
 * As the person asking: the students they can see (themself, or their children; never Family accounts), oldest first
 * (by birthday, else by class), and for p_student (or the oldest) the link to the school's system, if there is one,
 * with the school's grade scale, the alert line and which system the school uses (its name and the families' portal).
 * The student-records function reads the record itself.
 */
create function public.student_record_access(p_student uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare who jsonb; pick uuid; link sis_students;
begin
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'firstName', p.first_name, 'lastName', p.last_name, 'grade', p.grade,
           'gradeLabel', app.grade_label(p.grade), 'photoPath', p.avatar_url, 'birthday', d.birthday)
           order by coalesce(d.birthday, make_date(p.class_of - 18, 9, 1)) nulls last, p.first_name, p.id), '[]'::jsonb)
    into who
  from profiles p left join student_details d on d.student_id = p.id
  where p.school_role = 'student'
    and (p.id = auth.uid() or p.id in (select g.student_id from guardians g where g.guardian_id = auth.uid()))
    and app.reads_student_record(p.id);

  if p_student is not null and not app.reads_student_record(p_student) then
    raise exception 'You can only see your own or your children''s records.' using errcode = '42501';
  end if;
  pick := coalesce(p_student, (who->0->>'id')::uuid);
  select * into link from sis_students where student_id = pick;

  return jsonb_build_object(
    'students', who,
    'studentId', pick,
    'birthday', (select birthday from student_details where student_id = pick),
    'scale', coalesce(nullif(app.setting('grade_scale'), '')::jsonb, '[]'::jsonb),
    'below', app.grade_alert_below(),
    'system', app.student_system(),
    'link', case when link.student_id is null then null else jsonb_build_object('sisId', link.sis_id, 'source', link.source) end);
end $$;

-- ----------------------------------------------------------------------
-- Stand-ins for app versions from before live reads
-- ----------------------------------------------------------------------
-- Phones that haven't updated yet still ask for student_record, student_course and student_alerts. They get the
-- students with no record (so the app says the grades aren't here yet and offers the family portal), no alerts, and
-- for a class a note to update the app. Drop them once no installed version asks (ROADMAP).

/** Stand-in for older app versions: the students the person can see, as student_record_access decides, with no record. */
create function public.student_record(p_student uuid default null) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('students', a->'students', 'studentId', a->'studentId', 'scale', a->'scale', 'record', null)
  from (select public.student_record_access(p_student) as a) x
$$;

/** Stand-in for older app versions: a class's grades are read live now, through the updated app. */
create function public.student_course(p_course uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  raise exception 'Update the app to see this class''s grades.';
end $$;

/** Stand-in for older app versions: no alerts (the updated app reads them live). */
create function public.student_alerts(p_student uuid default null) returns jsonb
language sql stable security definer set search_path = public as $$ select null::jsonb $$;

revoke all on function public.student_record(uuid), public.student_course(uuid), public.student_alerts(uuid) from public, anon;
grant execute on function public.student_record(uuid), public.student_course(uuid), public.student_alerts(uuid) to authenticated, service_role;

-- ----------------------------------------------------------------------
-- Links and class sections (the roster sync, with the service role)
-- ----------------------------------------------------------------------

/**
 * Service role only: links students in the school's system to their profiles:
 *   { source, full?, students: [{ sisId, profileId?, firstName, lastName, birthday?, sample? }] }
 * matched by app.sis_match (the link made before from the same system, the profile id given, or a unique name and
 * birthday). The ones it can't match come back in "unmatched", never guessed. A student linked to another id or another
 * system before is moved to this one, and their alerts start over. `full` (the nightly roster sync, with every student
 * the system has) also removes this system's links to students it no longer sends; it refuses an empty list.
 * `sample` (a made-up record) is only for source 'sample'.
 */
create function public.sis_link(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare src text := p->>'source'; s jsonb; who uuid; done int := 0; missed jsonb := '[]'::jsonb; seen text[] := '{}';
        removed int := 0;
begin
  if src is null or src !~ '^[a-z][a-z0-9_]{0,31}$' then raise exception 'Say which system it comes from (source).'; end if;
  if (p->>'full')::boolean and coalesce(jsonb_array_length(p->'students'), 0) = 0 then
    raise exception 'No students came from the system; nothing was changed.';
  end if;
  for s in select * from jsonb_array_elements(coalesce(p->'students', '[]'::jsonb)) loop
    if s->'sample' is not null and src <> 'sample' then raise exception 'Only sample records are kept; real ones are read live.'; end if;
    if nullif(s->>'sisId', '') is null then raise exception 'Each student needs their id in the system (sisId).'; end if;
    seen := seen || (s->>'sisId');
    who := app.sis_match(s || jsonb_build_object('source', src));
    if who is null then
      missed := missed || jsonb_build_object('sisId', s->>'sisId', 'name', trim(concat_ws(' ', s->>'firstName', s->>'lastName')));
      continue;
    end if;
    -- Alerts were kept by the old system's ids, which mean nothing in the new one.
    delete from sis_alerts_sent a where a.student_id = who
      and exists (select 1 from sis_students l where l.student_id = who and (l.source <> src or l.sis_id <> s->>'sisId'));
    insert into sis_students (student_id, sis_id, source, sample)
    values (who, s->>'sisId', src, s->'sample')
    on conflict (student_id) do update set sis_id = excluded.sis_id, source = excluded.source, sample = excluded.sample,
      -- A new link starts over: what's already missing or low then counts as told.
      linked_at = case when sis_students.sis_id = excluded.sis_id and sis_students.source = excluded.source then sis_students.linked_at else now() end,
      alerts_from = case when sis_students.sis_id = excluded.sis_id and sis_students.source = excluded.source then sis_students.alerts_from end;
    done := done + 1;
  end loop;
  if (p->>'full')::boolean then
    delete from sis_alerts_sent a using sis_students l
    where l.student_id = a.student_id and l.source = src and not (l.sis_id = any(seen));
    delete from sis_students where source = src and not (sis_id = any(seen));
    get diagnostics removed = row_count;
  end if;
  return jsonb_build_object('students', done, 'unmatched', missed, 'removed', removed);
end $$;

/**
 * Service role only (scripts/student_system.mjs, once a school has moved to another system and its first sync has
 * linked the students): retires every other system's class sections and links. Their sections ('<source>:<id>') are
 * emptied and lose their teacher, keeping their history (delete them in Admin portal → Classes once nobody needs it);
 * links to students the new system didn't send are removed with their alerts. Sample links and sections made by hand
 * are never touched. Returns how many sections and links it retired.
 */
create function public.sis_retire_source(p_keep text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare n_sections int; n_links int;
begin
  if p_keep is null or p_keep !~ '^[a-z][a-z0-9_]{0,31}$' or p_keep = 'sample' then raise exception 'Say which system the school uses now.'; end if;
  -- A synced section's id is '<source>:<id>'; ones made by hand have no source in front.
  delete from roster_members m using rosters r where r.id = m.roster_id and r.kind = 'section'
    and r.id ~ '^[a-z][a-z0-9_]{0,31}:' and split_part(r.id, ':', 1) not in (p_keep, 'sample');
  update rosters set lead_id = null where kind = 'section' and lead_id is not null
    and id ~ '^[a-z][a-z0-9_]{0,31}:' and split_part(id, ':', 1) not in (p_keep, 'sample');
  select count(*) into n_sections from rosters where kind = 'section'
    and id ~ '^[a-z][a-z0-9_]{0,31}:' and split_part(id, ':', 1) not in (p_keep, 'sample');
  delete from sis_alerts_sent a using sis_students l where l.student_id = a.student_id and l.source not in (p_keep, 'sample');
  delete from sis_students where source not in (p_keep, 'sample');
  get diagnostics n_links = row_count;
  return jsonb_build_object('sections', n_sections, 'links', n_links);
end $$;

/**
 * Service role only (the nightly roster sync): the school system's class sections, each with its teacher (by email)
 * and its students (by their id in that system, through the links sis_link made):
 *   { source, sections: [{ sisId, name, teacherEmail?, students: [sisId…] }] }
 * It refuses an empty list, so a failed read of the system never empties every class.
 * Each is the section '<source>:<sisId>', so sections made by hand (Admin portal → Classes) are never touched. A synced
 * section the system no longer sends is emptied and loses its teacher; its history stays. Returns how many it saved,
 * and the teacher emails and student ids it couldn't match.
 */
create function public.sis_roster_import(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare src text := p->>'source'; s jsonb; rid text; lead uuid; kids text[]; ids text[] := '{}';
        done int := 0; no_teacher jsonb := '[]'::jsonb; no_student jsonb := '[]'::jsonb; gone int;
begin
  if src is null or src !~ '^[a-z][a-z0-9_]{0,31}$' then raise exception 'Say which system it comes from (source).'; end if;
  if jsonb_typeof(p->'sections') is distinct from 'array' or jsonb_array_length(p->'sections') = 0 then
    raise exception 'No class sections came from the system; nothing was changed.';
  end if;
  for s in select * from jsonb_array_elements(p->'sections') loop
    if nullif(s->>'sisId', '') is null or nullif(trim(s->>'name'), '') is null then raise exception 'Each section needs its id and name.'; end if;
    rid := src || ':' || (s->>'sisId');
    ids := ids || rid;
    lead := null;
    if nullif(s->>'teacherEmail', '') is not null then
      select pp.id into lead from profile_private pp
      where lower(pp.email) = lower(s->>'teacherEmail') and app.is_staff(pp.id) limit 1;
      if lead is null then no_teacher := no_teacher || to_jsonb(s->>'teacherEmail'); end if;
    end if;
    select coalesce(array_agg(x), '{}') into kids from jsonb_array_elements_text(coalesce(s->'students', '[]'::jsonb)) x;

    insert into rosters (id, kind, name, lead_id) values (rid, 'section', left(trim(s->>'name'), 100), lead)
    on conflict (id) do update set name = excluded.name, lead_id = excluded.lead_id;
    delete from roster_members m where m.roster_id = rid
      and m.profile_id not in (select l.student_id from sis_students l where l.source = src and l.sis_id = any(kids));
    insert into roster_members (roster_id, profile_id)
      select rid, l.student_id from sis_students l where l.source = src and l.sis_id = any(kids)
    on conflict do nothing;
    no_student := no_student || (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from unnest(kids) x
                                 where not exists (select 1 from sis_students l where l.source = src and l.sis_id = x));
    done := done + 1;
  end loop;

  -- Sections the system no longer sends: emptied, no teacher.
  delete from roster_members m using rosters r
  where r.id = m.roster_id and r.kind = 'section' and left(r.id, length(src) + 1) = src || ':' and not (r.id = any(ids));
  update rosters set lead_id = null
  where kind = 'section' and left(id, length(src) + 1) = src || ':' and not (id = any(ids)) and lead_id is not null;
  select count(*) into gone from rosters where kind = 'section' and left(id, length(src) + 1) = src || ':' and not (id = any(ids));

  return jsonb_build_object('sections', done, 'gone', gone,
    'unmatchedTeachers', (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from jsonb_array_elements(no_teacher) x),
    'unmatchedStudents', (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from jsonb_array_elements(no_student) x));
end $$;

-- ----------------------------------------------------------------------
-- Missing work and grade alerts (keys only)
-- ----------------------------------------------------------------------

/**
 * Service role only (the student-records function's hourly sweep): what's true now for each student, by the school
 * system's ids:
 *   { students: [{ studentId, schoolYear, missing: [{ courseId, course, itemId, title, dueOn }],
 *                  courses: [{ courseId, course, average, letter }] }] }
 * Tells each student and their parents once about each newly missing piece of work, and once when a class drops below
 * the grade_alert_below line (again only after it has come back up). The first sweep after a student is linked counts
 * what's already missing or low as told, so nobody gets a pile of old news. Returns how many alerts went out.
 */
create function public.sis_alerts_send(p jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare s jsonb; x jsonb; who uuid; yr text; fresh boolean; first text; data jsonb; n int := 0;
        below numeric := app.grade_alert_below();
begin
  for s in select * from jsonb_array_elements(coalesce(p->'students', '[]'::jsonb)) loop
    who := (s->>'studentId')::uuid;
    select alerts_from is null into fresh from sis_students where student_id = who;
    if not found then continue; end if;
    yr := coalesce(s->>'schoolYear', app.school_year_end()::text);
    select first_name into first from profiles where id = who;
    data := jsonb_build_object('studentRecord', who);

    -- A class back at or above the line can alert again if it drops later.
    delete from sis_alerts_sent t where t.student_id = who and t.kind = 'low'
      and not exists (select 1 from jsonb_array_elements(coalesce(s->'courses', '[]'::jsonb)) c
                      where yr || ':' || (c->>'courseId') = t.course_key and (c->>'average')::numeric < below);

    for x in select * from jsonb_array_elements(coalesce(s->'missing', '[]'::jsonb)) loop
      insert into sis_alerts_sent (student_id, kind, course_key, item_key)
      values (who, 'missing', yr || ':' || (x->>'courseId'), x->>'itemId') on conflict do nothing;
      if found and not fresh then
        perform app.notify_user(who, '📌 Missing in ' || (x->>'course') || ': ' || (x->>'title'),
          'It was due ' || to_char((x->>'dueOn')::date, 'Dy, Mon FMDD') || '.', data);
        perform app.notify_parents(who, '📌 ' || coalesce(first, 'Your child') || ': missing in ' || (x->>'course'),
          (x->>'title') || ', due ' || to_char((x->>'dueOn')::date, 'Dy, Mon FMDD') || '.', data);
        n := n + 1;
      end if;
    end loop;

    for x in select c from jsonb_array_elements(coalesce(s->'courses', '[]'::jsonb)) c where (c->>'average')::numeric < below loop
      insert into sis_alerts_sent (student_id, kind, course_key, item_key)
      values (who, 'low', yr || ':' || (x->>'courseId'), '') on conflict do nothing;
      if found and not fresh then
        perform app.notify_user(who, '📉 ' || (x->>'course') || ' is at ' || round((x->>'average')::numeric) || '%',
          'Below ' || round(below) || '%. Ask your teacher how to bring it up.', data);
        perform app.notify_parents(who, '📉 ' || coalesce(first, 'Your child') || ': ' || (x->>'course') || ' is at ' || round((x->>'average')::numeric) || '%',
          'Below ' || round(below) || '%' || coalesce(' (' || (x->>'letter') || ')', '') || '.', data);
        n := n + 1;
      end if;
    end loop;

    update sis_students set alerts_from = coalesce(alerts_from, now()) where student_id = who;
  end loop;
  return n;
end $$;

/**
 * Service role only: whether the alert sweep should run now. Anyone can wake the student-records function, so this
 * keeps it to once in 50 minutes however often it's called (each sweep reads every linked student's record).
 */
create function public.sis_sweep_start() returns boolean
language plpgsql security definer set search_path = public as $$
declare last text;
begin
  insert into app.settings values ('sis_swept_at', '') on conflict (key) do nothing;
  select value into last from app.settings where key = 'sis_swept_at' for update;
  if nullif(last, '') is not null and last::timestamptz > now() - interval '50 minutes' then return false; end if;
  update app.settings set value = now()::text where key = 'sis_swept_at';
  return true;
end $$;

/**
 * Service role only: the school's system when its nightly roster sync should run now, else null (no system set, or it
 * ran in the last 20 hours: anyone can wake the function). p_force (scripts/student_system.mjs) runs it anyway.
 */
create function public.sis_sync_start(p_force boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare last text; sys jsonb := app.student_system();
begin
  if sys is null then return null; end if;
  insert into app.settings values ('sis_synced_at', '') on conflict (key) do nothing;
  select value into last from app.settings where key = 'sis_synced_at' for update;
  if not p_force and nullif(last, '') is not null and last::timestamptz > now() - interval '20 hours' then return null; end if;
  update app.settings set value = now()::text where key = 'sis_synced_at';
  return sys;
end $$;

/** pg_cron: wakes the student-records function's alert sweep (hourly) or roster sync (nightly). */
create function app.kick_student_records(p_action text) returns void
language plpgsql security definer set search_path = public as $$
declare url text := app.setting('functions_url');
begin
  if url is null or p_action not in ('sweep', 'sync') then return; end if;
  perform net.http_post(url := url || '/student-records', body := jsonb_build_object('action', p_action),
    headers := '{"Content-Type": "application/json"}'::jsonb);
end $$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('student-alerts', '20 * * * *', $c$select app.kick_student_records('sweep')$c$);
    -- 2:40 a.m. Central in winter, 3:40 in summer: class changes made during the day are in by morning.
    perform cron.schedule('student-roster-sync', '40 8 * * *', $c$select app.kick_student_records('sync')$c$);
  end if;
end $$;

revoke all on function public.student_record_access(uuid) from public, anon;
grant execute on function public.student_record_access(uuid) to authenticated, service_role;
revoke all on function public.sis_link(jsonb), public.sis_roster_import(jsonb), public.sis_alerts_send(jsonb),
  public.sis_sweep_start(), public.sis_sync_start(boolean), public.sis_retire_source(text), public.sis_system_set(jsonb),
  public.sis_system_get(), app.student_system(), app.kick_student_records(text) from public, anon, authenticated;
grant execute on function public.sis_link(jsonb), public.sis_roster_import(jsonb), public.sis_alerts_send(jsonb),
  public.sis_sweep_start(), public.sis_sync_start(boolean), public.sis_retire_source(text), public.sis_system_set(jsonb),
  public.sis_system_get(), app.student_system(), app.kick_student_records(text) to service_role;
