-- Now / Next on students' Planner counts the blocks the office set in their schedule too (speech, lunch, reading help;
-- Classes → Student schedules), not only their classes (ROADMAP → Phase 5, Student schedules for students and parents).
-- A teacher's own classes still come from class_schedule(); only the signed-in student's blocks are added.
create or replace function public.my_next_classes()
returns table (day date, class_name text, teacher text, start_time text, end_time text, room text, now boolean)
language sql stable security definer set search_path = public as $$
  with clock as (select app.school_today() as today, (now() at time zone 'America/Chicago')::time as t),
  week as (
    select s.class_name, s.teacher, s.weekdays, s.start_time, s.end_time, s.room from public.class_schedule() s
    union all
    select b.activity, case when b.staff_id is not null then app.checkin_name(b.staff_id) else nullif(b.with_name, '') end,
           b.weekdays, to_char(b.start_time, 'HH24:MI'), to_char(b.end_time, 'HH24:MI'), b.place
    from student_schedule_blocks b where b.student_id = auth.uid()
  )
  select d::date, s.class_name, s.teacher, s.start_time, s.end_time, s.room,
         d::date = c.today and s.start_time::time <= c.t
  from clock c, generate_series(c.today, c.today + 7, interval '1 day') d
  join week s on extract(isodow from d)::int = any (s.weekdays)
  where not app.no_school(d::date) and (d::date > c.today or s.end_time::time > c.t)
  order by d, s.start_time
  limit 2
$$;
