-- Passwordless means passwordless on the server too. Supabase's email provider also accepts a password, and with
-- email confirmation off anyone could register a not-yet-used address with one and be signed in at once, without the
-- inbox: with the whitelist on they'd get that person's role. scripts/supabase_setup.mjs now turns confirmation on;
-- this discards passwords, ends sign-ins made with one and refuses their requests. Made-up accounts on the reserved
-- .test domain (demo projects) keep theirs: nobody can receive mail there, so none can be confirmed or listed.

create or replace function app.no_passwords() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if lower(coalesce(new.email, '')) not like '%.test' then new.encrypted_password := ''; end if;
  return new;
end $$;
revoke all on function app.no_passwords() from public, anon, authenticated;
drop trigger if exists no_passwords on auth.users;
create trigger no_passwords before insert or update of encrypted_password, email on auth.users
  for each row execute function app.no_passwords();

-- Passwords set before now, and the sign-ins made with them.
update auth.users set encrypted_password = '' where lower(coalesce(email, '')) not like '%.test' and coalesce(encrypted_password, '') <> '';
do $$
begin
  if to_regclass('auth.mfa_amr_claims') is not null then
    delete from auth.sessions s using auth.users u
     where u.id = s.user_id and lower(coalesce(u.email, '')) not like '%.test'
       and exists (select 1 from auth.mfa_amr_claims c where c.session_id = s.id and c.authentication_method = 'password');
  end if;
end $$;

create or replace function app.check_request() returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  sid text; uid uuid; a app.active_sessions; l app.linked_sessions;
  setup boolean := coalesce(current_setting('request.path', true), '') ~ '/rpc/session_(claim|link)$';
begin
  if coalesce(auth.jwt() ->> 'role', current_user) <> 'authenticated' then return; end if;
  -- The app has no passwords, so a sign-in made with one isn't the account's owner (made-up .test accounts aside).
  if jsonb_path_exists(auth.jwt(), '$.amr[*] ? (@.method == "password")') and lower(coalesce(auth.jwt() ->> 'email', '')) not like '%.test' then
    raise sqlstate 'PT401' using message = 'password_sign_in', hint = 'Sign in with the code we email you.';
  end if;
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
