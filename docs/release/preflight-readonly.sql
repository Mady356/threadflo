-- Release data preflight. READ ONLY; aggregate counts only (no row contents or identifiers).
-- Run on the restored rehearsal copy first; repeat on the target only inside the authorized change window,
-- immediately before the forward phase. Every *_violations count must be 0.
-- Mirrors the exact requirements of the four pre-existing tables the package constrains or backfills:
--   20261120230039 bridge_financial_outbox.kind check
--   20261123085927 sales_receipts.mode check
--   20261123084953 production_plan_allocations backfill from production_orders (its guard + table constraints)
with src as (
  select p.id po_id, p.business_id, p.business_group_id, p.company_entity_id, p.created_by, i,
         coalesce(nullif(p.document->>'sourceOrderId',''), nullif(i#>>'{instructions,sourceSnapshot,sourceOrderId}','')) so_text
  from public.production_orders p
  cross join lateral jsonb_array_elements(case when jsonb_typeof(p.document->'items')='array' then p.document->'items' else '[]'::jsonb end) i
  where p.document ? 'sourceOrderId' or i#>>'{instructions,sourceSnapshot,sourceOrderId}' is not null
), checked as (
  select s.*,
    coalesce(i->>'id','') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' item_uuid_ok,
    coalesce(i#>>'{instructions,sourceLineId}','') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' line_uuid_ok,
    coalesce(so_text,'') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' order_uuid_ok,
    coalesce(i#>>'{instructions,sourceRevision}','') ~ '^[0-9]{1,10}$' revision_text_ok,
    coalesce(i->>'quantity','') ~ '^-?[0-9]{1,15}(\.[0-9]+)?$' quantity_text_ok,
    coalesce(i#>>'{instructions,sourceSnapshot,invoiced}','0') ~ '^-?[0-9]{1,15}(\.[0-9]+)?$' invoiced_text_ok,
    jsonb_typeof(i#>'{instructions,sourceSnapshot}') is null or jsonb_typeof(i#>'{instructions,sourceSnapshot}')='object' snapshot_ok
  from src s
), typed as (
  select c.*,
    case when revision_text_ok then (i#>>'{instructions,sourceRevision}')::numeric end revision_num,
    case when quantity_text_ok then (i->>'quantity')::numeric end quantity_num,
    case when invoiced_text_ok then coalesce((i#>>'{instructions,sourceSnapshot,invoiced}')::numeric,0) end invoiced_num
  from checked c
)
select jsonb_build_object(
  'at', clock_timestamp(),
  'bridge_outbox_kind_violations', (select count(*) from public.bridge_financial_outbox where kind is null or kind not in ('receipt','refund','supplier_payment','sales_return','purchase_return','purchase_adjustment')),
  'sales_receipts_mode_violations', (select count(*) from public.sales_receipts where mode is null or mode not in ('Cash','UPI','Card','Bank transfer','Return credit','Refund','Advance applied')),
  'allocation_backfill_rows', (select count(*) from typed),
  -- casts the INSERT performs
  'allocation_uuid_violations', (select count(*) from typed where not (item_uuid_ok and line_uuid_ok and order_uuid_ok)),
  'allocation_numeric_cast_violations', (select count(*) from typed where not (revision_text_ok and quantity_text_ok and invoiced_text_ok)),
  -- table constraints: source_revision integer > 0; 0 < quantity <= 1,000,000 (numeric(18,3)); invoiced_baseline >= 0; snapshot object
  'allocation_source_revision_violations', (select count(*) from typed where revision_text_ok and not (revision_num between 1 and 2147483647)),
  'allocation_quantity_violations', (select count(*) from typed where quantity_text_ok and not (quantity_num > 0 and quantity_num <= 1000000)),
  'allocation_quantity_scale_rounding', (select count(*) from typed where quantity_text_ok and quantity_num <> round(quantity_num, 3)),
  'allocation_invoiced_baseline_violations', (select count(*) from typed where invoiced_text_ok and not (invoiced_num >= 0 and invoiced_num < 1e15)),
  'allocation_snapshot_violations', (select count(*) from typed where not snapshot_ok),
  'allocation_duplicate_item_violations', (select count(*) - count(distinct (po_id, i->>'id')) from typed),
  -- the migration's own guard: same business/group/entity Sales Order, existing line
  'allocation_missing_or_foreign_order_violations', (select count(*) from typed t where order_uuid_ok and not exists (
      select 1 from public.sales_orders s where s.id = t.so_text::uuid and s.business_id = t.business_id
        and s.business_group_id = t.business_group_id and s.company_entity_id = t.company_entity_id)),
  'allocation_missing_line_violations', (select count(*) from typed t where order_uuid_ok and line_uuid_ok and exists (
      select 1 from public.sales_orders s where s.id = t.so_text::uuid and s.business_id = t.business_id
        and s.business_group_id = t.business_group_id and s.company_entity_id = t.company_entity_id)
      and not exists (select 1 from public.sales_orders s cross join lateral jsonb_array_elements(case when jsonb_typeof(s.document->'lines')='array' then s.document->'lines' else '[]'::jsonb end) l
        where s.id = t.so_text::uuid and l->>'id' = t.i#>>'{instructions,sourceLineId}')),
  -- sizes that drive lock duration
  'rows_sales_orders', (select count(*) from public.sales_orders),
  'rows_sales_receipts', (select count(*) from public.sales_receipts),
  'rows_production_orders', (select count(*) from public.production_orders),
  'rows_bridge_financial_outbox', (select count(*) from public.bridge_financial_outbox)
) preflight;
