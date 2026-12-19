-- Effective body from a fresh install of supabase/migrations (reference only, never applied).
CREATE OR REPLACE FUNCTION public.sales_v2_fulfilment_command(p_business uuid, p_group uuid, p_entity uuid, p_actor uuid, p_order uuid, p_operation uuid, p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare source sales_orders;previous sales_order_fulfilment_operations;request jsonb;choice jsonb;line jsonb;stock inventory_units;held_stock public.inventory_units;hold_qty numeric;source_match_id uuid;reservation sales_order_reservations;open_qty numeric;held numeric;result jsonb;
begin
 perform customer_master_scope(p_business,p_group,p_entity,p_actor);
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin','manager','sales')) then raise exception 'sales_scope_denied';end if;
 if p_operation is null then raise exception 'operation_identity_required';end if;
 if p_request->>'action'='manage_advance' then return public.sales_v2_advance_management_command(p_business,p_group,p_entity,p_actor,p_order,p_operation,p_request->'request',coalesce((p_request->>'demo')::boolean,false));end if;
 if p_request->>'action'='advance_aftercare' then return public.sales_v2_advance_aftercare_command(p_business,p_group,p_entity,p_actor,p_order,p_operation,p_request->'request',coalesce((p_request->>'demo')::boolean,false));end if;
 perform pg_advisory_xact_lock(hashtextextended(p_operation::text,89));
 if exists(select 1 from public.sales_advance_aftercare_operations where id=p_operation) or exists(select 1 from public.sales_advance_management_operations where id=p_operation) then raise exception 'operation_payload_changed';end if;
 request:=jsonb_build_object('entity',p_entity,'order',p_order,'request',p_request);
 perform pg_advisory_xact_lock(hashtextextended(p_operation::text,89));
 select * into previous from sales_order_fulfilment_operations where id=p_operation;
 if found then
  if previous.business_id<>p_business or previous.actor_id<>p_actor or previous.request is distinct from request then raise exception 'operation_payload_changed';end if;return previous.result;
 end if;
 select * into source from sales_orders where id=p_order and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity and status='open' for update;
 if not found then raise exception 'order_not_open';end if;
 if source.revision is distinct from (p_request->>'orderRevision')::integer or source.fulfilment_revision is distinct from (p_request->>'revision')::integer then raise exception 'order_revision_changed';end if;
 if exists(select 1 from public.sales_order_reservations r join public.inventory_units s on s.id=r.stock_id where r.order_id=p_order and r.status='invoiced' and s.quantity>0 and s.status='reserved' and s.metadata->>'reservation'='SO:'||p_order::text and not exists(select 1 from public.sales_order_reservations active where active.stock_id=r.stock_id and active.status='held')) then raise exception 'reservation_reconciliation_required';end if;

 if p_request->>'action'='preference' then
  if p_request->>'preference' is null or p_request->>'preference' not in ('together','partial') then raise exception 'invalid_delivery_preference';end if;

  if p_request ? 'releaseHeld' then
   if jsonb_typeof(p_request->'releaseHeld') is distinct from 'boolean' then raise exception 'invalid_delivery_release_choice';end if;
   if p_request->>'releaseHeld'='true' then
    if p_request->>'preference'<>'partial' then raise exception 'invalid_delivery_release_choice';end if;
    for reservation in select r.* from public.sales_order_reservations r where r.order_id=p_order and r.status='held' order by r.stock_id for update loop
     perform 1 from public.inventory_units where id=reservation.stock_id for update;
     update public.inventory_units set status=reservation.source_snapshot->>'status',metadata=reservation.source_snapshot->'metadata',updated_at=now()
      where id=reservation.stock_id and status='reserved' and quantity=reservation.quantity-reservation.invoiced_quantity and metadata->>'reservation'='SO:'||p_order::text;
     if not found then raise exception 'held_piece_changed';end if;
     update public.sales_order_reservations set status='released',settled_event=p_operation where id=reservation.id;
    end loop;
   end if;
  end if;
  update sales_orders set delivery_preference=p_request->>'preference',fulfilment_revision=fulfilment_revision+1 where id=p_order;
 elsif p_request->>'action'='reserve' then
  if jsonb_typeof(p_request->'pieces') is distinct from 'array' or jsonb_array_length(p_request->'pieces') not between 1 and 100
   or (select count(distinct value->>'stockId') from jsonb_array_elements(p_request->'pieces'))<>jsonb_array_length(p_request->'pieces') then raise exception 'exact_reservation_pieces_required';end if;
  for choice in select value from jsonb_array_elements(p_request->'pieces') order by value->>'stockId' loop
   select value into line from jsonb_array_elements(source.document->'lines') l where l->>'id'=choice->>'lineId';
   if not found then raise exception 'wrong_order_line';end if;
   select * into stock from inventory_units where id=(choice->>'stockId')::uuid and company_entity_id=p_entity for update;
   if not found or stock.quantity<=0 or ((choice->>'quantity')::numeric is null or (choice->>'quantity')::numeric<=0 or (choice->>'quantity')::numeric>stock.quantity or (choice->>'quantity')::numeric<>round((choice->>'quantity')::numeric,3))
    or stock.metadata->>'ownership'='customer' or stock.metadata->>'inventoryStage'='wip' or coalesce(stock.metadata->>'condition','')<>''
    or stock.barcode is distinct from nullif(choice->>'barcode','') or coalesce((stock.metadata->>'pieceRevision')::integer,0) is distinct from (choice->>'revision')::integer
    or not ((stock.status='in_stock' and coalesce(stock.metadata->>'reservation','')='') or (stock.status='reserved' and stock.metadata->>'salesOrder'=p_order::text and stock.metadata->>'salesOrderLine'=line->>'id')) then raise exception 'exact_piece_changed_or_reserved';end if;
   if line->>'kind'='ready' and line->>'productId' is distinct from stock.product_id::text then raise exception 'wrong_order_article';end if;
   if line->>'kind'='ready' and ((nullif(btrim(line->>'colour'),'') is not null and lower(btrim(line->>'colour'))<>lower(btrim(coalesce(stock.metadata->>'pieceColour',''))))
    or (nullif(btrim(line->>'size'),'') is not null and lower(btrim(line->>'size'))<>lower(btrim(coalesce(stock.metadata->>'pieceSize',stock.metadata->>'size',''))))) then raise exception 'wrong_order_variant';end if;
   if line->>'kind'='custom' and not (coalesce((stock.metadata->>'salesOrder'=p_order::text and stock.metadata->>'salesOrderLine'=line->>'id'),false)
    or exists(select 1 from sales_order_source_matches m where m.order_id=p_order and m.line_id=(line->>'id')::uuid and public.sales_v2_source_match_owns(m.id,stock.id))) then raise exception 'custom_source_match_required';end if;

   if coalesce(nullif(btrim(stock.metadata->>'unit'),''),(select nullif(btrim(p.metadata->>'unit'),'') from public.products p where p.id=stock.product_id)) is not null and public.sales_v2_quantity_unit(coalesce(nullif(btrim(stock.metadata->>'unit'),''),(select p.metadata->>'unit' from public.products p where p.id=stock.product_id)))<>public.sales_v2_quantity_unit(line->>'unit') then raise exception 'wrong_order_unit';end if;

   source_match_id:=null;
   if exists(select 1 from public.sales_order_source_matches m join public.sales_orders o on o.id=m.order_id
    where public.sales_v2_source_match_owns(m.id,stock.id) and o.status='open' and (m.order_id<>p_order or m.line_id::text<>line->>'id'))
   then raise exception 'source_piece_matched_elsewhere';end if;
   if line->>'kind'='custom' and line->>'fulfilment'='Source' then
    select m.id into source_match_id from public.sales_order_source_matches m
     join public.purchase_invoice_receipts pr on pr.purchase_id=m.purchase_id and pr.business_id=p_business
     join public.purchase_line_items pl on pl.id=m.purchase_line_id and pl.purchase_entry_id=m.purchase_id and pl.product_id=stock.product_id
     where m.order_id=p_order and m.line_id::text=line->>'id' and public.sales_v2_source_match_owns(m.id,stock.id)
      and m.company_entity_id=p_entity and pr.stage in ('received','posted');
    if not found then raise exception 'purchase_source_match_required';end if;
   elsif line->>'kind'='custom' and line->>'fulfilment'='Make' then
    if not exists(select 1 from public.job_receive_records jr join public.production_jobs j on j.id=jr.job_id
     join public.production_plan_allocations pa on pa.production_order_id::text=stock.metadata->>'productionOrder' and pa.production_item_id::text=stock.metadata->>'productionOrderItem'
     where jr.id::text=stock.metadata->>'receiptId' and j.id::text=stock.metadata->>'productionJob' and j.company_entity_id=p_entity
      and pa.sales_order_id=p_order and pa.sales_order_line_id::text=line->>'id' and pa.business_id=p_business and pa.company_entity_id=p_entity
      and exists(select 1 from jsonb_array_elements(jr.workspace_lines) output where output->>'id'=stock.metadata->>'outputId' and output->>'productId'=stock.product_id::text and output->>'orderItemId'=pa.production_item_id::text))
    then raise exception 'production_receipt_lineage_required';end if;
   elsif line->>'kind'='custom' then raise exception 'choose_make_or_source_before_reserving';end if;
   open_qty:=(line->>'quantity')::numeric-(line->>'invoiced')::numeric-(line->>'cancelled')::numeric;
   select coalesce(sum(quantity-invoiced_quantity),0) into held from sales_order_reservations where order_id=p_order and line_id=(line->>'id')::uuid and status='held';

   hold_qty:=(choice->>'quantity')::numeric;
   if hold_qty+held>open_qty then raise exception 'order_quantity_already_held';end if;
   if coalesce(stock.metadata->>'salesVisit','')<>'' or coalesce(stock.metadata->>'salesLine','')<>'' then raise exception 'exact_piece_changed_or_reserved';end if;
   if stock.metadata->>'physicalIdentityVersion'='1' and (hold_qty<>1 or stock.quantity<>1) then raise exception 'exact_whole_piece_required';end if;
   if public.sales_v2_quantity_unit(line->>'unit') not in ('m','kg','g','l') and hold_qty<>trunc(hold_qty) then raise exception 'exact_whole_piece_required';end if;
   if hold_qty<stock.quantity then
    -- Split an explicitly selected quantity from a legacy aggregate ready lot.
    -- This is not a fabricated individual piece or a physical stock movement.

    if stock.status<>'in_stock' or coalesce(stock.metadata->>'reservation','')<>'' then raise exception 'whole_source_lot_required';end if;

    held_stock:=stock;held_stock.id:=md5(p_operation::text||stock.id::text||':held-lot')::uuid;
    held_stock.quantity:=hold_qty;held_stock.created_at:=now();held_stock.updated_at:=now();
    held_stock.metadata:=stock.metadata||jsonb_build_object('lotSourceStockId',stock.id,'lotSplitOperation',p_operation);
    update public.inventory_units set quantity=quantity-hold_qty,updated_at=now() where id=stock.id;
    insert into public.inventory_units select held_stock.*;

    if source_match_id is not null then
     insert into public.sales_order_source_lot_splits(stock_id,parent_stock_id,match_id,operation_id,quantity,parent_snapshot,created_by)
      values(held_stock.id,stock.id,source_match_id,p_operation,hold_qty,to_jsonb(stock)-'cost_price',p_actor);
    end if;
    stock:=held_stock;
   end if;

   insert into sales_order_reservations(id,business_id,company_entity_id,order_id,line_id,stock_id,quantity,source_snapshot,created_by)
   values(md5(p_operation::text||stock.id::text)::uuid,p_business,p_entity,p_order,(line->>'id')::uuid,stock.id,stock.quantity,to_jsonb(stock)-'cost_price',p_actor);
   update inventory_units set status='reserved',metadata=coalesce(metadata,'{}')||jsonb_build_object('reservation','SO:'||p_order::text,'salesOrder',p_order,'salesOrderLine',line->>'id'),updated_at=now() where id=stock.id;
  end loop;
  update sales_orders set fulfilment_revision=fulfilment_revision+1 where id=p_order;
 elsif p_request->>'action'='matchPurchase' then
  select value into line from jsonb_array_elements(source.document->'lines') l where l->>'id'=p_request->>'lineId';
  if not found or line->>'kind'<>'custom' or line->>'fulfilment'<>'Source' or (line->>'quantity')::numeric<=(line->>'invoiced')::numeric+(line->>'cancelled')::numeric then raise exception 'source_demand_required';end if;
  if p_request->>'acknowledged' is distinct from 'true' then raise exception 'confirm_reference_to_actual_article';end if;
  select * into stock from inventory_units where id=(p_request->>'stockId')::uuid and company_entity_id=p_entity for update;
  if not found or stock.quantity<=0 or stock.status<>'in_stock' or coalesce(stock.metadata->>'reservation','')<>'' or coalesce(stock.metadata->>'condition','')<>''
   or stock.metadata->>'ownership'='customer' or stock.metadata->>'inventoryStage'='wip' or stock.barcode is distinct from nullif(p_request->>'barcode','')
   or coalesce((stock.metadata->>'pieceRevision')::integer,0) is distinct from (p_request->>'stockRevision')::integer then raise exception 'exact_source_piece_changed';end if;
  if not exists(select 1 from purchase_entries p join purchase_line_items l on l.purchase_entry_id=p.id
   join purchase_invoice_receipts r on r.purchase_id=p.id and r.business_id=p_business
   where p.id::text=stock.metadata->>'purchaseId' and l.id::text=stock.metadata->>'purchaseLineId' and l.product_id=stock.product_id
    and p.company_entity_id=p_entity and p.business_group_id=p_group and r.stage in ('received','posted')) then raise exception 'physical_purchase_receipt_required';end if;
  if exists(select 1 from sales_order_source_matches m join sales_orders o on o.id=m.order_id where public.sales_v2_source_match_owns(m.id,stock.id) and o.status='open') then raise exception 'source_piece_already_matched';end if;
  insert into sales_order_source_matches(id,business_id,company_entity_id,order_id,line_id,order_revision,stock_id,purchase_id,purchase_line_id,source_snapshot,actual_snapshot,created_by)
  values(p_operation,p_business,p_entity,p_order,(line->>'id')::uuid,source.revision,stock.id,(stock.metadata->>'purchaseId')::uuid,(stock.metadata->>'purchaseLineId')::uuid,line,
   jsonb_build_object('stockId',stock.id,'productId',stock.product_id,'barcode',stock.barcode,'location',stock.location_id,'colour',stock.metadata->>'pieceColour','revision',stock.metadata->>'pieceRevision'),p_actor);
  update sales_orders set fulfilment_revision=fulfilment_revision+1 where id=p_order;
 elsif p_request->>'action'='release' then
  for reservation in select r.* from sales_order_reservations r where r.order_id=p_order and r.status='held' order by r.stock_id for update loop
   perform 1 from inventory_units where id=reservation.stock_id for update;
   update inventory_units set status=reservation.source_snapshot->>'status',metadata=reservation.source_snapshot->'metadata',updated_at=now() where id=reservation.stock_id and quantity=reservation.quantity-reservation.invoiced_quantity and status='reserved' and metadata->>'reservation'='SO:'||p_order::text; if not found then raise exception 'held_lot_balance_changed';end if;
   update sales_order_reservations set status='released',settled_event=p_operation where id=reservation.id;
  end loop;
  update sales_orders set fulfilment_revision=fulfilment_revision+1 where id=p_order;
 elsif p_request->>'action'='advance' then
  if p_request->>'received' is distinct from 'true' or coalesce(p_request->>'amount','')!~'^[0-9]+(\.[0-9]{1,2})?$' or (p_request->>'amount')::numeric<=0 or (p_request->>'amount')::numeric>9999999999.99
   or p_request->>'method' is null or p_request->>'method' not in ('Cash','UPI','Bank transfer','Card') or length(coalesce(p_request->>'reference',''))>200
   or (p_request->>'date')::date is null or (p_request->>'date')::date>(now() at time zone 'Asia/Kolkata')::date
   
   or ((p_request->>'date')::date<source.created_at::date and not (
    source.revision=1 and source.created_at=transaction_timestamp() and source.created_by=p_actor
    and exists(select 1 from public.sales_order_operations op
     where op.business_id=p_business and op.actor_id=p_actor
      and op.operation_id=nullif(p_request->>'initialOrderOperation','')::uuid
      and op.created_at=transaction_timestamp() and op.result#>>'{order,id}'=source.id::text
      and op.request#>>'{document,revision}'='0' and op.request#>'{document,initialAdvance}' is not null)
   ))
 then raise exception 'verify_actual_advance_receipt';end if;
  insert into sales_order_advances(id,business_id,company_entity_id,order_id,customer_id,amount,method,payment_reference,accounting_date,created_by)
  values(p_operation,p_business,p_entity,p_order,source.customer_id,(p_request->>'amount')::numeric,p_request->>'method',trim(coalesce(p_request->>'reference','')),(p_request->>'date')::date,p_actor);
  insert into accounting_transactions(business_group_id,company_entity_id,transaction_type,related_entity_type,related_entity_id,transaction_date,amount,export_status,gst_fields)
  values(p_group,p_entity,'customer_advance','sales_order_advance',p_operation,(p_request->>'date')::date,(p_request->>'amount')::numeric,'not_exported',jsonb_build_object('order',p_order,'customer',source.customer_id,'method',p_request->>'method','reference',p_request->>'reference','verification','staff_recorded'));
  update sales_orders set fulfilment_revision=fulfilment_revision+1 where id=p_order;
 else raise exception 'invalid_fulfilment_action';end if;
 result:=sales_v2_order_fulfilment(p_business,p_group,p_entity,p_actor,p_order);
 insert into sales_order_fulfilment_operations values(p_operation,p_business,p_order,p_actor,request,result,now());return result;
end $function$

