-- One sign-in per account, held by the device that made it.
--
-- Signing in anywhere (phone or web) signs the account out everywhere else: the app calls session_claim right after
-- signing in, which makes this sign-in the account's only one (app.active_sessions), ends the others' sign-ins
-- (auth.sessions, so their refresh tokens stop working) and drops the other devices' push tokens.
--
-- The claim also hands the server a secret made on the device (kept in the phone's keychain / keystore, "this device
-- only", or a non-extractable key in the browser). From then on every request of that sign-in carries
-- x-device-proof: <unix seconds>.<hex HMAC-SHA256(secret, "<session id>.<seconds>")>, and app.check_request (run by
-- PostgREST before every request, and by the AWS API) refuses:
--   * a token of a sign-in older than the account's claimed one (session_replaced): the device that was signed out;
--   * a token of the claimed sign-in without a fresh proof (device_proof): the token was copied off the device.
-- A sign-in newer than the claim that hasn't claimed yet (an app from before this change) still works, until the
-- `one_session_strict` setting is 'true'. The `one_session` setting 'off' turns the whole check off.
--
-- Realtime and Storage don't run the check: a signed-out device loses them when its token expires (keep the JWT
-- expiry short, DEVELOPING.md).

create table app.active_sessions (
  user_id     uuid primary key references public.profiles (id) on delete cascade,
  session_id  text not null,           -- the JWT's session_id (Supabase) or origin_jti (Cognito)
  platform    text,
  k_ipad      bytea not null,          -- the device's HMAC key, padded and XORed (RFC 2104), so a check is two sha256()
  k_opad      bytea not null,
  claimed_at  timestamptz not null default now()
);
alter table app.active_sessions enable row level security;
revoke all on app.active_sessions from public, anon, authenticated;
grant all on app.active_sessions to service_role;

insert into app.settings values ('one_session', 'on'), ('one_session_strict', 'false') on conflict (key) do nothing;

-- Push tokens remember which sign-in registered them, so a claim drops every other device's.
alter table public.push_tokens add column session_id text;

/** The sign-in a request's token belongs to: Supabase's session_id, Cognito's origin_jti. */
create function app.session_id() returns text language sql stable as $$
  select nullif(coalesce(auth.jwt() ->> 'session_id', auth.jwt() ->> 'origin_jti'), '')
$$;

/** When the token's sign-in happened: the first of its sign-in methods (Supabase amr), else Cognito's auth_time. */
create function app.signed_in_at() returns timestamptz language sql stable as $$
  select coalesce(
    (select to_timestamp(min((m ->> 'timestamp')::double precision))
       from jsonb_array_elements(case when jsonb_typeof(auth.jwt() -> 'amr') = 'array' then auth.jwt() -> 'amr' else '[]'::jsonb end) m
      where m ->> 'timestamp' ~ '^[0-9]+(\.[0-9]+)?$'),
    to_timestamp(nullif(auth.jwt() ->> 'auth_time', '')::double precision))
$$;

/** HMAC-SHA256 with a key already padded (app.active_sessions), hex. */
create function app.device_hmac(p_ipad bytea, p_opad bytea, p_msg text) returns text
language sql immutable as $$
  select encode(sha256(p_opad || sha256(p_ipad || convert_to(p_msg, 'UTF8'))), 'hex')
$$;

/** Whether a request's x-device-proof was made by the claimed device in the last five minutes. */
create function app.device_proof_ok(p_sid text, p_ipad bytea, p_opad bytea) returns boolean
language plpgsql stable as $$
declare
  h text := nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-device-proof';
  ts text; mac text;
begin
  if h is null or h !~ '^[0-9]{9,12}\.[0-9a-f]{64}$' then return false; end if;
  ts := split_part(h, '.', 1); mac := split_part(h, '.', 2);
  if abs(extract(epoch from now()) - ts::bigint) > 300 then return false; end if;
  return app.device_hmac(p_ipad, p_opad, p_sid || '.' || ts) = mac;
end $$;

/**
 * Run before every request (PostgREST's db-pre-request; the AWS API calls it too). Raises PT401 for a sign-in that was
 * replaced or a token used without its device's proof; anything else goes through untouched.
 */
create function app.check_request() returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  sid text; uid uuid; a app.active_sessions;
begin
  if coalesce(auth.jwt() ->> 'role', current_user) <> 'authenticated' then return; end if;
  if coalesce(app.setting('one_session'), 'on') = 'off' then return; end if;
  sid := app.session_id(); uid := auth.uid();
  if sid is null or uid is null then return; end if;
  select * into a from app.active_sessions s where s.user_id = uid;
  if not found then
    if app.setting('one_session_strict') = 'true'
       and coalesce(current_setting('request.path', true), '') !~ '/rpc/session_claim$' then
      raise sqlstate 'PT401' using message = 'session_unclaimed', hint = 'Sign in again on this device.';
    end if;
    return;
  end if;
  if a.session_id = sid then
    if not app.device_proof_ok(sid, a.k_ipad, a.k_opad) then
      raise sqlstate 'PT401' using message = 'device_proof', hint = 'This sign-in belongs to another device. Sign in again.';
    end if;
    return;
  end if;
  -- Another sign-in: one from before the claim was signed out by it.
  if coalesce(app.signed_in_at(), '-infinity') <= a.claimed_at then
    raise sqlstate 'PT401' using message = 'session_replaced', hint = 'Your account signed in on another device.';
  end if;
  if app.setting('one_session_strict') = 'true'
     and coalesce(current_setting('request.path', true), '') !~ '/rpc/session_claim$' then
    raise sqlstate 'PT401' using message = 'session_unclaimed', hint = 'Sign in again on this device.';
  end if;
end $$;
revoke all on function app.check_request() from public;
grant execute on function app.check_request() to anon, authenticated, service_role;

/**
 * Make this sign-in the account's only one, held by this device. p_key is the device's secret (64 hex characters, 32
 * bytes), made on the device and kept there. Every other sign-in ends and every other device's push token goes.
 * Answers the server's clock, so the device's proofs are on time even when its own clock is off.
 */
create function public.session_claim(p_key text, p_platform text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid(); sid text := app.session_id();
  k bytea; ipad bytea := '\x'::bytea; opad bytea := '\x'::bytea; i int;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if sid is null then raise exception 'This sign-in has no session' using errcode = '22023'; end if;
  -- A replaced sign-in, or a copied token without its device's proof, can't claim (PostgREST checks first too).
  perform app.check_request();
  if p_key is null or p_key !~ '^[0-9a-f]{64}$' then raise exception 'A device key is 32 bytes in hex' using errcode = '22023'; end if;
  k := decode(p_key, 'hex') || decode(repeat('00', 32), 'hex');
  for i in 0..63 loop
    ipad := ipad || set_byte('\x00'::bytea, 0, get_byte(k, i) # 54);
    opad := opad || set_byte('\x00'::bytea, 0, get_byte(k, i) # 92);
  end loop;
  insert into app.active_sessions (user_id, session_id, platform, k_ipad, k_opad, claimed_at)
  values (uid, sid, left(p_platform, 20), ipad, opad, now())
  on conflict (user_id) do update set session_id = excluded.session_id, platform = excluded.platform,
    k_ipad = excluded.k_ipad, k_opad = excluded.k_opad, claimed_at = excluded.claimed_at;
  delete from push_tokens where user_id = uid and session_id is distinct from sid;
  -- End the other sign-ins, so their refresh tokens stop working. The check above refuses them either way.
  begin
    delete from auth.sessions s where s.user_id = uid and s.id::text <> sid;
  exception when insufficient_privilege or undefined_table then null;
  end;
  return jsonb_build_object('now', extract(epoch from now()));
end $$;
revoke all on function public.session_claim(text, text) from public, anon;
grant execute on function public.session_claim(text, text) to authenticated;

create or replace function public.register_push_token(p_token text, p_platform text) returns void
language sql security definer set search_path = public as $$
  insert into push_tokens (token, user_id, platform, session_id) values (p_token, auth.uid(), p_platform, app.session_id())
  on conflict (token) do update set user_id = auth.uid(), platform = excluded.platform, session_id = excluded.session_id, updated_at = now()
$$;

-- PostgREST runs the check before every request.
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'authenticator') then
    execute 'alter role authenticator set pgrst.db_pre_request = ''app.check_request''';
  end if;
exception when insufficient_privilege then
  raise warning 'Run as the postgres role: alter role authenticator set pgrst.db_pre_request = ''app.check_request''';
end $$;
notify pgrst, 'reload config';
