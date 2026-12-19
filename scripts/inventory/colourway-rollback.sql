-- Rollback for the colourway stock ownership migrations (20261211100000 and 20261212090000).
-- For a disposable or staging database, or production only with the owner's approval. Run as one transaction:
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/inventory/colourway-rollback.sql
--
-- 1. Data: every unit the backfill (or a later re-entry) moved from a design to its colourway goes back to the design,
--    with paired 'adjustment' movements, so movements keep reconciling. Unit ids and barcodes never change.
--    Stock received directly on a colourway after the migration stays there: it never belonged to the design.
--    Units kept for review only lose nothing: their colourwayReview note is harmless to the earlier code.
-- 2. Code: the receipt, receive-remaining, purchase return, customer return, piece guard and receipt price functions are
--    restored to their definitions before 20261211100000; the triggers and functions the migrations added are dropped.
-- Re-applying both migrations afterwards reassigns the same units again (verified by
-- scripts/integration/colourway-migration-safety.ts).
\set ON_ERROR_STOP on
begin;
drop trigger if exists route_colourway_movement on public.inventory_movements;
select public.revert_colourway_reassignment(null, true) as reverted;
drop trigger if exists route_colourway_stock on public.inventory_units;
CREATE OR REPLACE FUNCTION public.commit_purchase_inward(p_business_group_id uuid, p_actor uuid, p_company_entity_id uuid, p_supplier_id uuid, p_invoice_number text, p_invoice_date date, p_subtotal numeric, p_tax_total numeric, p_total numeric, p_is_demo boolean, p_lines jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  purchase_id uuid;
  line record;
  line_id uuid;
  line_ids jsonb := '[]'::jsonb;
  qty_sum numeric := 0;
  parts jsonb; part jsonb; part_qty numeric; assigned numeric; part_held numeric; part_location uuid; counter numeric; colour text; first_product uuid; received numeric; held numeric; amount numeric; countable boolean; piece uuid; n integer;
begin
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'purchase_requires_lines';
  end if;
  if not exists (
    select 1 from company_entities
    where id = p_company_entity_id and business_group_id = p_business_group_id
  ) then
    raise exception 'entity_outside_business';
  end if;

  insert into purchase_entries (
    business_group_id, company_entity_id, supplier_id, invoice_number, invoice_date,
    status, subtotal, tax_total, total, created_by
  ) values (
    p_business_group_id, p_company_entity_id, p_supplier_id, p_invoice_number, coalesce(p_invoice_date, current_date),
    'confirmed', p_subtotal, coalesce(p_tax_total, 0), p_total, p_actor
  ) returning id into purchase_id;

  for line in
    select * from jsonb_to_recordset(p_lines) as x(
      product_id uuid, location_id uuid, quantity numeric, rate numeric, sku text, barcode text,
      unit text, hsn_code text, gst_rate numeric, line_total numeric, raw_description text,
      internal_code text, item_master_id text, pending_details boolean, received_quantity numeric, held_quantity numeric, physical_identity boolean, receipt_partitions jsonb
    )
  loop
    if line.quantity is null or line.quantity <= 0 or line.location_id is null then
      raise exception 'invalid_purchase_line';
    end if;
    if not exists (
      select 1 from products
      where id = line.product_id and business_group_id = p_business_group_id
    ) then
      raise exception 'product_outside_business';
    end if;

    if not exists(select 1 from inventory_locations where id=line.location_id and company_entity_id=p_company_entity_id) then raise exception 'return_location_mismatch';end if;
        if first_product is null then
      first_product := line.product_id;
    end if;
    qty_sum := qty_sum + line.quantity;

    insert into purchase_line_items (
      purchase_entry_id, product_id, raw_description, internal_code, quantity, unit, rate,
      hsn_code, gst_rate, line_total, metadata
    ) values (
      purchase_id, line.product_id, line.raw_description, line.internal_code, line.quantity,
      coalesce(line.unit, 'pcs'), coalesce(line.rate, 0), line.hsn_code, line.gst_rate,
      coalesce(line.line_total, line.quantity * coalesce(line.rate, 0)),
      jsonb_build_object('location_id', line.location_id, 'item_master_id', line.item_master_id)
    ) returning id into line_id;
    line_ids := line_ids || to_jsonb(line_id);

    received:=coalesce(line.received_quantity,line.quantity);held:=coalesce(line.held_quantity,0);
    if received<0 or received>line.quantity or held<0 or held>received then raise exception 'invalid_received_quantity';end if;
    countable:=coalesce(line.physical_identity,false) and lower(coalesce(line.unit,'pcs')) in ('pc','pcs','piece','pieces');
    if countable and (received<>trunc(received) or held<>trunc(held) or received>10000) then raise exception 'invalid_piece_quantity';end if;

    parts:=coalesce(line.receipt_partitions,'[]'::jsonb);
    if jsonb_typeof(parts)<>'array' or jsonb_array_length(parts)>50 then raise exception 'invalid_receipt_partitions';end if;
    assigned:=0;counter:=0;
    if (select count(*)<>count(distinct value->>'id') from jsonb_array_elements(parts)) then raise exception 'duplicate_receipt_partition';end if;
    for part in select value from jsonb_array_elements(parts) loop
      part_qty:=(part->>'quantity')::numeric;
      if coalesce(part->>'id','')='' or part_qty is null or part_qty<0 or part_qty<>round(part_qty,3) or length(coalesce(part->>'colour',''))>80 or length(coalesce(part->>'size',''))>80 or (part?'size' and jsonb_typeof(part->'size')<>'string') or countable and part_qty<>trunc(part_qty) then raise exception 'invalid_receipt_partition';end if;
      part_location:=coalesce(nullif(part->>'location','')::uuid,line.location_id);
      if not exists(select 1 from inventory_locations where id=part_location and company_entity_id=p_company_entity_id) then raise exception 'return_location_mismatch';end if;
      assigned:=assigned+part_qty;
    end loop;
    if assigned>received then raise exception 'receipt_partition_exceeds_received';end if;
    parts:=parts||jsonb_build_array(jsonb_build_object('id','unspecified','colour','','quantity',received-assigned,'location',line.location_id));
    update purchase_line_items set metadata=coalesce(metadata,'{}')||jsonb_build_object('receipt_partitions',parts) where id=line_id;
    for part in select value from jsonb_array_elements(parts) loop
      part_qty:=(part->>'quantity')::numeric;if part_qty=0 then continue;end if;
      part_location:=coalesce(nullif(part->>'location','')::uuid,line.location_id);colour:=trim(coalesce(part->>'colour',''));
      part_held:=greatest(0,part_qty-greatest(0,received-held-counter));
      if countable then
        for n in 1..part_qty::integer loop
          piece:=gen_random_uuid();
          insert into inventory_units(id,product_id,location_id,company_entity_id,sku,barcode,quantity,status,cost_price,metadata)
          values(piece,line.product_id,part_location,p_company_entity_id,coalesce(line.sku,line.product_id::text),'UF-'||piece::text,1,
            case when n>part_qty-part_held then 'damaged' else 'in_stock' end,line.rate,
            jsonb_build_object('unit',coalesce(line.unit,'pcs'),'purchaseId',purchase_id,'purchaseLineId',line_id,'physicalIdentityVersion',1,'pieceColour',colour,'pieceSize',trim(coalesce(part->>'size','')),'pieceRevision',0,'receiptPartition',part->>'id')
            ||case when n>part_qty-part_held then '{"condition":"held"}'::jsonb when coalesce(line.pending_details,false) then '{"condition":"awaiting_details"}'::jsonb else '{}'::jsonb end);
        end loop;
      else
        for n in 1..2 loop
          amount:=case when n=1 then part_qty-part_held else part_held end;if amount<=0 then continue;end if;
          insert into inventory_units(product_id,location_id,company_entity_id,sku,barcode,quantity,status,cost_price,metadata)
          values(line.product_id,part_location,p_company_entity_id,coalesce(line.sku,line.product_id::text),line.barcode,amount,case when n=2 then 'damaged' else 'in_stock' end,line.rate,
            jsonb_build_object('unit',coalesce(line.unit,'pcs'),'purchaseId',purchase_id,'purchaseLineId',line_id,'pieceColour',colour,'pieceSize',trim(coalesce(part->>'size','')),'receiptPartition',part->>'id')
            ||case when n=2 then '{"condition":"held"}'::jsonb when coalesce(line.pending_details,false) then '{"condition":"awaiting_details"}'::jsonb else '{}'::jsonb end);
        end loop;
      end if;
      insert into inventory_movements(business_group_id,product_id,to_entity_id,to_location_id,movement_type,quantity,reason,related_entity_type,related_entity_id,authorized_by,created_by)
      values(p_business_group_id,line.product_id,p_company_entity_id,part_location,'inward',part_qty,'Purchase '||coalesce(p_invoice_number,purchase_id::text),'purchase_entry',purchase_id,p_actor,p_actor);
      counter:=counter+part_qty;
    end loop;
  end loop;

  if not coalesce(p_is_demo, false) then
    insert into accounting_transactions (
      business_group_id, company_entity_id, transaction_type, related_entity_type, related_entity_id,
      transaction_date, amount, export_status
    ) values (
      p_business_group_id, p_company_entity_id, 'purchase', 'purchase_entry', purchase_id,
      coalesce(p_invoice_date, current_date), p_total, 'not_exported'
    );
  end if;

  return jsonb_build_object(
    'purchaseId', purchase_id,
    'lineIds', line_ids,
    'lineCount', jsonb_array_length(p_lines),
    'productId', first_product,
    'quantity', qty_sum,
    'accountingBlocked', coalesce(p_is_demo, false)
  );
end;
$function$

;
CREATE OR REPLACE FUNCTION public.guard_retail_piece()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
 if old.metadata->>'physicalIdentityVersion'='1' and (new.barcode is distinct from old.barcode or new.product_id is distinct from old.product_id
   or new.metadata->>'physicalIdentityVersion' is distinct from '1') then raise exception 'immutable_piece_identity';end if;
 if new.metadata->>'physicalIdentityVersion'='1' and (new.barcode is null or new.quantity not in (0,1)) then raise exception 'invalid_physical_piece';end if;
 return new;
end $function$

;
CREATE OR REPLACE FUNCTION public.sales_v2_check_receipt_price()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare visit public.sales_visits;stock public.inventory_units;actor uuid;manager boolean;line jsonb:=new.snapshot;
 product jsonb;master jsonb;wholesale boolean;wholesale_preset numeric;expected numeric;
begin
 if coalesce((line->>'serviceOnly')::boolean,false) or nullif(line->>'stockId','') is null then return new;end if;
 select * into visit from public.sales_visits where id=new.visit_id;
 select e.actor_id into actor from public.sales_visit_events e where e.visit_id=new.visit_id and e.kind='confirm' order by e.created_at desc,e.id desc limit 1;
 select exists(select 1 from public.user_profiles p where p.user_id=actor and p.business_id=visit.business_id and lower(p.role) in ('owner','admin','manager')) into manager;
 select * into stock from public.inventory_units where id=(line->>'stockId')::uuid and product_id=new.product_id
  and company_entity_id=visit.company_entity_id and location_id=visit.location_id for share;
 if not found then raise exception 'selected_price_receipt_missing';end if;
 if line->>'priceKnown'='false' then raise exception 'selected_receipt_price_pending';end if;
 if line->>'priceOverridden'='true' and not manager then raise exception 'invoice_price_override_permission_required';end if;
 wholesale:=coalesce(visit.document#>>'{document,h,sale_type}','Retail')='Wholesale';expected:=stock.selling_price;
 if wholesale then
  select to_jsonb(p) into product from public.products p where p.id=new.product_id and p.business_group_id=visit.business_group_id;
  if nullif(product->>'item_master_id','') is not null and to_regclass('public.item_masters') is not null then
   execute 'select to_jsonb(m) from public.item_masters m where id=$1 and business_group_id=$2' into master using (product->>'item_master_id')::uuid,visit.business_group_id;
  end if;
  wholesale_preset:=coalesce(nullif(master->>'wholesale_rate','')::numeric,nullif(product->>'wholesale_rate','')::numeric);
  expected:=coalesce(wholesale_preset,stock.selling_price);
 end if;
 if not manager and (expected is null or expected is distinct from (line->>'rate')::numeric or (wholesale and wholesale_preset is null)) then raise exception 'invoice_price_override_permission_required';end if;
 if line->>'priceBinding'='catalogue' and coalesce(line->>'priceOverridden','false')<>'true' and nullif(line->>'sourceSalesOrderId','') is null then
  if expected is null then raise exception 'selected_receipt_price_pending';end if;
  if expected is distinct from (line->>'rate')::numeric then raise exception 'selected_receipt_price_changed';end if;
 end if;
 return new;
end $function$

;
drop function public.route_colourway_stock(); drop function public.reassign_colourway_stock(uuid); drop function public.colourway_quantity_tracked(uuid); drop function public.colourway_variant_for(uuid,text,text); drop function public.colourway_label(text); drop function public.catalogue_selling_price(uuid);

CREATE OR REPLACE FUNCTION public.purchase_receive_remaining(p_business uuid, p_group uuid, p_actor uuid, p_purchase uuid, p_event uuid, p_revision integer, p_lines jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare receipt purchase_invoice_receipts%rowtype;p purchase_entries%rowtype;prior purchase_receiving_events%rowtype;
 doc jsonb;line jsonb;requested jsonb;parts jsonb;old_parts jsonb;part jsonb;old_part jsonb;new_lines jsonb:='[]';
 idx integer:=0;line_id uuid;product uuid;location uuid;stock uuid;received numeric;old_received numeric;assigned numeric;delta numeric;before_qty numeric;total_delta numeric:=0;revision integer;countable boolean;n integer;cost numeric;sku text;result jsonb;request jsonb;ids text[];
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
   if countable then
    for n in 1..delta::integer loop
     stock:=gen_random_uuid();
     insert into inventory_units(id,product_id,location_id,company_entity_id,sku,barcode,quantity,status,cost_price,metadata)
     values(stock,product,location,p.company_entity_id,sku,'UF-'||stock::text,1,'in_stock',cost,jsonb_build_object('unit',line->>'unit','purchaseId',p_purchase,'purchaseLineId',line_id,'physicalIdentityVersion',1,'pieceColour',coalesce(part->>'colour',''),'pieceSize',coalesce(part->>'size',''),'pieceRevision',0,'receiptPartition',part->>'id','receivingEvent',p_event));
    end loop;
   else
    insert into inventory_units(product_id,location_id,company_entity_id,sku,barcode,quantity,status,cost_price,metadata)
    values(product,location,p.company_entity_id,sku,null,delta,'in_stock',cost,jsonb_build_object('unit',line->>'unit','purchaseId',p_purchase,'purchaseLineId',line_id,'pieceColour',coalesce(part->>'colour',''),'pieceSize',coalesce(part->>'size',''),'receiptPartition',part->>'id','receivingEvent',p_event));
   end if;
   insert into inventory_movements(business_group_id,product_id,to_entity_id,to_location_id,movement_type,quantity,reason,related_entity_type,related_entity_id,authorized_by,created_by)
   values(p_group,product,p.company_entity_id,location,'inward',delta,'Subsequent receipt for '||p.invoice_number,'purchase_entry',p_purchase,p_actor,p_actor);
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
end $function$

;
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
  
  for stock in select * from inventory_units
    where product_id=p_product_id and location_id=p_location_id and company_entity_id=p_company_entity_id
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
  end loop;
  if remaining>0 then raise exception 'return_original_stock_unavailable';end if;
  

  insert into purchase_returns (
    purchase_entry_id, supplier_id, reason, status, total_amount, product_id, quantity, metadata, tax_snapshot
  ) values (
    p_purchase_entry_id, p_supplier_id, coalesce(p_reason, 'Purchase return'), 'posted',
    credit, p_product_id, p_quantity, coalesce(nullif(current_setting('threadflo.purchase_return_basis',true),'')::jsonb->'source','{}'::jsonb), nullif(current_setting('threadflo.purchase_return_basis',true),'')::jsonb->'taxSnapshot'
  ) returning id into return_id;

  insert into inventory_movements (
    business_group_id, product_id, from_location_id, movement_type, quantity, reason,
    related_entity_type, related_entity_id, authorized_by, created_by
  ) values (
    p_business_group_id, p_product_id, p_location_id, 'return', p_quantity,
    coalesce(p_reason, 'Purchase return'), 'purchase_return', return_id, p_actor, p_actor
  );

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
$function$

;
CREATE OR REPLACE FUNCTION public.commit_sales_return(p_business_group_id uuid, p_actor uuid, p_product_id uuid, p_location_id uuid, p_company_entity_id uuid, p_quantity numeric, p_sale_id uuid, p_reason text, p_condition text, p_refund_amount numeric, p_is_demo boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  return_id uuid;
  sold_qty numeric;
  already numeric;
begin
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'invalid_quantity';
  end if;
  if not exists (
    select 1 from sale_entries
    where id = p_sale_id and business_group_id = p_business_group_id
  ) then
    raise exception 'sale_outside_business';
  end if;
  if not exists (
    select 1 from products where id = p_product_id and business_group_id = p_business_group_id
  ) then
    raise exception 'product_outside_business';
  end if;

  select coalesce(sum(quantity), 0) into sold_qty
  from sale_line_items
  where sale_entry_id = p_sale_id and product_id = p_product_id;
  if sold_qty <= 0 then
    raise exception 'sale_line_missing';
  end if;
  select coalesce(sum(quantity), 0) into already
  from sales_returns
  where sale_id = p_sale_id and product_id = p_product_id and status = 'posted';
  if already + p_quantity > sold_qty then
    raise exception 'return_exceeds_sale';
  end if;

  insert into sales_returns (
    business_group_id, sale_id, product_id, company_entity_id, quantity, refund_amount, reason, condition, status
  ) values (
    p_business_group_id, p_sale_id, p_product_id, p_company_entity_id, p_quantity,
    coalesce(p_refund_amount, 0), coalesce(p_reason, 'Sales return'), coalesce(p_condition, 'resellable'), 'posted'
  ) returning id into return_id;

  perform public.apply_stock_delta(
    p_product_id, p_location_id, p_company_entity_id, p_quantity,
    array['in_stock'], 'in_stock', null, null, null, null
  );

  insert into inventory_movements (
    business_group_id, product_id, to_location_id, movement_type, quantity, reason,
    related_entity_type, related_entity_id, authorized_by, created_by
  ) values (
    p_business_group_id, p_product_id, p_location_id, 'return', p_quantity,
    coalesce(p_reason, 'Sales return'), 'sales_return', return_id, p_actor, p_actor
  );

  if not coalesce(p_is_demo, false) then
    insert into accounting_transactions (
      business_group_id, company_entity_id, transaction_type, related_entity_type, related_entity_id,
      transaction_date, amount, export_status, gst_fields
    ) values (
      p_business_group_id, p_company_entity_id, 'return', 'sales_return', return_id,
      current_date, coalesce(p_refund_amount, 0), 'not_exported',
      jsonb_build_object(
        'original_sale_id', p_sale_id,
        'product_id', p_product_id,
        'quantity', p_quantity,
        'reason', coalesce(p_reason, 'Sales return'),
        'condition', coalesce(p_condition, 'resellable')
      )
    );
  end if;

  return jsonb_build_object(
    'returnId', return_id, 'productId', p_product_id, 'quantity', p_quantity,
    'saleId', p_sale_id, 'accountingBlocked', coalesce(p_is_demo, false)
  );
end;
$$;



drop function if exists public.route_colourway_movement(); drop function if exists public.revert_colourway_reassignment(uuid, boolean);
commit;
