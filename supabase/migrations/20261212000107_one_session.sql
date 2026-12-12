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
-- A computer next to the phone: the device holding the sign-in makes a one-time code (session_link_code, 5 minutes),
-- and a computer signed in to the same account types it (session_link). The computer is then linked to that sign-in
-- with its own device secret, until the end of the school day (12 hours at most), without signing the phone out; the
-- phone keeps the push notifications. Either one ends it (session_unlink), and the link ends with the phone's sign-in.
-- Signing in on the computer without a code still signs the phone out.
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

/** A computer linked to the account's sign-in (one at a time), with its own device key. */
create table app.linked_sessions (
  user_id     uuid primary key references public.profiles (id) on delete cascade,
  session_id  text not null,
  holder      text not null,           -- the active sign-in it was linked to: it ends with it
  platform    text,
  k_ipad      bytea not null,
  k_opad      bytea not null,
  linked_at   timestamptz not null default now(),
  expires_at  timestamptz not null
);
/** The one-time code the holding device made for linking a computer. */
create table app.link_codes (
  user_id     uuid primary key references public.profiles (id) on delete cascade,
  code_hash   text not null,           -- sha256 of the code, hex
  holder      text not null,
  tries       int not null default 0,
  expires_at  timestamptz not null
);
alter table app.linked_sessions enable row level security;
alter table app.link_codes enable row level security;
revoke all on app.linked_sessions, app.link_codes from public, anon, authenticated;
grant all on app.linked_sessions, app.link_codes to service_role;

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

/** A device's key (64 hex characters) padded and XORed for HMAC (RFC 2104). */
create function app.device_pads(p_key text, out ipad bytea, out opad bytea)
language plpgsql immutable as $$
declare k bytea; i int;
begin
  if p_key is null or p_key !~ '^[0-9a-f]{64}$' then raise exception 'A device key is 32 bytes in hex' using errcode = '22023'; end if;
  k := decode(p_key, 'hex') || decode(repeat('00', 32), 'hex');
  ipad := '\x'::bytea; opad := '\x'::bytea;
  for i in 0..63 loop
    ipad := ipad || set_byte('\x00'::bytea, 0, get_byte(k, i) # 54);
    opad := opad || set_byte('\x00'::bytea, 0, get_byte(k, i) # 92);
  end loop;
end $$;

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
 * replaced, a computer whose link ended, or a token used without its device's proof; anything else goes through.
 */
create function app.check_request() returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  sid text; uid uuid; a app.active_sessions; l app.linked_sessions;
  setup boolean := coalesce(current_setting('request.path', true), '') ~ '/rpc/session_(claim|link)$';
begin
  if coalesce(auth.jwt() ->> 'role', current_user) <> 'authenticated' then return; end if;
  if coalesce(app.setting('one_session'), 'on') = 'off' then return; end if;
  sid := app.session_id(); uid := auth.uid();
  if sid is null or uid is null then return; end if;
  select * into a from app.active_sessions s where s.user_id = uid;
  if not found then
    if app.setting('one_session_strict') = 'true' and not setup then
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
  -- A computer linked to the sign-in: its own proof, while the link lasts.
  select * into l from app.linked_sessions s where s.user_id = uid and s.session_id = sid;
  if found then
    if l.holder <> a.session_id or l.expires_at <= now() then
      raise sqlstate 'PT401' using message = 'link_ended', hint = 'Get a new code on your phone to keep using this computer.';
    end if;
    if not app.device_proof_ok(sid, l.k_ipad, l.k_opad) then
      raise sqlstate 'PT401' using message = 'device_proof', hint = 'This sign-in belongs to another device. Sign in again.';
    end if;
    return;
  end if;
  -- Another sign-in: one from before the claim was signed out by it.
  if coalesce(app.signed_in_at(), '-infinity') <= a.claimed_at then
    raise sqlstate 'PT401' using message = 'session_replaced', hint = 'Your account signed in on another device.';
  end if;
  if app.setting('one_session_strict') = 'true' and not setup then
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
  uid uuid := auth.uid(); sid text := app.session_id(); p record;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if sid is null then raise exception 'This sign-in has no session' using errcode = '22023'; end if;
  -- A replaced sign-in, or a copied token without its device's proof, can't claim (PostgREST checks first too).
  perform app.check_request();
  select * into p from app.device_pads(p_key);
  insert into app.active_sessions (user_id, session_id, platform, k_ipad, k_opad, claimed_at)
  values (uid, sid, left(p_platform, 20), p.ipad, p.opad, now())
  on conflict (user_id) do update set session_id = excluded.session_id, platform = excluded.platform,
    k_ipad = excluded.k_ipad, k_opad = excluded.k_opad, claimed_at = excluded.claimed_at;
  -- A linked computer and an unused code go with the old sign-in.
  delete from app.linked_sessions where user_id = uid;
  delete from app.link_codes where user_id = uid;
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

/** Who holds this account's sign-in, and any linked computer, as this device sees it. */
create function public.session_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  uid uuid := auth.uid(); sid text := app.session_id(); a app.active_sessions; l app.linked_sessions;
begin
  if uid is null then return null; end if;
  select * into a from app.active_sessions where user_id = uid;
  if not found then return jsonb_build_object('here', 'none'); end if;
  select * into l from app.linked_sessions where user_id = uid and holder = a.session_id and expires_at > now();
  return jsonb_build_object(
    'here', case when a.session_id = sid then 'holder' when l.session_id = sid then 'linked' else 'other' end,
    'holder', jsonb_build_object('platform', a.platform, 'since', a.claimed_at),
    'linked', case when l.session_id is null then null
                   else jsonb_build_object('platform', l.platform, 'since', l.linked_at, 'expiresAt', l.expires_at) end);
end $$;
revoke all on function public.session_status() from public, anon;
grant execute on function public.session_status() to authenticated;

/** When a link made now ends: midnight in the school's time, 12 hours at most. */
create function app.link_ends() returns timestamptz language sql stable as $$
  select least(now() + interval '12 hours',
               (date_trunc('day', now() at time zone 'America/Chicago') + interval '1 day') at time zone 'America/Chicago')
$$;

/**
 * The device holding the sign-in makes a 6-digit code for linking a computer, good for 5 minutes and 5 tries. A new
 * code replaces the last one.
 */
create function public.session_link_code() returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  uid uuid := auth.uid(); sid text := app.session_id(); code text;
begin
  perform app.check_request();
  if uid is null or not exists (select 1 from app.active_sessions where user_id = uid and session_id = sid) then
    raise exception 'Make the code on the phone that''s signed in.' using errcode = '42501';
  end if;
  -- gen_random_uuid() is cryptographically random.
  code := lpad(((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))::bit(48)::bigint) % 1000000)::text, 6, '0');
  insert into app.link_codes (user_id, code_hash, holder, tries, expires_at)
  values (uid, encode(sha256(convert_to(code, 'UTF8')), 'hex'), sid, 0, now() + interval '5 minutes')
  on conflict (user_id) do update set code_hash = excluded.code_hash, holder = excluded.holder, tries = 0,
    expires_at = excluded.expires_at;
  return jsonb_build_object('code', code, 'expiresAt', now() + interval '5 minutes');
end $$;
revoke all on function public.session_link_code() from public, anon;
grant execute on function public.session_link_code() to authenticated;

/**
 * A computer signed in to the same account links itself to the phone's sign-in with the phone's code and a secret of
 * its own (p_key, like session_claim). Answers { ok, now, expiresAt }, or { ok: false, error } for a wrong or expired
 * code (a wrong try is counted, so it isn't an exception that would undo the count).
 */
create function public.session_link(p_code text, p_key text, p_platform text default null) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  uid uuid := auth.uid(); sid text := app.session_id(); c app.link_codes; a app.active_sessions; p record;
  ends timestamptz := app.link_ends();
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if sid is null then raise exception 'This sign-in has no session' using errcode = '22023'; end if;
  perform app.check_request();
  select * into p from app.device_pads(p_key);
  select * into a from app.active_sessions where user_id = uid;
  if not found then return jsonb_build_object('ok', false, 'error', 'Your account isn''t signed in on a phone.'); end if;
  if a.session_id = sid then return jsonb_build_object('ok', false, 'error', 'This is the device that''s signed in.'); end if;
  select * into c from app.link_codes where user_id = uid for update;
  if not found or c.expires_at <= now() or c.holder <> a.session_id or c.tries >= 5 then
    delete from app.link_codes where user_id = uid;
    return jsonb_build_object('ok', false, 'error', 'That code has expired. Get a new one on your phone.');
  end if;
  if c.code_hash <> encode(sha256(convert_to(regexp_replace(coalesce(p_code, ''), '\D', '', 'g'), 'UTF8')), 'hex') then
    update app.link_codes set tries = tries + 1 where user_id = uid;
    return jsonb_build_object('ok', false, 'error', 'That code is wrong. Check your phone and try again.');
  end if;
  delete from app.link_codes where user_id = uid;
  insert into app.linked_sessions (user_id, session_id, holder, platform, k_ipad, k_opad, linked_at, expires_at)
  values (uid, sid, a.session_id, left(p_platform, 20), p.ipad, p.opad, now(), ends)
  on conflict (user_id) do update set session_id = excluded.session_id, holder = excluded.holder,
    platform = excluded.platform, k_ipad = excluded.k_ipad, k_opad = excluded.k_opad, linked_at = excluded.linked_at,
    expires_at = excluded.expires_at;
  -- Any other sign-in (an earlier computer) ends.
  begin
    delete from auth.sessions s where s.user_id = uid and s.id::text not in (sid, a.session_id);
  exception when insufficient_privilege or undefined_table then null;
  end;
  return jsonb_build_object('ok', true, 'now', extract(epoch from now()), 'expiresAt', ends);
end $$;
revoke all on function public.session_link(text, text, text) from public, anon;
grant execute on function public.session_link(text, text, text) to authenticated;

/** The phone or the computer ends the link: the computer is signed out. */
create function public.session_unlink() returns void
language plpgsql volatile security definer set search_path = public as $$
declare uid uuid := auth.uid(); l app.linked_sessions;
begin
  perform app.check_request();
  -- Kept as ended (not deleted), so the computer's token is refused at once rather than taken for a new sign-in.
  update app.linked_sessions set expires_at = least(expires_at, now()) where user_id = uid returning * into l;
  if l.session_id is not null then
    begin
      delete from auth.sessions s where s.user_id = uid and s.id::text = l.session_id;
    exception when insufficient_privilege or undefined_table then null;
    end;
  end if;
end $$;
revoke all on function public.session_unlink() from public, anon;
grant execute on function public.session_unlink() to authenticated;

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
