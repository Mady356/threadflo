-- Milestone B: operational cutover foundations
-- Idempotency, tenant bridge, RLS on operational ledger, concurrency helpers.
-- SAFE: additive only. Does not drop tables or rewrite merchant data.
-- Do NOT apply to production without backup + dry-run review.

-- ---------------------------------------------------------------------------
-- 1. Bridge auth businesses <-> operational business_groups
-- ---------------------------------------------------------------------------
alter table business_groups
  add column if not exists auth_business_id uuid references businesses(id);

alter table business_groups
  add column if not exists is_demo boolean not null default false;

create unique index if not exists business_groups_auth_business_id_uidx
  on business_groups(auth_business_id)
  where auth_business_id is not null;

-- Prefer 1:1 UUID mapping for new tenants (provisioning inserts matching ids).
-- Backfill helper: when names match uniquely, link them (best-effort, non-destructive).
update business_groups bg
set auth_business_id = b.id
from businesses b
where bg.auth_business_id is null
  and lower(bg.name) = lower(b.name)
  and not exists (
    select 1 from business_groups other
    where other.auth_business_id = b.id
  );

-- ---------------------------------------------------------------------------
-- 2. Durable idempotency for finalized operational mutations
-- ---------------------------------------------------------------------------
create table if not exists operational_idempotency_keys (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  operation text not null,
  idempotency_key text not null,
  request_hash text,
  response_snapshot jsonb not null default '{}'::jsonb,
  status text not null default 'committed'
    check (status in ('in_progress', 'committed', 'failed')),
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, operation, idempotency_key)
);

create index if not exists operational_idempotency_business_idx
  on operational_idempotency_keys (business_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 3. Operational audit / structured failure log (no secrets)
-- ---------------------------------------------------------------------------
create table if not exists operational_mutation_log (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  operation text not null,
  transaction_id text,
  idempotency_key text,
  actor_user_id uuid,
  error_category text,
  message text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists operational_mutation_log_business_idx
  on operational_mutation_log (business_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 4. Duplicate purchase guard (supplier + invoice) when confirmed
-- ---------------------------------------------------------------------------
create unique index if not exists purchase_entries_supplier_invoice_uidx
  on purchase_entries (business_group_id, supplier_id, lower(invoice_number))
  where status = 'confirmed'
    and invoice_number is not null
    and length(trim(invoice_number)) > 0
    and business_group_id is not null
    and supplier_id is not null;

-- ---------------------------------------------------------------------------
-- 5. Membership helper for RLS
-- ---------------------------------------------------------------------------
create or replace function public.current_auth_business_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select business_id from user_profiles where user_id = auth.uid();
$$;

revoke all on function public.current_auth_business_ids() from public;
grant execute on function public.current_auth_business_ids() to authenticated;

create or replace function public.current_business_group_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select bg.id
  from business_groups bg
  where bg.auth_business_id in (select public.current_auth_business_ids())
     or bg.id in (select public.current_auth_business_ids());
$$;

revoke all on function public.current_business_group_ids() from public;
grant execute on function public.current_business_group_ids() to authenticated;

-- ---------------------------------------------------------------------------
-- 6. RLS on core operational tables (read for members; writes via service role)
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'business_groups',
    'company_entities',
    'external_parties',
    'products',
    'purchase_entries',
    'purchase_line_items',
    'inventory_locations',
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
    'activity_log',
    'raw_data_events'
  ]
  loop
    begin
      execute format('alter table %I enable row level security', t);
    exception when undefined_table then
      null;
    end;
  end loop;
end $$;

drop policy if exists ops_business_groups_select on business_groups;
create policy ops_business_groups_select on business_groups
  for select to authenticated
  using (id in (select public.current_business_group_ids()) or auth_business_id in (select public.current_auth_business_ids()));

drop policy if exists ops_company_entities_select on company_entities;
create policy ops_company_entities_select on company_entities
  for select to authenticated
  using (business_group_id in (select public.current_business_group_ids()));

drop policy if exists ops_external_parties_select on external_parties;
create policy ops_external_parties_select on external_parties
  for select to authenticated
  using (business_group_id in (select public.current_business_group_ids()));

drop policy if exists ops_products_select on products;
create policy ops_products_select on products
  for select to authenticated
  using (business_group_id in (select public.current_business_group_ids()));

drop policy if exists ops_purchase_entries_select on purchase_entries;
create policy ops_purchase_entries_select on purchase_entries
  for select to authenticated
  using (business_group_id in (select public.current_business_group_ids()));

drop policy if exists ops_inventory_locations_select on inventory_locations;
create policy ops_inventory_locations_select on inventory_locations
  for select to authenticated
  using (business_group_id in (select public.current_business_group_ids()));

drop policy if exists ops_inventory_movements_select on inventory_movements;
create policy ops_inventory_movements_select on inventory_movements
  for select to authenticated
  using (business_group_id in (select public.current_business_group_ids()));

drop policy if exists ops_production_jobs_select on production_jobs;
create policy ops_production_jobs_select on production_jobs
  for select to authenticated
  using (business_group_id in (select public.current_business_group_ids()));

drop policy if exists ops_sale_entries_select on sale_entries;
create policy ops_sale_entries_select on sale_entries
  for select to authenticated
  using (business_group_id in (select public.current_business_group_ids()));

drop policy if exists ops_customers_select on customers;
create policy ops_customers_select on customers
  for select to authenticated
  using (business_group_id in (select public.current_business_group_ids()));

drop policy if exists ops_accounting_tx_select on accounting_transactions;
create policy ops_accounting_tx_select on accounting_transactions
  for select to authenticated
  using (business_group_id in (select public.current_business_group_ids()));

drop policy if exists ops_inventory_units_select on inventory_units;
create policy ops_inventory_units_select on inventory_units
  for select to authenticated
  using (
    exists (
      select 1 from products p
      where p.id = inventory_units.product_id
        and p.business_group_id in (select public.current_business_group_ids())
    )
  );

drop policy if exists ops_purchase_lines_select on purchase_line_items;
create policy ops_purchase_lines_select on purchase_line_items
  for select to authenticated
  using (
    exists (
      select 1 from purchase_entries pe
      where pe.id = purchase_line_items.purchase_entry_id
        and pe.business_group_id in (select public.current_business_group_ids())
    )
  );

drop policy if exists ops_sale_lines_select on sale_line_items;
create policy ops_sale_lines_select on sale_line_items
  for select to authenticated
  using (
    exists (
      select 1 from sale_entries se
      where se.id = sale_line_items.sale_entry_id
        and se.business_group_id in (select public.current_business_group_ids())
    )
  );

do $$
begin
  if to_regclass('public.job_issue_slips') is not null then
    execute 'drop policy if exists ops_job_issue_slips_select on job_issue_slips';
    execute $p$
      create policy ops_job_issue_slips_select on job_issue_slips
        for select to authenticated
        using (
          exists (
            select 1 from production_jobs j
            where j.id = job_issue_slips.job_id
              and j.business_group_id in (select public.current_business_group_ids())
          )
        )
    $p$;
  end if;
  if to_regclass('public.job_receive_records') is not null then
    execute 'drop policy if exists ops_job_receive_records_select on job_receive_records';
    execute $p$
      create policy ops_job_receive_records_select on job_receive_records
        for select to authenticated
        using (
          exists (
            select 1 from production_jobs j
            where j.id = job_receive_records.job_id
              and j.business_group_id in (select public.current_business_group_ids())
          )
        )
    $p$;
  end if;
  if to_regclass('public.purchase_returns') is not null then
    execute 'drop policy if exists ops_purchase_returns_select on purchase_returns';
    execute $p$
      create policy ops_purchase_returns_select on purchase_returns
        for select to authenticated
        using (
          exists (
            select 1 from purchase_entries pe
            where pe.id = purchase_returns.purchase_entry_id
              and pe.business_group_id in (select public.current_business_group_ids())
          )
        )
    $p$;
  end if;
end $$;

alter table operational_idempotency_keys enable row level security;
alter table operational_mutation_log enable row level security;

drop policy if exists ops_idempotency_select on operational_idempotency_keys;
create policy ops_idempotency_select on operational_idempotency_keys
  for select to authenticated
  using (business_id in (select public.current_auth_business_ids()));

drop policy if exists ops_mutation_log_select on operational_mutation_log;
create policy ops_mutation_log_select on operational_mutation_log
  for select to authenticated
  using (business_id in (select public.current_auth_business_ids()));

revoke insert, update, delete on operational_idempotency_keys from authenticated, anon;
revoke insert, update, delete on operational_mutation_log from authenticated, anon;

-- ---------------------------------------------------------------------------
-- 7. Atomic stock apply RPC (service role only)
-- ---------------------------------------------------------------------------
create or replace function public.apply_stock_delta(
  p_product_id uuid,
  p_location_id uuid,
  p_company_entity_id uuid,
  p_delta numeric,
  p_allowed_statuses text[],
  p_target_status text default null,
  p_target_location_id uuid default null,
  p_sku text default null,
  p_barcode text default null,
  p_cost_price numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  remaining numeric := abs(p_delta);
  u record;
  taken numeric;
begin
  if p_delta = 0 then
    raise exception 'stock_delta_zero';
  end if;

  if p_delta < 0 then
    for u in
      select * from inventory_units
      where product_id = p_product_id
        and location_id = p_location_id
        and status = any(p_allowed_statuses)
        and quantity > 0
      order by created_at
      for update
    loop
      exit when remaining <= 0;
      taken := least(u.quantity, remaining);
      remaining := remaining - taken;
      if taken = u.quantity then
        update inventory_units
        set quantity = 0,
            status = coalesce(p_target_status, 'sold'),
            location_id = coalesce(p_target_location_id, location_id),
            updated_at = now()
        where id = u.id;
      else
        update inventory_units
        set quantity = quantity - taken, updated_at = now()
        where id = u.id;
        if p_target_status is not null or p_target_location_id is not null then
          insert into inventory_units (
            product_id, company_entity_id, location_id, sku, barcode, quantity, status, cost_price, created_at, updated_at
          ) values (
            p_product_id,
            p_company_entity_id,
            coalesce(p_target_location_id, u.location_id),
            coalesce(p_sku, u.sku),
            coalesce(p_barcode, u.barcode),
            taken,
            coalesce(p_target_status, u.status),
            coalesce(p_cost_price, u.cost_price),
            now(),
            now()
          );
        end if;
      end if;
    end loop;
    if remaining > 0 then
      raise exception 'insufficient_stock remaining=%', remaining;
    end if;
  else
    select * into u
    from inventory_units
    where product_id = p_product_id
      and location_id = coalesce(p_target_location_id, p_location_id)
      and status = 'in_stock'
    order by created_at
    for update
    limit 1;

    if found then
      update inventory_units
      set quantity = quantity + p_delta,
          cost_price = coalesce(cost_price, p_cost_price),
          updated_at = now()
      where id = u.id;
    else
      insert into inventory_units (
        product_id, company_entity_id, location_id, sku, barcode, quantity, status, cost_price, created_at, updated_at
      ) values (
        p_product_id,
        p_company_entity_id,
        coalesce(p_target_location_id, p_location_id),
        p_sku,
        p_barcode,
        p_delta,
        coalesce(p_target_status, 'in_stock'),
        p_cost_price,
        now(),
        now()
      );
    end if;
  end if;

  return jsonb_build_object('ok', true, 'product_id', p_product_id, 'delta', p_delta);
end;
$$;

revoke all on function public.apply_stock_delta from public;
grant execute on function public.apply_stock_delta to service_role;
