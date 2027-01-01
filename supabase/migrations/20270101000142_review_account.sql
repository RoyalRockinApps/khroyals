-- The stores' reviewers need a sign-in that works at any time, but ours is a code emailed each time. A review account has
-- a fixed 8-digit code instead (emailed codes have 6), which works only for that one account and only until a set day.
-- Since someone outside the school holds it, it is kept to itself: it sees nobody but its own made-up children. It's a
-- parent for good, never with powers or duties. Made, renewed and ended by scripts/review_account.mjs only.

create table app.review_accounts (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  salt       text not null,
  code_hash  text not null,
  until      timestamptz not null,
  tries      int not null default 0,
  tries_from timestamptz not null default now(),
  used_at    timestamptz
);
alter table app.review_accounts enable row level security;
revoke all on app.review_accounts from public, anon, authenticated;
grant all on app.review_accounts to service_role;

create function app.is_reviewer(u uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from app.review_accounts r where r.user_id = u)
$$;
revoke all on function app.is_reviewer(uuid) from public;
grant execute on function app.is_reviewer(uuid) to anon, authenticated, service_role;

/**
 * Whether this is the review account's code. Service role only: the review-sign-in Edge Function asks, then makes the
 * sign-in. Ten wrong codes stop it for an hour. It answers false rather than failing, so the tries are kept.
 */
create function public.review_sign_in(p_email text, p_code text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare r app.review_accounts;
begin
  select a.* into r from app.review_accounts a join auth.users u on u.id = a.user_id
   where lower(u.email) = lower(trim(coalesce(p_email, ''))) for update of a;
  if not found or r.until <= now() then return false; end if;
  if r.tries_from < now() - interval '1 hour' then
    update app.review_accounts set tries = 0, tries_from = now() where user_id = r.user_id;
    r.tries := 0;
  end if;
  if r.tries >= 10 then return false; end if;
  if coalesce(p_code, '') !~ '^\d{8}$' or encode(sha256(convert_to(r.salt || p_code, 'UTF8')), 'hex') <> r.code_hash then
    update app.review_accounts set tries = tries + 1 where user_id = r.user_id;
    return false;
  end if;
  update app.review_accounts set tries = 0, used_at = now() where user_id = r.user_id;
  return true;
end $$;
revoke all on function public.review_sign_in(text, text) from public, anon, authenticated;
grant execute on function public.review_sign_in(text, text) to service_role;

/** Makes a parent account with nothing on it the review account, or gives it a new code and day. Owner only. */
create function app.review_account_set(p_user uuid, p_code text, p_until timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare p public.profiles; s text := gen_random_uuid()::text || gen_random_uuid()::text; kid uuid; k record;
begin
  if coalesce(p_code, '') !~ '^\d{8}$' then raise exception 'The code is 8 digits.'; end if;
  if p_until is null or p_until <= now() or p_until > now() + interval '180 days' then raise exception 'Give a day within the next 180 days.'; end if;
  select * into p from public.profiles where id = p_user for update;
  if not found or p.school_role is distinct from 'parent' or p.admin_tier is not null or cardinality(p.permissions) > 0
     or p.carline_duty or p.volunteer_lead or exists (select 1 from app.support_people x where x.user_id = p_user) then
    raise exception 'The review account is a parent without admin powers or duties.';
  end if;
  if not app.is_reviewer(p_user) then
    if exists (select 1 from public.guardians where guardian_id = p_user) then raise exception 'That account has real children linked.'; end if;
    insert into app.review_accounts (user_id, salt, code_hash, until) values (p_user, s, '', p_until);
    delete from public.memberships where user_id = p_user;
    for k in select * from (values ('Avery', 2, 'mother'), ('Jordan', 5, 'mother')) x (first, grade, relation) loop
      insert into public.profiles (first_name, last_name, school_role, grade, managed)
      values (k.first, 'Sample-Review', 'student', k.grade, true) returning id into kid;
      insert into public.guardians (guardian_id, student_id, relation) values (p_user, kid, k.relation);
    end loop;
  end if;
  update app.review_accounts set salt = s, code_hash = encode(sha256(convert_to(s || p_code, 'UTF8')), 'hex'),
    until = p_until, tries = 0, tries_from = now() where user_id = p_user;
end $$;
revoke all on function app.review_account_set(uuid, text, timestamptz) from public, anon, authenticated, service_role;

/** Ends it now: the code stops and it's signed out. It stays confined. Owner only. */
create function app.review_account_end() returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update app.review_accounts set until = now();
  get diagnostics n = row_count;
  delete from auth.sessions where user_id in (select user_id from app.review_accounts);
  return n;
end $$;
revoke all on function app.review_account_end() from public, anon, authenticated, service_role;

-- It stays a parent without powers, whoever edits it.
create function app.review_account_stays() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if app.is_reviewer(new.id) and (new.school_role is distinct from 'parent' or new.admin_tier is not null or cardinality(new.permissions) > 0
     or new.carline_duty or new.volunteer_lead) then
    raise exception 'The stores'' review account stays a parent without admin powers or duties.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function app.review_account_stays() from public, anon, authenticated;
create trigger review_account_stays before update on public.profiles for each row execute function app.review_account_stays();

-- Only its own made-up family can be linked to it, and only by review_account_set.
create function app.review_account_family() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if app.is_reviewer(new.guardian_id) and not exists (select 1 from public.profiles where id = new.student_id and last_name = 'Sample-Review' and managed) then
    raise exception 'The stores'' review account only has made-up children.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function app.review_account_family() from public, anon, authenticated;
create trigger review_account_family before insert or update on public.guardians for each row execute function app.review_account_family();

-- No rule, grade or person puts it in a group: it's quietly left out, so the same rule still adds everyone else.
create function app.review_account_no_groups() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if app.is_reviewer(new.user_id) then return null; end if;
  return new;
end $$;
revoke all on function app.review_account_no_groups() from public, anon, authenticated;
create trigger a_review_account_no_groups before insert on public.memberships for each row execute function app.review_account_no_groups();

-- What it reads straight from the tables. Restrictive: on top of each table's own rules, and nothing changes for anyone else.
create policy "the review account sees only its own family" on public.profiles as restrictive for select to authenticated
  using (not (select app.is_reviewer()) or id = auth.uid() or app.is_guardian_of(id));
create policy "not for the review account" on public.groups as restrictive for select to authenticated using (not (select app.is_reviewer()));
create policy "not for the review account" on public.rosters as restrictive for select to authenticated using (not (select app.is_reviewer()));
create policy "not for the review account" on public.sport_coaches as restrictive for select to authenticated using (not (select app.is_reviewer()));
create policy "the review account's own files" on storage.objects as restrictive for select to authenticated
  using (not (select app.is_reviewer()) or (storage.foldername(name))[1] = auth.uid()::text
         or (bucket_id = 'avatars' and app.child_folder(name) is not null and app.is_guardian_of(app.child_folder(name)))
         or (bucket_id = 'announcements' and app.sees_announcement_file(name)));

-- What it would reach through functions: groups, boards, albums, the Marketplace, Volunteer, other adults' names, and
-- other children's allergies. The same rules as before, with the review account left out.
create or replace function app.trader_role(u uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(app.school_role(u) in ('parent', 'teacher', 'staff', 'admin'), false) and not app.is_reviewer(u)
$$;
create or replace function app.can_volunteer(u uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(app.school_role(u) in ('parent', 'teacher', 'staff', 'admin', 'family'), false) and not app.is_reviewer(u)
$$;
create or replace function app.sees_album(a uuid, u uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public as $$
  select app.school_role(u) is not null and not app.is_substitute(u) and not app.is_reviewer(u)
     and exists (select 1 from gallery_albums g where g.id = a and (app.is_staff(u) or (g.visibility = 'everyone' and (g.grade is null
       or exists (select 1 from gallery_album_members m where m.album_id = g.id and m.user_id = u and m.removed_at is null)))))
$$;
create or replace function app.sees_board(b uuid, u uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public as $$
  select app.school_role(u) is not null and app.school_role(u) not in ('family', 'substitute') and not app.is_reviewer(u)
     and (app.is_staff(u) or app.board_editor(b, u) or app.board_family(b, u))
$$;
create or replace function app.grade_chat_parents(p_group uuid) returns table (user_id uuid)
language sql stable security definer set search_path = public as $$
  select distinct gd.guardian_id
  from groups g
  join profiles s on s.school_role = 'student' and s.class_of = g.school_year + 12 - g.grade
  join guardians gd on gd.student_id = s.id
  join profiles p on p.id = gd.guardian_id
  where g.id = p_group and g.grade is not null and p.school_role in ('parent', 'staff', 'admin') and not app.is_reviewer(p.id)
$$;
create or replace function app.effective_role(g uuid, u uuid default auth.uid()) returns text
language plpgsql stable security definer set search_path = public as $$
declare sr text; r text; vis text; archived boolean;
begin
  sr := app.school_role(u);
  if sr is null or sr in ('family', 'substitute') or app.is_reviewer(u) then return null; end if;  -- signed out, awaiting approval, Family, Substitute or the review account
  if app.has_permission('groups.manage', u) then return 'owner'; end if;
  select role into r from memberships where group_id = g and user_id = u;
  select settings->>'visibility', archived_at is not null into vis, archived from groups where id = g;
  if archived then return case when r = 'owner' then r end; end if;
  if r is not null then return r; end if;
  if vis in ('public', 'school') then return 'subscriber'; end if;
  return null;
end $$;
create or replace function app.can_take_pickup(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = u and school_role is not null and school_role not in ('student', 'substitute')
                   and not managed) and not app.is_reviewer(u) and not app.is_reviewer()
$$;
create or replace function public.lunch_allergy_notes(p_window uuid, p_student uuid) returns table (own text, others text[])
language sql stable security definer set search_path = public as $$
  select case when app.is_guardian_of(p_student) or app.is_staff() then nullif(trim((select allergies from student_details where student_id = p_student)), '') end,
         coalesce((select array_agg(distinct trim(d.allergies) order by trim(d.allergies))
           from student_details d join profiles p on p.id = d.student_id join lunch_windows w on w.id = p_window
           where p.school_role = 'student' and p.grade between w.grade_from and w.grade_to and trim(d.allergies) <> ''
             and not app.is_reviewer()), '{}')
  where p_student in (select app.lunch_kids()) or app.is_staff()
$$;
