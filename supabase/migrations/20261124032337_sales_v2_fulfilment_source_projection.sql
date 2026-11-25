begin;
-- Read-side facts only: issued != handed over, planned != received, and the
-- ordered quantity remains its original source quantity after partial issue.
-- No source document, stock, money, reference or historical counter is changed.
do $$
declare definition text;anchor text;
begin
 select pg_get_functiondef('public.sales_v2_order_fulfilment(uuid,uuid,uuid,uuid,uuid)'::regprocedure) into definition;
 anchor:='''reference'',s.invoice_number)';
 if position(anchor in definition)=0 then raise exception 'fulfilment_handover_projection_anchor_missing';end if;
 definition:=replace(definition,anchor,'''reference'',s.invoice_number,''handed'',l.handed,''returned'',l.returned)');
 anchor:='from sales_order_invoice_allocations a join sales_visits v on v.id=a.visit_id join sale_entries s on s.id=v.sale_id where a.order_id=p_order';
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'fulfilment_invoice_source_anchor_missing_or_ambiguous';end if;
 definition:=replace(definition,anchor,'from sales_order_invoice_allocations a join sales_visits v on v.id=a.visit_id join sale_entries s on s.id=v.sale_id join public.sales_visit_lines l on l.id=a.invoice_line_id and l.visit_id=a.visit_id where a.order_id=p_order');
 anchor:='u.id,u.product_id,u.location_id,u.barcode,u.quantity,u.status,';
 if position(anchor in definition)=0 then raise exception 'fulfilment_receipt_price_anchor_missing';end if;
 definition:=replace(definition,anchor,anchor||'u.selling_price as "retailPreset",coalesce(nullif(u.metadata->>''unit'',''''),nullif(p.metadata->>''unit'','''')) as unit,');
 anchor:='  order by u.id limit 201';
 if position(anchor in definition)=0 then raise exception 'fulfilment_eligible_piece_anchor_missing';end if;
 definition:=replace(definition,anchor,$eligible$
   and exists(select 1 from jsonb_array_elements(source.document->'lines') demand where
    (demand->>'quantity')::numeric>coalesce((demand->>'invoiced')::numeric,0)+coalesce((demand->>'cancelled')::numeric,0)
    and (nullif(u.metadata->>'salesOrder','') is null or u.metadata->>'salesOrder'=p_order::text)
    and (nullif(u.metadata->>'salesOrderLine','') is null or u.metadata->>'salesOrderLine'=demand->>'id')
    and (
     (demand->>'kind'='ready' and demand->>'productId'=u.product_id::text
      and (nullif(btrim(demand->>'colour'),'') is null or lower(btrim(demand->>'colour'))=lower(btrim(coalesce(u.metadata->>'pieceColour',''))))
      and (nullif(btrim(demand->>'size'),'') is null or lower(btrim(demand->>'size'))=lower(btrim(coalesce(u.metadata->>'pieceSize',u.metadata->>'size','')))))
     or (demand->>'kind'='custom' and demand->>'fulfilment'='Source' and exists(
      select 1 from public.sales_order_source_matches m join public.purchase_invoice_receipts pr on pr.purchase_id=m.purchase_id and pr.business_id=p_business
      join public.purchase_line_items pl on pl.id=m.purchase_line_id and pl.purchase_entry_id=m.purchase_id and pl.product_id=u.product_id
      where m.order_id=p_order and m.line_id::text=demand->>'id' and m.stock_id=u.id and m.company_entity_id=p_entity and pr.stage in ('received','posted')))
     or (demand->>'kind'='custom' and demand->>'fulfilment'='Make' and u.metadata->>'salesOrder'=p_order::text and u.metadata->>'salesOrderLine'=demand->>'id' and exists(
      select 1 from public.job_receive_records jr join public.production_jobs j on j.id=jr.job_id
      join public.production_plan_allocations pa on pa.production_order_id::text=u.metadata->>'productionOrder' and pa.production_item_id::text=u.metadata->>'productionOrderItem'
      where jr.id::text=u.metadata->>'receiptId' and j.id::text=u.metadata->>'productionJob' and j.company_entity_id=p_entity
       and pa.sales_order_id=p_order and pa.sales_order_line_id::text=demand->>'id' and pa.business_id=p_business and pa.company_entity_id=p_entity
       and exists(select 1 from jsonb_array_elements(jr.workspace_lines) output where output->>'id'=u.metadata->>'outputId' and output->>'productId'=u.product_id::text and output->>'orderItemId'=pa.production_item_id::text)))
    ))
$eligible$||anchor);
 anchor:='''advanceUsage'',advance_usage)';
 if position(anchor in definition)=0 then raise exception 'fulfilment_plan_source_anchor_missing';end if;
 definition:=replace(definition,anchor,'''advanceUsage'',advance_usage,''sourceProjectionVersion'',1,''handoverCount'',(select count(distinct h.event_id) from public.sales_handovers h join public.sales_order_invoice_allocations a on a.invoice_line_id=h.line_id and a.visit_id=h.visit_id where a.order_id=p_order and a.business_id=p_business and a.company_entity_id=p_entity),''overview'',public.sales_v2_order_overview(p_business,p_group,p_entity,p_actor,p_order))');
 execute definition;
end $$;
-- I31 reads original linked invoice portions once, not a client sum of the
-- current catalogue or a duplicate of every invoice's customer payment total.
create or replace function public.sales_v2_order_invoice_page(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_order uuid,p_offset integer default 0)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare source public.sales_orders; result jsonb;
begin
 perform public.customer_master_scope(p_business,p_group,p_entity,p_actor);
 select * into source from public.sales_orders where id=p_order and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity;
 if not found then raise exception 'order_scope_denied';end if;
 if p_offset is null or p_offset<0 or p_offset>100000 then raise exception 'invalid_invoice_offset';end if;
 with portions as materialized (
  select a.visit_id,sum(l.total) amount,sum(a.quantity) quantity,sum(l.handed) handed,sum(l.returned) returned,
   sum(case when a.source_snapshot->>'kind'='ready' then a.quantity else 0 end) ready,
   sum(case when a.source_snapshot->>'kind'='custom' then a.quantity else 0 end) custom
  from public.sales_order_invoice_allocations a join public.sales_visit_lines l on l.id=a.invoice_line_id and l.visit_id=a.visit_id
  join public.sales_visits v on v.id=a.visit_id and v.business_id=p_business and v.business_group_id=p_group and v.company_entity_id=p_entity and v.status='confirmed'
  where a.order_id=p_order and a.business_id=p_business and a.company_entity_id=p_entity group by a.visit_id
 ), chosen as materialized (
  select p.*,v.total invoice_total,v.paid,public.sales_v2_due(v.id) due,v.created_at,s.invoice_number reference
  from portions p join public.sales_visits v on v.id=p.visit_id and v.business_id=p_business and v.business_group_id=p_group and v.company_entity_id=p_entity and v.status='confirmed'
  join public.sale_entries s on s.id=v.sale_id order by v.created_at,v.id limit 41 offset p_offset
 ), page as (select * from chosen order by created_at,visit_id limit 40)
 select jsonb_build_object('version',1,'order',source.document,
  'snapshot',md5(source.document::text||coalesce((select jsonb_agg(to_jsonb(p)||jsonb_build_object('revision',v.revision,'paid',v.paid) order by v.created_at,v.id)::text from portions p join public.sales_visits v on v.id=p.visit_id),'[]')),
  'total',coalesce((select sum(amount) from portions),0),'quantity',coalesce((select sum(quantity) from portions),0),
  'handed',coalesce((select sum(handed) from portions),0),'returned',coalesce((select sum(returned) from portions),0),
  'containsUnrelatedItems',coalesce((select bool_or(p.amount<>v.total) from portions p join public.sales_visits v on v.id=p.visit_id),false),
  'next',case when (select count(*) from chosen)>40 then p_offset+40 else null end,
  'invoices',coalesce((select jsonb_agg(jsonb_build_object('id',p.visit_id,'reference',p.reference,'amount',p.amount,'invoiceTotal',p.invoice_total,
   'quantity',p.quantity,'ready',p.ready,'custom',p.custom,'handed',p.handed,'returned',p.returned,'paid',p.paid,'due',p.due,
   'date',p.created_at,'advance',coalesce((select sum(x.amount) from public.sales_order_advance_allocations x join public.sales_order_advances a on a.id=x.advance_id where x.visit_id=p.visit_id and a.order_id=p_order),0),
   'invoiceAdvance',coalesce((select sum(x.amount) from public.sales_order_advance_allocations x join public.sales_order_advances a on a.id=x.advance_id where x.visit_id=p.visit_id and a.business_id=p_business and a.company_entity_id=p_entity),0),
   -- The financial command records both return and adjustment-credit uses as
   -- Return credit receipts. Do not add their allocation rows a second time.
   'invoiceCredit',coalesce((select sum(amount) from public.sales_receipts where visit_id=p.visit_id and mode='Return credit'),0),
   'methods',coalesce((select jsonb_agg(jsonb_build_object('method',r.mode,'amount',r.amount) order by r.mode) from (
    select mode,sum(amount) amount from public.sales_receipts where visit_id=p.visit_id and mode in ('Cash','UPI','Bank transfer','Card') group by mode
   )r),'[]'::jsonb)) order by p.created_at,p.visit_id) from page p),'[]'::jsonb)) into result;
 return result;
end $$;
revoke all on function public.sales_v2_order_invoice_page(uuid,uuid,uuid,uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.sales_v2_order_invoice_page(uuid,uuid,uuid,uuid,uuid,integer) to service_role;
-- Keep the existing INVOKER/scope/grant boundary. No new public command.
notify pgrst,'reload schema';
commit;
