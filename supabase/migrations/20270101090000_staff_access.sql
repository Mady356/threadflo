-- Staff access: one kind of staff who record purchases, production and sales.
--
-- Until now a person had one work area (sales, purchase or production), and the database's own checks name those
-- areas. This adds 'staff' wherever one of them is allowed, and lets whoever records a purchase save it. Approvals,
-- which name only the owner, full access and managers, are not touched, and neither is who may read what the shop paid (public.sees_buying_prices()).
--
-- It can be run more than once: a check that already names 'staff' is left alone. It changes no rows.

alter table public.user_profiles drop constraint if exists user_profiles_role_check;
alter table public.user_profiles add constraint user_profiles_role_check
  check (role in ('owner','admin','manager','staff','purchase','production','inventory','sales','viewer'));
alter table public.business_memberships drop constraint if exists business_memberships_role_check;
alter table public.business_memberships add constraint business_memberships_role_check
  check (role in ('owner','admin','manager','staff','purchase','production','inventory','sales','viewer'));
alter table public.business_invitations drop constraint if exists business_invitations_role_check;
alter table public.business_invitations add constraint business_invitations_role_check
  check (role in ('admin','manager','staff','purchase','production','sales'));

do $staff$
declare
  f record;
  body text;
  changed text;
  list text;
  total int := 0;
begin
  for f in
    select p.oid, p.proname from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.proname <> 'sees_buying_prices'
      and (p.prosrc ~ '''(purchase|sales|production)''' or p.prosrc ~ 'posting_permission_denied')
    order by p.proname, p.oid
  loop
    body := pg_get_functiondef(f.oid);
    changed := body;
    -- 1. A list of who may do something: ('owner','admin','manager','purchase') and the like.
    for list in
      select distinct m[1] from regexp_matches(body, '(\(\s*''owner''[^()]*\))', 'g') m
      where m[1] ~ '''(purchase|sales|production)''' and m[1] !~ '''staff''' and m[1] !~ '''accounts'''
    loop
      changed := replace(changed, list, regexp_replace(list, '\s*\)$', ',''staff'')'));
    end loop;
    -- 2. The people who get a branch of their own when they join.
    changed := regexp_replace(changed, '\(\s*''sales''\s*,\s*''purchase''\s*,\s*''production''\s*\)', '(''sales'',''purchase'',''production'',''staff'')', 'g');
    -- 3. "Someone in Sales (or Production) needs this branch": the same goes for staff.
    changed := regexp_replace(changed, '(\m(?:actor_)?role)\s*=\s*''(sales|production)''', '\1 in (''\2'',''staff'')', 'g');
    -- 4. Saving a purchase was the owner's or a manager's. Whoever records a purchase now saves it.
    changed := regexp_replace(changed,
      'role\s+in\s*\(\s*''owner''\s*,\s*''admin''\s*,\s*''manager''\s*\)(\s*\)\s*then\s+raise\s+exception\s+''posting_permission_denied'')',
      'role in (''owner'',''admin'',''manager'',''staff'',''purchase'')\1', 'g');
    if changed <> body then
      execute changed;
      total := total + 1;
    end if;
  end loop;
  raise notice 'staff access: % database steps now allow staff', total;
end
$staff$;

create or replace function public.staff_access_version() returns integer language sql immutable as $$ select 1 $$;
revoke all on function public.staff_access_version() from public;
grant execute on function public.staff_access_version() to service_role;
