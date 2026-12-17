-- Clean start (ROADMAP → Clean start, steps 4, 4b and 5): a whitelist of emails that may make an account, the role
-- people pick on first sign-in for the office to approve, and support mode, an hour of full access for the people
-- the server lists as support. All three ship switched off: `whitelist_only` stays 'off' until the owner turns it on
-- (step 7), nobody is in app.support_people until the service role adds them, and role requests only replace the
-- Waiting for approval screen.

-- ======================================================================
-- Whitelist
-- ======================================================================

insert into app.settings values ('whitelist_only', 'off') on conflict (key) do nothing;

-- Emails that may make an account while whitelist_only is on. An entry with a set role (and admin role) is approved
-- as that the moment the account is made; one without picks a role (role_requests below). Private: only through the
-- functions below.
create table app.allowed_emails (
  email       text primary key check (email = lower(trim(email)) and email like '%_@_%'),
  first_name  text not null default '',
  last_name   text not null default '',
  school_role text check (school_role in ('admin', 'teacher', 'staff', 'parent', 'family', 'substitute')),
  admin_tier  text references public.admin_roles (id) on update cascade on delete set null,
  note        text not null default '',
  added_by    uuid references public.profiles (id) on delete set null,
  added_at    timestamptz not null default now(),
  used_at     timestamptz,
  check (admin_tier is null or school_role in ('admin', 'teacher', 'staff'))
);
revoke all on app.allowed_emails from public, anon, authenticated;

/** May this email make an account? Always while the whitelist is off. */
create function app.email_allowed(e text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(app.setting('whitelist_only'), 'off') <> 'on'
      or exists (select 1 from app.allowed_emails where email = lower(trim(coalesce(e, ''))))
$$;

-- Supabase Auth's "before user created" hook (Dashboard → Authentication → Hooks, or `[auth.hook.before_user_created]`):
-- refuses an email that isn't on the list before any account exists, for email codes, Apple and Google alike. A
-- student login (the student-login function makes the user with the child's existing profile id) is always let in.
create function public.hook_before_user_created(event jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid; e text := event->'user'->>'email';
begin
  begin uid := (event->'user'->>'id')::uuid; exception when others then uid := null; end;
  if uid is not null and exists (select 1 from profiles where id = uid) then return '{}'::jsonb; end if;
  if app.email_allowed(e) then return '{}'::jsonb; end if;
  return jsonb_build_object('error', jsonb_build_object('http_code', 403,
    'message', 'This email isn''t on the school''s list. Ask the school office to add it, then try again.'));
end $$;
revoke all on function public.hook_before_user_created(jsonb) from public, anon, authenticated;
grant execute on function public.hook_before_user_created(jsonb) to service_role;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    execute 'grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin';
  end if;
end $$;

-- New accounts: a student login keeps the child's profile (as before); anyone else must be on the list while it's on
-- (the hook refuses first; this is the backstop), and an entry with a set role is approved as that at once.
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
    raise exception 'This email isn''t on the school''s list. Ask the school office to add it, then try again.' using errcode = '42501';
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

/** May the caller set this role (and admin role) on an entry or a request? Admins and admin roles need admins.manage. */
create function app.require_role_power(r text, tier text default null) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if r = 'admin' or tier is not null then perform app.require_permission('admins.manage');
  else perform app.require_permission('people.approve'); end if;
end $$;

/** The whitelist, newest first (people.approve). `used`: an account was made with it. */
create function public.allowed_emails_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform app.require_permission('people.approve');
  return jsonb_build_object(
    'on', coalesce(app.setting('whitelist_only'), 'off') = 'on',
    'entries', coalesce((select jsonb_agg(jsonb_build_object(
        'email', a.email, 'firstName', a.first_name, 'lastName', a.last_name, 'role', a.school_role, 'tier', a.admin_tier,
        'note', a.note, 'addedAt', a.added_at, 'usedAt', a.used_at,
        'addedBy', nullif(trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), '')) order by a.added_at desc, a.email)
      from app.allowed_emails a left join profiles p on p.id = a.added_by), '[]'::jsonb));
end $$;

/** Adds an email to the whitelist, or changes its entry. */
create function public.allowed_email_save(p_email text, p_first text default '', p_last text default '',
  p_role text default null, p_tier text default null, p_note text default '') returns void
language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(coalesce(p_email, '')));
begin
  perform app.require_role_power(p_role, p_tier);
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'That isn''t an email address: %', coalesce(p_email, ''); end if;
  if p_role is not null and p_role not in ('admin', 'teacher', 'staff', 'parent', 'family', 'substitute') then
    raise exception 'Pick a role from the list.';
  end if;
  if p_tier is not null and p_role not in ('admin', 'teacher', 'staff') then
    raise exception 'Only faculty and staff get an admin role.';
  end if;
  -- Changing an entry that already has a role or admin role set needs the same power as setting it.
  perform app.require_role_power(a.school_role, a.admin_tier) from app.allowed_emails a where a.email = e;
  insert into app.allowed_emails (email, first_name, last_name, school_role, admin_tier, note, added_by)
  values (e, trim(coalesce(p_first, '')), trim(coalesce(p_last, '')), p_role, p_tier, trim(coalesce(p_note, '')), auth.uid())
  on conflict (email) do update set first_name = excluded.first_name, last_name = excluded.last_name,
    school_role = excluded.school_role, admin_tier = excluded.admin_tier, note = excluded.note;
  perform app.audit(null, 'whitelist.saved', e, jsonb_build_object('role', p_role, 'tier', p_tier));
end $$;

/** Takes an email off the whitelist. Its account, if one was made, stays: take the role away to close it. */
create function public.allowed_email_remove(p_email text) returns void
language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(coalesce(p_email, ''))); a app.allowed_emails%rowtype;
begin
  perform app.require_permission('people.approve');
  select * into a from app.allowed_emails where email = e;
  if not found then return; end if;
  perform app.require_role_power(a.school_role, a.admin_tier);
  delete from app.allowed_emails where email = e;
  perform app.audit(null, 'whitelist.removed', e);
end $$;

/**
 * Many entries at once (a spreadsheet read on the device): [{email, firstName, lastName, role}]. Each row is checked
 * like allowed_email_save, so the file loads whole or not at all. Admin roles are given one by one.
 */
create function public.allowed_emails_import(p_rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare r jsonb; n int := 0;
begin
  perform app.require_permission('people.approve');
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'The file has no emails in it.'; end if;
  if jsonb_array_length(p_rows) > 2000 then raise exception 'That''s more than 2,000 rows. Split the file.'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    perform public.allowed_email_save(r->>'email', coalesce(r->>'firstName', ''), coalesce(r->>'lastName', ''),
      nullif(lower(trim(coalesce(r->>'role', ''))), ''), null, coalesce(r->>'note', ''));
    n := n + 1;
  end loop;
  return n;
end $$;

/** Turns the whitelist on or off (admins.manage). */
create function public.whitelist_set(p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform app.require_permission('admins.manage');
  insert into app.settings values ('whitelist_only', case when p_on then 'on' else 'off' end)
  on conflict (key) do update set value = excluded.value;
  perform app.audit(null, case when p_on then 'whitelist.on' else 'whitelist.off' end);
end $$;

revoke all on function app.email_allowed(text), app.require_role_power(text, text) from public, anon;
grant execute on function app.email_allowed(text), app.require_role_power(text, text) to authenticated, service_role;
revoke all on function public.allowed_emails_list(), public.allowed_email_save(text, text, text, text, text, text),
  public.allowed_email_remove(text), public.allowed_emails_import(jsonb), public.whitelist_set(boolean) from public, anon;
grant execute on function public.allowed_emails_list(), public.allowed_email_save(text, text, text, text, text, text),
  public.allowed_email_remove(text), public.allowed_emails_import(jsonb), public.whitelist_set(boolean) to authenticated, service_role;

-- ======================================================================
-- Picking a role
-- ======================================================================

-- What a new person says they are, and the office's answer. Admin roles and duties are never asked for, only given.
create table public.role_requests (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles (id) on delete cascade,
  role         text not null check (role in ('parent', 'teacher', 'staff', 'family', 'substitute')),
  note         text not null default '' check (length(note) <= 500),
  status       text not null default 'waiting' check (status in ('waiting', 'approved', 'changed', 'declined', 'withdrawn')),
  asked_at     timestamptz not null default now(),
  decided_by   uuid references public.profiles (id) on delete set null,
  decided_at   timestamptz,
  decided_role text check (decided_role in ('admin', 'teacher', 'staff', 'parent', 'family', 'substitute', 'student')),
  reason       text
);
create unique index role_requests_one_waiting on public.role_requests (user_id) where status = 'waiting';
create index role_requests_user on public.role_requests (user_id, asked_at desc);
alter table public.role_requests enable row level security;
create policy "own requests, and approvers'" on public.role_requests for select to authenticated
  using (user_id = auth.uid() or app.has_permission('people.approve'));
grant select on public.role_requests to authenticated;
grant all on public.role_requests to service_role;

/** Asks for a role (only someone not approved yet); a waiting request is replaced. Approvers are told. */
create function public.role_request(p_role text, p_note text default '') returns uuid
language plpgsql security definer set search_path = public as $$
declare me profiles%rowtype; rid uuid; who text; u uuid;
begin
  select * into me from profiles where id = auth.uid();
  if not found then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if me.school_role is not null then raise exception 'Your account already has a role. Ask the office to change it.'; end if;
  if me.managed then raise exception 'Students get their login from their parents.'; end if;
  if p_role is null or p_role not in ('parent', 'teacher', 'staff', 'family', 'substitute') then
    raise exception 'Pick Parent, Teacher, Staff, Family or Substitute.';
  end if;
  if (select count(*) from role_requests where user_id = auth.uid() and asked_at > now() - interval '1 day') >= 10 then
    raise exception 'That''s a lot of requests today. Try again tomorrow, or call the office.';
  end if;
  update role_requests set status = 'withdrawn' where user_id = auth.uid() and status = 'waiting';
  insert into role_requests (user_id, role, note) values (auth.uid(), p_role, left(trim(coalesce(p_note, '')), 500))
  returning id into rid;
  who := coalesce(nullif(trim(me.first_name || ' ' || me.last_name), ''), 'Someone new');
  for u in select x from app.permission_holders('people.approve') x loop
    perform app.notify_user(u, 'New account to approve',
      who || ' asked to join as ' || case p_role when 'family' then 'Family (grandparent or relative)' else initcap(p_role) end || '.',
      jsonb_build_object('roleRequestId', rid, 'approve', true));
  end loop;
  return rid;
end $$;

/** The caller's latest request and where it stands (null when there's none). */
create function public.my_role_request() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', r.id, 'role', r.role, 'status', r.status, 'askedAt', r.asked_at,
    'decidedAt', r.decided_at, 'decidedRole', r.decided_role, 'reason', r.reason)
  from role_requests r where r.user_id = auth.uid() and r.status <> 'withdrawn'
  order by r.asked_at desc limit 1
$$;

/** Waiting requests (people.approve), oldest first, for the People section's Needs approval. */
create function public.role_requests_waiting() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform app.require_permission('people.approve');
  return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'userId', r.user_id, 'role', r.role, 'note', r.note,
      'askedAt', r.asked_at) order by r.asked_at)
    from role_requests r join profiles p on p.id = r.user_id
    where r.status = 'waiting' and p.school_role is null), '[]'::jsonb);
end $$;

/**
 * The office's answer (people.approve): approve the role asked for, approve a different one (`p_role`), or decline
 * (`p_role` null) with a reason. Approving gives the account that role; the person is told (a notification once
 * approved, an email when declined, since a declined account can't open the app).
 */
create function public.role_request_decide(p_id uuid, p_role text, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
declare r role_requests%rowtype; e text; why text := nullif(trim(coalesce(p_reason, '')), '');
begin
  perform app.require_permission('people.approve');
  select * into r from role_requests where id = p_id for update;
  if not found or r.status <> 'waiting' then raise exception 'That request was already answered.'; end if;
  if (select school_role from profiles where id = r.user_id) is not null then
    raise exception 'That account already has a role.';
  end if;
  if p_role is null then
    if why is null then raise exception 'Say why, so they know what to do next.'; end if;
    update role_requests set status = 'declined', decided_by = auth.uid(), decided_at = now(), reason = left(why, 500) where id = p_id;
    select email into e from profile_private where id = r.user_id;
    if e is not null then
      insert into app.email_queue (to_email, subject, body) values (e,
        'Your ' || app.brand('app_name') || ' account',
        concat_ws(E'\n\n',
          'The ' || app.brand('school_name') || ' office didn''t approve your account as ' || initcap(r.role) || '.',
          'Why: ' || left(why, 500),
          'Open the app to ask again or ask for a different role.',
          app.brand('school_full_name')));
    end if;
    perform app.audit(null, 'role.declined', r.user_id::text, jsonb_build_object('asked', r.role, 'reason', left(why, 500)));
    return;
  end if;
  if p_role not in ('parent', 'teacher', 'staff', 'family', 'substitute') then
    raise exception 'Pick Parent, Teacher, Staff, Family or Substitute. Admin roles are given in Admins & roles.';
  end if;
  update role_requests set status = case when p_role = r.role then 'approved' else 'changed' end, decided_by = auth.uid(),
    decided_at = now(), decided_role = p_role, reason = why where id = p_id;
  update profiles set school_role = p_role where id = r.user_id;
  perform app.notify_user(r.user_id, 'Welcome to ' || app.brand('connect_name'),
    case when p_role = r.role then 'The office approved your account.'
         else 'The office approved your account as ' || case p_role when 'family' then 'Family' else initcap(p_role) end || '.' end,
    jsonb_build_object('roleRequestId', r.id));
  perform app.audit(null, case when p_role = r.role then 'role.approved' else 'role.changed' end, r.user_id::text,
    jsonb_build_object('asked', r.role, 'role', p_role));
end $$;

-- Approved some other way (People → a role, a whitelist entry): the waiting request is answered with it.
create function app.close_role_request() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update role_requests set status = case when role = new.school_role then 'approved' else 'changed' end,
    decided_by = auth.uid(), decided_at = now(), decided_role = new.school_role
  where user_id = new.id and status = 'waiting';
  return new;
end $$;
create trigger close_role_request after update of school_role on public.profiles
  for each row when (old.school_role is null and new.school_role is not null) execute function app.close_role_request();

revoke all on function public.role_request(text, text), public.my_role_request(), public.role_requests_waiting(),
  public.role_request_decide(uuid, text, text) from public, anon;
grant execute on function public.role_request(text, text), public.my_role_request(), public.role_requests_waiting(),
  public.role_request_decide(uuid, text, text) to authenticated, service_role;

-- ======================================================================
-- Support mode
-- ======================================================================

-- Who may switch it on: set only by the service role (SQL editor or a script), never from the app.
create table app.support_people (
  user_id  uuid primary key references public.profiles (id) on delete cascade,
  added_at timestamptz not null default now()
);
-- While it's on: until when, and for which sign-in (signing out or in elsewhere ends it).
create table app.support_until (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  until      timestamptz not null,
  session_id text
);
revoke all on app.support_people, app.support_until from public, anon, authenticated;

/** Is the caller in support mode now: listed, switched on within the hour on this sign-in, verified (aal2). */
create function app.in_support() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(auth.jwt()->>'aal', '') = 'aal2' and exists (
    select 1 from app.support_until s join app.support_people sp on sp.user_id = s.user_id
      join profiles p on p.id = s.user_id
    where s.user_id = auth.uid() and s.until > now()
      and s.session_id is not distinct from nullif(auth.jwt()->>'session_id', '')
      and p.school_role is not null and p.school_role not in ('student', 'substitute') and not p.managed)
$$;

-- Same as migration 3's, plus support mode: every permission a director has.
create or replace function app.permissions(u uuid default auth.uid()) returns text[]
language plpgsql stable security definer set search_path = public as $$
declare tier text; extra text[]; role text;
begin
  select admin_tier, permissions, school_role into tier, extra, role from profiles where id = u;
  if role is null then return array[]::text[]; end if;
  if u = auth.uid() and not app.mfa_ok() then return array[]::text[]; end if;
  if u = auth.uid() and app.in_support() then return app.tier_permissions('director'); end if;
  return array(select distinct x from unnest(app.tier_permissions(tier) || array_remove(extra, 'admins.manage')) x);
end $$;

create or replace function app.is_director() returns boolean
language sql stable security definer set search_path = public as $$
  select (app.mfa_ok() and exists (select 1 from profiles where id = auth.uid() and admin_tier = 'director' and school_role is not null))
      or app.in_support()
$$;

-- Everything done in support mode says so in the activity log.
create or replace function app.audit(g uuid, action text, target text default null, detail jsonb default null) returns void
language sql security definer set search_path = public as $$
  insert into audit_log (group_id, actor_id, action, target_id, detail)
  values (g, auth.uid(), action, target, case when app.in_support() then coalesce(detail, '{}'::jsonb) || '{"support": true}' else detail end)
$$;

create or replace function public.my_access() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'tier', p.admin_tier,
    'roleName', r.name,
    'isDirector', coalesce(p.admin_tier = 'director', false) or app.in_support(),
    'granted', p.permissions,
    'permissions', app.permissions(),
    'mfaRequired', coalesce(app.setting('require_admin_mfa'), 'true') = 'true'
                   and (p.admin_tier is not null or cardinality(p.permissions) > 0 or exists (select 1 from app.support_people where user_id = p.id)),
    'mfaVerified', app.mfa_ok() and coalesce(app.setting('require_admin_mfa'), 'true') = 'true')
  from profiles p left join admin_roles r on r.id = p.admin_tier
  where p.id = auth.uid()
$$;

/** Support mode for the caller: whether they may use it, and until when it's on (null when off). */
create function public.support_status() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'allowed', exists (select 1 from app.support_people sp join profiles p on p.id = sp.user_id
                       where sp.user_id = auth.uid() and p.school_role is not null and p.school_role not in ('student', 'substitute') and not p.managed),
    'until', case when app.in_support() then (select until from app.support_until where user_id = auth.uid()) end)
$$;

/** Switches support mode on for an hour (verified with the authenticator app) or off. Both are in the activity log. */
create function public.support_mode(p_on boolean) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare ok boolean; t timestamptz;
begin
  select (support_status()->>'allowed')::boolean into ok;
  if not coalesce(ok, false) then raise exception 'Support mode isn''t on for your account.' using errcode = '42501'; end if;
  if not p_on then
    if exists (select 1 from app.support_until where user_id = auth.uid()) then
      delete from app.support_until where user_id = auth.uid();
      perform app.audit(null, 'support.off', auth.uid()::text);
    end if;
    return null;
  end if;
  if coalesce(auth.jwt()->>'aal', '') <> 'aal2' then
    raise exception 'MFA_REQUIRED: Verify with your authenticator app to use support mode.' using errcode = '42501';
  end if;
  t := now() + interval '1 hour';
  insert into app.support_until values (auth.uid(), t, nullif(auth.jwt()->>'session_id', ''))
  on conflict (user_id) do update set until = excluded.until, session_id = excluded.session_id;
  perform app.audit(null, 'support.on', auth.uid()::text, jsonb_build_object('until', t));
  return t;
end $$;

revoke all on function app.in_support(), public.support_status(), public.support_mode(boolean) from public, anon;
grant execute on function app.in_support(), public.support_status(), public.support_mode(boolean) to authenticated, service_role;
