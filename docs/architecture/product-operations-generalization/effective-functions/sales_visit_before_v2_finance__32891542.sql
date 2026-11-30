-- Effective body from a fresh install of supabase/migrations (reference only, never applied).
CREATE OR REPLACE FUNCTION public.sales_visit_before_v2_finance(p_business uuid, p_group uuid, p_actor uuid, p_id uuid, p_revision integer, p_event uuid, p_action text, p_document jsonb, p_payload jsonb, p_financial jsonb, p_demo boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
 
    accounting_today date := case when p_action = 'payment'
      then (transaction_timestamp() at time zone 'Asia/Kolkata')::date else current_date end;
    v sales_visits%rowtype; ln sales_visit_lines%rowtype; d jsonb; h jsonb; l jsonb; pay jsonb;
 entity uuid; loc uuid; customer uuid; sale uuid; task uuid; ret uuid;
 qty numeric; amt numeric; paid_now numeric:=0; total_now numeric; line_amount numeric; tax numeric;
 stock_row inventory_units%rowtype; allocated inventory_units%rowtype; remaining numeric; taken numeric; work uuid; work_inputs jsonb; input_id uuid; previous_event sales_visit_events%rowtype; source uuid; return_event uuid; confirm_event uuid; credit_ids jsonb; lock_id uuid;
 i integer:=0; line_id uuid; product uuid; target_status text; result jsonb; return_due numeric; return_allocation jsonb; credit record; credit_now numeric:=0; credit_id uuid;
begin
 if not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business)) then raise exception 'business_mismatch'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_event::text,34));
 select * into previous_event from sales_visit_events where id=p_event;
 if found then
  if previous_event.business_id<>p_business or previous_event.visit_id<>p_id or previous_event.request_hash is distinct from p_payload->>'requestHash' then raise exception 'operation_payload_changed';end if;
  if previous_event.kind in ('save','discard','no_purchase') and previous_event.actor_id is distinct from p_actor then
   raise exception 'private_draft';
  end if;
  return previous_event.result_snapshot;
 end if;
 if coalesce(p_payload->>'requestHash','')='' then raise exception 'request_hash_required';end if;
 if p_action='exchange' then
  source:=(p_payload->>'sourceId')::uuid;
  if source=p_id then raise exception 'replacement_must_be_separate';end if;
  for lock_id in select unnest(array[source,p_id]) order by 1 loop perform pg_advisory_xact_lock(hashtextextended(lock_id::text,0));end loop;
  select * into v from sales_visits where id=source and business_id=p_business for update;
  if not found or v.status<>'confirmed' or public.sales_v2_due(source)>0 then raise exception 'unpaid_original_allocation_policy_required';end if;
  if v.customer_id is distinct from nullif(p_document->'document'->'h'->>'party','')::uuid then raise exception 'exchange_customer_mismatch';end if;
  return_event:=md5(p_event::text||':return')::uuid;confirm_event:=md5(p_event::text||':replacement')::uuid;
  perform sales_visit_command(p_business,p_group,p_actor,source,(p_payload->>'sourceRevision')::integer,return_event,'return','{}',p_payload->'returnPayload'||jsonb_build_object('requestHash',p_payload->>'requestHash'),'{}',p_demo);
  select jsonb_agg(id order by id) into credit_ids from sales_return_resolutions where event_id=return_event;
  result:=sales_visit_command(p_business,p_group,p_actor,p_id,p_revision,confirm_event,'confirm',p_document,p_payload||jsonb_build_object('creditIds',credit_ids),p_financial,p_demo);
  if p_document->'exchange'->>'residual'='Refund' then
   select coalesce(sum(credit_remaining),0) into amt from sales_return_resolutions where event_id=return_event;
   if amt>0 then
    update sales_return_resolutions set credit_remaining=0 where event_id=return_event;
    insert into sales_receipts(visit_id,event_id,amount,mode,status) values(source,return_event,amt,'Refund','staff_recorded');
   end if;
  elsif exists(select 1 from sales_return_resolutions where event_id=return_event and credit_remaining>0) and coalesce(p_document->'exchange'->>'residual','')<>'Store credit' then raise exception 'choose_residual_resolution';end if;
  insert into sales_visit_events(id,visit_id,business_id,kind,payload,actor_id,request_hash,result_snapshot) values(p_event,p_id,p_business,'exchange',jsonb_build_object('originalVisit',source,'returnEvent',return_event,'replacementEvent',confirm_event),p_actor,p_payload->>'requestHash',result);
  return result;
 end if;
 
 if p_payload ? 'accountingDate' then
  if p_action not in ('confirm','payment','return') or p_payload->>'accountingDate' is null or (p_payload->>'accountingDate') !~ '^\d{4}-\d{2}-\d{2}$' or (p_payload->>'accountingDate')::date>accounting_today then raise exception 'invalid_accounting_date';end if;
  if (p_payload->>'accountingDate')::date<accounting_today and not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin')) then raise exception 'backdate_not_authorised';end if;
  if exists(select 1 from sales_visits where id=p_id and (p_payload->>'accountingDate')::date<(document#>>'{document,h,date}')::date) then raise exception 'accounting_date_before_invoice';end if;
 end if;
perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));
 select * into v from sales_visits where id=p_id for update;
 if v.id is not null and v.status<>'confirmed' and v.created_by is distinct from p_actor then raise exception 'private_draft'; end if;
 if found and v.business_id<>p_business then raise exception 'outside_business'; end if;
 if exists(select 1 from sales_visit_events where id=p_event and visit_id=p_id and business_id=p_business) then return to_jsonb(v); end if;
 if v.id is not null and v.revision<>p_revision then raise exception 'revision_conflict'; end if;
 if p_action not in ('save','confirm','payment','handover','no_purchase','discard','return','alteration_status') then raise exception 'invalid_action'; end if;
 if p_action in ('save','confirm','no_purchase','discard') then
  if v.id is not null and v.status<>'active' then raise exception 'issued_record_locked'; end if;
  d:=p_document;h:=d->'document'->'h';entity:=(h->>'company_entity_id')::uuid;loc:=(h->>'godown')::uuid;customer:=nullif(h->>'party','')::uuid;
  if not exists(select 1 from company_entities where id=entity and business_group_id=p_group)
   or not exists(select 1 from inventory_locations where id=loc and company_entity_id=entity)
   or (customer is not null and not exists(select 1 from customers where id=customer and business_group_id=p_group)) then raise exception 'outside_business'; end if;

  if v.id is not null and v.document#>>'{document,h,retail_workflow_version}'='1' and h->>'retail_workflow_version' is distinct from '1' then raise exception 'retail_visit_version_cannot_downgrade';end if;
  if h->>'retail_workflow_version'='1' and v.id is not null then
   if v.company_entity_id is distinct from entity or v.location_id is distinct from loc then raise exception 'open_new_visit_for_store';end if;
   if v.customer_id is not null and v.customer_id is distinct from customer then raise exception 'open_new_visit_for_customer';end if;
  end if;
  if v.id is null then
   insert into sales_visits(id,business_id,business_group_id,company_entity_id,location_id,customer_id,created_by,document)
    values(p_id,p_business,p_group,entity,loc,customer,p_actor,d) returning * into v;
  else
   update sales_visits set document=d,company_entity_id=entity,location_id=loc,customer_id=customer where id=p_id;
  end if;
 else
  if v.id is null or v.status<>'confirmed' then raise exception 'confirmed_sale_required'; end if;
  d:=v.document;h:=d->'document'->'h';entity:=v.company_entity_id;loc:=v.location_id;customer:=v.customer_id;
 end if;

 if p_action in ('save','confirm','no_purchase') and h->>'retail_workflow_version'='1' and customer is not null and nullif(h->>'customer_contact_permission','') is not null then
  declare intent jsonb;begin
   intent:=(h->>'customer_contact_permission')::jsonb;
   if nullif(intent->>'commandId','') is not null then
    perform retail_customer_permission(p_business,p_group,p_actor,entity,customer,p_id,(intent->>'commandId')::uuid,coalesce((intent->>'allowed')::boolean,false),case when intent->>'allowed'='true' then nullif(h->>'customer_verification_id','')::uuid else null end);
   end if;
  end;
 end if;
 insert into sales_visit_events(id,visit_id,business_id,kind,payload,actor_id,request_hash) values(p_event,p_id,p_business,p_action,coalesce(p_payload,'{}'),p_actor,p_payload->>'requestHash');
 if p_action in ('no_purchase','discard') then
  update sales_visits set status=case when p_action='discard' then 'discarded' else p_action end where id=p_id;
 elsif p_action='confirm' then
  total_now:=(p_financial->>'net')::numeric;
  if total_now<0 or jsonb_array_length(d->'document'->'lines')=0 then raise exception 'invalid_sale'; end if;
  for pay in select value from jsonb_array_elements(coalesce(p_payload->'payments','[]')) loop paid_now:=paid_now+(pay->>'amount')::numeric;end loop;
  for credit_id in select value::uuid from jsonb_array_elements_text(coalesce(p_payload->'creditIds','[]')) loop
   select c.*,o.customer_id,o.business_id into credit from sales_return_resolutions c join sales_visits o on o.id=c.visit_id where c.id=credit_id for update of c;
   if not found or customer is null or credit.customer_id is distinct from customer or credit.business_id<>p_business or credit.credit_remaining<=0 then raise exception 'credit_unavailable';end if;
   amt:=least(credit.credit_remaining,greatest(0,total_now-paid_now-credit_now),coalesce((p_payload->'creditAmounts'->>credit_id::text)::numeric,credit.credit_remaining));
   if amt>0 then
    credit_now:=credit_now+amt;
    update sales_return_resolutions set credit_remaining=credit_remaining-amt,replacement_visit_id=p_id where id=credit_id;
    insert into sales_receipts(visit_id,event_id,amount,mode,status) values(p_id,p_event,amt,'Return credit','allocated');
   end if;
  end loop;
  paid_now:=paid_now+credit_now+coalesce((p_payload->>'advanceAmount')::numeric,0);
  if paid_now<0 or paid_now>total_now or (paid_now<total_now and customer is null) then raise exception 'identified_customer_required_for_credit'; end if;
  if paid_now<total_now and not coalesce((p_payload->>'allowCredit')::boolean,false) then raise exception 'manager_required_for_credit';end if;
  insert into sale_entries(business_group_id,company_entity_id,customer_id,invoice_number,sale_date,total,subtotal,tax_total,discount_total,status,customer_name,created_by,sales_visit_id)
   values(p_group,entity,customer,'SAL-'||upper(left(p_id::text,8)),(h->>'date')::date,total_now,(p_financial->>'taxable')::numeric,
    (p_financial->>'cgst')::numeric+(p_financial->>'sgst')::numeric+(p_financial->>'igst')::numeric,(p_financial->>'disc')::numeric,'confirmed',coalesce(nullif(h->>'customer_name',''),'Walk-in'),p_actor,p_id) returning id into sale;
  for l in select value from jsonb_array_elements(d->'document'->'lines') loop
   product:=case when l->>'serviceOnly'='true' then null else nullif(l->>'pid','')::uuid end;line_id:=(l->>'id')::uuid;qty:=(l->>'qty')::numeric;
   if qty<=0 or (product is not null and not exists(select 1 from products where id=product and business_group_id=p_group)) then raise exception 'invalid_product';end if;
   line_amount:=(p_financial->'lines'->i->>'settledAmount')::numeric;
   if product is not null and (h->>'retail_workflow_version'='1' or exists(select 1 from inventory_units where product_id=product and quantity>0 and metadata->>'physicalIdentityVersion'='1')) then
    if nullif(l->>'stockId','') is null then raise exception 'select_exact_piece_or_lot';end if;
    select * into stock_row from inventory_units where id=(l->>'stockId')::uuid and product_id=product and company_entity_id=entity and location_id=loc
      and status='in_stock' and quantity>=qty and coalesce(metadata->>'reservation','')='' and coalesce(metadata->>'condition','')='' for update;
    if not found then raise exception 'selected_piece_unavailable';end if;
    if stock_row.metadata->>'inventoryStage'='wip' or stock_row.metadata->>'ownership'='customer' then raise exception 'selected_piece_not_saleable';end if;
 
    if nullif(l->>'stockBarcode','') is not null and stock_row.barcode is distinct from l->>'stockBarcode' then raise exception 'piece_barcode_changed';end if;
    if stock_row.metadata->>'physicalIdentityVersion'='1' then
     if qty<>1 or coalesce((stock_row.metadata->>'pieceRevision')::integer,0)<>coalesce((l->>'stockRevision')::integer,-1) then raise exception 'piece_revision_changed';end if;
     if coalesce(stock_row.metadata->>'pieceColour','')<>'' and stock_row.metadata->>'pieceColour' is distinct from l->>'pieceColour' then raise exception 'known_colour_requires_explicit_correction';end if;
     if coalesce(stock_row.metadata->>'pieceColour','')='' then
      if not exists(select 1 from item_design_colours where business_id=p_business and product_id=product and name=l->>'pieceColour') then raise exception 'choose_catalogue_colour';end if;
      insert into retail_piece_events(id,business_id,product_id,entity_id,stock_id,barcode,actor_id,kind,from_colour,to_colour,revision)
       values(md5(p_event::text||stock_row.barcode)::uuid,p_business,product,entity,stock_row.id,stock_row.barcode,p_actor,'sale_colour','',l->>'pieceColour',coalesce((stock_row.metadata->>'pieceRevision')::integer,0)+1);
      update inventory_units set metadata=metadata||jsonb_build_object('pieceColour',l->>'pieceColour','pieceRevision',coalesce((metadata->>'pieceRevision')::integer,0)+1) where id=stock_row.id;
     end if;
    end if;
   end if;

   if product is not null then
    -- Never consume another visit's reservation. The existing stock helper locks rows.
    -- Allocate exact identities now. Retained customer goods remain reserved, never free stock.
    remaining:=qty;work_inputs:='[]'::jsonb;
    for stock_row in select * from inventory_units where product_id=product and location_id=loc and status='in_stock' and quantity>0
      and coalesce(metadata->>'inventoryStage','')<>'wip' and coalesce(metadata->>'ownership','')<>'customer' and coalesce(metadata->>'reservation','')='' and coalesce(metadata->>'condition','')='' and (nullif(l->>'stockId','') is null or id=(l->>'stockId')::uuid) order by id for update loop
      exit when remaining<=0;
      taken:=least(remaining,stock_row.quantity);allocated:=stock_row;allocated.id:=gen_random_uuid();allocated.quantity:=taken;
      allocated.status:=case when l->>'handover'='Take now' and length(coalesce(l->>'service',''))=0 then 'sold' else 'reserved' end;
      allocated.metadata:=coalesce(stock_row.metadata,'{}')||jsonb_build_object('unit',coalesce(l->>'unit','pcs'),'originStockId',coalesce(stock_row.metadata->>'originStockId',stock_row.id::text),'salesVisit',p_id,'salesLine',line_id,'reservation',p_id);
      allocated.created_at:=now();allocated.updated_at:=now();
      update inventory_units set quantity=quantity-taken,status=case when quantity=taken then 'archived' else status end where id=stock_row.id;
      insert into inventory_units select allocated.*;
      input_id:=gen_random_uuid();
      work_inputs:=work_inputs||jsonb_build_array(jsonb_build_object('id',input_id,'stockId',allocated.id,'productId',product,'name',l->>'name','code',l->>'code','unit',coalesce(l->>'unit','pcs'),'quantity',taken,'used',0,'unused',0,'scrap',0,'loss',0));
      remaining:=remaining-taken;
    end loop;
    if remaining>0 then raise exception 'insufficient_stock';end if;
    insert into sale_line_items(sale_entry_id,product_id,quantity,selling_price,discount,hsn_code,gst_rate,line_total)
     values(sale,product,qty,(l->>'rate')::numeric,qty*(l->>'rate')::numeric*coalesce((l->>'disc')::numeric,0)/100,l->>'hsn',(l->>'gst')::numeric,line_amount);
    insert into inventory_movements(business_group_id,product_id,from_location_id,movement_type,quantity,reason,related_entity_type,related_entity_id,authorized_by,created_by)
     values(p_group,product,loc,'sale',qty,'Confirmed sales workspace','sale_entry',sale,p_actor,p_actor);
   elsif coalesce(l->>'custom','false')<>'true' or l->>'handover'='Take now' then raise exception 'custom_order_requires_collection';
   end if;
   task:=null;work:=null;
   if product is not null and length(coalesce(l->>'service',''))>0 then
    insert into alteration_requests(sale_id,product_id,customer_id,request_type,instructions,charging_decision,status,ready_by,measurements,charge,sale_line_id)
     values(sale,product,customer,l->>'service',concat_ws(E'\n',l->>'instructions','Measurements: '||(l->>'measurements'),'Ready: '||(l->>'readyDate'),'Reference: '||(l->>'reference')),
      case when coalesce((l->>'serviceCharge')::numeric,0)>0 then 'customer_pays' else 'store_absorbs' end,'not_started',nullif(l->>'readyDate','')::date,jsonb_build_object('notes',coalesce(l->>'measurements','')),coalesce((l->>'serviceCharge')::numeric,0),line_id) returning id into task;
   end if;
   insert into sales_visit_lines(id,visit_id,product_id,snapshot,quantity,total,task_id,production_job_id) values(line_id,p_id,product,l,qty,line_amount,task,work);
   if l->>'handover'='Take now' and task is null then
    update sales_visit_lines set handed=qty where id=line_id;
    insert into sales_handovers(visit_id,line_id,event_id,quantity) values(p_id,line_id,p_event,qty);
   end if;
   i:=i+1;
  end loop;
  update sales_visits set status='confirmed',sale_id=sale,total=total_now,paid=credit_now+coalesce((p_payload->>'advanceAmount')::numeric,0) where id=p_id;
  if not p_demo then
   insert into accounting_transactions(business_group_id,company_entity_id,transaction_type,related_entity_type,related_entity_id,transaction_date,amount,export_status,gst_fields)
    values(p_group,entity,'sale','sale_entry',sale,(h->>'date')::date,total_now,'not_exported',p_financial);
  end if;
 end if;
 if p_action in ('confirm','payment') then
  select * into v from sales_visits where id=p_id;
  paid_now:=0;
  for pay in select value from jsonb_array_elements(coalesce(p_payload->'payments','[]')) loop
   amt:=(pay->>'amount')::numeric;
   if amt<=0 or pay->>'mode' not in ('Cash','UPI','Card','Bank transfer') then raise exception 'invalid_payment';end if;
   paid_now:=paid_now+amt;
   insert into sales_receipts(visit_id,event_id,amount,mode) values(p_id,p_event,amt,pay->>'mode');
  end loop;
  if v.paid+paid_now>v.total-v.returned then raise exception 'payment_exceeds_balance';end if;
  update sales_visits set paid=paid+paid_now where id=p_id;
  if paid_now>0 and not p_demo then
   insert into accounting_transactions(business_group_id,company_entity_id,transaction_type,related_entity_type,related_entity_id,transaction_date,amount,export_status,gst_fields)
    values(p_group,entity,'payment','sale_entry',v.sale_id,coalesce(nullif(p_payload->>'accountingDate','')::date,accounting_today),paid_now,'not_exported',jsonb_build_object('receipt_event',p_event,'verification','staff_recorded'));
  end if;
 elsif p_action='handover' then
  for l in select value from jsonb_array_elements(p_payload->'lines') loop
   select * into ln from sales_visit_lines where id=(l->>'id')::uuid and visit_id=p_id for update;
   qty:=(l->>'quantity')::numeric;
   if ln.id is null or qty<=0 or ln.handed+qty>ln.quantity then raise exception 'handover_exceeds_open_quantity';end if;
   if ln.production_job_id is not null then
    perform 1 from production_jobs where id=ln.production_job_id and status='completed' for update;
    if not found then raise exception 'production_not_ready';end if;
   elsif ln.task_id is not null then
    perform 1 from alteration_requests where id=ln.task_id and status in ('ready','completed','collected') for update;
    if not found and not (coalesce((p_payload->>'allowReadinessOverride')::boolean,false) and length(trim(coalesce(p_payload->'override'->>'reason','')))>=5) then raise exception 'alteration_not_ready';end if;
   end if;
   remaining:=qty;
   for stock_row in select * from inventory_units where metadata->>'salesLine'=ln.id::text and quantity>0 and status='reserved' and coalesce(metadata->>'condition','')='' order by id for update loop
    exit when remaining<=0;taken:=least(remaining,stock_row.quantity);
    update inventory_units set quantity=quantity-taken,status=case when quantity=taken then 'archived' else status end where id=stock_row.id;
    allocated:=stock_row;allocated.id:=gen_random_uuid();allocated.quantity:=taken;allocated.status:='sold';insert into inventory_units select allocated.*;
    remaining:=remaining-taken;
   end loop;
   if remaining>0 and (ln.production_job_id is not null or exists(select 1 from inventory_units where metadata->>'salesLine'=ln.id::text)) then raise exception 'allocated_stock_not_ready';end if;
   update sales_visit_lines set handed=handed+qty where id=ln.id;

   if ln.task_id is not null and ln.production_job_id is null and ln.handed+qty=ln.quantity then
    update alteration_requests set status_history=status_history||jsonb_build_array(jsonb_build_object('from',status,'to','collected','at',now(),'actor',p_actor,'event',p_event)),status='collected' where id=ln.task_id;
   end if;
   insert into sales_handovers(visit_id,line_id,event_id,quantity) values(p_id,ln.id,p_event,qty);
  end loop;
 elsif p_action='alteration_status' then
  select * into ln from sales_visit_lines where id=(p_payload->>'lineId')::uuid and visit_id=p_id for update;
  if ln.id is null or ln.task_id is null then raise exception 'alteration_not_found';end if;
  if ln.production_job_id is not null then raise exception 'legacy_job_controls_readiness';end if;
  if ln.handed>=ln.quantity then raise exception 'already_collected';end if;
  target_status:=p_payload->>'status';
  if target_status is null or target_status not in ('not_started','in_progress','ready') then raise exception 'invalid_alteration_status';end if;
  update alteration_requests set status_history=status_history||jsonb_build_array(jsonb_build_object('from',status,'to',target_status,'at',now(),'actor',p_actor,'event',p_event)),status=target_status where id=ln.task_id;
 elsif p_action='return' then
 return_due:=public.sales_v2_due(p_id);
if p_payload ? 'refundPayableVersion' and (p_payload->>'refundPayableVersion' is distinct from '1' or p_payload->>'outcome' is distinct from 'Refund') then raise exception 'unsupported_refund_version';end if;
  -- Price and remaining quantity come exclusively from the issued line, never today's catalogue.
  if p_payload->>'outcome' not in ('Refund','Store credit','Balance adjustment','Exchange') then raise exception 'invalid_outcome';end if;
  if p_payload->>'outcome' in ('Store credit','Exchange') and customer is null then raise exception 'identified_customer_required_for_credit';end if;
  total_now:=0;
  for l in select value from jsonb_array_elements(p_payload->'lines') loop
   select * into ln from sales_visit_lines where id=(l->>'id')::uuid and visit_id=p_id for update;
   qty:=(l->>'quantity')::numeric;
   if ln.id is null or qty<=0 or ln.returned+qty>ln.quantity or qty>ln.handed-ln.returned then raise exception 'return_exceeds_handed_quantity';end if;
   if l->>'condition' not in ('Unworn, tags on','Worn','Damaged','Sellable','Repair') then raise exception 'choose_condition';end if;
   if l->>'disposition' not in ('Hold for check','Back to sale') then raise exception 'choose_disposition';end if;
   if l->>'condition' is null then raise exception 'choose_condition';end if;
   if l->>'disposition' is null then raise exception 'choose_disposition';end if;
   if l->>'disposition'='Back to sale' and l->>'condition' in ('Worn','Damaged','Repair')
    and not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role='owner') then raise exception 'owner_return_approval_required';end if;
 
   if l->>'disposition'='Back to sale' and coalesce((l->>'checked')::boolean,false) is not true then raise exception 'condition_check_required';end if;
   if coalesce((ln.snapshot->>'serviceCharge')::numeric,0)>0 then raise exception 'service_refund_policy_required';end if;
   loc:=coalesce(nullif(p_payload->>'location','')::uuid,v.location_id);
   if not exists(select 1 from inventory_locations where id=loc and company_entity_id=entity) then raise exception 'return_location_not_authorised';end if;
   if public.sales_v2_adjusted_amount(p_id)>0 then amt:=public.sales_v2_return_line_amount(p_business,p_group,entity,p_actor,p_id,ln.id,qty);else amt:=case when v.document #> '{document,taxSnapshot}' is not null then round(ln.total*(ln.returned+qty)/ln.quantity,2)-round(ln.total*ln.returned/ln.quantity,2) else case when ln.returned+qty=ln.quantity then ln.total-round(ln.total*ln.returned/ln.quantity,2) else round(ln.total*qty/ln.quantity,2) end end; end if;
   total_now:=total_now+amt;
   if ln.product_id is null then raise exception 'custom_return_requires_review';end if;
   insert into sales_returns(business_group_id,sale_id,product_id,quantity,reason,condition,refund_amount,status)
    values(p_group,v.sale_id,ln.product_id,qty,coalesce(p_payload->>'reason',''),l->>'condition',amt,'posted') returning id into ret;
   -- Return is a new disposition linked to the original sold identity, not a generic stock top-up.
   select * into allocated from inventory_units where metadata->>'salesLine'=ln.id::text and status='sold' and quantity>0 and (nullif(ln.snapshot->>'stockBarcode','') is null or barcode=ln.snapshot->>'stockBarcode') order by id limit 1 for update;
   if found then

    if allocated.metadata->>'physicalIdentityVersion'='1' then
     if qty<>1 or allocated.quantity<>1 then raise exception 'exact_return_piece_required';end if;
     update inventory_units set quantity=0,status='archived' where id=allocated.id;
    end if;
    allocated.id:=gen_random_uuid();allocated.quantity:=qty;allocated.location_id:=loc;allocated.status:=case when l->>'disposition'='Back to sale' then 'in_stock' else 'damaged' end;
    allocated.metadata:=(coalesce(allocated.metadata,'{}')-'reservation'-'salesLine'-'salesVisit'-'productionJob')||jsonb_build_object('returnLine',ln.id,'returnCondition',l->>'condition');
    if l->>'disposition'='Hold for check' then allocated.metadata:=allocated.metadata||jsonb_build_object('condition','held');end if;
    insert into inventory_units select allocated.*;
   else
    insert into inventory_units(product_id,company_entity_id,location_id,sku,quantity,status,metadata) values(ln.product_id,entity,loc,ln.snapshot->>'code',qty,case when l->>'disposition'='Back to sale' then 'in_stock' else 'damaged' end,jsonb_build_object('returnLine',ln.id,'returnCondition',l->>'condition')||case when l->>'disposition'='Back to sale' then '{}'::jsonb else '{"condition":"held"}'::jsonb end);
   end if;
   insert into inventory_movements(business_group_id,product_id,to_location_id,movement_type,quantity,reason,related_entity_type,related_entity_id,authorized_by,created_by)
    values(p_group,ln.product_id,loc,'return',qty,l->>'condition','sales_return',ret,p_actor,p_actor);
   insert into sales_return_resolutions(visit_id,line_id,event_id,return_id,quantity,amount,outcome,credit_remaining)
    values(p_id,ln.id,p_event,ret,qty,amt,p_payload->>'outcome',case when p_payload->>'outcome' in ('Store credit','Exchange') then amt else 0 end);
   update sales_visit_lines set returned=returned+qty where id=ln.id;
  end loop;
  if total_now<0 or not exists(select 1 from public.sales_return_resolutions where event_id=p_event and visit_id=p_id and quantity>0) then raise exception 'select_return_items';end if;
  return_allocation:=public.sales_allocate_return_finance(p_business,p_group,entity,p_actor,p_id,p_event,return_due,p_payload->'returnAllocation');
  if (return_allocation->>'excess')::numeric>v.paid then raise exception 'return_exceeds_paid_amount';end if;
  if (return_allocation->>'excess')::numeric>0 then
   update sales_visits set paid=paid-(return_allocation->>'excess')::numeric where id=p_id;
   if p_payload->>'outcome'='Refund' and p_payload->>'refundPayableVersion' is distinct from '1' then
    if return_due>0 then raise exception 'reviewed_deferred_refund_required';end if;
    -- Preserve the established fully-paid legacy path. New mixed returns may
    -- never use it to infer a cash payout from the physical-return choice.
    insert into sales_receipts(visit_id,event_id,amount,mode) values(p_id,p_event,(return_allocation->>'excess')::numeric,'Refund');
   end if;
  end if;
  update sales_visits set returned=returned+total_now where id=p_id;
if p_payload->>'outcome'='Refund' and p_payload->>'refundPayableVersion'='1' then perform sales_refund_obligation(p_business,p_group,p_actor,p_id,p_event,(return_allocation->>'excess')::numeric,p_payload->>'refundMethod');end if;
  if not p_demo then insert into accounting_transactions(business_group_id,company_entity_id,transaction_type,related_entity_type,related_entity_id,transaction_date,amount,export_status,gst_fields)
   values(p_group,entity,'return','sales_return',ret,coalesce(nullif(p_payload->>'accountingDate','')::date,accounting_today),total_now,'not_exported',jsonb_build_object('original_sale_id',v.sale_id,'resolution',p_payload->>'outcome','event',p_event));end if;
 end if;
 update sales_visits set revision=revision+1,updated_at=now(),fulfilled=not exists(select 1 from sales_visit_lines where visit_id=p_id and handed<quantity) where id=p_id returning * into v;
 update sales_visit_events set result_snapshot=to_jsonb(v) where id=p_event;
 return to_jsonb(v);
end $function$

