-- Muting a group: a member stops its notifications reaching their phone for an hour, eight hours, a week, or until they
-- turn them back on (the group's bell icon, and Profile → Notifications).
--
-- It's only theirs and only the phone: everything still shows under the bell, as with the other notification settings,
-- and the group's messages are all there. New messages and replies in the group stay quiet; school announcements sent to
-- the group's members and critical alerts still come through.
--
-- memberships.push_muted_until is the person's own choice ('infinity' = until they turn it back on). It isn't
-- memberships.muted_until, which is a moderator stopping someone from posting.

alter table public.memberships add column push_muted_until timestamptz;

/** Mute a group's notifications on your phone for p_minutes (null: until you turn them back on), or unmute it (0). */
create function public.group_mute(p_group uuid, p_minutes int default null) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare until timestamptz;
begin
  if p_minutes is not null and (p_minutes < 0 or p_minutes > 60 * 24 * 31) then raise exception 'Choose how long to mute it for.'; end if;
  until := case when p_minutes is null then 'infinity'::timestamptz when p_minutes > 0 then now() + make_interval(mins => p_minutes) end;
  update memberships set push_muted_until = until where group_id = p_group and user_id = auth.uid();
  if not found then raise exception 'You''re not in this group.'; end if;
  return until;
end $$;

revoke all on function public.group_mute(uuid, int) from public, anon;
grant execute on function public.group_mute(uuid, int) to authenticated, service_role;

-- ----------------------------------------------------------------------
-- Pushes follow the person's settings: a muted group stays off their phone
-- ----------------------------------------------------------------------

create or replace function app.wants_push(n public.notifications, u uuid, at timestamptz default now()) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare st user_settings%rowtype; t time; school boolean := n.audience in ('everyone', 'roles') or n.data ? 'announcementId';
begin
  if n.data ? 'alertId' then return true; end if;
  if school and n.urgent then return true; end if;
  if n.group_id is not null and not school and exists (
    select 1 from memberships m where m.group_id = n.group_id and m.user_id = u and m.push_muted_until > at
  ) then
    return false;
  end if;
  select * into st from user_settings where user_id = u;
  if not found then return true; end if;
  if school and not st.push_school then return false; end if;
  if n.data ? 'reply' then
    if not st.push_replies then return false; end if;
  elsif n.audience = 'group' and not st.push_groups then return false;
  end if;
  if n.data ? 'listingId' and not st.push_marketplace then return false; end if;
  if n.data ? 'opportunityId' and not st.push_volunteer then return false; end if;
  if st.quiet_start is not null then
    t := (at at time zone 'America/Chicago')::time;
    if (st.quiet_start <= st.quiet_end and t >= st.quiet_start and t < st.quiet_end)
       or (st.quiet_start > st.quiet_end and (t >= st.quiet_start or t < st.quiet_end)) then
      return false;
    end if;
  end if;
  return true;
end $$;
