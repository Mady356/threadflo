-- PROPOSED, NOT IN THE APPLICATION CHAIN. Founder approval and a coordinated migration id are required before this
-- file moves to supabase/migrations. Tested only on throwaway clusters (scripts/product-ops/inventory-generalization-tests.ts).
--
-- Additive: first-class sellable variants under the existing products (design) row, a variant link on stock rows,
-- a product-level tracking default and a category attribute schema id. No existing row is rewritten. Products
-- without variants (every existing Palki product) keep today's receipt, sale, return, transfer and production paths.
-- Must ship together with P02 (receipt and stock-delta bodies), which is what reads tracking_mode.
begin;

create table public.product_variants (
  id uuid primary key default gen_random_uuid(),
  business_group_id uuid not null references public.business_groups(id),
  product_id uuid not null references public.products(id),
  -- Merchant SKU: an identifier the merchant types, deliberately not unique (providers and accounts reuse SKUs).
  sku text check (sku is null or length(btrim(sku)) between 1 and 120),
  -- Variant barcode for quantity/batch stock, printed in copies. Never in the permanent piece space (UF-...).
  barcode text check (barcode is null or (length(btrim(barcode)) between 1 and 120 and barcode !~* '^UF-')),
  option_values jsonb not null default '{}'::jsonb check (jsonb_typeof(option_values) = 'object'),
  attributes jsonb not null default '{}'::jsonb check (jsonb_typeof(attributes) = 'object'),
  tracking_mode text not null check (tracking_mode in ('serialized', 'quantity', 'batch')),
  status text not null default 'active' check (status in ('active', 'archived')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index product_variants_product on public.product_variants(product_id);
create unique index product_variants_live_barcode on public.product_variants(business_group_id, barcode) where barcode is not null and status = 'active';
create unique index product_variants_live_options on public.product_variants(product_id, option_values) where status = 'active';

alter table public.products
  add column tracking_mode_default text check (tracking_mode_default in ('serialized', 'quantity', 'batch')),
  -- Category extension as data, e.g. apparel.saree.v1 or headwear.cap.v1 (lib/products/attribute-schemas.ts).
  add column attribute_schema_id text check (attribute_schema_id ~ '^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+\.v[0-9]+$');

-- Appended last so existing `insert ... select row.*` copies in Sales and Production carry it unchanged.
alter table public.inventory_units add column variant_id uuid references public.product_variants(id);
create index inventory_units_variant on public.inventory_units(variant_id) where variant_id is not null;

create function public.inventory_on_hand(p_status text, p_quantity numeric) returns boolean
language sql immutable set search_path = public as
$$ select coalesce(p_quantity, 0) > 0 and p_status not in ('sold', 'returned', 'written_off', 'archived') $$;

create function public.guard_product_variant() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' and (new.product_id is distinct from old.product_id or new.business_group_id is distinct from old.business_group_id) then
    raise exception 'immutable_variant_product';
  end if;
  if tg_op = 'INSERT' and not exists(select 1 from products where id = new.product_id and business_group_id = new.business_group_id) then
    raise exception 'variant_product_outside_business';
  end if;
  -- canonical transitionTrackingMode: refused while stock is on hand; never invents or drops piece identities.
  if tg_op = 'UPDATE' and new.tracking_mode is distinct from old.tracking_mode
     and exists(select 1 from inventory_units where variant_id = new.id and inventory_on_hand(status, quantity)) then
    raise exception 'tracking_mode_stock_on_hand';
  end if;
  if tg_op = 'UPDATE' and new.status = 'archived' and old.status = 'active'
     and exists(select 1 from inventory_units where variant_id = new.id and inventory_on_hand(status, quantity)) then
    raise exception 'variant_stock_on_hand';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger guard_product_variant before insert or update on public.product_variants
  for each row execute function public.guard_product_variant();

-- The product default only seeds receipts of products without variants; same corruption rule as a variant.
create function public.guard_product_tracking_default() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.tracking_mode_default is distinct from old.tracking_mode_default and old.tracking_mode_default is not null
     and exists(select 1 from inventory_units where product_id = new.id and variant_id is null and inventory_on_hand(status, quantity)) then
    raise exception 'tracking_mode_stock_on_hand';
  end if;
  return new;
end $$;
create trigger guard_product_tracking_default before update of tracking_mode_default on public.products
  for each row execute function public.guard_product_tracking_default();

-- Stock rows: a variant link must match the row's product, is set once, and a product that has live variants never
-- receives new unscoped stock (fails closed in every insert path, including ones that predate variants).
create function public.guard_inventory_variant() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' and old.variant_id is not null and new.variant_id is distinct from old.variant_id then
    raise exception 'immutable_variant_link';
  end if;
  if new.variant_id is not null and (tg_op = 'INSERT' or new.variant_id is distinct from old.variant_id or new.product_id is distinct from old.product_id)
     and not exists(select 1 from product_variants where id = new.variant_id and product_id = new.product_id) then
    raise exception 'variant_outside_product';
  end if;
  if tg_op = 'INSERT' and new.variant_id is null and inventory_on_hand(new.status, new.quantity)
     and exists(select 1 from product_variants where product_id = new.product_id and status = 'active') then
    raise exception 'variant_scope_required';
  end if;
  return new;
end $$;
create trigger guard_inventory_variant before insert or update of variant_id, product_id on public.inventory_units
  for each row execute function public.guard_inventory_variant();

-- Same posture as every other operational table: service role and definer functions only.
alter table public.product_variants enable row level security;
revoke all on public.product_variants from public, anon, authenticated;
revoke all on function public.inventory_on_hand(text, numeric), public.guard_product_variant(),
  public.guard_product_tracking_default(), public.guard_inventory_variant() from public, anon, authenticated;

commit;
