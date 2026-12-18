-- The app's own emails (car line pickups, declined role requests) come from the school's domain, verified in NET's
-- Resend account on Dec 18, 2026 (ROADMAP → Clean start, 1), like the sign-in codes Supabase sends.
update app.settings set value = 'KH Royals <noreply@khroyals.com>' where key = 'email_from';
