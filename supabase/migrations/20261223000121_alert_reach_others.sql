-- What the sender of a critical alert is told about who it reaches (ROADMAP item 22).
-- 1. The sender's own phone never gets the push (app.notification_for), so it no longer counts: with only their own phone set
--    up, "1 of 40" was really nobody.
-- 2. A phone whose owner turned notifications off stayed counted. The app now tells the school the next time it's opened.

/** For admins with alerts.send: how many other people an alert goes to now, and how many of them have a phone set up for pushes. */
create or replace function public.alert_reach() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform app.require_permission('alerts.send');
  return (
    select jsonb_build_object('people', count(*),
      'phones', count(*) filter (where exists (select 1 from push_tokens t where t.user_id = s.id)))
    from app.alert_staff() s(id) where s.id <> auth.uid()
  );
end $$;

/** Notifications are turned off on the phone asking: it stops being one of this account's phones until it registers again.
 *  By its sign-in, since after a restart the app doesn't know the token it had. */
create function public.push_tokens_drop() returns void
language sql security definer set search_path = public as $$
  delete from push_tokens where user_id = auth.uid() and session_id = app.session_id()
$$;

revoke all on function public.push_tokens_drop() from public, anon;
grant execute on function public.push_tokens_drop() to authenticated;
