-- Ben Nelson and Pat Guettler build and test the app: App Admin (supabase/migrations/…_app_admin.sql). Their entries
-- on the whitelist give it at sign-up; an account they already have (support mode's people, or one made with a listed
-- email) gets it now.
update app.allowed_emails set school_role = 'admin', admin_tier = 'app_admin'
 where lower(trim(first_name) || ' ' || trim(last_name)) in ('ben nelson', 'pat guettler');

update public.profiles p set admin_tier = 'app_admin'
 where p.school_role is not null and p.school_role not in ('student', 'family', 'substitute') and not p.managed
   and (p.id in (select s.user_id from app.support_people s)
     or p.id in (select pp.id from public.profile_private pp
                   join app.allowed_emails a on a.email = lower(trim(pp.email)) where a.admin_tier = 'app_admin'));
