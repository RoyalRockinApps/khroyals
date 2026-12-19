-- Being on the whitelist is the school's approval (ROADMAP → Clean start, step 4): every entry carries the role the
-- person will have, given the moment their account is made, so a listed person never picks a role or waits. An entry
-- saved without one is a Parent (decided Dec 18, 2026) until an administrator changes the account's role in People.
-- Someone not on the list can't make an account and contacts the school. Picking a role and waiting for approval stay
-- only for when the whitelist is off.

create or replace function public.allowed_email_save(p_email text, p_first text default '', p_last text default '',
  p_role text default null, p_tier text default null, p_note text default '') returns void
language plpgsql security definer set search_path = public as $$
declare
  e text := lower(trim(coalesce(p_email, '')));
  r text := coalesce(nullif(lower(trim(p_role)), ''), 'parent');   -- no role given: a Parent
begin
  perform app.require_role_power(r, p_tier);
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'That isn''t an email address: %', coalesce(p_email, ''); end if;
  if r not in ('admin', 'teacher', 'staff', 'parent', 'family', 'substitute') then
    raise exception 'Pick a role from the list.';
  end if;
  if p_tier is not null and r not in ('admin', 'teacher', 'staff') then
    raise exception 'Only faculty and staff get an admin role.';
  end if;
  -- Changing an entry that already has a role or admin role set needs the same power as setting it.
  perform app.require_role_power(a.school_role, a.admin_tier) from app.allowed_emails a where a.email = e;
  insert into app.allowed_emails (email, first_name, last_name, school_role, admin_tier, note, added_by)
  values (e, trim(coalesce(p_first, '')), trim(coalesce(p_last, '')), r, p_tier, trim(coalesce(p_note, '')), auth.uid())
  on conflict (email) do update set first_name = excluded.first_name, last_name = excluded.last_name,
    school_role = excluded.school_role, admin_tier = excluded.admin_tier, note = excluded.note;
  perform app.audit(null, 'whitelist.saved', e, jsonb_build_object('role', r, 'tier', p_tier));
end $$;

/**
 * An account made with this email that has no role yet (it signed up while sign-up was open, or before its entry had a
 * role, and is waiting) gets the entry's role at once: the trigger close_role_request then answers its waiting request. Accounts with a role are
 * never changed here (that's People). Runs for the app's functions and for entries loaded by a script alike.
 */
create function app.whitelist_role_to_account() returns trigger
language plpgsql security definer set search_path = public as $$
declare who uuid;
begin
  for who in
    update profiles p set school_role = new.school_role, admin_tier = new.admin_tier
    from profile_private pp
    where pp.id = p.id and lower(trim(pp.email)) = new.email and p.school_role is null and not p.managed
    returning p.id
  loop
    perform app.audit(null, 'role.from_whitelist', who::text, jsonb_build_object('role', new.school_role, 'tier', new.admin_tier));
  end loop;
  return new;
end $$;
create trigger whitelist_role_to_account after insert or update of school_role, admin_tier on app.allowed_emails
  for each row when (new.school_role is not null) execute function app.whitelist_role_to_account();
revoke all on function app.whitelist_role_to_account() from public, anon, authenticated;

-- Entries saved without a role are Parents, and so is anyone who signed up with one and is still waiting (the trigger
-- above). From here on every entry has a role.
update app.allowed_emails set school_role = 'parent' where school_role is null;
alter table app.allowed_emails alter column school_role set default 'parent', alter column school_role set not null;

-- Not on the list: the school hasn't approved this email, so the person contacts the office (same functions as
-- migration 110's, with only the message changed).
create or replace function public.hook_before_user_created(event jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid; e text := event->'user'->>'email';
begin
  begin uid := (event->'user'->>'id')::uuid; exception when others then uid := null; end;
  if uid is not null and exists (select 1 from profiles where id = uid) then return '{}'::jsonb; end if;
  if app.email_allowed(e) then return '{}'::jsonb; end if;
  return jsonb_build_object('error', jsonb_build_object('http_code', 403,
    'message', 'This email isn''t on the school''s list. Call or email the school office to get access.'));
end $$;

create or replace function app.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  kid profiles%rowtype;
  entry app.allowed_emails%rowtype;
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  whole text := trim(coalesce(nullif(trim(meta->>'full_name'), ''), meta->>'name', ''));
  first text := coalesce(nullif(trim(meta->>'first_name'), ''), nullif(trim(meta->>'given_name'), ''), split_part(whole, ' ', 1));
  last text := coalesce(nullif(trim(meta->>'last_name'), ''), nullif(trim(meta->>'family_name'), ''),
                        trim(substr(whole, length(split_part(whole, ' ', 1)) + 1)));
begin
  select * into kid from profiles where id = new.id;
  if found then
    update profiles set managed = false where id = new.id;
    insert into profile_private (id, email) values (new.id, new.email) on conflict (id) do update set email = excluded.email;
    insert into app.email_queue (to_email, subject, body) values (new.email,
      ('Your ' || app.brand('app_name') || ' login is ready'),
      concat_ws(E'\n\n',
        'Hi ' || trim(kid.first_name) || ',',
        ('Your family set up ' || app.brand('connect_name') || ' for you: ' || app.brand('school_name') || ''' school app, with your classes, assignments, activities and school news.'),
        ('To sign in, open the ' || app.brand('app_name') || ' app (or ' || app.brand('web_app') || '), tap Log in, and enter this email address: ')
          || new.email || '. We''ll email you a 6-digit code. There''s no password to remember.',
        (app.brand('school_full_name'))));
    return new;
  end if;
  if not app.email_allowed(new.email) then
    raise exception 'This email isn''t on the school''s list. Call or email the school office to get access.' using errcode = '42501';
  end if;
  select * into entry from app.allowed_emails where email = lower(trim(coalesce(new.email, '')));
  insert into profiles (id, first_name, last_name)
  values (new.id, coalesce(nullif(first, ''), entry.first_name, ''), coalesce(nullif(last, ''), entry.last_name, ''));
  insert into profile_private (id, email) values (new.id, new.email);
  if entry.email is not null then
    update app.allowed_emails set used_at = coalesce(used_at, now()) where email = entry.email;
    -- Set after the insert so the triggers that follow a role (a teacher's board, grade chats) run as for an approval.
    if entry.school_role is not null then
      update profiles set school_role = entry.school_role, admin_tier = entry.admin_tier where id = new.id;
    end if;
  end if;
  return new;
end $$;
