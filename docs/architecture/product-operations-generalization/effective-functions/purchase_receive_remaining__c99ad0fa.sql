-- Effective body from a fresh install of supabase/migrations (reference only, never applied).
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

