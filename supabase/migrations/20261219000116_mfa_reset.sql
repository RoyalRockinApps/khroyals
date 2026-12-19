-- Lost my authenticator: someone whose authenticator app is gone (a lost or replaced phone) can't open their admin tools,
-- and before this nothing could fix it. Now they ask from the "Verify it's you" card (mfa_reset_request). They are signed
-- in with an email code, so the request already proves they hold the account's inbox. The holders of the new Reset
-- authenticators permission (mfa.reset: directors, Administrator and IT) are told. They confirm it's really that person
-- outside the app (in person, or a call or video call to a number the school already has; never by email or text, which
-- someone who took over the inbox could answer), then reset it (mfa_reset_do). That removes every authenticator on the
-- account and signs it out everywhere. The person signs in again with an email code and links a new one. How the person
-- was checked goes into the activity log. Nobody resets their own. Only another director resets a director's.
-- app.mfa_reset_owner is the break-glass path for when no one with the permission can sign in
-- (scripts/mfa_reset.mjs, owner only).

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
    ('people.delete',    'Delete accounts',       'Permanently delete someone''s account, with their posts and comments. Deleting an admin also needs Manage admins.'),
    ('gallery.manage',   'Manage photo gallery',  'Change or remove any photo album or photo, not just your own.'),
    ('feedback.triage',  'Triage feedback',       'See every bug report and feature request sent from the app, set its status and priority, reply, and plan student workshops from them.'),
    ('audit.view',       'Activity log',          'Review the school-wide activity log.')
$$;

update public.admin_roles set permissions = permissions || 'mfa.reset'::text
where id in ('director', 'administrator', 'it') and not ('mfa.reset' = any (permissions));

create table public.mfa_resets (
  id          uuid primary key default gen_random_uuid(),
  person_id   uuid not null references public.profiles (id) on delete cascade,
  note        text not null default '' check (char_length(note) <= 500),   -- the person's words: what happened, how to reach them
  status      text not null default 'open' check (status in ('open', 'done', 'declined', 'cancelled')),
  method      text check (method in ('in_person', 'phone_call', 'video_call')),
  staff_note  text not null default '' check (char_length(staff_note) <= 500),
  handled_by  uuid references public.profiles (id) on delete set null,
  handled_at  timestamptz,
  created_at  timestamptz not null default now()
);
create unique index mfa_resets_one_open on public.mfa_resets (person_id) where status = 'open';
create index on public.mfa_resets (status, created_at);

-- Only through the functions below.
alter table public.mfa_resets enable row level security;
revoke all on public.mfa_resets from anon, authenticated;
grant all on public.mfa_resets to service_role;

create function app.mfa_method_label(m text) returns text
language sql immutable as $$
  select case m when 'in_person' then 'in person' when 'phone_call' then 'by a phone call' when 'video_call' then 'by a video call' end
$$;

/** How many authenticators the person has linked (verified ones). */
create function app.mfa_factor_count(u uuid) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from auth.mfa_factors where user_id = u and status = 'verified'
$$;

/**
 * Removes every authenticator on the account, signs it out everywhere, closes an open request, tells the person (bell and
 * email) and logs it. The checks are the callers' job.
 */
create function app.mfa_reset_apply(u uuid, by_whom uuid, how text, why text) returns void
language plpgsql security definer set search_path = public as $$
declare n int; e text; first text;
begin
  select count(*) into n from auth.mfa_factors where user_id = u;
  delete from auth.mfa_factors where user_id = u;
  delete from auth.sessions where user_id = u;
  update mfa_resets set status = 'done', method = how, staff_note = coalesce(why, ''), handled_by = by_whom, handled_at = now()
  where person_id = u and status = 'open';
  if not found then
    insert into mfa_resets (person_id, status, method, staff_note, handled_by, handled_at) values (u, 'done', how, coalesce(why, ''), by_whom, now());
  end if;
  perform app.audit(null, 'mfa.reset', u::text, jsonb_build_object('method', how, 'note', coalesce(why, ''), 'factors', n));
  perform app.notify_user(u, 'Your authenticator was reset',
    'Link your authenticator app again the next time you open an admin tool.', jsonb_build_object('mfaReset', true));
  select pp.email, p.first_name into e, first from profile_private pp join profiles p on p.id = pp.id where pp.id = u;
  if e is not null then
    insert into app.email_queue (to_email, subject, body) values (e,
      'Your ' || app.brand('app_name') || ' authenticator was reset',
      concat_ws(E'\n\n',
        'Hi ' || coalesce(nullif(trim(first), ''), 'there') || ',',
        'The school reset the authenticator app on your ' || app.brand('connect_name') || ' account' ||
          coalesce(' after checking it was you ' || app.mfa_method_label(how), '') || ', and signed it out everywhere.',
        'Sign in again with your email, then link your authenticator app the next time you open an admin tool.',
        'If you didn''t ask for this, contact the school office right away.',
        app.brand('school_full_name')));
  end if;
end $$;

/** I lost my authenticator: ask the school to reset it. One open request at a time. */
create function public.mfa_reset_request(p_note text default '') returns uuid
language plpgsql security definer set search_path = public as $$
declare rid uuid; me profiles%rowtype; who text;
begin
  select * into me from profiles where id = auth.uid();
  if not found or me.school_role is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if app.mfa_factor_count(me.id) = 0 then raise exception 'There''s no authenticator on your account to reset. You can link one now.'; end if;
  if char_length(coalesce(p_note, '')) > 500 then raise exception 'Keep it to 500 characters.'; end if;
  if exists (select 1 from mfa_resets where person_id = me.id and status = 'open') then
    raise exception 'You''ve already asked. Someone from the school will contact you to check it''s you.';
  end if;
  if (select count(*) from mfa_resets where person_id = me.id and created_at > now() - interval '1 day') >= 3 then
    raise exception 'You''ve asked 3 times today. Contact the school office.';
  end if;
  insert into mfa_resets (person_id, note) values (me.id, trim(coalesce(p_note, ''))) returning id into rid;
  who := trim(me.first_name || ' ' || me.last_name);
  perform app.notify_user(h, 'Authenticator reset requested',
    coalesce(nullif(who, ''), 'Someone') || ' lost their authenticator. Check it''s them in person or by phone before you reset it.',
    jsonb_build_object('mfaResetId', rid))
  from app.permission_holders('mfa.reset') h where h <> me.id;
  return rid;
end $$;

/** My request, if one is open (for the Verify card). */
create function public.mfa_reset_mine() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', id, 'createdAt', created_at)
  from mfa_resets where person_id = auth.uid() and status = 'open'
$$;

/** Call off my own open request. */
create function public.mfa_reset_cancel() returns void
language sql security definer set search_path = public as $$
  update mfa_resets set status = 'cancelled', handled_at = now() where person_id = auth.uid() and status = 'open'
$$;

/** The requests, open ones first (p_all adds the last 90 days of handled ones). */
create function public.mfa_resets_list(p_all boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform app.require_permission('mfa.reset');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id, 'personId', r.person_id, 'name', trim(p.first_name || ' ' || p.last_name), 'email', pp.email,
      'role', p.school_role, 'director', p.admin_tier = 'director', 'note', r.note, 'status', r.status,
      'method', r.method, 'staffNote', r.staff_note, 'createdAt', r.created_at, 'handledAt', r.handled_at,
      'handledBy', trim(hb.first_name || ' ' || hb.last_name), 'factors', app.mfa_factor_count(r.person_id))
      order by (r.status = 'open') desc, r.created_at desc)
    from mfa_resets r
    join profiles p on p.id = r.person_id
    left join profile_private pp on pp.id = r.person_id
    left join profiles hb on hb.id = r.handled_by
    where r.status = 'open' or (p_all and r.status <> 'cancelled' and r.created_at > now() - interval '90 days')), '[]'::jsonb);
end $$;

/**
 * Reset someone's authenticator, once you've checked it's them (p_method: in_person, phone_call or video_call). Works
 * with or without a request (they may have called the office).
 */
create function public.mfa_reset_do(p_person uuid, p_method text, p_note text default '') returns void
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
  if t.admin_tier = 'director' and not exists (select 1 from profiles where id = auth.uid() and admin_tier = 'director') then
    raise exception 'Only another director can reset a director''s authenticator.' using errcode = '42501';
  end if;
  if app.mfa_factor_count(p_person) = 0 and not exists (select 1 from mfa_resets where person_id = p_person and status = 'open') then
    raise exception 'They have no authenticator linked.';
  end if;
  perform app.mfa_reset_apply(p_person, auth.uid(), p_method, trim(coalesce(p_note, '')));
end $$;

/** Turn a request down (it wasn't them, or they found their phone); they're told why. */
create function public.mfa_reset_decline(p_id uuid, p_note text default '') returns void
language plpgsql security definer set search_path = public as $$
declare r mfa_resets%rowtype;
begin
  perform app.require_permission('mfa.reset');
  if char_length(coalesce(p_note, '')) > 500 then raise exception 'Keep the note to 500 characters.'; end if;
  update mfa_resets set status = 'declined', staff_note = trim(coalesce(p_note, '')), handled_by = auth.uid(), handled_at = now()
  where id = p_id and status = 'open' returning * into r;
  if not found then raise exception 'That request isn''t open.'; end if;
  perform app.audit(null, 'mfa.reset_declined', r.person_id::text, jsonb_build_object('note', r.staff_note));
  perform app.notify_user(r.person_id, 'Your authenticator wasn''t reset',
    coalesce(nullif(r.staff_note, ''), 'Contact the school office if you still need it reset.'), jsonb_build_object('mfaReset', true));
end $$;

/**
 * Break glass (scripts/mfa_reset.mjs, as the database owner): when nobody who could reset it can sign in, e.g. the only
 * director lost their phone. Never granted to any role.
 */
create function app.mfa_reset_owner(p_email text, p_method text, p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  if coalesce(trim(p_note), '') = '' then raise exception 'Say who checked it''s them, and how.'; end if;
  select id into u from profile_private where lower(email) = lower(trim(p_email));
  if u is null then raise exception 'No account with that email.'; end if;
  perform app.mfa_reset_apply(u, null, p_method, '(break glass) ' || trim(p_note));
  return u;
end $$;

revoke all on function app.mfa_reset_owner(text, text, text), app.mfa_reset_apply(uuid, uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.mfa_reset_request(text), public.mfa_reset_mine(), public.mfa_reset_cancel(), public.mfa_resets_list(boolean),
  public.mfa_reset_do(uuid, text, text), public.mfa_reset_decline(uuid, text) from public, anon;
grant execute on function public.mfa_reset_request(text), public.mfa_reset_mine(), public.mfa_reset_cancel(), public.mfa_resets_list(boolean),
  public.mfa_reset_do(uuid, text, text), public.mfa_reset_decline(uuid, text) to authenticated;
