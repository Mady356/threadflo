-- 014: Operational schema compatibility + complete business RLS
-- Fixes CREATE IF NOT EXISTS conflicts from 001/002 winning over 004.
-- Additive. Safe for staging. Do not apply to production without backup.

-- ---------------------------------------------------------------------------
-- 1. inventory_units: align with operational mutations + apply_stock_delta
-- ---------------------------------------------------------------------------
alter table inventory_units alter column sku drop not null;

alter table inventory_units add column if not exists barcode text;
alter table inventory_units add column if not exists location_id uuid;
alter table inventory_units add column if not exists company_entity_id uuid;
alter table inventory_units add column if not exists quantity numeric;
alter table inventory_units add column if not exists cost_price numeric;
alter table inventory_units add column if not exists selling_price numeric;
alter table inventory_units add column if not exists received_date date;
alter table inventory_units add column if not exists metadata jsonb;
alter table inventory_units add column if not exists created_at timestamptz;
alter table inventory_units add column if not exists updated_at timestamptz;
alter table inventory_units add column if not exists component_id uuid;

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'inventory_units' and column_name = 'barcode_qr'
  ) then
    execute 'update inventory_units set barcode = coalesce(barcode, barcode_qr) where barcode is null';
  end if;
end $$;

update inventory_units set quantity = coalesce(quantity, 1) where quantity is null;
alter table inventory_units alter column quantity set default 1;
alter table inventory_units alter column quantity set not null;

update inventory_units set metadata = '{}'::jsonb where metadata is null;
alter table inventory_units alter column metadata set default '{}'::jsonb;
alter table inventory_units alter column metadata set not null;

update inventory_units set created_at = coalesce(created_at, now()) where created_at is null;
alter table inventory_units alter column created_at set default now();
alter table inventory_units alter column created_at set not null;

update inventory_units set updated_at = coalesce(updated_at, now()) where updated_at is null;
alter table inventory_units alter column updated_at set default now();
alter table inventory_units alter column updated_at set not null;

update inventory_units set status = 'in_transit' where status = 'transferred';

alter table inventory_units drop constraint if exists inventory_units_status_check;
alter table inventory_units add constraint inventory_units_status_check
  check (status in (
    'in_stock','reserved','in_production','in_transit',
    'sold','returned','damaged','written_off','archived'
  ));

-- ---------------------------------------------------------------------------
-- 2. inventory_movements: restore movement_type check + numeric quantity
-- ---------------------------------------------------------------------------
do $$
begin
  begin
    alter table inventory_movements
      alter column quantity type numeric using quantity::numeric;
  exception when others then
    null;
  end;
end $$;

alter table inventory_movements drop constraint if exists inventory_movements_movement_type_check;
alter table inventory_movements add constraint inventory_movements_movement_type_check
  check (movement_type in (
    'inward','transfer','inter_entity_sale','job_issue','job_receive',
    'sale','return','alteration_send','alteration_receive','adjustment','write_off'
  ));

-- ---------------------------------------------------------------------------
-- 3. sale_entries / purchase_returns / job_receive_records mutation parity
-- ---------------------------------------------------------------------------
alter table sale_entries add column if not exists customer_name text;
alter table sale_entries add column if not exists created_by uuid;
alter table sale_entries add column if not exists invoice_number text;
alter table sale_entries add column if not exists sale_date date;
alter table sale_entries add column if not exists total numeric;
alter table sale_entries add column if not exists status text;
alter table sale_entries add column if not exists company_entity_id uuid;
alter table sale_entries add column if not exists business_group_id uuid;

alter table purchase_returns add column if not exists product_id uuid;
alter table purchase_returns add column if not exists quantity numeric;
alter table purchase_returns add column if not exists product_version_id uuid;
alter table purchase_returns add column if not exists purchase_line_id uuid;
alter table purchase_returns add column if not exists accounting_id uuid;

alter table job_receive_records alter column job_id drop not null;

alter table job_receive_records add column if not exists issue_slip_id uuid;
alter table job_receive_records add column if not exists notes text;
alter table job_receive_records add column if not exists output_product_id uuid;

-- ---------------------------------------------------------------------------
-- 4. Actor columns: drop legacy public.users FKs (auth.users used by APIs)
-- ---------------------------------------------------------------------------
alter table inventory_movements drop constraint if exists inventory_movements_authorized_by_fkey;
alter table inventory_movements drop constraint if exists inventory_movements_created_by_fkey;
alter table job_receive_records drop constraint if exists job_receive_records_received_by_fkey;
alter table job_receive_records drop constraint if exists job_receive_records_approved_by_fkey;
alter table job_issue_slips drop constraint if exists job_issue_slips_issued_by_fkey;

do $$
begin
  begin
    alter table inventory_movements
      add constraint inventory_movements_authorized_by_auth_fkey
      foreign key (authorized_by) references auth.users(id) on delete set null not valid;
  exception when duplicate_object then null;
  when undefined_table then null;
  when invalid_schema_name then null;
  end;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Missing SELECT RLS policies (012 enabled RLS without policies)
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.activity_log') is not null then
    execute 'drop policy if exists ops_activity_log_select on activity_log';
    begin
      execute $p$
        create policy ops_activity_log_select on activity_log
          for select to authenticated
          using (business_group_id in (select public.current_business_group_ids()))
      $p$;
    exception when undefined_column then null;
    end;
  end if;

  if to_regclass('public.raw_data_events') is not null then
    execute 'drop policy if exists ops_raw_events_select on raw_data_events';
    begin
      execute $p$
        create policy ops_raw_events_select on raw_data_events
          for select to authenticated
          using (business_group_id in (select public.current_business_group_ids()))
      $p$;
    exception when undefined_column then null;
    end;
  end if;

  if to_regclass('public.customer_interactions') is not null then
    execute 'drop policy if exists ops_customer_interactions_select on customer_interactions';
    begin
      execute $p$
        create policy ops_customer_interactions_select on customer_interactions
          for select to authenticated
          using (business_group_id in (select public.current_business_group_ids()))
      $p$;
    exception when undefined_column then null;
    end;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 6. Deny authenticated / anon direct writes on operational ledger
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'products',
    'purchase_entries',
    'purchase_line_items',
    'inventory_units',
    'inventory_movements',
    'production_jobs',
    'job_issue_slips',
    'job_receive_records',
    'sale_entries',
    'sale_line_items',
    'purchase_returns',
    'accounting_transactions',
    'customers',
    'customer_interactions',
    'external_parties',
    'inventory_locations',
    'company_entities'
  ]
  loop
    begin
      execute format('revoke insert, update, delete on table %I from authenticated, anon', t);
    exception when undefined_table then null;
    end;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 7. Staging helper
-- ---------------------------------------------------------------------------
create or replace function public.user_can_access_business_group(p_business_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_business_group_id in (select public.current_business_group_ids());
$$;

revoke all on function public.user_can_access_business_group(uuid) from public;
grant execute on function public.user_can_access_business_group(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. Fix product_lifecycle_timeline_view (004 bug: bare product_id on media join)
-- ---------------------------------------------------------------------------
create or replace view product_lifecycle_timeline_view as
select product_id, 'inventory_movement'::text event_source, movement_type event_type, created_at, id source_id, reason summary
from inventory_movements
union all
select product_id, 'production_job', stage || ':' || status, created_at, id, instructions_text
from production_jobs
union all
select product_id, 'customer_interaction', interaction_type, created_at, id, reason
from customer_interactions
union all
select ml.linked_entity_id as product_id, 'media', ma.purpose, ma.created_at, ma.id, ml.notes
from media_assets ma
join media_links ml on ml.media_id = ma.id and ml.linked_entity_type = 'product';

-- ---------------------------------------------------------------------------
-- 9. Recreate views that depended on 004 columns missing when 002 won
-- ---------------------------------------------------------------------------
create or replace view stock_by_location_view as
select il.id location_id, il.name location_name, il.location_type, il.company_entity_id,
       count(distinct iu.product_id) product_count, coalesce(sum(iu.quantity),0) total_quantity,
       count(*) filter (where iu.status in ('damaged','written_off')) warning_count
from inventory_locations il
left join inventory_units iu on iu.location_id = il.id and iu.status not in ('sold','archived')
group by il.id, il.name, il.location_type, il.company_entity_id;

-- ---------------------------------------------------------------------------
-- 10. products.sku: 001 NOT NULL unique vs 004 title/product_type shape
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='products' and column_name='sku'
  ) then
    begin
      alter table products alter column sku drop not null;
    exception when others then null;
    end;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 11. Relax 001 products NOT NULL columns when overlapping 004 shape
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema='public' and table_name='products' and column_name='category') then
    begin alter table products alter column category drop not null; exception when others then null; end;
  end if;
  if exists (select 1 from information_schema.columns where table_schema='public' and table_name='products' and column_name='status') then
    -- status remains NOT NULL but check constraint may conflict; leave as-is
    null;
  end if;
end $$;
