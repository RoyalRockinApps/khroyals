-- Pasting a list into "Who can sign up" (roadmap 6). Being on the list is the school's approval, so an import may not
-- take anything away or decide between two answers:
--   * someone already on the list with an admin role keeps the entry as it is (before, a pasted line cleared the admin role
--     and the note), and a line that gives them another role is refused: that entry is changed by itself;
--   * a line without a name or note keeps the ones there;
--   * the same email twice with two roles is refused.
-- As before, it loads whole or not at all, each row checked by allowed_email_save.

create or replace function public.allowed_emails_import(p_rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare r jsonb; a app.allowed_emails%rowtype; e text; want text; clash text; n int := 0;
begin
  perform app.require_permission('people.approve');
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'The file has no emails in it.'; end if;
  if jsonb_array_length(p_rows) > 2000 then raise exception 'That''s more than 2,000 rows. Split the file.'; end if;
  select x.email into clash from (
      select lower(trim(coalesce(v->>'email', ''))) as email, coalesce(nullif(lower(trim(v->>'role')), ''), 'parent') as school_role
      from jsonb_array_elements(p_rows) v) x
    group by x.email having count(distinct x.school_role) > 1 limit 1;
  if clash is not null then raise exception '% is there twice with different roles. Nothing was added.', clash; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    e := lower(trim(coalesce(r->>'email', '')));
    want := coalesce(nullif(lower(trim(r->>'role')), ''), 'parent');
    select * into a from app.allowed_emails where email = e;
    if a.admin_tier is not null then
      if a.school_role = want then continue; end if;
      raise exception '% has an admin role on the list, so change that entry by itself. Nothing was added.', e;
    end if;
    perform public.allowed_email_save(e, coalesce(nullif(trim(r->>'firstName'), ''), a.first_name, ''),
      coalesce(nullif(trim(r->>'lastName'), ''), a.last_name, ''), want, null, coalesce(nullif(trim(r->>'note'), ''), a.note, ''));
    n := n + 1;
  end loop;
  return n;
end $$;
