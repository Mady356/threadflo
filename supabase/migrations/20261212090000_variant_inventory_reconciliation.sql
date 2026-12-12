-- Variant inventory reconciliation (follows 20261211100000_colourway_stock_ownership.sql).
--
-- 1. A later receipt on the same purchase (purchase_receive_remaining) follows the first receipt's rule: a partition
--    naming exactly one active colourway is received on that colourway, as quantity rows for quantity-tracked
--    families, and its inward movement is recorded on the same product as the stock.
-- 2. A supplier return of a design's purchase line takes the line's stock from the design or its colourways (the
--    units still carry the purchase and line ids), skips colourways with open sales or production obligations, and
--    records one return movement per product whose stock left.
-- 3. Any other path that puts stock back on a design (re-entry, legacy returns, production receipts) is routed by the
--    route_colourway_stock trigger; its movement is moved with it by route_colourway_movement below when the routed
--    quantities in the same transaction account for the movement exactly. Otherwise the movement stays on the design.

CREATE OR REPLACE FUNCTION public.purchase_receive_remaining(p_business uuid, p_group uuid, p_actor uuid, p_purchase uuid, p_event uuid, p_revision integer, p_lines jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare receipt purchase_invoice_receipts%rowtype;p purchase_entries%rowtype;prior purchase_receiving_events%rowtype;
 doc jsonb;line jsonb;requested jsonb;parts jsonb;old_parts jsonb;part jsonb;old_part jsonb;new_lines jsonb:='[]';
 idx integer:=0;line_id uuid;product uuid;location uuid;stock uuid;received numeric;old_received numeric;assigned numeric;delta numeric;before_qty numeric;total_delta numeric:=0;revision integer;countable boolean;n integer;target uuid;part_countable boolean;quantity_mode boolean;cost numeric;sku text;result jsonb;request jsonb;ids text[];
begin
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin','manager','purchase')) or not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business)) then raise exception 'not_authorised';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_event::text,2387));
 if exists(select 1 from purchase_receiving_cancellations where id=p_event) then raise exception 'receipt_request_cancelled_review_again';end if;
 -- Take the inventory relation lock before the purchase row, matching returns.
 -- Row-exclusive remains compatible with unrelated receiving transactions.
 lock table inventory_units in row exclusive mode;
 select * into p from purchase_entries where id=p_purchase and business_group_id=p_group for update;
 if not found then raise exception 'purchase_not_found';end if;
 if exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p.company_entity_id and (permissions->>'view'='false' or permissions->>'purchase_entry'='false')) then raise exception 'branch_permission_denied';end if;
 request:=jsonb_build_array(p_purchase,p_revision,p_lines);
 select * into prior from purchase_receiving_events where id=p_event;
 if found then
  if prior.business_id<>p_business or prior.purchase_id<>p_purchase or prior.request<>request then raise exception 'operation_payload_changed' using errcode='40001';end if;
  return prior.response;
 end if;
 select * into receipt from purchase_invoice_receipts where business_id=p_business and business_group_id=p_group and purchase_id=p_purchase for update;
 if not found or receipt.stage<>'posted' or receipt.document#>>'{h,purchase_receiving_version}' is distinct from '1' or p.status<>'confirmed' then raise exception 'reviewed_recorded_purchase_required';end if;
 doc:=receipt.document;revision:=coalesce((doc#>>'{h,receipt_revision}')::integer,0);
 if p_revision is distinct from revision then raise exception 'receipt_revision_conflict' using errcode='40001';end if;
 if p_event is null or jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)<>jsonb_array_length(doc->'lines') or (select count(*)<>count(distinct value->>'id') from jsonb_array_elements(p_lines)) then raise exception 'invalid_receipt_lines';end if;
 for line in select value from jsonb_array_elements(doc->'lines') loop
  select value into requested from jsonb_array_elements(p_lines) where value->>'id'=line->>'id';
  if requested is null then raise exception 'receipt_line_missing';end if;
  line_id:=(receipt.line_ids->>idx)::uuid;product:=(line->>'pid')::uuid;
  select rate,internal_code into cost,sku from purchase_line_items where id=line_id and purchase_entry_id=p_purchase and product_id=product;
  if not found then raise exception 'original_purchase_line_unavailable';end if;
  old_received:=coalesce(nullif(line->>'receivedQty','')::numeric,(line->>'qty')::numeric);received:=(requested->>'receivedQty')::numeric;
  countable:=lower(coalesce(line->>'unit','pcs')) in ('pc','pcs','piece','pieces');
  if received is null or received<old_received or received>(line->>'qty')::numeric or received<>round(received,3) or countable and received<>trunc(received) or received-old_received>20000 then raise exception 'invalid_received_quantity';end if;
  parts:=requested->'partitions';old_parts:=coalesce(nullif(line->>'receiptPartitions','')::jsonb,'[]');
  if jsonb_typeof(parts)<>'array' or jsonb_array_length(parts)>50 then raise exception 'invalid_receipt_partitions';end if;
  -- Existing custody/variant history cannot be edited into a new location.
  for old_part in select value from jsonb_array_elements(old_parts) where coalesce((value->>'quantity')::numeric,0)>0 loop
   if not exists(select 1 from jsonb_array_elements(parts)x where x->>'id'=old_part->>'id' and x->>'colour' is not distinct from old_part->>'colour' and coalesce(x->>'size','')=coalesce(old_part->>'size','') and x->>'location'=old_part->>'location' and (x->>'quantity')::numeric>=(old_part->>'quantity')::numeric) then raise exception 'prior_receipt_allocation_is_immutable';end if;
  end loop;
  assigned:=0;ids:='{}';
  for part in select value from jsonb_array_elements(parts) loop
   delta:=(part->>'quantity')::numeric;
   if coalesce(part->>'id','')='' or part->>'id'=any(ids) or delta is null or delta<0 or delta<>round(delta,3) or countable and delta<>trunc(delta) or length(coalesce(part->>'colour',''))>80 or length(coalesce(part->>'size',''))>80 then raise exception 'invalid_receipt_partition';end if;
   ids:=array_append(ids,part->>'id');assigned:=assigned+delta;location:=(part->>'location')::uuid;
   if not exists(select 1 from inventory_locations where id=location and company_entity_id=p.company_entity_id) then raise exception 'location_outside_business';end if;
   select coalesce((value->>'quantity')::numeric,0) into before_qty from jsonb_array_elements(old_parts) where value->>'id'=part->>'id';
   delta:=delta-coalesce(before_qty,0);if delta=0 then continue;end if;
   -- Same rule as the first receipt: a colour (and size) naming exactly one active colourway is received on it.
   target:=coalesce(colourway_variant_for(product,part->>'colour',part->>'size'),product);
   quantity_mode:=colourway_quantity_tracked(product);
   part_countable:=countable and not (target<>product and quantity_mode);
   if part_countable then
    for n in 1..delta::integer loop
     stock:=gen_random_uuid();
     insert into inventory_units(id,product_id,location_id,company_entity_id,sku,barcode,quantity,status,cost_price,metadata)
     values(stock,target,location,p.company_entity_id,sku,'UF-'||stock::text,1,'in_stock',cost,jsonb_build_object('designId',case when target<>product then product end,'unit',line->>'unit','purchaseId',p_purchase,'purchaseLineId',line_id,'physicalIdentityVersion',1,'pieceColour',coalesce(part->>'colour',''),'pieceSize',coalesce(part->>'size',''),'pieceRevision',0,'receiptPartition',part->>'id','receivingEvent',p_event));
    end loop;
   else
    insert into inventory_units(product_id,location_id,company_entity_id,sku,barcode,quantity,status,cost_price,metadata)
    values(target,location,p.company_entity_id,sku,null,delta,'in_stock',cost,jsonb_build_object('designId',case when target<>product then product end,'unit',line->>'unit','purchaseId',p_purchase,'purchaseLineId',line_id,'pieceColour',coalesce(part->>'colour',''),'pieceSize',coalesce(part->>'size',''),'receiptPartition',part->>'id','receivingEvent',p_event));
   end if;
   insert into inventory_movements(business_group_id,product_id,to_entity_id,to_location_id,movement_type,quantity,reason,related_entity_type,related_entity_id,authorized_by,created_by)
   values(p_group,target,p.company_entity_id,location,'inward',delta,'Subsequent receipt for '||p.invoice_number,'purchase_entry',p_purchase,p_actor,p_actor);
  end loop;
  if assigned<>received then raise exception 'receipt_allocations_do_not_reconcile';end if;
  perform purchase_receiving_validate_variants(line,parts);
  total_delta:=total_delta+received-old_received;
  new_lines:=new_lines||jsonb_build_array(line||jsonb_build_object('receivedQty',received,'receiptPartitions',parts::text));idx:=idx+1;
 end loop;
 if total_delta<=0 then raise exception 'no_new_received_quantity';end if;
 doc:=jsonb_set(doc,'{lines}',new_lines);doc:=jsonb_set(doc,'{h,receipt_revision}',to_jsonb(revision+1));
 doc:=jsonb_set(doc,'{history}',coalesce(doc->'history','[]')||jsonb_build_array(jsonb_build_object('title','Received items saved','detail','Additional receipt on the same purchase','eventId',p_event,'at',now())));
 update purchase_invoice_receipts set document=doc where business_id=p_business and draft_id=receipt.draft_id;
 update purchase_entries set raw_ocr_payload=jsonb_set(coalesce(raw_ocr_payload,'{}'),'{voucher_document}',doc) where id=p_purchase;
 result:=jsonb_build_object('document',doc,'purchaseId',p_purchase,'eventId',p_event,'revision',revision+1);
 insert into purchase_receiving_events(id,business_id,purchase_id,actor_id,revision,request,response) values(p_event,p_business,p_purchase,p_actor,revision+1,request,result);
 -- No purchase/accounting/payment row is created by a later physical receipt.
 return result;
end $function$;

CREATE OR REPLACE FUNCTION public.commit_safe_purchase_return(p_business_group_id uuid, p_actor uuid, p_product_id uuid, p_location_id uuid, p_company_entity_id uuid, p_quantity numeric, p_purchase_entry_id uuid, p_supplier_id uuid, p_reason text, p_total_amount numeric, p_is_demo boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  return_id uuid; stock record; remaining numeric; take numeric; requested jsonb; selected_units uuid[];
  purchase purchase_entries%rowtype;
  purchased numeric; already_returned numeric; item_value numeric; invoice_lines numeric; credit numeric;
  taken jsonb := '{}'::jsonb; moved record;
begin
  -- Confirmation only: serialize with writes that may allocate the same units.
  lock table inventory_units,production_jobs,sales_visit_lines in share row exclusive mode;
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'invalid_quantity';
  end if;
  if not exists (
    select 1 from purchase_entries
    where id = p_purchase_entry_id and business_group_id = p_business_group_id
  ) then
    raise exception 'purchase_outside_business';
  end if;
  if not exists (
    select 1 from products where id = p_product_id and business_group_id = p_business_group_id
  ) then
    raise exception 'product_outside_business';
  end if;

  select * into purchase from purchase_entries where id=p_purchase_entry_id and business_group_id=p_business_group_id for update;
  if purchase.company_entity_id<>p_company_entity_id or purchase.supplier_id is distinct from p_supplier_id then raise exception 'return_identity_mismatch';end if;
  if not exists(select 1 from inventory_locations where id=p_location_id and company_entity_id=p_company_entity_id) then raise exception 'return_location_mismatch';end if;
  select coalesce(sum(quantity),0),coalesce(sum(line_total),0) into purchased,item_value from purchase_line_items where purchase_entry_id=p_purchase_entry_id and product_id=p_product_id;
  select coalesce(sum(quantity),0) into already_returned from purchase_returns where purchase_entry_id=p_purchase_entry_id and product_id=p_product_id and status='posted';
  if p_quantity>purchased-already_returned then raise exception 'return_exceeds_remaining';end if;
  -- Do not consume stock promised to a customer or held for unfinished work.
  if exists(select 1 from production_jobs where (product_id=p_product_id or workspace::text like '%'||p_product_id::text||'%') and status not in ('completed','closed','cancelled'))
  or exists(select 1 from sales_visit_lines l join sales_visits v on v.id=l.visit_id where l.product_id=p_product_id and v.status in ('active','confirmed') and l.handed+l.returned<l.quantity) then raise exception 'return_active_obligations';end if;
  select coalesce(sum(line_total),0) into invoice_lines from purchase_line_items where purchase_entry_id=p_purchase_entry_id;
  if purchased<=0 or invoice_lines<=0 or purchase.total<0 then raise exception 'return_amount_unavailable';end if;
  if nullif(current_setting('threadflo.purchase_return_basis',true),'') is not null then credit:=(current_setting('threadflo.purchase_return_basis')::jsonb->>'total')::numeric;else credit:=round(purchase.total*item_value/invoice_lines*p_quantity/purchased,2);end if;
  -- Never post a different credit than the amount reviewed by the caller.
  -- Adjusted invoices need a dedicated reviewed debit-note allocation screen.
  if p_total_amount is null or abs(p_total_amount-credit)>0.01 then raise exception 'return_credit_review_required';end if;

  
    requested := nullif(current_setting('threadflo.purchase_return_basis',true),'')::jsonb #> '{source,unitIds}';
    if requested is not null then
      if jsonb_typeof(requested) is distinct from 'array' then raise exception 'invalid_selected_return_units'; end if;
      select array_agg(distinct value::uuid) into selected_units from jsonb_array_elements_text(requested);
      if cardinality(selected_units) is distinct from p_quantity or jsonb_array_length(requested) <> p_quantity
        or array_position(selected_units,null) is not null then raise exception 'invalid_selected_return_units'; end if;
    end if;
    remaining:=p_quantity;
  
  -- Stock received on a colourway of this design is still this purchase line's stock.
  for stock in select * from inventory_units
    where (product_id=p_product_id or (product_id in (select c.id from products c where c.parent_product_id=p_product_id)
        and not exists(select 1 from sales_visit_lines l join sales_visits v on v.id=l.visit_id where l.product_id=inventory_units.product_id and v.status in ('active','confirmed') and l.handed+l.returned<l.quantity)
        and not exists(select 1 from production_jobs j where (j.product_id=inventory_units.product_id or j.workspace::text like '%'||inventory_units.product_id::text||'%') and j.status not in ('completed','closed','cancelled'))))
      and location_id=p_location_id and company_entity_id=p_company_entity_id
      and status='in_stock' and quantity>0 and nullif(metadata->>'condition','') is null
      and metadata->>'purchaseId'=p_purchase_entry_id::text
      and not metadata?'reservation' and coalesce(metadata->>'inventoryStage','')<>'wip' and coalesce(metadata->>'ownership','')<>'customer'
      and (nullif(current_setting('threadflo.purchase_return_basis',true),'') is null or (
        metadata->>'purchaseLineId'=(nullif(current_setting('threadflo.purchase_return_basis',true),'')::jsonb->>'sourceLine')
        and coalesce(metadata->>'pieceColour','')=coalesce(nullif(current_setting('threadflo.purchase_return_basis',true),'')::jsonb->>'colour','')
        and coalesce(metadata->>'pieceSize','')=coalesce(nullif(current_setting('threadflo.purchase_return_basis',true),'')::jsonb->>'size','')))
 
    
    and (selected_units is null or (id=any(selected_units) and quantity=1 and barcode is not null and metadata->>'physicalIdentityVersion'='1'))
    order by created_at,id for update
  
  loop
    exit when remaining=0;
    take:=least(stock.quantity,remaining);
    if stock.metadata->>'physicalIdentityVersion'='1' then
      if take<>1 then raise exception 'return_requires_whole_pieces';end if;
      update inventory_units set status='returned',updated_at=now(),
        metadata=metadata||jsonb_build_object('pieceRevision',coalesce((metadata->>'pieceRevision')::integer,0)+1)
        where id=stock.id;
    elsif take=stock.quantity then
      update inventory_units set status='returned',updated_at=now() where id=stock.id;
    else
      update inventory_units set quantity=quantity-take,updated_at=now() where id=stock.id;
      insert into inventory_units(product_id,location_id,company_entity_id,sku,barcode,quantity,status,cost_price,selling_price,metadata)
      values(stock.product_id,stock.location_id,stock.company_entity_id,stock.sku,null,take,'returned',stock.cost_price,stock.selling_price,stock.metadata);
    end if;
    remaining:=remaining-take;
    taken:=jsonb_set(taken,array[stock.product_id::text],to_jsonb(coalesce((taken->>stock.product_id::text)::numeric,0)+take));
  end loop;
  if remaining>0 then raise exception 'return_original_stock_unavailable';end if;
  

  insert into purchase_returns (
    purchase_entry_id, supplier_id, reason, status, total_amount, product_id, quantity, metadata, tax_snapshot
  ) values (
    p_purchase_entry_id, p_supplier_id, coalesce(p_reason, 'Purchase return'), 'posted',
    credit, p_product_id, p_quantity, coalesce(nullif(current_setting('threadflo.purchase_return_basis',true),'')::jsonb->'source','{}'::jsonb), nullif(current_setting('threadflo.purchase_return_basis',true),'')::jsonb->'taxSnapshot'
  ) returning id into return_id;

  -- The movement is recorded on the product whose stock left: the colourway when it owned the units.
  for moved in select key::uuid as product_id, value::numeric as quantity from jsonb_each_text(taken) loop
    insert into inventory_movements (
      business_group_id, product_id, from_location_id, movement_type, quantity, reason,
      related_entity_type, related_entity_id, authorized_by, created_by
    ) values (
      p_business_group_id, moved.product_id, p_location_id, 'return', moved.quantity,
      coalesce(p_reason, 'Purchase return'), 'purchase_return', return_id, p_actor, p_actor
    );
  end loop;

  if not coalesce(p_is_demo, false) and exists(select 1 from accounting_transactions where related_entity_type='purchase_entry' and related_entity_id=p_purchase_entry_id and business_group_id=p_business_group_id and transaction_type='purchase') then
    insert into accounting_transactions (
      business_group_id, company_entity_id, transaction_type, related_entity_type, related_entity_id,
      transaction_date, amount, export_status
    ) values (
      p_business_group_id, p_company_entity_id, 'return', 'purchase_return', return_id,
      current_date, credit, 'not_exported'
    );
  end if;

  return jsonb_build_object(
    'returnId', return_id, 'productId', p_product_id, 'quantity', p_quantity,
    'accountingBlocked', coalesce(p_is_demo, false)
  );
end;
$function$;

-- Routed stock is remembered for the rest of the transaction so the movement written next can follow it.
create or replace function public.route_colourway_stock() returns trigger
language plpgsql set search_path = public as $$
declare colourway uuid;
begin
  if not ((tg_op = 'INSERT' and new.status in ('in_stock', 'damaged'))
       or (tg_op = 'UPDATE' and new.status = 'in_stock' and old.status is distinct from 'in_stock')) then return new; end if;
  if not exists(select 1 from products c where c.parent_product_id = new.product_id and c.status <> 'archived') then return new; end if;
  if new.metadata ? 'productionJob' or new.metadata ? 'reservation' then return new; end if;
  colourway := colourway_variant_for(new.product_id, new.metadata->>'pieceColour', coalesce(new.metadata->>'pieceSize', new.metadata->>'size'));
  if colourway is null then
    new.metadata := coalesce(new.metadata, '{}') || jsonb_build_object('colourwayReview', case
      when colourway_label(new.metadata->>'pieceColour') = '' then 'no_colour' else 'ambiguous_or_unmatched' end);
    return new;
  end if;
  perform set_config('threadflo.colourway_routes',
    (coalesce(nullif(current_setting('threadflo.colourway_routes', true), ''), '[]')::jsonb
      || jsonb_build_array(jsonb_build_object('design', new.product_id, 'colourway', colourway, 'quantity', new.quantity)))::text, true);
  new.metadata := (coalesce(new.metadata, '{}') - 'colourwayReview') || jsonb_build_object('designId', new.product_id, 'colourwayReassignedFrom', new.product_id);
  new.product_id := colourway;
  return new;
end $$;

create or replace function public.route_colourway_movement() returns trigger
language plpgsql set search_path = public as $$
declare routes jsonb; mine jsonb; rest jsonb; total numeric; first boolean := true; part record; sign numeric;
begin
  if new.product_id is null or new.quantity is null or new.quantity = 0 then return new; end if;
  routes := coalesce(nullif(current_setting('threadflo.colourway_routes', true), ''), '[]')::jsonb;
  if jsonb_array_length(routes) = 0 then return new; end if;
  select coalesce(jsonb_agg(r), '[]'), coalesce(sum((r->>'quantity')::numeric), 0) into mine, total
    from jsonb_array_elements(routes) r where r->>'design' = new.product_id::text;
  -- Only an exact match is moved; anything else stays visible on the design for review.
  if jsonb_array_length(mine) = 0 or total <> abs(new.quantity) then return new; end if;
  select coalesce(jsonb_agg(r), '[]') into rest from jsonb_array_elements(routes) r where r->>'design' <> new.product_id::text;
  perform set_config('threadflo.colourway_routes', rest::text, true);
  sign := case when new.quantity < 0 then -1 else 1 end;
  for part in select (r->>'colourway')::uuid as colourway, sum((r->>'quantity')::numeric) as quantity
      from jsonb_array_elements(mine) r group by 1 order by 1 loop
    if first then
      new.product_id := part.colourway; new.quantity := sign * part.quantity; first := false;
    else
      insert into inventory_movements(business_group_id, product_id, from_location, to_location, movement_type, quantity, reason,
        authorized_by, component_id, from_entity_id, to_entity_id, from_location_id, to_location_id, related_entity_type, related_entity_id, created_by)
      values (new.business_group_id, part.colourway, new.from_location, new.to_location, new.movement_type, sign * part.quantity, new.reason,
        new.authorized_by, new.component_id, new.from_entity_id, new.to_entity_id, new.from_location_id, new.to_location_id, new.related_entity_type, new.related_entity_id, new.created_by);
    end if;
  end loop;
  return new;
end $$;
drop trigger if exists route_colourway_movement on public.inventory_movements;
create trigger route_colourway_movement before insert on public.inventory_movements
for each row execute function public.route_colourway_movement();

revoke all on function public.route_colourway_movement() from public, anon, authenticated;
revoke all on function public.route_colourway_stock() from public, anon, authenticated;
revoke all on function public.purchase_receive_remaining(uuid, uuid, uuid, uuid, uuid, integer, jsonb) from public, anon, authenticated;
revoke all on function public.commit_safe_purchase_return(uuid, uuid, uuid, uuid, uuid, numeric, uuid, uuid, text, numeric, boolean) from public, anon, authenticated;

-- 4. A reassignment moves stock out of the design and into the colourway, so both sides are recorded. The first
--    backfill (20261211100000) recorded only the colourway side; add the missing design side once.
create or replace function public.reassign_colourway_stock(p_group uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare moved integer := 0; review integer := 0; row record;
begin
  for row in
    select u.id, u.product_id, u.location_id, u.company_entity_id, u.quantity, d.business_group_id,
      colourway_variant_for(u.product_id, u.metadata->>'pieceColour', coalesce(u.metadata->>'pieceSize', u.metadata->>'size')) as colourway,
      colourway_label(u.metadata->>'pieceColour') = '' as no_colour
    from inventory_units u join products d on d.id = u.product_id
    where (p_group is null or d.business_group_id = p_group)
      and u.status in ('in_stock', 'damaged') and u.quantity > 0
      and not (u.metadata ? 'productionJob') and not (u.metadata ? 'reservation')
      and exists(select 1 from products c where c.parent_product_id = d.id and c.status <> 'archived')
    for update of u
  loop
    if row.colourway is null then
      update inventory_units set metadata = coalesce(metadata, '{}') || jsonb_build_object('colourwayReview',
        case when row.no_colour then 'no_colour' else 'ambiguous_or_unmatched' end) where id = row.id;
      review := review + 1;
      continue;
    end if;
    update inventory_units set product_id = row.colourway,
      metadata = (coalesce(metadata, '{}') - 'colourwayReview') || jsonb_build_object('designId', row.product_id, 'colourwayReassignedFrom', row.product_id)
    where id = row.id;
    insert into inventory_movements(business_group_id, product_id, from_entity_id, from_location_id, movement_type, quantity, reason, related_entity_type, related_entity_id)
    values (row.business_group_id, row.product_id, row.company_entity_id, row.location_id, 'adjustment', row.quantity,
      'Colourway assigned from design stock', 'colourway_reassignment', row.id);
    insert into inventory_movements(business_group_id, product_id, to_entity_id, to_location_id, movement_type, quantity, reason, related_entity_type, related_entity_id)
    values (row.business_group_id, row.colourway, row.company_entity_id, row.location_id, 'adjustment', row.quantity,
      'Colourway assigned from design stock', 'colourway_reassignment', row.id);
    moved := moved + 1;
  end loop;
  return jsonb_build_object('moved', moved, 'needsReview', review);
end $$;

-- One-time correction: give every earlier colourway inflow its design-side outflow. An inflow and its outflow share the
-- transaction time, so a unit reassigned again after a rollback is paired on its own (safe to re-run).
insert into inventory_movements(business_group_id, product_id, from_entity_id, from_location_id, movement_type, quantity, reason, related_entity_type, related_entity_id, created_at)
select m.business_group_id, c.parent_product_id, m.to_entity_id, m.to_location_id, 'adjustment', m.quantity,
  'Colourway assigned from design stock', 'colourway_reassignment', m.related_entity_id, m.created_at
from inventory_movements m join products c on c.id = m.product_id
where m.related_entity_type = 'colourway_reassignment' and m.to_location_id is not null and c.parent_product_id is not null
  and not exists(select 1 from inventory_movements d where d.related_entity_type = 'colourway_reassignment'
    and d.related_entity_id = m.related_entity_id and d.product_id = c.parent_product_id
    and d.from_location_id is not null and d.created_at = m.created_at);

-- 5. Rollback support. A UF- piece may also return from a colourway to its own design, but only inside
--    revert_colourway_reassignment (threadflo.colourway_rollback = on for that transaction).
create or replace function public.guard_retail_piece() returns trigger
language plpgsql set search_path to 'public' as $function$
begin
 if old.metadata->>'physicalIdentityVersion'='1' and (new.barcode is distinct from old.barcode
   or (new.product_id is distinct from old.product_id
       and new.product_id is distinct from colourway_variant_for(old.product_id,old.metadata->>'pieceColour',coalesce(old.metadata->>'pieceSize',old.metadata->>'size'))
       and not (current_setting('threadflo.colourway_rollback', true) = 'on'
                and new.product_id = (select parent_product_id from products where id = old.product_id)))
   or new.metadata->>'physicalIdentityVersion' is distinct from '1') then raise exception 'immutable_piece_identity';end if;
 if new.metadata->>'physicalIdentityVersion'='1' and (new.barcode is null or new.quantity not in (0,1)) then raise exception 'invalid_physical_piece';end if;
 return new;
end $function$;

-- Moves stock that the backfill (or a later re-entry) reassigned back onto its design, with paired movements.
-- Stock received directly on a colourway after the change stays there: it never belonged to the design.
-- p_apply = false only counts. Barcodes and unit ids never change.
create or replace function public.revert_colourway_reassignment(p_group uuid default null, p_apply boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare row record; units integer := 0; quantity numeric := 0;
begin
  if p_apply then perform set_config('threadflo.colourway_rollback', 'on', true); end if;
  for row in
    select u.id, u.product_id, u.location_id, u.company_entity_id, u.quantity, (u.metadata->>'colourwayReassignedFrom')::uuid as design, c.business_group_id
    from inventory_units u join products c on c.id = u.product_id
    where (p_group is null or c.business_group_id = p_group) and u.metadata ? 'colourwayReassignedFrom'
      and c.parent_product_id = (u.metadata->>'colourwayReassignedFrom')::uuid
      and u.status in ('in_stock', 'damaged') and u.quantity > 0
    for update of u
  loop
    units := units + 1; quantity := quantity + row.quantity;
    continue when not p_apply;
    update inventory_units set product_id = row.design, metadata = metadata - 'colourwayReassignedFrom' - 'designId' where id = row.id;
    insert into inventory_movements(business_group_id, product_id, from_entity_id, from_location_id, movement_type, quantity, reason, related_entity_type, related_entity_id)
    values (row.business_group_id, row.product_id, row.company_entity_id, row.location_id, 'adjustment', row.quantity, 'Colourway assignment reverted', 'colourway_reassignment_revert', row.id);
    insert into inventory_movements(business_group_id, product_id, to_entity_id, to_location_id, movement_type, quantity, reason, related_entity_type, related_entity_id)
    values (row.business_group_id, row.design, row.company_entity_id, row.location_id, 'adjustment', row.quantity, 'Colourway assignment reverted', 'colourway_reassignment_revert', row.id);
  end loop;
  if p_apply then perform set_config('threadflo.colourway_rollback', '', true); end if;
  return jsonb_build_object('units', units, 'quantity', quantity, 'applied', p_apply);
end $$;
revoke all on function public.revert_colourway_reassignment(uuid, boolean) from public, anon, authenticated;
revoke all on function public.reassign_colourway_stock(uuid) from public, anon, authenticated;

-- 4. The legacy product-level customer return (operations map, sales without a Sales visit) recorded the
-- condition but always put the piece back on sale. A damaged return is now held on hand as 'damaged'
-- (still counted, not sellable), matching the Sales visit return. Resellable returns are unchanged.
do $migration$
declare definition text; anchor text;
begin
  select pg_get_functiondef('public.commit_sales_return(uuid,uuid,uuid,uuid,uuid,numeric,uuid,text,text,numeric,boolean)'::regprocedure) into definition;
  if position('salesReturnHeld' in definition) > 0 then return; end if;
  anchor := $a$  perform public.apply_stock_delta(
    p_product_id, p_location_id, p_company_entity_id, p_quantity,
    array['in_stock'], 'in_stock', null, null, null, null
  );$a$;
  if position(anchor in definition) = 0 then raise exception 'Review installed customer return stock step before migration'; end if;
  definition := replace(definition, anchor, $b$  if lower(coalesce(p_condition, 'resellable')) = 'damaged' then
    insert into inventory_units(product_id, company_entity_id, location_id, quantity, status, cost_price, metadata)
    values (p_product_id, p_company_entity_id, p_location_id, p_quantity, 'damaged',
      (select cost_price from inventory_units where product_id = p_product_id and cost_price is not null order by created_at desc limit 1),
      jsonb_build_object('salesReturnHeld', return_id, 'condition', 'held'));
  else
    perform public.apply_stock_delta(
      p_product_id, p_location_id, p_company_entity_id, p_quantity,
      array['in_stock'], 'in_stock', null, null, null, null
    );
  end if;$b$);
  execute definition;
end $migration$;
