-- Who a critical alert reaches with the app closed. An alert fills the screen of anyone with the app open (realtime), but
-- with the app in the background or closed only a push reaches the phone, and a phone gets pushes only once the app has
-- registered it (push_tokens). The send screen shows the sender how many of the people an alert goes to have a phone set
-- up for that, so nobody counts on a push that can't arrive. Counts only, never names.

/** For admins with alerts.send: how many people an alert goes to now, and how many of them have a phone set up for pushes. */
create function public.alert_reach() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform app.require_permission('alerts.send');
  return (
    select jsonb_build_object('people', count(*),
      'phones', count(*) filter (where exists (select 1 from push_tokens t where t.user_id = s.id)))
    from app.alert_staff() s(id)
  );
end $$;

revoke all on function public.alert_reach() from public, anon;
grant execute on function public.alert_reach() to authenticated;
