-- App Admin (Pat, Dec 23, 2026): one role with full access for the people who build and test the app (Ben and Pat),
-- so they aren't confused with the school's Directors. It holds every permission a Director holds, and counts as a
-- director wherever the server asks for one. It's given from the database only (never in the app; a director can take
-- it away), and the account becomes an Admin account, which is what opens the staff screens. Children stay linked.

insert into public.admin_roles (id, name, description, permissions, is_system)
select 'app_admin', 'App Admin', 'Full access, for the people who build and test the app.', permissions, true
  from public.admin_roles where id = 'director';

-- Whoever holds it is an Admin account, whatever set it. Named to run after the other profile triggers.
create function app.app_admin_is_admin() returns trigger
language plpgsql as $$
begin
  if new.admin_tier = 'app_admin' and new.school_role is not null then new.school_role := 'admin'; end if;
  return new;
end $$;
create trigger zz_app_admin_is_admin before insert or update of school_role, admin_tier on public.profiles
  for each row execute function app.app_admin_is_admin();

-- "There must always be at least one director" counts App Admins, so the only director can become one.
create or replace function app.keep_a_director() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if current_setting('app.clean_start', true) = 'on' and auth.uid() is null then return coalesce(new, old); end if;
  if old.admin_tier in ('director', 'app_admin')
     and (tg_op = 'DELETE' or new.admin_tier is null or new.admin_tier not in ('director', 'app_admin') or new.school_role is null)
     and not exists (select 1 from profiles
                     where admin_tier in ('director', 'app_admin') and school_role is not null and id <> old.id) then
    raise exception 'There must always be at least one director. Make someone else a director first.'
      using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;

create or replace function app.is_director() returns boolean
language sql stable security definer set search_path = public as $$
  select (app.mfa_ok() and exists (select 1 from profiles where id = auth.uid() and admin_tier in ('director', 'app_admin') and school_role is not null))
      or app.in_support()
$$;

create or replace function public.my_access() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'tier', p.admin_tier,
    'roleName', r.name,
    'isDirector', coalesce(p.admin_tier in ('director', 'app_admin'), false) or app.in_support(),
    'granted', p.permissions,
    'permissions', app.permissions(),
    'mfaRequired', coalesce(app.setting('require_admin_mfa'), 'true') = 'true'
                   and (p.admin_tier is not null or cardinality(p.permissions) > 0 or exists (select 1 from app.support_people where user_id = p.id)),
    'mfaVerified', app.mfa_ok() and coalesce(app.setting('require_admin_mfa'), 'true') = 'true')
  from profiles p left join admin_roles r on r.id = p.admin_tier
  where p.id = auth.uid()
$$;

create or replace function public.admin_set_access(p_user uuid, p_tier text, p_permissions text[] default '{}') returns void
language plpgsql security definer set search_path = public as $$
declare cur profiles%rowtype; bad text;
begin
  perform app.require_permission('admins.manage');
  select * into cur from profiles where id = p_user;
  if not found then raise exception 'No such person.'; end if;
  if p_tier = 'director' or cur.admin_tier = 'director' then
    raise exception 'Use "Make director" / "Remove director" to change directors.';
  end if;
  if p_tier = 'app_admin' then raise exception 'App Admin is only given from the database.' using errcode = '42501'; end if;
  if p_tier is not null and not exists (select 1 from admin_roles where id = p_tier) then
    raise exception 'That role no longer exists.';
  end if;
  if p_tier is not null and coalesce(cur.school_role, '') not in ('admin', 'teacher', 'staff', 'parent') then
    raise exception 'Admin roles are for faculty, staff and parents, never students, Family accounts or substitutes.';
  end if;
  if cur.school_role is null or (cur.school_role in ('student', 'family', 'substitute') and cardinality(coalesce(p_permissions, '{}')) > 0) then
    raise exception 'Students, Family accounts, substitutes and unapproved accounts can''t be given admin permissions.';
  end if;
  select x into bad from unnest(coalesce(p_permissions, '{}')) x
  where x = 'admins.manage' or x not in (select key from permission_catalog()) limit 1;
  if bad is not null then raise exception 'Permission "%" can''t be granted.', bad; end if;
  update profiles set admin_tier = p_tier, permissions = coalesce(p_permissions, '{}') where id = p_user;
  perform app.audit(null, 'access.updated', p_user::text, jsonb_build_object('role', p_tier, 'permissions', p_permissions));
end $$;

create or replace function public.allowed_email_save(p_email text, p_first text default '', p_last text default '',
  p_role text default null, p_tier text default null, p_note text default '') returns void
language plpgsql security definer set search_path = public as $$
declare
  e text := lower(trim(coalesce(p_email, '')));
  r text := coalesce(nullif(lower(trim(p_role)), ''), 'parent');   -- no role given: a Parent
begin
  if p_tier = 'app_admin' then raise exception 'App Admin is only given from the database.' using errcode = '42501'; end if;
  perform app.require_role_power(r, p_tier);
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'That isn''t an email address: %', coalesce(p_email, ''); end if;
  if r not in ('admin', 'teacher', 'staff', 'parent', 'family', 'substitute') then
    raise exception 'Pick a role from the list.';
  end if;
  if p_tier is not null and r not in ('admin', 'teacher', 'staff', 'parent') then
    raise exception 'Only faculty, staff and parents get an admin role.';
  end if;
  -- Changing an entry that already has a role or admin role set needs the same power as setting it.
  perform app.require_role_power(a.school_role, a.admin_tier) from app.allowed_emails a where a.email = e;
  insert into app.allowed_emails (email, first_name, last_name, school_role, admin_tier, note, added_by)
  values (e, trim(coalesce(p_first, '')), trim(coalesce(p_last, '')), r, p_tier, trim(coalesce(p_note, '')), auth.uid())
  on conflict (email) do update set first_name = excluded.first_name, last_name = excluded.last_name,
    school_role = excluded.school_role, admin_tier = excluded.admin_tier, note = excluded.note;
  perform app.audit(null, 'whitelist.saved', e, jsonb_build_object('role', r, 'tier', p_tier));
end $$;

create or replace function public.mfa_reset_do(p_person uuid, p_method text, p_note text default '') returns void
language plpgsql security definer set search_path = public as $$
declare t profiles%rowtype;
begin
  perform app.require_permission('mfa.reset');
  if p_method is null or p_method not in ('in_person', 'phone_call', 'video_call') then
    raise exception 'Say how you checked it''s them: in person, a phone call or a video call.';
  end if;
  if char_length(coalesce(p_note, '')) > 500 then raise exception 'Keep the note to 500 characters.'; end if;
  if p_person = auth.uid() then raise exception 'You can''t reset your own authenticator. Ask another admin.' using errcode = '42501'; end if;
  select * into t from profiles where id = p_person;
  if not found then raise exception 'No such person.'; end if;
  if t.admin_tier in ('director', 'app_admin')
     and not exists (select 1 from profiles where id = auth.uid() and admin_tier in ('director', 'app_admin')) then
    raise exception 'Only another director can reset a director''s authenticator.' using errcode = '42501';
  end if;
  if app.mfa_factor_count(p_person) = 0 and not exists (select 1 from mfa_resets where person_id = p_person and status = 'open') then
    raise exception 'They have no authenticator linked.';
  end if;
  perform app.mfa_reset_apply(p_person, auth.uid(), p_method, trim(coalesce(p_note, '')));
end $$;
