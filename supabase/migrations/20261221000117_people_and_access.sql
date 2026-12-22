-- People & access (the Admin portal's People and Admins & roles, now one screen; Dec 21, 2026):
-- * Nobody deletes someone else's account from the app any more (Pat, Dec 21, 2026): "Delete accounts" (people.delete)
--   leaves the permission list and every role and person, so it can't be given again. Deleting your own account (My
--   profile → Delete my account) stays, as Apple and Google require. admin_delete_user stays for the database owner only.
-- * Admin roles can go on Parent accounts too (Pat and Ben are parents with the IT role), not only on Teacher, Staff and
--   Admin accounts; still never on students, Family accounts or substitutes. The whitelist allows the same.
-- * admin_person: everything the person page shows about one person in one call (people.view).

create or replace function public.permission_catalog() returns table (key text, label text, description text)
language sql immutable as $$
  values
    ('admins.manage',    'Manage admins',         'Make or remove admins, set tiers and grant permissions (director only).'),
    ('people.view',      'View people',           'See everyone''s contact email in the admin portal.'),
    ('people.approve',   'Approve sign-ups',      'Approve new accounts as parents, students or family.'),
    ('people.roles',     'Change roles',          'Set anyone''s school role, including teachers, staff and substitutes.'),
    ('people.family',    'Families & rosters',    'Link parents and family to students, set grades, manage classes, class/team rosters and car line duty.'),
    ('mfa.reset',        'Reset authenticators',  'Reset the authenticator app of someone who lost theirs, after checking it''s them in person or by phone. A director''s needs another director.'),
    ('groups.manage',    'Manage all groups',     'Act as owner of every group: settings, members, moderation.'),
    ('calendar.school',  'School calendar',       'Add, change and remove school-wide calendar events.'),
    ('push.send',        'Send notifications',    'Send push notifications to everyone, a role or any group.'),
    ('checkin.manage',   'Check in & out',        'Check students in when they arrive late and out when they leave early (only to someone on their pickup list), see the day''s check-ins, and run any event check-out list.'),
    ('lunch.manage',     'Lunch visits',          'Set when families may come eat lunch with their children (days, times, grades, how many), close days, write the lunch rules, and cancel a visit.'),
    ('subs.manage',      'Schedule substitutes',  'Schedule a substitute for any class, with the days, hours and sub plans, and change or cancel any sub day.'),
    ('alerts.map',       'Alert map',             'Keep the map of the school''s Wi-Fi access points (which room or area each one is in) that shows critical alert senders where people answered from.'),
    ('alerts.send',      'Send critical alerts',  'Send critical alerts (severe weather, an active threat, a dangerous situation) to every teacher and staff member, see who''s safe, and give the all clear.'),
    ('questions.manage', 'Route questions',       'See every question sent to the school, assign it to faculty or staff, and answer it.'),
    ('messages.review',  'Student messages',      'Read every Ask the Teacher conversation between students and teachers, for safety.'),
    ('sports.manage',    'Manage activities',     'Add activities (sports, theater, music, art, clubs) and seasons, set schedules, assign coaches and directors, and approve sign-ups.'),
    ('forms.send',       'Send forms',            'Send forms (permission slips, releases, acknowledgments) to any class, activity, grade or the whole school, and see every form''s signatures.'),
    ('college.manage',   'College counseling',    'Keep the college test dates, scholarships and each grade''s checklist in College & Career, see every student''s plan, and send the transcripts students ask for.'),
    ('safety.reports',   'Safety reports',        'Read what students report in Tell Someone (bullying, someone who might be hurt, something unsafe), mark each seen and close it. A student may leave their name off.'),
    ('gallery.manage',   'Manage photo gallery',  'Change or remove any photo album or photo, not just your own.'),
    ('feedback.triage',  'Triage feedback',       'See every bug report and feature request sent from the app, set its status and priority, reply, and plan student workshops from them.'),
    ('audit.view',       'Activity log',          'Review the school-wide activity log.')
$$;

update public.admin_roles set permissions = array_remove(permissions, 'people.delete') where 'people.delete' = any (permissions);
update public.profiles set permissions = array_remove(permissions, 'people.delete') where 'people.delete' = any (permissions);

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

alter table app.allowed_emails drop constraint allowed_emails_check;
alter table app.allowed_emails add constraint allowed_emails_check
  check (admin_tier is null or school_role in ('admin', 'teacher', 'staff', 'parent'));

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

-- A Parent keeps an admin role now; a student, Family account or substitute still loses it.
create or replace function public.admin_update_profile(
  p_user uuid, p_role text, p_grade int default null, p_first text default null, p_last text default null
) returns void
language plpgsql security definer set search_path = public as $$
declare cur profiles%rowtype;
begin
  select * into cur from profiles where id = p_user;
  if not found then raise exception 'No such person.'; end if;
  if p_role is distinct from cur.school_role then
    if cur.admin_tier is not null or cur.school_role = 'admin' or p_role = 'admin' then
      perform app.require_permission('admins.manage');
    elsif cur.school_role is null and p_role in ('parent', 'student', 'family') then
      perform app.require_permission('people.approve');
    else
      perform app.require_permission('people.roles');
    end if;
    if cur.admin_tier = 'director' then raise exception 'Transfer the director role before changing the director''s access.'; end if;
  end if;
  if p_grade is distinct from cur.grade then perform app.require_permission('people.family'); end if;
  update profiles set school_role = p_role, grade = p_grade,
         first_name = coalesce(p_first, first_name), last_name = coalesce(p_last, last_name),
         -- Losing access, or becoming a student, Family account or substitute, also removes admin powers (parents keep theirs).
         admin_tier = case when p_role is null or p_role in ('student', 'family', 'substitute') then null else admin_tier end,
         permissions = case when p_role is null or p_role in ('student', 'family', 'substitute') then '{}' else permissions end
   where id = p_user;
  if p_role = 'family' and cur.school_role is distinct from 'family' then
    -- Parent links become pickup links, and a Family account leaves every group.
    insert into family_pickups (family_id, student_id) select guardian_id, student_id from guardians where guardian_id = p_user
      on conflict do nothing;
    delete from guardians where guardian_id = p_user;
    delete from memberships where user_id = p_user;
  elsif cur.school_role = 'family' and p_role is not null and p_role <> 'family' then
    delete from family_pickups where family_id = p_user;  -- link them again as a parent if that's what they are
  end if;
  perform app.audit(null, 'profile.updated', p_user::text, jsonb_build_object('role', p_role, 'grade', p_grade));
end $$;

/** One person for the People & access page: account, access, duties, activities they lead and family links. */
create function public.admin_person(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p profiles%rowtype; e text;
begin
  perform app.require_permission('people.view');
  select * into p from profiles where id = p_id;
  if not found then return null; end if;
  select email into e from profile_private where id = p_id;
  return jsonb_build_object(
    'id', p.id, 'firstName', p.first_name, 'lastName', p.last_name, 'schoolRole', p.school_role, 'grade', p.grade,
    'email', e, 'managed', p.managed, 'avatarPath', p.avatar_url, 'createdAt', p.created_at,
    'adminTier', p.admin_tier, 'granted', to_jsonb(p.permissions),
    'carlineDuty', p.carline_duty, 'volunteerLead', p.volunteer_lead, 'nurse', p.school_nurse, 'extendedCare', p.extended_care_duty,
    'coaches', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) order by s.name)
      from sport_coaches c join sports s on s.id = c.sport_id where c.user_id = p_id), '[]'::jsonb),
    'children', coalesce((select jsonb_agg(x order by x->>'name') from (
        select jsonb_build_object('id', k.id, 'name', trim(k.first_name || ' ' || k.last_name), 'grade', k.grade,
                                  'relation', g.relation, 'pickupOnly', false) x
        from guardians g join profiles k on k.id = g.student_id where g.guardian_id = p_id
        union all
        select jsonb_build_object('id', k.id, 'name', trim(k.first_name || ' ' || k.last_name), 'grade', k.grade,
                                  'relation', null, 'pickupOnly', true)
        from family_pickups f join profiles k on k.id = f.student_id where f.family_id = p_id) c), '[]'::jsonb),
    'parents', coalesce((select jsonb_agg(x order by x->>'pickupOnly', x->>'name') from (
        select jsonb_build_object('id', a.id, 'name', trim(a.first_name || ' ' || a.last_name), 'relation', g.relation, 'pickupOnly', false) x
        from guardians g join profiles a on a.id = g.guardian_id where g.student_id = p_id
        union all
        select jsonb_build_object('id', a.id, 'name', trim(a.first_name || ' ' || a.last_name), 'relation', null, 'pickupOnly', true)
        from family_pickups f join profiles a on a.id = f.family_id where f.student_id = p_id) c), '[]'::jsonb));
end $$;

revoke all on function public.admin_person(uuid) from public, anon;
grant execute on function public.admin_person(uuid) to authenticated;

-- Nobody signed in may call it any more (it also needs people.delete, which no one can hold now).
revoke execute on function public.admin_delete_user(uuid) from authenticated;
