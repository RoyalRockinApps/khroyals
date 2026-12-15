-- College counseling, more: scholarships and grants for the students they're for, each high schooler's progress for the
-- counselors, and a ready-made College counselor role.
--
-- Scholarships and grants (college_opportunities) leave the Dates list for their own: an amount, a deadline, and who
-- it's for (some of 9th–12th grade, or students the counselor picks). Only those students, their parents (never Family
-- accounts) and the counselors see one. Saving with "tell them" notifies the students (with a login) and their parents.
-- A student marks one applied or won (college_opportunity_marks; winning tells the counselors), read like their plan.
-- college_progress gives the counselors each 9th–12th grader's steps this year, steps left from earlier years, what
-- they applied for and won, and transcripts waiting. The College counselor role holds College counseling
-- (college.manage); directors give it to one or more faculty in Admins & roles.

insert into public.admin_roles (id, name, description, permissions) values
  ('counselor', 'College counselor',
   'Keeps College & Career: test dates, scholarships and grants, each grade''s checklist, every high schooler''s progress, and transcript requests.',
   array['college.manage'])
on conflict (id) do nothing;

create table public.college_opportunities (
  id           uuid primary key default gen_random_uuid(),
  kind         text not null check (kind in ('scholarship', 'grant')),
  title        text not null check (char_length(trim(title)) between 1 and 120),
  amount       text not null default '' check (char_length(amount) <= 60),   -- as written: "$1,000", "Up to $5,000", "Full tuition"
  deadline     date not null,
  link         text check (link ~ '^https://' and char_length(link) <= 500),
  details      text not null default '' check (char_length(details) <= 1000),
  grades       int[] not null default array[9, 10, 11, 12] check (cardinality(grades) between 1 and 4 and grades <@ array[9, 10, 11, 12]),
  for_students boolean not null default false,                                -- only the students picked, not the grades
  created_by   uuid references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now()
);
create index on public.college_opportunities (deadline);

create table public.college_opportunity_students (
  opportunity_id uuid not null references public.college_opportunities (id) on delete cascade,
  student_id     uuid not null references public.profiles (id) on delete cascade,
  primary key (opportunity_id, student_id)
);
create index on public.college_opportunity_students (student_id);

create table public.college_opportunity_marks (
  opportunity_id uuid not null references public.college_opportunities (id) on delete cascade,
  student_id     uuid not null references public.profiles (id) on delete cascade,
  status         text not null check (status in ('applied', 'awarded')),
  updated_at     timestamptz not null default now(),
  primary key (opportunity_id, student_id)
);
create index on public.college_opportunity_marks (student_id);

/** Whether a scholarship or grant is for student `s`: a 9th–12th grader in its grades, or one of the students picked. */
create function app.opportunity_for(o uuid, s uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from college_opportunities c join profiles p on p.id = s
    where c.id = o and p.school_role = 'student' and p.grade between 9 and 12
      and case when c.for_students then exists (select 1 from college_opportunity_students x where x.opportunity_id = c.id and x.student_id = s)
               else p.grade = any (c.grades) end)
$$;

/** Who sees a scholarship or grant: the students it's for, their parents (never Family accounts) and the counselors. */
create function app.sees_opportunity(o uuid, u uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public as $$
  select app.has_permission('college.manage', u) or app.opportunity_for(o, u)
    or (not app.is_family(u) and exists (select 1 from guardians g where g.guardian_id = u and app.opportunity_for(o, g.student_id)))
$$;

alter table public.college_opportunities enable row level security;
alter table public.college_opportunity_students enable row level security;
alter table public.college_opportunity_marks enable row level security;
create policy "the students it's for, their parents and the counselors" on public.college_opportunities for select to authenticated
  using (app.sees_opportunity(id));
create policy "the counselors" on public.college_opportunity_students for select to authenticated using (app.has_permission('college.manage'));
create policy "the student, their parents and the counselors" on public.college_opportunity_marks for select to authenticated
  using (app.reads_college_plan(student_id));
grant select on public.college_opportunities, public.college_opportunity_students, public.college_opportunity_marks to authenticated;
revoke insert, update, delete on public.college_opportunities, public.college_opportunity_students, public.college_opportunity_marks from anon, authenticated;
grant all on public.college_opportunities, public.college_opportunity_students, public.college_opportunity_marks to service_role;

-- The scholarships already on the Dates list move over (for every high schooler, as they were), and Dates keeps tests
-- and college events.
insert into public.college_opportunities (id, kind, title, deadline, link, details, created_by, created_at)
select id, 'scholarship', title, day, link, details, created_by, created_at from public.college_dates where kind = 'scholarship';
delete from public.college_dates where kind = 'scholarship';
alter table public.college_dates drop constraint college_dates_kind_check;
alter table public.college_dates add constraint college_dates_kind_check check (kind in ('test', 'event'));

create or replace function public.college_date_save(p_id uuid, p_kind text, p_title text, p_day date, p_register_by date default null,
  p_link text default null, p_details text default '') returns uuid
language plpgsql security definer set search_path = public as $$
declare did uuid; url text := nullif(trim(coalesce(p_link, '')), '');
begin
  perform app.require_permission('college.manage');
  if p_kind = 'scholarship' then raise exception 'Scholarships have their own list now: update the app to add one under Scholarships.'; end if;
  if p_kind is null or p_kind not in ('test', 'event') then raise exception 'Choose a test or an event.'; end if;
  if coalesce(trim(p_title), '') = '' then raise exception 'Name it, like "ACT".'; end if;
  if p_day is null then raise exception 'Pick the day.'; end if;
  if p_register_by is not null and p_register_by > p_day then raise exception 'Registration closes before the test.'; end if;
  if url is not null and url !~ '^https://' then raise exception 'Links start with https://.'; end if;
  if p_id is null then
    insert into college_dates (kind, title, day, register_by, link, details, created_by)
    values (p_kind, trim(p_title), p_day, p_register_by, url, trim(coalesce(p_details, '')), auth.uid()) returning id into did;
  else
    update college_dates set kind = p_kind, title = trim(p_title), day = p_day, register_by = p_register_by, link = url,
      details = trim(coalesce(p_details, '')) where id = p_id returning id into did;
    if did is null then raise exception 'That date is gone.'; end if;
  end if;
  return did;
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- The counselors post scholarships and grants
-- ---------------------------------------------------------------------------------------------------------------

/**
 * A counselor adds or changes a scholarship or grant: for some of 9th–12th grade (`p_grades`), or only the students in
 * `p_students`. With `p_tell` the students it's for (with a login) are notified, and their parents once each.
 */
create function public.college_opportunity_save(p_id uuid, p_kind text, p_title text, p_deadline date, p_amount text default '',
  p_link text default null, p_details text default '', p_grades int[] default null, p_students uuid[] default null,
  p_tell boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  oid uuid; url text := nullif(trim(coalesce(p_link, '')), ''); picked boolean := cardinality(coalesce(p_students, '{}'::uuid[])) > 0;
  gs int[] := coalesce(p_grades, array[9, 10, 11, 12]); o college_opportunities%rowtype; what text; line text; r record;
begin
  perform app.require_permission('college.manage');
  if p_kind is null or p_kind not in ('scholarship', 'grant') then raise exception 'Choose a scholarship or a grant.'; end if;
  if coalesce(trim(p_title), '') = '' then raise exception 'Name it, like "Rotary Club Scholarship".'; end if;
  if p_deadline is null then raise exception 'Pick the deadline.'; end if;
  if p_id is null and p_deadline < app.school_today() then raise exception 'Pick a deadline that hasn''t passed.'; end if;
  if char_length(trim(coalesce(p_amount, ''))) > 60 then raise exception 'Keep the amount short, like "$1,000".'; end if;
  if url is not null and url !~ '^https://' then raise exception 'Links start with https://.'; end if;
  if picked then
    if exists (select 1 from unnest(p_students) x where not app.college_student(x)) then raise exception 'Pick 9th to 12th graders.'; end if;
    gs := array[9, 10, 11, 12];
  elsif cardinality(gs) = 0 or not gs <@ array[9, 10, 11, 12] then
    raise exception 'Pick who it''s for: 9th to 12th grades, or students.';
  end if;
  gs := array(select distinct g from unnest(gs) g order by g);

  if p_id is null then
    insert into college_opportunities (kind, title, amount, deadline, link, details, grades, for_students, created_by)
    values (p_kind, trim(p_title), trim(coalesce(p_amount, '')), p_deadline, url, trim(coalesce(p_details, '')), gs, picked, auth.uid())
    returning * into o;
  else
    update college_opportunities set kind = p_kind, title = trim(p_title), amount = trim(coalesce(p_amount, '')), deadline = p_deadline,
      link = url, details = trim(coalesce(p_details, '')), grades = gs, for_students = picked
    where id = p_id returning * into o;
    if o.id is null then raise exception 'That scholarship is gone.'; end if;
  end if;
  oid := o.id;
  delete from college_opportunity_students where opportunity_id = oid;
  if picked then
    insert into college_opportunity_students (opportunity_id, student_id) select distinct oid, x from unnest(p_students) x;
  end if;

  if coalesce(p_tell, false) then
    what := case when o.kind = 'grant' then 'grant' else 'scholarship' end;
    line := concat_ws(' · ', nullif(o.amount, ''), 'Due ' || to_char(o.deadline, 'Dy, Mon FMDD')) || '.';
    for r in select p.id from profiles p where not p.managed and app.opportunity_for(oid, p.id) loop
      perform app.notify_user(r.id, '🎓 New ' || what || ': ' || o.title, line, jsonb_build_object('collegeOpportunityId', oid));
    end loop;
    for r in select g.guardian_id as id, min(g.student_id::text)::uuid as child, string_agg(distinct p.first_name, ' and ') as names
             from guardians g join profiles p on p.id = g.student_id
             where app.opportunity_for(oid, g.student_id) and not app.is_family(g.guardian_id)
             group by g.guardian_id loop
      perform app.notify_user(r.id, '🎓 New ' || what || ' for ' || r.names || ': ' || o.title, line,
        jsonb_build_object('collegeOpportunityId', oid, 'childId', r.child));
    end loop;
  end if;
  return oid;
end $$;

create function public.college_opportunity_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform app.require_permission('college.manage');
  delete from college_opportunities where id = p_id;
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Students mark what they applied for and won
-- ---------------------------------------------------------------------------------------------------------------

/** A student marks a scholarship or grant on their list applied, won ('awarded'; the counselors are told) or neither (null). */
create function public.college_opportunity_mark(p_id uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare was text; o college_opportunities%rowtype; u uuid;
begin
  if not app.college_student() then raise exception 'College & Career is for 9th to 12th graders.' using errcode = '42501'; end if;
  if not app.opportunity_for(p_id, auth.uid()) then raise exception 'That scholarship isn''t on your list.'; end if;
  if p_status is not null and p_status not in ('applied', 'awarded') then raise exception 'Mark it applied or won.'; end if;
  select status into was from college_opportunity_marks where opportunity_id = p_id and student_id = auth.uid();
  if p_status is null then
    delete from college_opportunity_marks where opportunity_id = p_id and student_id = auth.uid();
    return;
  end if;
  insert into college_opportunity_marks (opportunity_id, student_id, status) values (p_id, auth.uid(), p_status)
  on conflict (opportunity_id, student_id) do update set status = excluded.status, updated_at = now();
  if p_status = 'awarded' and was is distinct from 'awarded' then
    select * into o from college_opportunities where id = p_id;
    for u in select app.permission_holders('college.manage') loop
      perform app.notify_user(u, '🎉 ' || app.checkin_name(auth.uid()) || ' won the ' || o.title,
        concat_ws(' · ', nullif(o.amount, ''), case when o.kind = 'grant' then 'Grant' else 'Scholarship' end) || '.',
        jsonb_build_object('collegeOpportunityId', o.id, 'counsel', true));
    end loop;
  end if;
end $$;

/**
 * The scholarships and grants for a student (theirs, or for a parent or counselor `p_student`), soonest deadline first,
 * with what the student marked. Null for anyone who can't read the student's plan.
 */
create function public.college_opportunities(p_student uuid default null) returns jsonb
language sql stable security definer set search_path = public as $$
  with who as (select coalesce(p_student, auth.uid()) as id)
  select case when app.reads_college_plan(w.id) then (
    select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'kind', o.kind, 'title', o.title, 'amount', o.amount, 'deadline', o.deadline,
      'link', o.link, 'details', o.details, 'status', m.status) order by o.deadline, o.title), '[]'::jsonb)
    from college_opportunities o left join college_opportunity_marks m on m.opportunity_id = o.id and m.student_id = w.id
    where app.opportunity_for(o.id, w.id)) end
  from who w
$$;

/** For the counselors: every scholarship and grant, who it's for, how many students that is, and who applied or won. */
create function public.college_opportunities_all() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform app.require_permission('college.manage');
  return (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'kind', o.kind, 'title', o.title, 'amount', o.amount, 'deadline', o.deadline,
      'link', o.link, 'details', o.details, 'grades', to_jsonb(o.grades), 'forStudents', o.for_students,
      'students', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', trim(p.first_name || ' ' || p.last_name), 'grade', p.grade)
                     order by p.last_name, p.first_name), '[]'::jsonb)
                   from college_opportunity_students x join profiles p on p.id = x.student_id where x.opportunity_id = o.id),
      'reach', (select count(*) from profiles p where app.opportunity_for(o.id, p.id)),
      'marks', (select coalesce(jsonb_agg(jsonb_build_object('studentId', p.id, 'name', trim(p.first_name || ' ' || p.last_name), 'grade', p.grade,
                  'status', m.status, 'at', m.updated_at) order by (m.status = 'awarded') desc, p.last_name, p.first_name), '[]'::jsonb)
                from college_opportunity_marks m join profiles p on p.id = m.student_id where m.opportunity_id = o.id))
    order by o.deadline, o.title), '[]'::jsonb)
    from college_opportunities o);
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Each high schooler's progress, for the counselors
-- ---------------------------------------------------------------------------------------------------------------

/**
 * Every 9th–12th grader: this year's checklist (done of total), steps left from earlier grades, scholarships and grants
 * applied for (won ones too) and won, transcripts waiting, when they last checked a step off, and whether they have a
 * login (only students with one check steps off).
 */
create function public.college_progress() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform app.require_permission('college.manage');
  return (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', trim(p.first_name || ' ' || p.last_name), 'grade', p.grade,
      'hasLogin', not p.managed,
      'done', (select count(*) from college_steps s join college_steps_done d on d.step_id = s.id and d.student_id = p.id where s.grade = p.grade),
      'total', (select count(*) from college_steps s where s.grade = p.grade),
      'behind', (select count(*) from college_steps s where s.grade < p.grade
                   and not exists (select 1 from college_steps_done d where d.step_id = s.id and d.student_id = p.id)),
      'applied', (select count(*) from college_opportunity_marks m where m.student_id = p.id),
      'awarded', (select count(*) from college_opportunity_marks m where m.student_id = p.id and m.status = 'awarded'),
      'waiting', (select count(*) from transcript_requests r where r.student_id = p.id and r.status = 'requested'),
      'lastDoneAt', (select max(d.done_at) from college_steps_done d where d.student_id = p.id))
    order by p.grade desc, p.last_name, p.first_name), '[]'::jsonb)
    from profiles p where p.school_role = 'student' and p.grade between 9 and 12);
end $$;

revoke all on function app.opportunity_for(uuid, uuid), app.sees_opportunity(uuid, uuid) from public, anon;
grant execute on function app.opportunity_for(uuid, uuid), app.sees_opportunity(uuid, uuid) to authenticated, service_role;
revoke all on function public.college_opportunity_save(uuid, text, text, date, text, text, text, int[], uuid[], boolean),
  public.college_opportunity_delete(uuid), public.college_opportunity_mark(uuid, text), public.college_opportunities(uuid),
  public.college_opportunities_all(), public.college_progress() from public, anon;
grant execute on function public.college_opportunity_save(uuid, text, text, date, text, text, text, int[], uuid[], boolean),
  public.college_opportunity_delete(uuid), public.college_opportunity_mark(uuid, text), public.college_opportunities(uuid),
  public.college_opportunities_all(), public.college_progress() to authenticated, service_role;
