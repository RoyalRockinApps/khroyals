-- A critical alert's roll call listed whoever is on duty at this moment, so a substitute's call for help (and their name,
-- if they hadn't answered) dropped off the senders' screen the minute their shift ended, with the alert still on.
-- Now it also keeps everyone who answered, and the substitutes on duty when the alert went out, marked `offDuty` once
-- their shift is over. Only the senders' list changes: off duty, a substitute still can't read or answer an alert.

/** Whether u was subbing at a moment (app.on_duty is the same for now). */
create function app.subbing_at(u uuid, p_at timestamptz) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(app.school_role(u) = 'substitute', false) and exists (
    select 1 from sub_assignments a join sub_assignment_sections s on s.assignment_id = a.id
    where a.substitute_id = u and app.duty_now(a.starts_on, a.ends_on, a.start_time, a.end_time, p_at))
$$;
revoke all on function app.subbing_at(uuid, timestamptz) from public, anon, authenticated;

create or replace function public.critical_alert_status(p_alert uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare sent timestamptz := (select created_at from critical_alerts where id = p_alert);
begin
  perform app.require_permission('alerts.send');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', trim(p.first_name || ' ' || p.last_name), 'role', p.school_role,
      'offDuty', coalesce(p.school_role = 'substitute', false) and not app.on_duty(p.id),
      'status', coalesce(r.status, 'none'), 'note', r.note, 'updatedAt', r.updated_at,
      'lat', r.lat, 'lng', r.lng, 'accuracy', r.accuracy_m, 'locatedAt', r.located_at,
      'bssid', r.bssid, 'ssid', r.ssid, 'place', case when r.bssid is not null then app.ap_place(r.bssid) end,
      'locationError', r.location_error, 'consent', c.allowed)
      order by case coalesce(r.status, 'none') when 'help' then 0 when 'none' then 1 else 2 end, p.last_name, p.first_name)
    from profiles p
    left join critical_alert_responses r on r.alert_id = p_alert and r.user_id = p.id
    left join location_consents c on c.user_id = p.id
    where r.user_id is not null
       or p.id in (select * from app.alert_staff())
       or (p.school_role = 'substitute' and app.subbing_at(p.id, sent))), '[]'::jsonb);
end $$;
