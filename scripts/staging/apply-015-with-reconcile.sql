-- =============================================================================
-- Staging ONLY: reconcile SQL-Editor migration history + apply 015
-- Project ref must be: zfxfdnwidxkwbznmnwoy
-- Safe: does NOT drop tables, DELETE rows, or TRUNCATE.
-- 015 only CREATE OR REPLACE FUNCTION apply_stock_delta + grants.
-- =============================================================================

-- Guard: refuse if this does not look like the operational staging schema.
do $$
begin
  if to_regclass('public.business_groups') is null
     or to_regclass('public.operational_idempotency_keys') is null then
    raise exception 'Refusing: required staging tables missing. Wrong database?';
  end if;
end $$;

create table if not exists public.schema_migration_history (
  filename text primary key,
  applied_at timestamptz not null default now()
);

-- Mark 001–014 as already applied (they were pasted via SQL Editor).
-- ON CONFLICT DO NOTHING: never rewrites history timestamps destructively.
insert into public.schema_migration_history(filename) values
  ('001_initial_schema.sql'),
  ('002_product_os_erp_modules.sql'),
  ('003_os_first_workflow.sql'),
  ('004_backend_data_backbone.sql'),
  ('005_business_native_documents.sql'),
  ('006_person_passport.sql'),
  ('007_auth_business_profiles.sql'),
  ('008_accounting_integrations.sql'),
  ('009_vision_review.sql'),
  ('010_owner_decisions.sql'),
  ('011_ai_conversations.sql'),
  ('012_operational_cutover.sql'),
  ('013_demo_seed_snapshots.sql'),
  ('014_operational_schema_compat.sql')
on conflict (filename) do nothing;

-- ---------------------------------------------------------------------------
-- 015: Fix apply_stock_delta full-unit status moves (job issue / transfer).
-- Previously a full-unit debit with p_target_status set quantity=0, dropping stock.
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
  is_move boolean;
begin
  if p_delta = 0 then
    raise exception 'stock_delta_zero';
  end if;

  is_move := p_target_status is not null
    and p_target_status not in ('sold', 'returned', 'written_off', 'damaged');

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
        if is_move then
          -- Full-unit move / stage change: keep quantity under the new status/location.
          update inventory_units
          set quantity = taken,
              status = p_target_status,
              location_id = coalesce(p_target_location_id, location_id),
              updated_at = now()
          where id = u.id;
        else
          update inventory_units
          set quantity = 0,
              status = coalesce(p_target_status, 'sold'),
              location_id = coalesce(p_target_location_id, location_id),
              updated_at = now()
          where id = u.id;
        end if;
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

insert into public.schema_migration_history(filename)
values ('015_fix_stock_delta_move.sql')
on conflict (filename) do nothing;

-- Verification
select filename, applied_at
from public.schema_migration_history
where filename like '01%'
order by filename;
