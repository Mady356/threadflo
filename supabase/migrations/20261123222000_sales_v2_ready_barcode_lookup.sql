begin;
-- Internal predicate shared by read-only lookup and the existing reservation
-- transaction's insert trigger. No second reservation or invoice command.
create function public.sales_v2_ready_piece_status(p_order public.sales_orders,p_line jsonb,p_stock public.inventory_units)
returns text language plpgsql stable security invoker set search_path='' as $$
begin
 if p_line is null or p_line->>'kind' is distinct from 'ready' or p_line->>'fulfilment' is distinct from 'Ready'
  or (p_line->>'quantity')::numeric<=(p_line->>'invoiced')::numeric+(p_line->>'cancelled')::numeric
 then return 'not_eligible';end if;
 if p_stock.quantity<=0 or p_stock.status not in ('in_stock','reserved')
  or coalesce(p_stock.metadata->>'condition','')<>'' or p_stock.metadata->>'ownership'='customer' or p_stock.metadata->>'inventoryStage'='wip'
  or (p_stock.status='reserved' and (p_stock.metadata->>'salesOrder' is distinct from p_order.id::text or p_stock.metadata->>'salesOrderLine' is distinct from p_line->>'id'))
  or (p_stock.status='in_stock' and coalesce(p_stock.metadata->>'reservation','')<>'')
  or exists(select 1 from public.sales_order_reservations r where r.stock_id=p_stock.id and r.status='held' and (r.order_id<>p_order.id or r.line_id::text<>p_line->>'id'))
 then return 'unavailable';end if;
 if p_stock.company_entity_id is distinct from p_order.company_entity_id
  or not exists(select 1 from public.products p where p.id=p_stock.product_id and p.business_group_id=p_order.business_group_id and p.status='active')
  or not exists(select 1 from public.inventory_locations l where l.id=p_stock.location_id and l.company_entity_id=p_order.company_entity_id)
  or p_line->>'productId' is distinct from p_stock.product_id::text
  or (nullif(btrim(p_line->>'colour'),'') is not null and lower(btrim(p_line->>'colour'))<>lower(btrim(coalesce(p_stock.metadata->>'pieceColour',''))))
  or (nullif(btrim(p_line->>'size'),'') is not null and lower(btrim(p_line->>'size'))<>lower(btrim(coalesce(p_stock.metadata->>'pieceSize',p_stock.metadata->>'size',''))))
  or (nullif(p_stock.metadata->>'salesOrder','') is not null and (p_stock.metadata->>'salesOrder' is distinct from p_order.id::text or p_stock.metadata->>'salesOrderLine' is distinct from p_line->>'id'))
  or exists(select 1 from public.sales_order_source_matches m join public.sales_orders o on o.id=m.order_id where m.stock_id=p_stock.id and o.status='open')
  or p_stock.quantity>(p_line->>'quantity')::numeric-(p_line->>'invoiced')::numeric-(p_line->>'cancelled')::numeric
 then return 'not_eligible';end if;
 return 'exact_match';
end $$;
create function public.sales_v2_ready_barcode_lookup(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_order uuid,p_line uuid,p_barcode text)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare source public.sales_orders; demand jsonb; stock public.inventory_units; matches integer; result text;
begin
 perform public.customer_master_scope(p_business,p_group,p_entity,p_actor);
 select * into source from public.sales_orders where id=p_order and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity and status='open';
 if not found then raise exception 'order_scope_denied' using errcode='42501';end if;
 if p_barcode is null or length(btrim(p_barcode)) not between 1 and 120 then raise exception 'exact_barcode_required';end if;
 select value into demand from jsonb_array_elements(source.document->'lines') where value->>'id'=p_line::text;
 if not found or demand->>'kind' is distinct from 'ready' or demand->>'fulfilment' is distinct from 'Ready'
 then return jsonb_build_object('version',1,'status','not_eligible');end if;
 -- Scope BEFORE matching: foreign branch/business and unknown codes have the
 -- same response. Shared/ambiguous barcodes never identify a physical piece.
 select count(*) into matches from public.inventory_units u join public.products p on p.id=u.product_id and p.business_group_id=p_group
  where u.company_entity_id=p_entity and u.barcode=btrim(p_barcode);
 if matches=0 then return jsonb_build_object('version',1,'status','not_found');end if;
 if matches<>1 then return jsonb_build_object('version',1,'status','not_eligible','reason','barcode_not_unique');end if;
 select u.* into stock from public.inventory_units u join public.products p on p.id=u.product_id and p.business_group_id=p_group
  where u.company_entity_id=p_entity and u.barcode=btrim(p_barcode);
 result:=public.sales_v2_ready_piece_status(source,demand,stock);
 if result<>'exact_match' then return jsonb_build_object('version',1,'status',result);end if;
 return jsonb_build_object('version',1,'status',result,'piece',jsonb_build_object(
  'id',stock.id,'product_id',stock.product_id,'location_id',stock.location_id,'barcode',stock.barcode,'quantity',stock.quantity,
  'colour',coalesce(stock.metadata->>'pieceColour',''),'size',coalesce(stock.metadata->>'pieceSize',stock.metadata->>'size',''),
  'revision',coalesce((stock.metadata->>'pieceRevision')::integer,0),'allocated_line',nullif(stock.metadata->>'salesOrderLine',''),
  'name',(select title from public.products where id=stock.product_id),'code',(select coalesce(internal_code,sku,'') from public.products where id=stock.product_id),
  'availability',case when stock.status='reserved' then 'Reserved for this order' else 'Available' end));
end $$;
create function public.sales_v2_ready_reservation_guard() returns trigger
language plpgsql security invoker set search_path='' as $$
declare source public.sales_orders;demand jsonb;stock public.inventory_units;state text;
begin
 select * into source from public.sales_orders where id=new.order_id;
 select value into demand from jsonb_array_elements(source.document->'lines') where value->>'id'=new.line_id::text;
 if demand->>'kind'='ready' then
  -- Existing command holds the order/stock row locks before this trigger.
  select * into stock from public.inventory_units where id=new.stock_id for update;
  state:=public.sales_v2_ready_piece_status(source,demand,stock);
  if state<>'exact_match' then raise exception 'ready_piece_%',state;end if;
  if exists(select 1 from public.sales_order_reservations r where r.stock_id=stock.id and r.status='held')
  then raise exception 'exact_piece_already_held';end if;
 end if;
 return new;
end $$;
create trigger sales_v2_ready_reservation_guard before insert on public.sales_order_reservations for each row execute function public.sales_v2_ready_reservation_guard();
revoke all on function public.sales_v2_ready_piece_status(public.sales_orders,jsonb,public.inventory_units),public.sales_v2_ready_reservation_guard(),public.sales_v2_ready_barcode_lookup(uuid,uuid,uuid,uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.sales_v2_ready_piece_status(public.sales_orders,jsonb,public.inventory_units),public.sales_v2_ready_barcode_lookup(uuid,uuid,uuid,uuid,uuid,uuid,text) to service_role;
commit;
