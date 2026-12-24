-- What the migrations expect from a Supabase database, on plain PostgreSQL (Aurora PostgreSQL on AWS).
--
-- Run once on each school's new database, before supabase/migrations/*.sql; after every batch of migrations run
-- `select realtime.sync()` (live updates for the tables the migrations publish). The migrations themselves run unchanged.
-- tests/aws-db.test.ts runs exactly that in PGlite. aws/README.md explains the design.
--
-- It stands in for:
--   * the API roles (anon, authenticated, service_role) the API switches to for each call (`set local role`);
--   * Supabase Auth's auth.users, auth.uid() and auth.jwt(): the API puts the signed-in person's profile id and their
--     session's assurance level (aal1/aal2) in the same settings PostgREST uses, so every RLS policy and function works;
--     a Cognito user is linked to their row by `cognito_sub` (auth.sign_in);
--   * Supabase Storage's storage.buckets / storage.objects: the files stay in S3, but each file still has its row, so
--     the migrations' storage policies decide who may upload, read and remove it, exactly as before;
--   * pg_net's net.http_post and Supabase Realtime: instead of calling out of the database, they write to aws.outbox in
--     the same transaction; the API sends them once the transaction commits (aws/api/outbox.ts), and the scheduler
--     Lambda sends what scheduled jobs leave there.

-- ---------------------------------------------------------------------------------------------------------------
-- Roles. The API's login role is made by the deploy step (aws/README.md) and granted these three.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    begin
      create role service_role nologin noinherit bypassrls;
    exception when insufficient_privilege then
      -- Some managed databases keep BYPASSRLS for the real superuser: service work then runs as the schema's owner.
      create role service_role nologin noinherit;
      raise notice 'service_role made without BYPASSRLS';
    end;
  end if;
end $$;
grant usage on schema public to anon, authenticated, service_role;

-- Like Supabase: new functions in public are granted to the API roles, so a migration that forgets to revoke behaves
-- exactly as it does on Supabase (and tests/db.test.ts catches it the same way).
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- Auth.
create schema if not exists auth;
grant usage on schema auth to anon, authenticated, service_role;

create table if not exists auth.users (
  id                 uuid primary key default gen_random_uuid(),
  email              text,
  encrypted_password text,                              -- unused (Cognito); Supabase's column, which migrations touch
  raw_user_meta_data jsonb default '{}',
  last_sign_in_at    timestamptz,
  created_at         timestamptz not null default now(),
  -- The person's user in this school's Cognito user pool (its `sub`); null until they first sign in on AWS. People
  -- moved from Supabase keep their id (so every link to their profile carries over) and get this on first sign-in.
  cognito_sub        text unique
);
create index if not exists users_email on auth.users (lower(email));
revoke all on auth.users from anon, authenticated;
grant all on auth.users to service_role;

/** The signed-in person's profile id, as the API set it for this transaction (null when signed out). */
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

/** The session's claims: { sub, aal, role }. `aal` is 'aal2' only in a session verified with an authenticator app. */
create or replace function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
$$;

/**
 * Called by the Cognito trigger Lambda when someone signs in: the profile id for this Cognito user. Finds them by their
 * Cognito user, else by email (an account moved from Supabase, or a student login the parents asked for, made before
 * they first signed in; same-email accounts are one person, as on Supabase), else adds them, which runs the
 * migrations' app.handle_new_user (new people wait for approval). Service role only.
 */
create or replace function auth.sign_in(p_sub text, p_email text, p_meta jsonb default '{}')
returns uuid language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  if coalesce(p_sub, '') = '' or coalesce(p_email, '') = '' then raise exception 'sign_in needs the Cognito user and their email'; end if;
  select id into uid from auth.users where cognito_sub = p_sub;
  if uid is null then
    select id into uid from auth.users where lower(email) = lower(p_email) order by created_at limit 1 for update;
    if uid is not null then
      update auth.users set cognito_sub = p_sub where id = uid;
    else
      insert into auth.users (email, raw_user_meta_data, cognito_sub) values (lower(p_email), coalesce(p_meta, '{}'), p_sub)
      returning id into uid;
    end if;
  end if;
  update auth.users set last_sign_in_at = now() where id = uid;
  return uid;
end $$;
revoke all on function auth.sign_in(text, text, jsonb) from public, anon, authenticated;
grant execute on function auth.sign_in(text, text, jsonb) to service_role;

/** The profile id for a Cognito user, or null (the API's lookup when a token doesn't carry it). Service role only. */
create or replace function auth.user_for(p_sub text) returns uuid language sql stable security definer set search_path = '' as $$
  select id from auth.users where cognito_sub = p_sub
$$;
revoke all on function auth.user_for(text) from public, anon, authenticated;
grant execute on function auth.user_for(text) to service_role;

/**
 * Authenticator-app (TOTP) factors and sign-in sessions, for step-up MFA: admin powers count only in a session verified
 * with a code (aal2), as on Supabase. A session is a Cognito sign-in (its access tokens' `origin_jti`, the same through
 * every refresh). The API checks codes (aws/api/mfa.ts); only the service role reads these.
 */
create table if not exists auth.mfa_factors (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  friendly_name text,
  secret        text not null,                          -- base32
  status        text not null default 'unverified' check (status in ('unverified', 'verified')),
  last_step     bigint not null default 0,              -- the last 30-second step a code was used for: no replays
  failures      int not null default 0,                 -- wrong codes in a row (5 locks it for 5 minutes)
  last_failure  timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists mfa_factors_user on auth.mfa_factors (user_id);
create table if not exists auth.sessions (
  id         text primary key,                          -- origin_jti
  user_id    uuid not null references auth.users (id) on delete cascade,
  aal        text not null default 'aal1' check (aal in ('aal1', 'aal2')),
  factor_id  uuid references auth.mfa_factors (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists sessions_user on auth.sessions (user_id);
revoke all on auth.mfa_factors, auth.sessions from anon, authenticated;
grant all on auth.mfa_factors, auth.sessions to service_role;

/** The caller behind a verified Cognito token: their profile id (null if not linked) and the session's aal. */
create or replace function auth.caller(p_sub text, p_session text)
returns table (uid uuid, aal text) language sql stable security definer set search_path = '' as $$
  select u.id, coalesce((select s.aal from auth.sessions s where s.id = p_session and s.user_id = u.id), 'aal1')
  from auth.users u where u.cognito_sub = p_sub
$$;
revoke all on function auth.caller(text, text) from public, anon, authenticated;
grant execute on function auth.caller(text, text) to service_role;

-- A verified factor that's removed takes its sessions back to aal1; so does deleting the factor's person (cascade).
create or replace function auth.factor_gone() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update auth.sessions set aal = 'aal1', updated_at = now() where factor_id = old.id;
  return old;
end $$;
drop trigger if exists factor_gone on auth.mfa_factors;
create trigger factor_gone before delete on auth.mfa_factors for each row execute function auth.factor_gone();

-- ---------------------------------------------------------------------------------------------------------------
-- Storage: a row per file, guarded by the migrations' policies; the bytes are in S3 under <bucket>/<name>.
create schema if not exists storage;
grant usage on schema storage to anon, authenticated, service_role;
create table if not exists storage.buckets (
  id                 text primary key,
  name               text,
  public             boolean default false,
  file_size_limit    bigint,
  allowed_mime_types text[],
  created_at         timestamptz not null default now()
);
create table if not exists storage.objects (
  id         uuid primary key default gen_random_uuid(),
  bucket_id  text references storage.buckets (id),
  name       text,
  owner      uuid default auth.uid(),
  metadata   jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (bucket_id, name)
);
alter table storage.objects enable row level security;
grant select on storage.buckets to anon, authenticated;
grant select, insert, update, delete on storage.objects to anon, authenticated;
grant all on storage.buckets, storage.objects to service_role;

/** 'a/b/c.jpg' → {a,b}, like Supabase's. */
create or replace function storage.foldername(name text) returns text[] language sql immutable as $$
  select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1]
$$;
/** 'a/b/c.jpg' → 'c.jpg'. */
create or replace function storage.filename(name text) returns text language sql immutable as $$
  select (string_to_array(name, '/'))[array_length(string_to_array(name, '/'), 1)]
$$;
/** 'a/b/c.jpg' → 'jpg'. */
create or replace function storage.extension(name text) returns text language sql immutable as $$
  select nullif(substring(storage.filename(name) from '\.([^.]+)$'), '')
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- The outbox: what the database asks of AWS, sent only after its transaction commits (never for a rolled-back one).
--   kind 'invoke'        target = a Lambda's short name (send-push, send-email, student-records), body = its input
--   kind 'poke'          target = an AppSync Events channel (/db/<table>[/<column>/<value>]): "this changed, look again"
--   kind 'login.delete'  target = a Cognito user (sub) whose account was deleted
--   kind 'file.delete'   target = <bucket>/<name>, a file whose storage.objects row was deleted
create schema if not exists aws;
create table if not exists aws.outbox (
  id         bigint generated always as identity primary key,
  tx         bigint not null default txid_current(),
  kind       text not null check (kind in ('invoke', 'poke', 'login.delete', 'file.delete')),
  target     text not null,
  body       jsonb not null default '{}',
  created_at timestamptz not null default now()
);
-- One poke per channel per transaction, however many rows changed.
create unique index if not exists outbox_one_poke on aws.outbox (tx, target) where kind = 'poke';
create index if not exists outbox_tx on aws.outbox (tx);
revoke all on aws.outbox from public, anon, authenticated;

/**
 * Takes the outbox's messages: this transaction's (the API, after a call), or with p_all every committed one (the
 * scheduler, every minute, for what scheduled jobs and anything missed left behind). Skips rows another drain holds.
 */
create or replace function aws.drain(p_all boolean default false)
returns table (kind text, target text, body jsonb) language plpgsql security definer set search_path = '' as $$
declare me bigint := txid_current_if_assigned();
begin
  if not p_all and me is null then return; end if;   -- a read-only call wrote nothing
  return query
    with taken as (
      select o.id from aws.outbox o where p_all or o.tx = me order by o.id for update skip locked
    )
    delete from aws.outbox o using taken where o.id = taken.id returning o.kind, o.target, o.body;
end $$;
revoke all on function aws.drain(boolean) from public, anon, authenticated;
grant usage on schema aws to service_role;
grant execute on function aws.drain(boolean) to service_role;

/** Puts messages back when sending them after the commit failed, for the scheduler to retry. Service role only. */
create or replace function aws.requeue(p_messages jsonb) returns int language sql security definer set search_path = '' as $$
  with put as (
    insert into aws.outbox (kind, target, body)
    select m.kind, m.target, coalesce(m.body, '{}') from jsonb_to_recordset(p_messages) as m(kind text, target text, body jsonb)
    on conflict do nothing returning 1
  ) select count(*)::int from put
$$;
revoke all on function aws.requeue(jsonb) from public, anon, authenticated;
grant execute on function aws.requeue(jsonb) to service_role;

/** A deleted account's Cognito user goes too (delete_my_account, admin_delete_user, student_login_remove). */
create or replace function aws.login_deleted() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.cognito_sub is not null then insert into aws.outbox (kind, target) values ('login.delete', old.cognito_sub); end if;
  return old;
end $$;
drop trigger if exists aws_login_deleted on auth.users;
create trigger aws_login_deleted after delete on auth.users for each row execute function aws.login_deleted();

/** A file whose row is deleted (by the app, or by a function cleaning up) is deleted from S3 too. */
create or replace function aws.file_deleted() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into aws.outbox (kind, target) values ('file.delete', old.bucket_id || '/' || old.name);
  return old;
end $$;
drop trigger if exists aws_file_deleted on storage.objects;
create trigger aws_file_deleted after delete on storage.objects for each row execute function aws.file_deleted();

-- ---------------------------------------------------------------------------------------------------------------
-- pg_net's net.http_post: the migrations call `<functions_url>/<function>`; here it becomes an 'invoke' of that
-- function's Lambda. Set app.settings 'functions_url' to 'aws:' on AWS (any value: only the last segment is used).
create schema if not exists net;
create or replace function net.http_post(
  url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds integer default 5000
) returns bigint language plpgsql security definer set search_path = '' as $$
declare i bigint;
begin
  insert into aws.outbox (kind, target, body) values ('invoke', regexp_replace(url, '^.*/', ''), coalesce(body, '{}'))
  returning id into i;
  return i;
end $$;
revoke all on function net.http_post(text, jsonb, jsonb, jsonb, integer) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- Realtime: the app's live screens listen for "something changed" and fetch again through the API (with RLS), so a
-- poke carries no row data. Channels follow the filters the app subscribes with (aws/api/realtime.ts):
--   /db/<table>/<column>/<value>  for a table routed by a column (a board's items by board_id), else
--   /db/<table>                   for everything else.
-- AppSync Events allows letters, digits and dashes in a channel, so underscores become dashes.
do $$ begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then create publication supabase_realtime; end if;
end $$;
create schema if not exists realtime;
create table if not exists realtime.routes (
  table_name  text not null,
  column_name text not null,
  primary key (table_name, column_name)
);
insert into realtime.routes values
  ('posts', 'group_id'),
  ('board_items', 'board_id'), ('board_posts', 'board_id'), ('board_chat_messages', 'board_id'),
  ('sport_bulletins', 'sport_id'), ('sport_chat_messages', 'sport_id'),
  ('notifications', 'user_id')   -- a personal notification pokes only its person; the rest go to everyone listening
on conflict do nothing;

create or replace function realtime.channel(p_table text, p_column text default null, p_value text default null)
returns text language sql immutable as $$
  select '/db/' || replace(p_table, '_', '-') || coalesce('/' || replace(p_column, '_', '-') || '/' || p_value, '')
$$;

create or replace function realtime.poke() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  now_row jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  was_row jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end;
  col text; val text; routed boolean := false;
begin
  for col in select r.column_name from realtime.routes r where r.table_name = tg_table_name loop
    for val in select distinct v from unnest(array[now_row ->> col, was_row ->> col]) v where v is not null loop
      insert into aws.outbox (kind, target) values ('poke', realtime.channel(tg_table_name, col, val))
      on conflict (tx, target) where kind = 'poke' do nothing;
      routed := true;
    end loop;
  end loop;
  if not routed then
    insert into aws.outbox (kind, target) values ('poke', realtime.channel(tg_table_name))
    on conflict (tx, target) where kind = 'poke' do nothing;
  end if;
  return null;
end $$;

/** Puts the poke trigger on every table in the supabase_realtime publication (and takes it off the rest). */
create or replace function realtime.sync() returns int language plpgsql security definer set search_path = '' as $$
declare t record; n int := 0;
begin
  for t in
    select c.oid::regclass as rel from pg_trigger g join pg_class c on c.oid = g.tgrelid
    where g.tgname = 'realtime_poke'
      and not exists (select 1 from pg_publication_tables p
                      where p.pubname = 'supabase_realtime' and p.schemaname = c.relnamespace::regnamespace::text and p.tablename = c.relname)
  loop
    execute format('drop trigger realtime_poke on %s', t.rel);
  end loop;
  for t in select format('%I.%I', schemaname, tablename) as rel from pg_publication_tables where pubname = 'supabase_realtime' loop
    execute format('drop trigger if exists realtime_poke on %s', t.rel);
    execute format('create trigger realtime_poke after insert or update or delete on %s for each row execute function realtime.poke()', t.rel);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function realtime.sync() from public, anon, authenticated;
