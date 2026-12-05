-- Grade chats: a parents' Group Chat for every grade, K2–12th, one per school year ("3rd Grade Parents").
--
-- Every June 1 (Central time) the coming school year's chats open and every parent is in the chat for their children's
-- grade that year (a parent with children in two grades is in both); the year before's chats are archived: gone for
-- parents, still there for the school's groups.manage holders for a year, then deleted with everything in them. Until
-- June they're this school year's chats.
--
-- Who's in one is worked out, never picked by hand (app.grade_chat_parents): the parents of the grade's students that
-- year, and only parents, staff and admins who are parents. Never teachers (even ones with a child in the grade),
-- substitutes, Family accounts, students or accounts awaiting approval. Triggers on guardians and profiles keep it
-- current through the year. Parents can't leave (they hide or mute it), nobody is added or taken out by hand, and
-- moderators stop someone posting instead. Like every group, groups.manage holders moderate it without being members
-- (no pushes, not in their Messages or their own list); they find this year's chats under Grade chats on Connect.

alter table public.groups
  add column grade int check (grade between -3 and 12),
  add column school_year int,   -- grade chats: the year the school year ends in (2027 = 2026–27)
  add constraint grade_chats_have_a_year check ((grade is null) = (school_year is null));
create unique index groups_grade_year on public.groups (grade, school_year) where grade is not null;

alter table public.memberships drop constraint memberships_source_check;
alter table public.memberships add constraint memberships_source_check
  check (source in ('manual', 'rule', 'invite', 'request', 'self', 'grade'));

/** School years whose grade chats were opened (so one the school deleted isn't made again). */
create table app.grade_chat_years (
  school_year int primary key,
  made_at     timestamptz not null default now()
);

-- ----------------------------------------------------------------------
-- Which chats, and who's in them
-- ----------------------------------------------------------------------

/** The school year whose grade chats are open on day `d`: the coming one from June 1, else this one. */
create function app.grade_chat_year(d date default app.school_today()) returns int
language sql immutable as $$ select app.school_year_end((d + interval '1 month')::date) $$;

/** "3rd Grade Parents", "Kindergarten Parents", "K4 Parents". */
create function app.grade_chat_name(g int) returns text
language sql immutable as $$
  select case when g <= 0 then app.grade_label(g) else app.grade_label(g) || ' Grade' end || ' Parents'
$$;

/** "For parents of 3rd graders, 2026–27. …" */
create function app.grade_chat_description(g int, y int) returns text
language sql immutable as $$
  select 'For parents of ' || case when g <= 0 then app.grade_label(g) || ' students' else app.grade_label(g) || ' graders' end
         || ', ' || (y - 1) || '–' || right(y::text, 2) || '. Teachers aren''t in this chat; to reach one, use Ask the Teacher.'
$$;

/** A Group Chat only its members see, that nobody joins or leaves by themselves (src/comms/presets.ts, chat). */
create function app.grade_chat_settings() returns jsonb
language sql immutable as $$
  select jsonb_build_object(
    'mode', 'chat', 'visibility', 'hidden', 'joinPolicy', 'assigned',
    'permissions', jsonb_build_object(
      'viewContent', 'members', 'post', 'members', 'comment', 'members', 'react', 'members',
      'askQuestion', 'members', 'answerQuestion', 'members', 'attachFiles', 'members',
      'createPolls', 'members', 'pin', 'moderators', 'seeMemberList', 'members',
      'directMessageMembers', 'moderators', 'mentionEveryone', 'moderators'),
    'requirePostApproval', false, 'requireQuestionApproval', false, 'allowAnonymousQuestions', false,
    'slowModeSeconds', 0, 'autoCloseCommentsAfterDays', null, 'locked', false, 'quietHours', null,
    'contentFilter', 'standard', 'retainDeletedContent', true, 'membersCanLeave', false, 'notificationDefault', 'all')
$$;

/**
 * The people in a grade chat: the parents of the students in its grade that school year who are parents, staff or
 * admins. Never teachers, substitutes, Family accounts, students or accounts awaiting approval.
 */
create function app.grade_chat_parents(p_group uuid) returns table (user_id uuid)
language sql stable security definer set search_path = public as $$
  select distinct gd.guardian_id
  from groups g
  join profiles s on s.school_role = 'student' and s.class_of = g.school_year + 12 - g.grade
  join guardians gd on gd.student_id = s.id
  join profiles p on p.id = gd.guardian_id
  where g.id = p_group and g.grade is not null and p.school_role in ('parent', 'staff', 'admin')
$$;

/** Put a grade chat's parents in it and take out anyone who isn't one (any more). Hides and mutes stay. */
create function app.sync_grade_chat(p_group uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  with them as materialized (select user_id from app.grade_chat_parents(p_group))
  delete from memberships m where m.group_id = p_group and not exists (select 1 from them where them.user_id = m.user_id);
  insert into memberships (group_id, user_id, role, source)
  select p_group, user_id, 'member', 'grade' from app.grade_chat_parents(p_group)
  on conflict (group_id, user_id) do nothing;
end $$;

/** After a change to children, parents or roles: every open grade chat catches up. */
create function app.sync_grade_chats() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform app.sync_grade_chat(id) from groups where grade is not null and archived_at is null;
  return null;
end $$;
create trigger grade_chats_follow_guardians after insert or update or delete on public.guardians
  for each statement execute function app.sync_grade_chats();
create trigger grade_chats_follow_profiles after insert or update of school_role, grade, class_of or delete on public.profiles
  for each statement execute function app.sync_grade_chats();

/**
 * Only the grade's parents are in a grade chat, put there by app.sync_grade_chat: nobody is added by hand, and a
 * moderator changing someone's role or stopping them posting leaves them in it the same way.
 */
create function app.grade_chat_members_only() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from groups where id = new.group_id and grade is not null) or new.source = 'grade' then return new; end if;
  -- set_membership upserts: someone already in it is only being changed.
  if tg_op = 'INSERT' and not exists (select 1 from memberships where group_id = new.group_id and user_id = new.user_id) then
    raise exception 'Grade chats are only for the grade''s parents, and the app puts them in.' using errcode = '42501';
  end if;
  new.source := 'grade';
  return new;
end $$;
create trigger grade_chat_members_only before insert or update on public.memberships
  for each row execute function app.grade_chat_members_only();

-- An assignment rule would add people the guard above refuses, and the rule sync runs on every roster, guardian and
-- profile change in the school, so one rule on a grade chat would stop all of them. Refuse it up front.
create function app.no_rules_on_grade_chats() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from groups where id = new.group_id and grade is not null) then
    raise exception 'Grade chats follow the children''s grades, so they take no assignment rules.' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger no_rules_on_grade_chats before insert or update on public.assignment_rules
  for each row execute function app.no_rules_on_grade_chats();

-- Grade chats follow the children's grades, so moderators can't take someone out (they stop them posting instead).
create or replace function public.set_membership(
  p_group uuid, p_user uuid, p_role text default null, p_muted_until timestamptz default null,
  p_can_post boolean default null, p_remove boolean default false
) returns void
language plpgsql security definer set search_path = public as $$
declare mine text; theirs text;
begin
  mine := app.effective_role(p_group);
  if app.role_rank(mine) > 1 then raise exception 'Not a moderator.' using errcode = '42501'; end if;
  select role into theirs from memberships where group_id = p_group and user_id = p_user;
  -- Moderators can't change owners or hand out ranks above their own.
  if mine <> 'owner' and (theirs = 'owner' or app.role_rank(p_role) < app.role_rank(mine)) then
    raise exception 'Only owners can do that.' using errcode = '42501';
  end if;
  if p_remove then
    if exists (select 1 from groups where id = p_group and grade is not null) then
      raise exception 'Grade chats follow the children''s grades, so nobody is taken out by hand. Stop them posting instead.'
        using errcode = '42501';
    end if;
    delete from memberships where group_id = p_group and user_id = p_user;
    perform app.audit(p_group, 'member.removed', p_user::text);
    return;
  end if;
  insert into memberships (group_id, user_id, role, source)
  values (p_group, p_user, coalesce(p_role, 'member'), 'manual')
  on conflict (group_id, user_id) do update
    set role = coalesce(p_role, memberships.role),
        source = case when p_role is not null then 'manual' else memberships.source end,
        muted_until = case when p_muted_until is not null then nullif(p_muted_until, '-infinity') else memberships.muted_until end,
        can_post = coalesce(p_can_post, memberships.can_post);
  perform app.audit(p_group,
    case when theirs is null then 'member.added' when p_muted_until is not null then 'member.muted'
         when p_role is not null and p_role <> theirs then 'member.role_changed' else 'member.updated' end,
    p_user::text, jsonb_build_object('role', p_role, 'mutedUntil', p_muted_until, 'canPost', p_can_post));
end $$;

-- ----------------------------------------------------------------------
-- Every June: the new year's chats open, last year's are archived, the year before's are deleted
-- ----------------------------------------------------------------------

/**
 * Run daily (and now). Opens the grade chats (K2–12th) of the school year that's open on day `d` once, with their
 * parents; archives every older year's; deletes the ones archived a year (their posts, comments and members go with
 * them; the school's activity log keeps that they were). Returns how many chats it opened.
 */
create function app.roll_grade_chats(d date default app.school_today()) returns int
language plpgsql security definer set search_path = public as $$
declare yr int := app.grade_chat_year(d); g int; made uuid; n int := 0; old groups%rowtype; posts_n int;
begin
  if not exists (select 1 from app.grade_chat_years where school_year = yr) then
    for g in -3..12 loop
      made := null;
      insert into groups (name, description, icon, category, tags, settings, grade, school_year)
      values (app.grade_chat_name(g), app.grade_chat_description(g, yr), '🎒', 'grade', array['grade', 'parents'],
              app.grade_chat_settings(), g, yr)
      on conflict (grade, school_year) where grade is not null do nothing
      returning id into made;
      if made is not null then n := n + 1; end if;
    end loop;
    insert into app.grade_chat_years (school_year) values (yr);
  end if;
  for old in select * from groups where grade is not null and school_year < yr and archived_at is null loop
    update groups set archived_at = now() where id = old.id;
    perform app.audit(old.id, 'group.archived', null, jsonb_build_object('name', old.name, 'schoolYear', old.school_year));
  end loop;
  for old in select * from groups where grade is not null and school_year < yr - 1 loop
    select count(*) into posts_n from posts where group_id = old.id;
    delete from groups where id = old.id;
    perform app.audit(null, 'group.deleted', old.id::text, jsonb_build_object('name', old.name, 'schoolYear', old.school_year, 'posts', posts_n));
  end loop;
  perform app.sync_grade_chat(id) from groups where grade is not null and archived_at is null;
  return n;
end $$;

-- ----------------------------------------------------------------------
-- Who sees them
-- ----------------------------------------------------------------------

-- Admins see every group, except grade chats: only their parents and groups.manage holders (who moderate them) do.
drop policy "discoverable groups" on public.groups;
create policy "discoverable groups" on public.groups for select to authenticated
  using (case when archived_at is not null then app.owns_group(id)
              when grade is not null then app.is_member(id) or app.has_permission('groups.manage')
              else app.is_admin()
                   or (app.school_role() is not null and not app.is_family() and not app.is_substitute() and settings->>'visibility' <> 'hidden')
                   or app.is_member(id) end);

/** Your groups, minus archived ones and the ones you've hidden (admins: every group but grade chats they aren't in). */
create or replace function public.my_groups() returns setof public.groups
language sql stable security definer set search_path = public as $$
  select g.* from groups g
  where g.archived_at is null
    and (exists (select 1 from memberships m where m.group_id = g.id and m.user_id = auth.uid() and m.hidden_at is null)
         or (app.is_admin() and g.grade is null
             and not exists (select 1 from memberships m where m.group_id = g.id and m.user_id = auth.uid() and m.hidden_at is not null)))
  order by g.name
$$;

/** This school year's grade chats, for groups.manage holders (they moderate without being in them); nothing for anyone else. */
create function public.grade_chats() returns setof public.groups
language sql stable security definer set search_path = public as $$
  select g.* from groups g
  where g.grade is not null and g.archived_at is null and app.has_permission('groups.manage')
  order by g.school_year, g.grade
$$;

-- ----------------------------------------------------------------------
-- Daily, and now for this school year
-- ----------------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('grade-chats', '25 6 * * *', 'select app.roll_grade_chats()');
  end if;
end $$;
select app.roll_grade_chats();

revoke all on function app.grade_chat_year(date), app.grade_chat_name(int), app.grade_chat_description(int, int), app.grade_chat_settings(),
  app.grade_chat_parents(uuid), app.sync_grade_chat(uuid), app.roll_grade_chats(date) from public, anon, authenticated;
grant execute on function app.grade_chat_year(date), app.grade_chat_name(int), app.grade_chat_description(int, int), app.grade_chat_settings(),
  app.grade_chat_parents(uuid), app.sync_grade_chat(uuid), app.roll_grade_chats(date) to service_role;
revoke all on function public.grade_chats() from public, anon;
grant execute on function public.grade_chats() to authenticated, service_role;
