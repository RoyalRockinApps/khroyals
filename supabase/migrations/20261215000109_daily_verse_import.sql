-- Daily verse, many days at once: the people who send announcements (push.send) load a semester's verses from a
-- spreadsheet read on the device (src/devotion/verseFile.ts; Announcements → Daily verse → Load verses from a file).
-- Every row is checked by daily_verse_save's rules before any is saved, so a file loads whole or not at all.

/**
 * Saves many days' verses: p_rows is a list of {line, day, reference, verse, thought}, `line` being the row in the
 * spreadsheet so a problem points at it. A day may come once; a day that has a verse already gets the file's. Returns
 * how many were saved and how many of those replaced one already written.
 */
create function public.daily_verse_import(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r jsonb; d date; at text; problem text; seen date[] := '{}'; replaced int := 0;
begin
  perform app.require_permission('push.send');
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'The file has no verses to load.';
  end if;
  if jsonb_array_length(p_rows) > 400 then raise exception 'Load up to 400 verses at a time.'; end if;
  for r in select value from jsonb_array_elements(p_rows) loop
    at := case when coalesce(r->>'line', '') <> '' then format('Row %s: ', r->>'line') else '' end;
    begin
      d := (r->>'day')::date;
    exception when others then
      raise exception '%', at || 'Pick today or a day coming up.';
    end;
    -- The same rules, in the same words, as daily_verse_save.
    problem := case
      when d is null or d < app.school_today() then 'Pick today or a day coming up.'
      when d > app.school_today() + 366 then 'Pick a day within the next year.'
      when coalesce(trim(r->>'reference'), '') = '' then 'Add the reference, like "Philippians 4:13".'
      when coalesce(trim(r->>'verse'), '') = '' then 'Add the verse.'
      when char_length(trim(r->>'reference')) > 80 then 'Keep the reference to 80 characters.'
      when char_length(trim(r->>'verse')) > 800 then 'Keep the verse to 800 characters.'
      when char_length(trim(coalesce(r->>'thought', ''))) > 1500 then 'Keep the thought to 1,500 characters.'
      when d = any(seen) then 'That day is in the file twice.'
    end;
    if problem is not null then raise exception '%', at || problem; end if;
    seen := seen || d;
    if exists (select 1 from daily_verses v where v.day = d) then replaced := replaced + 1; end if;
  end loop;

  insert into daily_verses (day, reference, verse, thought, updated_by)
  select (e->>'day')::date, trim(e->>'reference'), trim(e->>'verse'), trim(coalesce(e->>'thought', '')), auth.uid()
  from jsonb_array_elements(p_rows) e
  on conflict (day) do update set reference = excluded.reference, verse = excluded.verse, thought = excluded.thought,
    updated_by = excluded.updated_by, updated_at = now();
  return jsonb_build_object('saved', jsonb_array_length(p_rows), 'replaced', replaced);
end $$;

revoke all on function public.daily_verse_import(jsonb) from public, anon;
grant execute on function public.daily_verse_import(jsonb) to authenticated, service_role;
