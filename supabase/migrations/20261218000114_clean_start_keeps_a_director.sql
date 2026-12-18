-- Clean start keeps a director (Ben, Dec 18, 2026): the wipe no longer leaves a school with nobody who can approve
-- people until the whitelist's director signs up. app.clean_start now needs the director to keep (scripts/clean_start.mjs
-- --keep-director=<email>) and refuses without one. That account keeps its sign-in, authenticator, name and director
-- role, plus its device's claim (app.active_sessions) and push tokens, so it stays signed in and still gets alerts
-- through the change. Its photo (Storage is emptied) and duties are cleared, and everything else of it goes like
-- everyone else's: children, groups, posts, messages, notifications. Replaces the functions in …_clean_start.sql.

drop function app.clean_start(text);
drop function app.clean_start_plan();
drop function app.clean_start_where(text);

/** The rows a wiped table keeps: the academies' boards, the school calendar, and the kept director's own rows. */
create function app.clean_start_where(t text, p_keep uuid) returns text
language sql immutable as $$
  select case t
    when 'public.boards' then 'academy_id is null'
    when 'public.events' then 'group_id is not null'
    when 'public.profiles' then format('id is distinct from %L', p_keep)
    when 'public.profile_private' then format('id is distinct from %L', p_keep)
    when 'public.push_tokens' then format('user_id is distinct from %L', p_keep)
    when 'app.active_sessions' then format('user_id is distinct from %L', p_keep)
  end
$$;

/** Every table in public and app: how many rows now, and how many the wipe keeps (with p_keep as the director kept). */
create function app.clean_start_plan(p_keep uuid default null) returns table (tbl text, total bigint, kept bigint)
language plpgsql security definer set search_path = public as $$
declare t text; w text; n bigint; k bigint;
begin
  for t in select n.nspname || '.' || c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where c.relkind in ('r', 'p') and n.nspname in ('public', 'app') order by 1 loop
    execute format('select count(*) from %s', t) into n;
    w := app.clean_start_where(t, p_keep);
    k := case when t = any (app.clean_start_keeps()) then n else 0 end;
    if w is not null then
      execute format('select count(*) from %s where not (%s)', t, w) into k;
    end if;
    tbl := t; total := n; kept := k;
    return next;
  end loop;
end $$;

/**
 * The wipe. Deletes every account but the director kept (auth users, so their sign-ins, identities and sessions go too)
 * and every row in public and app except what app.clean_start_keeps() and app.clean_start_where() keep, in one
 * transaction. It goes round again until nothing is left to delete, in case a trigger wrote a row while it ran. Then the
 * daily jobs make this year's grade chats and albums again. Returns rows deleted per table.
 */
create function app.clean_start(p_confirm text, p_keep_director uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  t text; w text; n bigint; done jsonb := '{}'::jsonb; wiped text[]; left_over text[]; pass int; round int := 0;
  moved bigint; err text;
begin
  if p_confirm is distinct from 'wipe everything' then raise exception 'Say ''wipe everything'' to wipe.'; end if;
  if auth.uid() is not null then raise exception 'The wipe runs from the server, never from a signed-in account.'; end if;
  if p_keep_director is null then
    raise exception 'Name the director to keep (scripts/clean_start.mjs --keep-director=<email>), so the school always has one.';
  end if;
  if not exists (select 1 from profiles where id = p_keep_director and admin_tier = 'director'
                   and school_role is not null and not managed) then
    raise exception 'The account to keep must be a director.';
  end if;
  perform set_config('app.clean_start', 'on', true);

  delete from auth.users where id <> p_keep_director;
  get diagnostics n = row_count;
  done := done || jsonb_build_object('auth.users', n);

  -- The director keeps their name, sign-in and role; the photo's file is gone with Storage, and duties start over.
  update profiles set avatar_url = null, carline_duty = false, volunteer_lead = false, extended_care_duty = false,
                      school_nurse = false
   where id = p_keep_director;

  select array_agg(x order by x) into wiped from (
    select n.nspname || '.' || c.relname x from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('r', 'p') and n.nspname in ('public', 'app')
      and not (n.nspname || '.' || c.relname = any (app.clean_start_keeps()))) s;

  -- Every other table, in passes: a table another one still points at waits for the next pass. Rounds repeat the
  -- passes until one deletes nothing.
  loop
    round := round + 1; moved := 0; pass := 0; left_over := wiped;
    while left_over is not null and cardinality(left_over) > 0 and pass < 20 loop
      pass := pass + 1;
      for t in select unnest(left_over) loop
        w := app.clean_start_where(t, p_keep_director);
        begin
          execute format('delete from %s%s', t, case when w is null then '' else ' where ' || w end);
          get diagnostics n = row_count;
          moved := moved + n;
          done := done || jsonb_build_object(t, coalesce((done->>t)::bigint, 0) + n);
          left_over := array_remove(left_over, t);
        exception when foreign_key_violation then
          err := sqlerrm;   -- try again next pass
        end;
      end loop;
    end loop;
    if cardinality(left_over) > 0 then
      raise exception 'Couldn''t empty %: %', array_to_string(left_over, ', '), err;
    end if;
    exit when moved = 0 or round >= 5;
  end loop;

  perform set_config('app.clean_start', 'off', true);
  return done;
end $$;

revoke all on function app.clean_start_where(text, uuid), app.clean_start_plan(uuid), app.clean_start(text, uuid)
  from public, anon, authenticated, service_role;
