begin;
-- Read-only, source-scoped keyset paging. Receipt eligibility is the same as
-- the existing SO projection, including Purchase/JR lineage, not a catalogue
-- availability guess. Only the bounded public Sales DTO leaves the function.
create function public.sales_v2_order_pieces_page(
 p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_order uuid,
 p_line uuid default null,p_location uuid default null,p_product uuid default null,
 p_barcode text default null,p_after uuid default null,p_revision integer default null,
 p_fulfilment_revision integer default null,p_snapshot text default null)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare source public.sales_orders;result jsonb;
begin
 perform public.customer_master_scope(p_business,p_group,p_entity,p_actor);
 select * into source from public.sales_orders where id=p_order and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity;
 if not found then raise exception 'order_scope_denied';end if;
 if p_revision is not null and source.revision<>p_revision or p_fulfilment_revision is not null and source.fulfilment_revision<>p_fulfilment_revision then raise exception 'order_piece_revision_changed';end if;
 if p_line is not null and not exists(select 1 from jsonb_array_elements(source.document->'lines') d where d->>'id'=p_line::text) then raise exception 'wrong_order_line';end if;
 if p_location is not null and not exists(select 1 from public.inventory_locations l where l.id=p_location and l.company_entity_id=p_entity) then raise exception 'order_piece_location_denied';end if;
 if p_product is not null and not exists(select 1 from public.products p where p.id=p_product and p.business_group_id=p_group) then raise exception 'order_piece_product_denied';end if;
 if p_barcode is not null and (length(p_barcode) not between 1 and 200 or btrim(p_barcode)='') then raise exception 'invalid_order_piece_barcode';end if;
 if p_after is not null and (p_snapshot is null or p_snapshot!~'^[a-f0-9]{32}$') or p_snapshot is not null and p_snapshot!~'^[a-f0-9]{32}$' then raise exception 'order_piece_snapshot_required';end if;
 with eligible as materialized (
  select u.id,u.product_id,u.location_id,u.barcode,u.quantity,u.status,
   u.selling_price as "retailPreset",(u.metadata->>'physicalIdentityVersion'='1') is true as serialized,
   coalesce(nullif(btrim(u.metadata->>'unit'),''),nullif(btrim(p.metadata->>'unit'),'')) unit,
   coalesce(u.metadata->>'pieceColour','') colour,coalesce((u.metadata->>'pieceRevision')::integer,0) revision,
   coalesce(u.metadata->>'pieceSize',u.metadata->>'size','') size,
   coalesce(u.metadata->>'salesOrderLine',(select m.line_id::text from public.sales_order_source_matches m where m.order_id=p_order and m.stock_id=u.id order by m.created_at desc limit 1)) allocated_line,
   p.title name,coalesce(p.internal_code,p.sku,'') code
  from public.inventory_units u join public.products p on p.id=u.product_id and p.business_group_id=p_group
  where u.company_entity_id=p_entity and u.quantity>0 and coalesce(u.metadata->>'salesVisit','')='' and coalesce(u.metadata->>'salesLine','')=''
   and coalesce(u.metadata->>'condition','')='' and coalesce(u.metadata->>'inventoryStage','')<>'wip' and coalesce(u.metadata->>'ownership','')<>'customer'
   and ((u.status='in_stock' and coalesce(u.metadata->>'reservation','')='') or (u.status='reserved' and u.metadata->>'salesOrder'=p_order::text))
   and (p_location is null or u.location_id=p_location) and (p_product is null or u.product_id=p_product)
   and (p_barcode is null or u.barcode=p_barcode)
   and exists(select 1 from jsonb_array_elements(source.document->'lines') demand where
    (p_line is null or demand->>'id'=p_line::text)
    and (demand->>'quantity')::numeric>coalesce((demand->>'invoiced')::numeric,0)+coalesce((demand->>'cancelled')::numeric,0)
    and (coalesce(nullif(btrim(u.metadata->>'unit'),''),nullif(btrim(p.metadata->>'unit'),''),'')='' or public.sales_v2_quantity_unit(coalesce(nullif(btrim(u.metadata->>'unit'),''),p.metadata->>'unit'))=public.sales_v2_quantity_unit(demand->>'unit'))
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
 ), chosen as materialized (select * from eligible where p_after is null or id>p_after order by id limit 101),
 page as (select * from chosen order by id limit 100)
 select jsonb_build_object('version',1,'pieceProjectionVersion',1,'orderId',p_order,'entity',p_entity,
  'orderRevision',source.revision,'fulfilmentRevision',source.fulfilment_revision,'orderStatus',source.status,
  'lineId',p_line,'location',p_location,'productId',p_product,'barcode',p_barcode,
  'reservationReviewRequired',exists(select 1 from public.sales_order_reservations r join public.inventory_units s on s.id=r.stock_id where r.order_id=p_order and r.status='invoiced' and s.quantity>0 and s.status='reserved' and s.metadata->>'reservation'='SO:'||p_order::text and not exists(select 1 from public.sales_order_reservations active where active.stock_id=r.stock_id and active.status='held')),
  'snapshot',md5(source.document::text||source.fulfilment_revision::text||jsonb_build_array(p_line,p_location,p_product,p_barcode)::text||coalesce((select jsonb_agg(to_jsonb(e) order by e.id)::text from eligible e),'[]')),
  'hasMore',(select count(*) from chosen)>100,
  'next',case when (select count(*) from chosen)>100 then (select id from page order by id desc limit 1) else null end,
  'pieces',coalesce((select jsonb_agg(to_jsonb(p) order by p.id) from page p),'[]')) into result;
 if p_snapshot is not null and result->>'snapshot'<>p_snapshot then raise exception 'order_piece_snapshot_changed';end if;
 return result;
end $$;
revoke all on function public.sales_v2_order_pieces_page(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,uuid,integer,integer,text) from public,anon,authenticated;
grant execute on function public.sales_v2_order_pieces_page(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,uuid,integer,integer,text) to service_role;
do $$declare definition text;anchor text:='''sourceProjectionVersion'',1,';begin
 select pg_get_functiondef('public.sales_v2_order_fulfilment(uuid,uuid,uuid,uuid,uuid)'::regprocedure) into definition;
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'piece_paging_projection_anchor';end if;
 execute replace(definition,anchor,anchor||'''piecePagingVersion'',1,');
end $$;
notify pgrst,'reload schema';
commit;
