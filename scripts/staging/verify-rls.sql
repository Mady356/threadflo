-- Run AFTER apply-001-014.sql on staging project zfxfdnwidxkwbznmnwoy
-- Expected: current_user = postgres; operational tables rls_enabled=true with policies;
--           no public table with rls_enabled=false; auth/storage schemas untouched by us.

select current_user, current_database();

-- 1) All public base tables: RLS on?
select
  c.relname as table_name,
  c.relrowsecurity as rls_enabled,
  c.relforcerowsecurity as rls_forced,
  coalesce((
    select count(*) from pg_policy p where p.polrelid = c.oid
  ), 0) as policy_count
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind = 'r'
order by c.relrowsecurity asc, c.relname;

-- 2) Critical operational tables must exist + RLS + >=1 select policy (except accounting creds)
with needed(table_name, min_policies) as (
  values
    ('businesses', 1),
    ('user_profiles', 1),
    ('business_groups', 1),
    ('company_entities', 1),
    ('products', 1),
    ('inventory_units', 1),
    ('inventory_movements', 1),
    ('purchase_entries', 1),
    ('sale_entries', 1),
    ('production_jobs', 1),
    ('operational_idempotency_keys', 1),
    ('demo_operational_snapshots', 1),
    ('accounting_connections', 0), -- RLS on, zero policies = deny authenticated
    ('apply_stock_delta_exists', 0)
)
select
  n.table_name,
  case
    when n.table_name = 'apply_stock_delta_exists' then
      exists(select 1 from pg_proc p join pg_namespace ns on ns.oid=p.pronamespace where ns.nspname='public' and p.proname='apply_stock_delta')
    else to_regclass('public.' || n.table_name) is not null
  end as exists_ok,
  case
    when n.table_name = 'apply_stock_delta_exists' then true
    else coalesce((select c.relrowsecurity from pg_class c join pg_namespace ns on ns.oid=c.relnamespace where ns.nspname='public' and c.relname=n.table_name), false)
  end as rls_ok,
  case
    when n.table_name = 'apply_stock_delta_exists' then 0
    else coalesce((
      select count(*) from pg_policy p
      join pg_class c on c.oid = p.polrelid
      join pg_namespace ns on ns.oid = c.relnamespace
      where ns.nspname='public' and c.relname=n.table_name
    ), 0)
  end as policy_count,
  n.min_policies
from needed n
order by 1;

-- 3) Confirm we did not create tables inside auth/storage (bucket row OK)
select n.nspname, count(*) as user_tables
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname in ('auth', 'storage')
  and c.relkind = 'r'
  and c.relname in ('businesses', 'user_profiles', 'products') -- should be 0
group by 1;

select id, name, public from storage.buckets where id = 'satvaseekr-evidence';

-- 4) Any public table still missing RLS? (expect 0 rows)
select c.relname
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
