-- Ask the Teacher for parents: a conversation between a child's parents and one of the child's teachers (a teacher who
-- leads one of the child's class sections, app.teaches), about that child. Both parents (guardians, never Family
-- accounts) and the teacher write, and either side starts it, so it works for children without a login too. The child
-- isn't in it and doesn't see it; the child's own conversation with the teacher (teacher_threads) stays as it is, and
-- parents still read that one. Admins with messages.review read these as they read students'. Each person keeps their
-- own read mark (there may be two parents). Parents' notes in the Folder (parent_notes) stay as they are.

create table public.family_threads (
  id              uuid primary key default gen_random_uuid(),
  student_id      uuid not null references public.profiles (id) on delete cascade,
  teacher_id      uuid not null references public.profiles (id) on delete cascade,
  last_message_at timestamptz,
  created_at      timestamptz not null default now(),
  unique (student_id, teacher_id),
  check (student_id <> teacher_id)
);

create table public.family_messages (
  id         uuid primary key default gen_random_uuid(),
  thread_id  uuid not null references public.family_threads (id) on delete cascade,
  author_id  uuid references public.profiles (id) on delete set null,
  body       text not null check (char_length(trim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index on public.family_messages (thread_id, created_at);

create table public.family_thread_reads (
  thread_id uuid not null references public.family_threads (id) on delete cascade,
  user_id   uuid not null references public.profiles (id) on delete cascade,
  read_at   timestamptz not null default now(),
  primary key (thread_id, user_id)
);

/** The child's parents and the teacher, and admins with messages.review: never the child, Family accounts or other staff. */
create function app.reads_family_thread(s uuid, t uuid, u uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public as $$
  select u = t or app.is_guardian_of(s, u) or app.has_permission('messages.review', u)
$$;

/** Who writes in it: the teacher and the child's parents, while the teacher still teaches the child. */
create function app.writes_family_thread(s uuid, t uuid, u uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public as $$
  select (u = t or app.is_guardian_of(s, u)) and app.teaches(t, s)
$$;

/** The child's parents' names, for the teacher's side ("Carmen Rivera and Luis Rivera"). */
create function app.family_names(s uuid) returns text
language sql stable security definer set search_path = public as $$
  select string_agg(trim(p.first_name || ' ' || p.last_name), ' and ' order by p.first_name)
  from guardians g join profiles p on p.id = g.guardian_id where g.student_id = s and not app.is_family(p.id)
$$;

alter table public.family_threads enable row level security;
alter table public.family_messages enable row level security;
alter table public.family_thread_reads enable row level security;
create policy "the parents, the teacher and reviewers" on public.family_threads for select to authenticated
  using (app.reads_family_thread(student_id, teacher_id));
create policy "the parents, the teacher and reviewers" on public.family_messages for select to authenticated
  using (exists (select 1 from family_threads t where t.id = thread_id and app.reads_family_thread(t.student_id, t.teacher_id)));
create policy "their own" on public.family_thread_reads for select to authenticated using (user_id = auth.uid());
grant select on public.family_threads, public.family_messages, public.family_thread_reads to authenticated;
revoke insert, update, delete on public.family_threads, public.family_messages, public.family_thread_reads from anon, authenticated;
grant all on public.family_threads, public.family_messages, public.family_thread_reads to service_role;
alter publication supabase_realtime add table public.family_threads, public.family_messages;

/**
 * Write in the conversation between a child's parents and one of the child's teachers (started on the first message,
 * by either side). Everyone else in it is told: the teacher, the child's parents (the other parent too).
 */
create function public.family_send(p_student uuid, p_teacher uuid, p_body text) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); th uuid; sent timestamptz; child text; who uuid;
begin
  if me = p_teacher then
    if not app.teaches(p_teacher, p_student) then
      raise exception 'You can message the families of the students in your classes.' using errcode = '42501';
    end if;
    if app.family_names(p_student) is null then raise exception 'This student''s parents aren''t in the app yet.'; end if;
  elsif app.is_guardian_of(p_student, me) then
    if not app.teaches(p_teacher, p_student) then
      raise exception 'You can message the teachers of your child''s classes.' using errcode = '42501';
    end if;
  else
    raise exception 'Only the child''s parents and the teacher write here.' using errcode = '42501';
  end if;
  if nullif(trim(p_body), '') is null then raise exception 'Write a message first.'; end if;

  insert into family_threads (student_id, teacher_id) values (p_student, p_teacher) on conflict (student_id, teacher_id) do nothing;
  select id into th from family_threads where student_id = p_student and teacher_id = p_teacher for update;
  insert into family_messages (thread_id, author_id, body) values (th, me, trim(p_body)) returning created_at into sent;
  update family_threads set last_message_at = sent where id = th;
  insert into family_thread_reads (thread_id, user_id, read_at) values (th, me, sent)
    on conflict (thread_id, user_id) do update set read_at = excluded.read_at;

  select first_name into child from profiles where id = p_student;
  for who in select p_teacher union select g.guardian_id from guardians g where g.student_id = p_student and not app.is_family(g.guardian_id) loop
    if who <> me then
      perform app.notify_user(who, '✉️ ' || app.short_name(me) || ' · about ' || child, left(trim(p_body), 140),
        jsonb_build_object('familyThreadId', th));
    end if;
  end loop;
  return th;
end $$;

/** A parent or the teacher has read the conversation up to now. */
create function public.family_thread_read(p_thread uuid) returns void
language sql security definer set search_path = public as $$
  insert into family_thread_reads (thread_id, user_id)
  select t.id, auth.uid() from family_threads t
  where t.id = p_thread and (t.teacher_id = auth.uid() or app.is_guardian_of(t.student_id))
  on conflict (thread_id, user_id) do update set read_at = now()
$$;

/**
 * The parent–teacher conversations this person can read: their own (as a parent or the teacher), or all of them
 * (messages.review); `p_student` narrows to one child. Unread is for the person's own read mark.
 */
create function public.family_conversations(p_student uuid default null)
returns table (id uuid, student_id uuid, student_name text, teacher_id uuid, teacher_name text, parents text,
               last_message_at timestamptz, last_body text, last_from_teacher boolean, unread boolean)
language sql stable security definer set search_path = public as $$
  select t.id, t.student_id, trim(s.first_name || ' ' || s.last_name), t.teacher_id, trim(p.first_name || ' ' || p.last_name),
         app.family_names(t.student_id), t.last_message_at, lm.body, lm.author_id = t.teacher_id,
         (auth.uid() = t.teacher_id or app.is_guardian_of(t.student_id)) and t.last_message_at > coalesce(r.read_at, '-infinity')
  from family_threads t join profiles s on s.id = t.student_id join profiles p on p.id = t.teacher_id
  left join family_thread_reads r on r.thread_id = t.id and r.user_id = auth.uid()
  left join lateral (select m.body, m.author_id from family_messages m where m.thread_id = t.id order by m.created_at desc limit 1) lm on true
  where app.reads_family_thread(t.student_id, t.teacher_id) and (p_student is null or t.student_id = p_student)
    and t.last_message_at is not null
  order by t.last_message_at desc
$$;

/** For a teacher: the students in the class sections they lead whose parents are in the app, to write to them. */
create function public.family_contacts()
returns table (student_id uuid, student_name text, grade int, classes text, parents text)
language sql stable security definer set search_path = public as $$
  select p.id, trim(p.first_name || ' ' || p.last_name), p.grade, string_agg(distinct r.name, ', ' order by r.name), app.family_names(p.id)
  from rosters r join roster_members m on m.roster_id = r.id join profiles p on p.id = m.profile_id
  where r.kind = 'section' and r.lead_id = auth.uid() and app.is_staff() and p.school_role = 'student' and p.id <> auth.uid()
    and app.family_names(p.id) is not null
  group by p.id, p.first_name, p.last_name, p.grade
  order by p.last_name, p.first_name
$$;

/** One conversation, if this person can read it: the child, the teacher, the parents, whether they can write, the messages. */
create function public.family_thread(p_thread uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', t.id, 'studentId', t.student_id, 'teacherId', t.teacher_id,
    'studentName', trim(s.first_name || ' ' || s.last_name), 'teacherName', trim(p.first_name || ' ' || p.last_name),
    'parents', app.family_names(t.student_id),
    'canWrite', app.writes_family_thread(t.student_id, t.teacher_id),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'authorId', m.author_id,
        'authorName', coalesce(trim(a.first_name || ' ' || a.last_name), 'Someone'), 'fromTeacher', m.author_id = t.teacher_id,
        'body', m.body, 'createdAt', m.created_at) order by m.created_at)
      from family_messages m left join profiles a on a.id = m.author_id where m.thread_id = t.id), '[]'::jsonb))
  from family_threads t join profiles s on s.id = t.student_id join profiles p on p.id = t.teacher_id
  where t.id = p_thread and app.reads_family_thread(t.student_id, t.teacher_id)
$$;

/** The conversation between this child's parents and teacher (started on the first message), to open it from a list. */
create function public.family_thread_for(p_student uuid, p_teacher uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select id from family_threads where student_id = p_student and teacher_id = p_teacher
    and app.reads_family_thread(student_id, teacher_id)
$$;

/**
 * "Needs you today" (migration 066) with one more count: conversations with parents that have something new for the
 * teacher (`parentMessages`, src/info/needsYou.ts).
 */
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

revoke all on function app.reads_family_thread(uuid, uuid, uuid), app.writes_family_thread(uuid, uuid, uuid), app.family_names(uuid) from public, anon;
grant execute on function app.reads_family_thread(uuid, uuid, uuid), app.writes_family_thread(uuid, uuid, uuid), app.family_names(uuid)
  to authenticated, service_role;
revoke all on function public.family_send(uuid, uuid, text), public.family_thread_read(uuid), public.family_conversations(uuid),
  public.family_contacts(), public.family_thread(uuid), public.family_thread_for(uuid, uuid) from public, anon;
grant execute on function public.family_send(uuid, uuid, text), public.family_thread_read(uuid), public.family_conversations(uuid),
  public.family_contacts(), public.family_thread(uuid), public.family_thread_for(uuid, uuid) to authenticated, service_role;
