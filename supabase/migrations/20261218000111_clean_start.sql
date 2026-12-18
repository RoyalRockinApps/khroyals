-- Clean start, step 6 (ROADMAP → Clean start): wipe a school's live project back to its school content before the real
-- onboarding. Run only by scripts/clean_start.mjs through the Management API (as the database owner, never from the
-- app): app.clean_start_plan() says what would go and what stays; app.clean_start('wipe everything') deletes every
-- account and everything people made, in one transaction. Files in Storage are removed by the script (Supabase
-- refuses deleting them in SQL).
--
-- Kept (approved by Pat, Dec 17, 2026): the schema and settings, admin role definitions, academies (and their boards,
-- emptied), the school calendar (events not in a group), Royal News issues, dress-up days and lunch times; plus the
-- tables migrations fill that the app needs to work (the College & Career checklist, photo categories, A/B test
-- definitions) and the list of applied migrations. Run `scripts/presentation_data.mjs --remove` first, so no sample
-- rows are left in the kept tables.

/** Tables kept whole, and the rows kept in two more (boards: the academies'; events: the school calendar's). */
create function app.clean_start_keeps() returns text[]
language sql immutable as $$
  select array['app.settings', 'app.applied_migrations', 'public.admin_roles', 'public.academies', 'public.newsletters',
               'public.dress_days', 'public.lunch_windows', 'public.lunch_closed_days', 'public.college_steps',
               'public.gallery_categories', 'public.experiments']
$$;

create function app.clean_start_where(t text) returns text
language sql immutable as $$
  select case t when 'public.boards' then 'academy_id is null' when 'public.events' then 'group_id is not null' end
$$;

-- The last director can't be removed, except by the wipe (which no signed-in person can run).
create or replace function app.keep_a_director() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if current_setting('app.clean_start', true) = 'on' and auth.uid() is null then return coalesce(new, old); end if;
  if old.admin_tier = 'director'
     and (tg_op = 'DELETE' or new.admin_tier is distinct from 'director' or new.school_role is null)
     and not exists (select 1 from profiles
                     where admin_tier = 'director' and school_role is not null and id <> old.id) then
    raise exception 'There must always be at least one director. Make someone else a director first.'
      using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;

/** Every table in public and app: how many rows now, and how many the wipe keeps. */
create function app.clean_start_plan() returns table (tbl text, total bigint, kept bigint)
language plpgsql security definer set search_path = public as $$
declare t text; w text; n bigint; k bigint;
begin
  for t in select n.nspname || '.' || c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where c.relkind in ('r', 'p') and n.nspname in ('public', 'app') order by 1 loop
    execute format('select count(*) from %s', t) into n;
    w := app.clean_start_where(t);
    k := case when t = any (app.clean_start_keeps()) then n else 0 end;
    if w is not null then
      execute format('select count(*) from %s where not (%s)', t, w) into k;
    end if;
    tbl := t; total := n; kept := k;
    return next;
  end loop;
end $$;

/**
 * The wipe. Deletes every account (auth users, so their sign-ins, identities and sessions go too) and every row in
 * public and app except what app.clean_start_keeps() and app.clean_start_where() keep, in one transaction. Then the
 * daily jobs make this year's grade chats and albums again. Returns rows deleted per table.
 */
create function app.clean_start(p_confirm text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t text; w text; n bigint; done jsonb := '{}'::jsonb; left_over text[]; pass int := 0; err text;
begin
  if p_confirm is distinct from 'wipe everything' then raise exception 'Say ''wipe everything'' to wipe.'; end if;
  if auth.uid() is not null then raise exception 'The wipe runs from the server, never from a signed-in account.'; end if;
  perform set_config('app.clean_start', 'on', true);

  delete from auth.users;
  get diagnostics n = row_count;
  done := done || jsonb_build_object('auth.users', n);

  -- Every other table, in passes: a table another one still points at waits for the next pass.
  select array_agg(x order by x) into left_over from (
    select n.nspname || '.' || c.relname x from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('r', 'p') and n.nspname in ('public', 'app')
      and not (n.nspname || '.' || c.relname = any (app.clean_start_keeps()))) s;
  while left_over is not null and cardinality(left_over) > 0 and pass < 20 loop
    pass := pass + 1;
    for t in select unnest(left_over) loop
      w := app.clean_start_where(t);
      begin
        execute format('delete from %s%s', t, case when w is null then '' else ' where ' || w end);
        get diagnostics n = row_count;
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

  perform set_config('app.clean_start', 'off', true);
  return done;
end $$;

revoke all on function app.clean_start_keeps(), app.clean_start_where(text), app.clean_start_plan(), app.clean_start(text)
  from public, anon, authenticated, service_role;
