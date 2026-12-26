-- A child the office marked (…_release_checks.sql) goes home only through the office's hands: a teacher, or a substitute on duty,
-- can't mark one as walked, drove, bus or other, nor take the office's mark back. Decided Dec 25, 2026 (ROADMAP).

/** As in …_on_site_attendance.sql, but for a child the office marked only the office may. One such child stops the whole list, so nothing is half saved. */
create or replace function public.dismissal_mark(p_section text, p_students uuid[], p_how text, p_note text default '') returns void
language plpgsql security definer set search_path = public as $$
declare s uuid; d date := app.school_today(); kid text; office boolean := app.has_permission('checkin.manage');
begin
  if not app.takes_roll(p_section) then
    raise exception 'Only the class''s teacher and the office can mark who went home.' using errcode = '42501';
  end if;
  if p_how is not null and p_how not in ('walked', 'drove', 'bus', 'other') then raise exception 'Choose how they went home.'; end if;
  if char_length(coalesce(p_note, '')) > 200 then raise exception 'Keep the note under 200 characters.'; end if;
  foreach s in array coalesce(p_students, '{}') loop
    if not exists (select 1 from app.section_students(p_section) x where x = s) then
      raise exception '% isn''t in this class.', app.checkin_name(s);
    end if;
    if not office and exists (select 1 from app.pickup_flags where student_id = s) then
      raise exception 'The office marks when % goes home. Check with the office before they leave.', app.checkin_name(s) using errcode = '42501';
    end if;
  end loop;
  foreach s in array coalesce(p_students, '{}') loop
    if p_how is null then
      delete from dismissals where student_id = s and day = d;
    else
      insert into dismissals (student_id, day, how, note, marked_by) values (s, d, p_how, trim(coalesce(p_note, '')), auth.uid())
      on conflict (student_id, day) do update set how = excluded.how, note = excluded.note, marked_by = excluded.marked_by, at = now();
      kid := app.checkin_name(s);
      perform app.notify_parents(s, '🏠 ' || kid || ' went home',
        concat_ws(' · ', app.dismissal_how(p_how), app.checkin_time(now()), 'marked by ' || app.checkin_name(auth.uid())),
        jsonb_build_object('dismissal', true, 'children', true));
    end if;
  end loop;
end $$;
