-- Release data preflight. READ ONLY, aggregate counts only (no row contents, no identifiers).
-- Run first on the restored rehearsal copy; repeat on the target only inside the authorized change window.
-- Every count named *_violations must be 0 before the forward phase. Covers the four pre-existing tables the
-- release package constrains or backfills (see PRODUCTION_ROLLOUT_PLAN.md §4).
with items as (
  select p.id, p.document, i
  from public.production_orders p cross join lateral jsonb_array_elements(coalesce(p.document->'items','[]'::jsonb)) i
  where p.document ? 'sourceOrderId' or i#>>'{instructions,sourceSnapshot,sourceOrderId}' is not null
), uuid_re as (select '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'::text re)
select jsonb_build_object(
  'at', clock_timestamp(),
  -- 20261120230039: new bridge_financial_outbox kind check
  'bridge_outbox_kind_violations', (select count(*) from public.bridge_financial_outbox where kind not in ('receipt','refund','supplier_payment','sales_return','purchase_return','purchase_adjustment')),
  -- 20261123085927: new sales_receipts mode check
  'sales_receipts_mode_violations', (select count(*) from public.sales_receipts where mode not in ('Cash','UPI','Card','Bank transfer','Return credit','Refund','Advance applied')),
  -- 20261123084953: allocation backfill from production_orders (casts must succeed; referenced orders must exist)
  'allocation_backfill_rows', (select count(*) from items),
  'allocation_backfill_cast_violations', (select count(*) from items, uuid_re where coalesce(i->>'id','') !~ uuid_re.re
      or coalesce(i#>>'{instructions,sourceLineId}','') !~ uuid_re.re
      or coalesce(nullif(document->>'sourceOrderId',''), i#>>'{instructions,sourceSnapshot,sourceOrderId}','') !~ uuid_re.re
      or coalesce(i#>>'{instructions,sourceRevision}','') !~ '^-?[0-9]+$'
      or coalesce(i->>'quantity','') !~ '^-?[0-9]+(\.[0-9]+)?$'),
  'allocation_backfill_missing_sales_orders', (select count(*) from items, uuid_re
      where coalesce(nullif(document->>'sourceOrderId',''), i#>>'{instructions,sourceSnapshot,sourceOrderId}','') ~ uuid_re.re
        and not exists (select 1 from public.sales_orders s where s.id = coalesce(nullif(document->>'sourceOrderId',''), i#>>'{instructions,sourceSnapshot,sourceOrderId}')::uuid)),
  'allocation_backfill_duplicate_keys', (select count(*) - count(distinct (id, i->>'id')) from items),
  -- sizes that drive lock duration for column/constraint changes
  'rows_sales_orders', (select count(*) from public.sales_orders),
  'rows_sales_receipts', (select count(*) from public.sales_receipts),
  'rows_production_orders', (select count(*) from public.production_orders),
  'rows_bridge_financial_outbox', (select count(*) from public.bridge_financial_outbox)
) preflight;
