-- Car line: only today's check-ins can be confirmed.
-- The board lists today's line and undo already checks the day, but confirming only checked that the child was waiting.
-- A screen left open overnight could mark yesterday's check-in picked up today, and email the parents about it.

create or replace function public.carline_confirm(p_pickup uuid) returns public.carline_pickups
language plpgsql security definer set search_path = public as $$
declare r carline_pickups%rowtype;
begin
  if not app.is_staff() then raise exception 'Only school staff can confirm pickups.' using errcode = '42501'; end if;
  update carline_pickups set status = 'picked_up', picked_up_at = now(), picked_up_by = auth.uid()
  where id = p_pickup and status = 'waiting' and day = app.school_today() returning * into r;
  if not found then
    if exists (select 1 from carline_pickups where id = p_pickup and status = 'waiting') then
      raise exception 'That check-in is from another day, so it can''t be confirmed now.';
    end if;
    raise exception 'That child isn''t waiting in the car line.';
  end if;
  return r;
end $$;
