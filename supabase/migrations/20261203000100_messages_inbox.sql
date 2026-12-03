-- Messages: one list of every conversation a person is in (the chat icon beside the bell, app/messages), newest first
-- with what's new in each: their Connect groups, the class, team and Volunteer chats, Ask the Teacher (a student and a
-- teacher), parents and a teacher about a child, and the Ask the School questions they asked or were given.
--
-- Groups and Ask the School questions get read marks too (chat_marks, migration 099): opening one marks it read
-- (chat_read). Ask the Teacher keeps its own (teacher_threads.*_read_at, family_thread_reads). Only what's been said in
-- the last 90 days is listed, and only the last 30 days count as new, like the chats.

alter table public.chat_marks drop constraint chat_marks_kind_check;
alter table public.chat_marks add constraint chat_marks_kind_check
  check (kind in ('board', 'team', 'volunteer', 'group', 'question'));

create trigger forget_chat after delete on public.groups for each row execute function app.forget_chat('group');
create trigger forget_chat after delete on public.school_questions for each row execute function app.forget_chat('question');

/** Who may open it (and so mark it read): a group's members, and whoever sees a question. */
create or replace function app.reads_chat(p_kind text, p_chat uuid, u uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public as $$
  select case p_kind
    when 'board' then app.in_board_chat(p_chat, u)
    when 'team' then app.in_team_chat(p_chat, u)
    when 'volunteer' then app.in_volunteer_chat(p_chat, u) or app.has_permission('groups.manage', u)
    when 'group' then app.effective_role(p_chat, u) is not null
    when 'question' then app.can_see_question(p_chat, u)
    else false end
$$;

/**
 * Is this person in the chat (one of app.chat_people), asked of one chat at a time so the list stays quick: a class's
 * teacher, its staff editors and its parents; a team's coaches and parents; an opportunity's leader and volunteers.
 */
create function app.in_chat(p_kind text, p_chat uuid, u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case p_kind
    when 'board' then exists (select 1 from boards b where b.id = p_chat and b.teacher_id is not null and (
        b.teacher_id = u
        or (app.is_staff(u) and not app.is_substitute(u) and exists (select 1 from board_editors e where e.board_id = b.id and e.user_id = u))
        or (not app.is_family(u) and exists (select 1 from guardians g where g.guardian_id = u and g.student_id in (select app.board_students(b.id))))))
    when 'team' then (app.is_staff(u) and exists (select 1 from sport_coaches c where c.sport_id = p_chat and c.user_id = u))
        or (not app.is_family(u) and exists (select 1 from guardians g where g.guardian_id = u and g.student_id in (select app.team_students(p_chat))))
    when 'volunteer' then exists (select 1 from volunteer_opportunities o where o.id = p_chat and o.lead_id = u)
        or exists (select 1 from volunteer_signups s where s.opportunity_id = p_chat and s.user_id = u)
    else false end
$$;

/** How many messages from others in the last 30 days the person hasn't read (a group's since they joined it, too). */
create or replace function app.chat_unread(p_kind text, p_chat uuid, u uuid) returns int
language sql stable security definer set search_path = public as $$
  with mark as (
    select greatest(coalesce((select read_at from chat_marks where kind = p_kind and chat_id = p_chat and user_id = u), '-infinity'),
                    coalesce((select joined_at from memberships where p_kind = 'group' and group_id = p_chat and user_id = u), '-infinity'),
                    now() - interval '30 days') as at
  )
  select (case p_kind
    when 'board' then (select count(*) from board_chat_messages m, mark
                       where m.board_id = p_chat and m.created_at > mark.at and m.author_id is distinct from u)
    when 'team' then (select count(*) from sport_chat_messages m, mark
                      where m.sport_id = p_chat and m.created_at > mark.at and m.author_id is distinct from u)
    when 'volunteer' then (select count(*) from volunteer_messages m, mark
                           where m.opportunity_id = p_chat and m.created_at > mark.at and m.author_id is distinct from u)
    -- Published posts only; their own anonymous posts don't count.
    when 'group' then (select count(*) from posts p, mark
                       where p.group_id = p_chat and p.status = 'published' and p.created_at > mark.at and p.author_id is distinct from u
                         and not exists (select 1 from app.anonymous_authors a where a.post_id = p.id and a.author_id = u))
    when 'question' then (select count(*) from school_question_messages m, mark
                          where m.question_id = p_chat and m.created_at > mark.at and m.author_id is distinct from u)
    else 0 end)::int
$$;

/**
 * The caller's conversations, newest first (at most p_limit): each one's kind, id (what it opens), title, emoji (a
 * group's or activity's), a line about it when there's more to say than its kind, its last message (who, what, when;
 * 'You' for the caller's own, null for someone not named), how many messages are new and whether they muted it. Group
 * previews come from published posts only, named by the post's author (null when anonymous).
 */
create function public.my_conversations(p_limit int default 100)
returns table (kind text, id uuid, title text, icon text, about text, last_at timestamptz, last_author text, last_body text,
               unread int, muted boolean)
language sql stable security definer set search_path = public as $$
  with convs as (
    -- Connect groups they're in and may read (not hidden, not archived)
    select 'group'::text as kind, g.id, g.name as title, g.icon, null::text as about, p.created_at as last_at, p.author_id as last_by,
           coalesce(nullif(trim(p.title), ''), p.body) as last_body, coalesce(m.push_muted_until > now(), false) as muted
    from memberships m join groups g on g.id = m.group_id
    cross join lateral (select x.created_at, x.author_id, x.title, x.body from posts x
                        where x.group_id = g.id and x.status = 'published' order by x.created_at desc limit 1) p
    where m.user_id = auth.uid() and m.hidden_at is null and g.archived_at is null and p.created_at > now() - interval '90 days'
      and app.can_view_content(g.id, auth.uid())   -- as the posts' own read rule (app.can_read_post)
    union all
    -- A class's parent chat
    select 'board', r.board_id, app.board_label(r.board_id), null, null, lm.created_at, lm.author_id, lm.body,
           coalesce(c.push_muted_until > now(), false)
    from (select distinct board_id from board_chat_messages where created_at > now() - interval '90 days') r
    cross join lateral (select x.created_at, x.author_id, x.body from board_chat_messages x
                        where x.board_id = r.board_id order by x.created_at desc limit 1) lm
    left join chat_marks c on c.kind = 'board' and c.chat_id = r.board_id and c.user_id = auth.uid()
    where app.in_chat('board', r.board_id, auth.uid())
    union all
    -- An activity's parent chat
    select 'team', r.sport_id, s.name, s.icon, null, lm.created_at, lm.author_id, lm.body,
           coalesce(c.push_muted_until > now(), false)
    from (select distinct sport_id from sport_chat_messages where created_at > now() - interval '90 days') r
    join sports s on s.id = r.sport_id
    cross join lateral (select x.created_at, x.author_id, x.body from sport_chat_messages x
                        where x.sport_id = r.sport_id order by x.created_at desc limit 1) lm
    left join chat_marks c on c.kind = 'team' and c.chat_id = r.sport_id and c.user_id = auth.uid()
    where app.in_chat('team', r.sport_id, auth.uid())
    union all
    -- A Volunteer opportunity's chat
    select 'volunteer', o.id, o.title, null, null, lm.created_at, lm.author_id, lm.body, coalesce(c.push_muted_until > now(), false)
    from (select distinct opportunity_id from volunteer_messages where created_at > now() - interval '90 days') r
    join volunteer_opportunities o on o.id = r.opportunity_id
    cross join lateral (select x.created_at, x.author_id, x.body from volunteer_messages x
                        where x.opportunity_id = o.id order by x.created_at desc limit 1) lm
    left join chat_marks c on c.kind = 'volunteer' and c.chat_id = o.id and c.user_id = auth.uid()
    where app.in_chat('volunteer', o.id, auth.uid())
    union all
    -- Ask the Teacher: the student and the teacher (never the student's parents, who only read it)
    select 'teacher', t.id,
           case when t.student_id = auth.uid() then trim(tp.first_name || ' ' || tp.last_name) else trim(sp.first_name || ' ' || sp.last_name) end,
           null, null, lm.created_at, lm.author_id, lm.body, false
    from teacher_threads t join profiles tp on tp.id = t.teacher_id join profiles sp on sp.id = t.student_id
    cross join lateral (select x.created_at, x.author_id, x.body from teacher_messages x
                        where x.thread_id = t.id order by x.created_at desc limit 1) lm
    where auth.uid() in (t.student_id, t.teacher_id) and t.last_message_at > now() - interval '90 days'
    union all
    -- Parents and a teacher about a child (guardians, never Family accounts)
    select 'parents', t.id,
           case when t.teacher_id = auth.uid() then trim(sp.first_name || ' ' || sp.last_name) || '''s parents'
                else trim(tp.first_name || ' ' || tp.last_name) end,
           null,
           case when t.teacher_id = auth.uid() then app.family_names(t.student_id) else 'About ' || sp.first_name end,
           lm.created_at, lm.author_id, lm.body, false
    from family_threads t join profiles tp on tp.id = t.teacher_id join profiles sp on sp.id = t.student_id
    cross join lateral (select x.created_at, x.author_id, x.body from family_messages x
                        where x.thread_id = t.id order by x.created_at desc limit 1) lm
    where (t.teacher_id = auth.uid() or app.is_guardian_of(t.student_id)) and t.last_message_at > now() - interval '90 days'
    union all
    -- Ask the School: questions they asked, and ones given to them to answer
    select 'question', q.id, q.subject, null,
           case when q.asker_id <> auth.uid() then 'From ' || app.short_name(q.asker_id) end,
           lm.created_at, lm.author_id, lm.body, false
    from school_questions q
    cross join lateral (select x.created_at, x.author_id, x.body from school_question_messages x
                        where x.question_id = q.id order by x.created_at desc limit 1) lm
    where auth.uid() in (q.asker_id, q.assignee_id) and lm.created_at > now() - interval '90 days'
  )
  select c.kind, c.id, c.title, c.icon, c.about, c.last_at,
         case when c.last_by = auth.uid() then 'You' when c.last_by is not null then app.short_name(c.last_by) end,
         left(c.last_body, 200),
         case c.kind
           when 'teacher' then (select count(*)::int from teacher_messages m join teacher_threads t on t.id = m.thread_id
                                where m.thread_id = c.id and m.author_id is distinct from auth.uid()
                                  and m.created_at > greatest(coalesce(case when t.student_id = auth.uid() then t.student_read_at else t.teacher_read_at end,
                                                                       '-infinity'), now() - interval '30 days'))
           when 'parents' then (select count(*)::int from family_messages m
                                where m.thread_id = c.id and m.author_id is distinct from auth.uid()
                                  and m.created_at > greatest(coalesce((select read_at from family_thread_reads r
                                                                        where r.thread_id = c.id and r.user_id = auth.uid()), '-infinity'),
                                                              now() - interval '30 days'))
           else app.chat_unread(c.kind, c.id, auth.uid()) end,
         c.muted
  from convs c
  order by c.last_at desc
  limit greatest(1, least(coalesce(p_limit, 100), 200))
$$;

revoke all on function app.in_chat(text, uuid, uuid) from public, anon, authenticated;
revoke all on function public.my_conversations(int) from public, anon;
grant execute on function public.my_conversations(int) to authenticated, service_role;

-- Everyone has read their groups and questions up to now, so nothing old shows as new.
insert into chat_marks (kind, chat_id, user_id, read_at)
select 'group', m.group_id, m.user_id, now() from memberships m
where exists (select 1 from posts p where p.group_id = m.group_id)
on conflict do nothing;
insert into chat_marks (kind, chat_id, user_id, read_at)
select 'question', q.id, x, now() from school_questions q, unnest(array[q.asker_id, q.assignee_id]) x
where x is not null
on conflict do nothing;
