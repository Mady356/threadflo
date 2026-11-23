-- Additive read contract; no historical data or existing RPC is rewritten.
-- Keyset ordering: https://www.postgresql.org/docs/17/queries-limit.html
-- Invoker/default-deny: https://supabase.com/docs/guides/database/functions
create index sales_v2_available_piece_page on public.inventory_units(company_entity_id,id)
where status='in_stock' and quantity>0;

create function public.sales_v2_purchase_candidates_page(
 p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_order uuid,p_line uuid,
 p_after uuid default null,p_query text default ''
) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare source public.sales_orders;items jsonb;page jsonb;term text:=lower(btrim(coalesce(p_query,'')));
begin
 perform public.customer_master_scope(p_business,p_group,p_entity,p_actor);
 if not exists(select 1 from public.user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin','manager','sales')) then raise exception 'sales_scope_denied';end if;
 if length(term)>120 then raise exception 'source_search_too_long';end if;
 select * into source from public.sales_orders where id=p_order and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity and status='open';
 if not found or not exists(select 1 from jsonb_array_elements(source.document->'lines') l
   where l->>'id'=p_line::text and l->>'kind'='custom' and l->>'fulfilment'='Source'
   and (l->>'quantity')::numeric>coalesce((l->>'invoiced')::numeric,0)+coalesce((l->>'cancelled')::numeric,0)) then raise exception 'source_demand_required';end if;
 select coalesce(jsonb_agg(to_jsonb(candidate) order by candidate.id),'[]') into items from (
  select u.id,u.product_id,u.location_id,u.barcode,u.quantity,coalesce(u.metadata->>'pieceColour','') colour,
   coalesce((u.metadata->>'pieceRevision')::integer,0) revision,p.title name,coalesce(p.internal_code,p.sku,'') code
  from public.inventory_units u join public.products p on p.id=u.product_id and p.business_group_id=p_group
  join public.purchase_line_items l on l.id::text=u.metadata->>'purchaseLineId' and l.product_id=u.product_id
  join public.purchase_entries e on e.id=l.purchase_entry_id and e.id::text=u.metadata->>'purchaseId' and e.company_entity_id=p_entity and e.business_group_id=p_group
  where u.company_entity_id=p_entity and u.status='in_stock' and u.quantity>0
   and (p_after is null or u.id>p_after)
   and (term='' or strpos(lower(coalesce(p.title,'')||' '||coalesce(p.internal_code,p.sku,'')||' '||coalesce(u.barcode,'')),term)>0)
   and coalesce(u.metadata->>'condition','')='' and coalesce(u.metadata->>'reservation','')=''
   and coalesce(u.metadata->>'ownership','')<>'customer' and coalesce(u.metadata->>'inventoryStage','')<>'wip'
   and exists(select 1 from public.purchase_invoice_receipts r where r.purchase_id=e.id and r.business_id=p_business and r.stage in ('received','posted'))
   and not exists(select 1 from public.sales_order_source_matches m join public.sales_orders o on o.id=m.order_id where m.stock_id=u.id and o.status='open')
  order by u.id limit 101
 ) candidate;
 select coalesce(jsonb_agg(value order by ordinal),'[]') into page from jsonb_array_elements(items) with ordinality entries(value,ordinal) where ordinal<=100;
 return jsonb_build_object('version',1,'pieces',page,'hasMore',jsonb_array_length(items)>100,
   'nextCursor',case when jsonb_array_length(items)>100 then items->99->>'id' else null end);
end $$;
revoke all on function public.sales_v2_purchase_candidates_page(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.sales_v2_purchase_candidates_page(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text) to service_role;
