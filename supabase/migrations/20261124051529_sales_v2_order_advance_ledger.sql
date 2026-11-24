begin;
-- I32 is a bounded, read-only projection of recorded receipt/allocation events.
-- Accounting dates are retained separately from recorded-at chronology. No
-- historical order/receipt is backfilled or labelled as a new cash collection.
create or replace function public.sales_v2_order_advance_page(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_order uuid,p_offset integer default 0)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare source public.sales_orders;result jsonb;
begin
 perform public.customer_master_scope(p_business,p_group,p_entity,p_actor);
 select * into source from public.sales_orders where id=p_order and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity;
 if not found then raise exception 'order_scope_denied';end if;
 if p_offset is null or p_offset<0 or p_offset>100000 then raise exception 'invalid_advance_offset';end if;
 with receipts as materialized (
  select a.* from public.sales_order_advances a where a.order_id=p_order and a.business_id=p_business and a.company_entity_id=p_entity and a.customer_id=source.customer_id
 ), usage as materialized (
  select x.event_id id,x.visit_id,sum(x.amount) amount,min(x.created_at) at,v.document#>>'{document,h,date}' date,s.invoice_number reference
  from public.sales_order_advance_allocations x join receipts a on a.id=x.advance_id
  join public.sales_visits v on v.id=x.visit_id and v.business_id=p_business and v.business_group_id=p_group and v.company_entity_id=p_entity and v.customer_id=source.customer_id and v.status='confirmed'
  join public.sale_entries s on s.id=v.sale_id group by x.event_id,x.visit_id,v.document,s.invoice_number
 ), invoice_ranks as materialized (
  select v.id,row_number() over(order by v.created_at,v.id) ordinal from public.sales_visits v
  where v.business_id=p_business and v.business_group_id=p_group and v.company_entity_id=p_entity and v.status='confirmed'
   and exists(select 1 from public.sales_order_invoice_allocations a where a.order_id=p_order and a.visit_id=v.id and a.business_id=p_business and a.company_entity_id=p_entity)
 ), raw as materialized (
  select a.id,'received'::text kind,a.amount,a.amount delta,a.created_at at,a.accounting_date::text date,a.method,a.payment_reference reference,null::uuid visit_id from receipts a
  union all select u.id,'applied',u.amount,-u.amount,u.at,u.date,null,u.reference,u.visit_id from usage u
 ), ledger as materialized (
  select r.*,sum(r.delta) over(order by r.at range between unbounded preceding and current row) balance,
   count(*) over(partition by r.at)=1 balance_exact from raw r
 ), chosen as materialized (select * from ledger order by at,case kind when 'received' then 0 else 1 end,id limit 41 offset p_offset)
 select jsonb_build_object('version',1,'order',source.document,'fulfilmentRevision',source.fulfilment_revision,
  'received',coalesce((select sum(amount) from receipts),0),'applied',coalesce((select sum(amount) from usage),0),
  'remaining',coalesce((select sum(delta) from raw),0),
  'snapshot',md5(source.document::text||coalesce((select jsonb_agg(to_jsonb(r) order by r.at,r.kind,r.id)::text from raw r),'')),
  'next',case when (select count(*) from chosen)>40 then p_offset+40 else null end,
  'events',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'kind',c.kind,'amount',c.amount,'recordedAt',c.at,'date',c.date,
   'method',c.method,'reference',c.reference,'visitId',c.visit_id,'invoiceOrdinal',coalesce((select ordinal from invoice_ranks i where i.id=c.visit_id),0),'remainingAfter',c.balance,'balanceExact',c.balance_exact,
   'quantities',coalesce((select jsonb_object_agg(q.unit,q.quantity) from (
    select a.source_snapshot->>'unit' unit,sum(a.quantity) quantity from public.sales_order_invoice_allocations a
    where a.order_id=p_order and a.business_id=p_business and a.company_entity_id=p_entity and a.visit_id=c.visit_id group by a.source_snapshot->>'unit') q),'{}'),
   'ready',coalesce((select sum(a.quantity) from public.sales_order_invoice_allocations a where a.order_id=p_order and a.visit_id=c.visit_id and a.source_snapshot->>'kind'='ready'),0),
   'custom',coalesce((select sum(a.quantity) from public.sales_order_invoice_allocations a where a.order_id=p_order and a.visit_id=c.visit_id and a.source_snapshot->>'kind'='custom'),0)) order by c.at,case c.kind when 'received' then 0 else 1 end,c.id)
   from (select * from chosen order by at,case kind when 'received' then 0 else 1 end,id limit 40)c),'[]')) into result;
 if (result->>'remaining')::numeric<0 or exists(select 1 from jsonb_array_elements(result->'events') e where (e->>'remainingAfter')::numeric<0)
  or (result->>'applied')::numeric is distinct from coalesce((select sum(x.amount) from public.sales_order_advance_allocations x join public.sales_order_advances a on a.id=x.advance_id where a.order_id=p_order and a.business_id=p_business and a.company_entity_id=p_entity),0)
  then raise exception 'advance_ledger_source_inconsistent';end if;
 return result;
end $$;
revoke all on function public.sales_v2_order_advance_page(uuid,uuid,uuid,uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.sales_v2_order_advance_page(uuid,uuid,uuid,uuid,uuid,integer) to service_role;
notify pgrst,'reload schema';
commit;
