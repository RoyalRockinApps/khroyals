-- Student schedules from a file (roadmap 16): a file could replace the schedule of a different student with the same
-- name. Matching is now one function, used by the preview the office reads before loading and by the load itself:
--   * a row can say which student it is by id (the app's own, which the preview hands back, or the student system's) or by
--     birthday, and a name that doesn't fit the id is refused;
--   * a grade that isn't one the school has is refused, never treated as blank;
--   * when more than one student fits, nobody's schedule changes.

/**
 * Each row matched to its student and checked: {good: [...], missed: [{line, student, reason}]}. Changes nothing. One query
 * over the whole file, with every name worked out once, so a full school's file is matched well inside the time limit.
 */
create function app.schedule_match(p_rows jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare result jsonb;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'The file has no schedule rows.'; end if;
  if jsonb_array_length(p_rows) > 5000 then raise exception 'Load up to 5,000 rows at a time.'; end if;
  with cells as materialized (
    select o as ord, x->'line' as line, coalesce(x->>'student', '') as student, app.norm_name(x->>'student') as n,
           trim(coalesce(x->>'id', '')) as ref, trim(coalesce(x->>'grade', '')) as gt,
           case when x->>'birthday' ~ '^\d{4}-\d{2}-\d{2}$' then (x->>'birthday')::date end as born,
           (select array_agg(distinct d::int order by d::int) from jsonb_array_elements_text(case when jsonb_typeof(x->'weekdays') = 'array'
             then x->'weekdays' else '[]' end) d where d ~ '^[1-5]$') as days,
           app.schedule_time(x->>'start') as t1, app.schedule_time(x->>'end') as t2,
           trim(coalesce(x->>'activity', '')) as what, trim(coalesce(x->>'place', '')) as place, trim(coalesce(x->>'with', '')) as who
    from jsonb_array_elements(p_rows) with ordinality as t(x, o)
  ), r as materialized (
    select c.*, case when gt ~ '^-?[0-9]{1,2}$' and gt::int between -3 and 12 then gt::int end as gr from cells c
  ), kids as materialized (
    select p.id, p.grade, app.norm_name(p.first_name || p.last_name) as n, d.birthday
    from profiles p left join student_details d on d.student_id = p.id where p.school_role = 'student'
  ), refs as (   -- the app's own id, or the student system's
    select id::text as ref, id, n from kids union select s.sis_id, k.id, k.n from sis_students s join kids k on k.id = s.student_id
  ), by_id as (
    select r.ord, array_agg(distinct f.id) as ids, bool_and(f.n = r.n) as named from r join refs f on f.ref = r.ref group by r.ord
  ), by_name as (
    select r.ord, array_agg(k.id) as ids, array_agg(k.id) filter (where k.birthday = r.born) as born_ids,
           coalesce(bool_or(k.birthday <> r.born), false) as born_other
    from r join kids k on k.n = r.n where r.ref = '' and (r.gr is null or k.grade = r.gr) group by r.ord
  ), people as (
    select w.who, app.schedule_person(w.who) as staff from (select distinct who from r where who <> '') w
  ), matched as (
    select r.*, p.staff,
      case when r.ref <> '' then i.ids[1] when cardinality(m.ids) = 1 then m.ids[1] else m.born_ids[1] end as kid,
      case
        when trim(r.student) = '' then 'No student named'
        when r.gt <> '' and r.gr is null then 'Grade not understood'
        when r.ref <> '' and coalesce(cardinality(i.ids), 0) <> 1 then 'No student with that ID'
        when r.ref <> '' and not i.named then 'That ID is a student with another name'
        when r.ref <> '' then null
        when m.ids is null then 'No student by that name' || case when r.gr is not null then ' in that grade' else '' end
        when cardinality(m.ids) = 1 and m.born_other then 'That student has another birthday'
        -- Several students fit: only a birthday tells them apart (two students never share a name and birthday).
        when cardinality(m.ids) > 1 and coalesce(cardinality(m.born_ids), 0) <> 1 then
          'More than one student has that name; add their ' || case when r.gr is null then 'grade, ' else '' end || 'birthday or student ID'
      end as who_not,
      case
        when r.days is null then 'No school days (Monday to Friday)'
        when r.t1 is null or r.t2 is null or r.t2 <= r.t1 then 'The times don''t work (it ends after it starts)'
        when char_length(r.what) not between 1 and 60 then 'Say what it is, in up to 60 characters'
        when char_length(r.place) > 40 then 'The place is over 40 characters'
        when char_length(r.who) > 60 then 'The name is over 60 characters'
      end as what_not
    from r left join by_id i on i.ord = r.ord left join by_name m on m.ord = r.ord left join people p on p.who = r.who
  )
  select jsonb_build_object(
    'good', coalesce(jsonb_agg(jsonb_build_object('line', line, 'student', kid, 'weekdays', to_jsonb(days), 'start', t1, 'end', t2,
        'activity', what, 'place', place, 'staff', staff, 'with', case when staff is null then who else '' end) order by ord)
      filter (where who_not is null and what_not is null), '[]'::jsonb),
    'missed', coalesce(jsonb_agg(jsonb_build_object('line', line, 'student', student, 'reason', coalesce(who_not, what_not)) order by ord)
      filter (where who_not is not null or what_not is not null), '[]'::jsonb))
  into result from matched;
  return result;
end $$;

/**
 * What loading a file would do, before anything changes: each student it matched (name, grade, how many times the file
 * has, their lines, whether someone else here has the same name) with the times of theirs it replaces, and the rows that
 * match nobody. The app sends the ids back with the rows, so the load touches exactly these students.
 */
create function public.student_schedule_preview(p_rows jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare m jsonb;
begin
  if not app.edits_student_schedules() then raise exception 'Only the office loads student schedules.' using errcode = '42501'; end if;
  m := app.schedule_match(p_rows);
  return jsonb_build_object('missed', m->'missed', 'students', coalesce((
    select jsonb_agg(jsonb_build_object('id', p.id, 'name', trim(p.first_name || ' ' || p.last_name), 'grade', p.grade, 'lines', f.lines,
        'sameName', cardinality(n.ids) > 1,
        'before', coalesce((select jsonb_agg(jsonb_build_object('title', b.activity, 'weekdays', to_jsonb(b.weekdays),
            'start', to_char(b.start_time, 'HH24:MI'), 'end', to_char(b.end_time, 'HH24:MI')) order by b.start_time, b.activity)
          from student_schedule_blocks b where b.student_id = p.id), '[]'::jsonb))
      order by p.last_name, p.first_name, p.grade)
    from (select (g->>'student')::uuid as id, jsonb_agg(g->'line') as lines from jsonb_array_elements(m->'good') g group by 1) f
    join profiles p on p.id = f.id
    join (select array_agg(k.id) as ids from profiles k where k.school_role = 'student' group by app.norm_name(k.first_name || k.last_name)) n
      on p.id = any (n.ids)), '[]'::jsonb));
end $$;

/**
 * The office loads schedules from a file (rows as in the preview). Each student in the file gets exactly the file's rows:
 * their blocks before are replaced. Rows that don't match go back in `missed` with the reason, and nothing changes for them.
 */
create or replace function public.student_schedule_import(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m jsonb; students uuid[]; n int := 0;
begin
  if not app.edits_student_schedules() then raise exception 'Only the office loads student schedules.' using errcode = '42501'; end if;
  m := app.schedule_match(p_rows);
  students := array(select distinct (g->>'student')::uuid from jsonb_array_elements(m->'good') g);
  delete from student_schedule_blocks where student_id = any (students);
  insert into student_schedule_blocks (student_id, weekdays, start_time, end_time, activity, place, staff_id, with_name, created_by)
  select (g->>'student')::uuid, (select array_agg(x::int) from jsonb_array_elements_text(g->'weekdays') x), (g->>'start')::time,
         (g->>'end')::time, g->>'activity', g->>'place', (g->>'staff')::uuid, g->>'with', auth.uid()
  from jsonb_array_elements(m->'good') g;
  get diagnostics n = row_count;
  return jsonb_build_object('students', cardinality(students), 'blocks', n, 'missed', m->'missed');
end $$;

revoke all on function app.schedule_match(jsonb) from public, anon, authenticated;
revoke all on function public.student_schedule_preview(jsonb) from public, anon;
grant execute on function public.student_schedule_preview(jsonb) to authenticated, service_role;
