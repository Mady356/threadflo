begin;
-- Restores the 40001 business-conflict definitions replaced by 20261213093000 (generated from the preceding chain).
CREATE OR REPLACE FUNCTION public.bridge_reprint_selected_labels(p_business uuid, p_device uuid, p_actor uuid, p_job uuid, p_token timestamp with time zone, p_selection text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  source public.print_jobs%rowtype;
  existing public.print_jobs%rowtype;
  selected bytea;
  rows_to_print jsonb;
  total integer;
  original_total integer;
  child uuid;
begin
  if p_selection is null or length(p_selection) not between 2 and 5000
    or length(p_selection) % 2 <> 0 or p_selection !~ '^[0-9a-f]+$' then
    raise exception 'Invalid label selection' using errcode='22023';
  end if;
  selected := decode(p_selection, 'hex');
  select j.* into source from public.print_jobs j
    join public.printers p on p.id=j.printer_id and p.business_id=j.business_id
    join public.bridge_devices d on d.id=p.device_id and d.business_id=j.business_id
    join public.user_profiles u on u.user_id=d.paired_by and u.business_id=d.business_id
    where j.id=p_job and j.business_id=p_business and j.kind='labels'
      and p.archived_at is null and d.id=p_device and d.revoked_at is null
      and d.paired_by=p_actor and u.role in ('owner','admin')
      and (d.location_id is null or ((p.location_id is null or p.location_id=d.location_id) and j.location_id=d.location_id))
    for update of j for share of d,p,u;
  if not found then raise exception 'Original label job unavailable' using errcode='42501'; end if;

  select * into existing from public.print_jobs where business_id=p_business and reprint_of=p_job and reprint_review_token=p_token;
  if found then
    if existing.reprint_selection is distinct from selected then raise exception 'This review already authorized different labels' using errcode='40001'; end if;
    return existing.id;
  end if;
  if source.updated_at is distinct from p_token or
     not (source.status='completed' or (source.status='failed' and source.operator_outcome is null)) then
    raise exception 'The original job changed. Reopen the current job.' using errcode='40001';
  end if;
  if length(selected) <> (source.quantity+7)/8 or exists (
    select 1 from generate_series(source.quantity,length(selected)*8-1) i where get_bit(selected,i)=1
  ) then raise exception 'Selection exceeds original job' using errcode='22023'; end if;

  with originals as (
    select row, ord, (row->>'copies')::integer as copies
    from jsonb_array_elements(source.payload) with ordinality as e(row,ord)
  ), indexed as (
    select *, (sum(copies) over(order by ord) - copies)::integer as start_at from originals
  ), picked as (
    select row, ord, copies, (select count(*) from generate_series(start_at,start_at+copies-1) i
      where i < source.quantity and get_bit(selected,i)=1) as selected_copies from indexed
  )
  select coalesce(sum(copies),0), coalesce(sum(selected_copies),0),
    jsonb_agg(jsonb_set(row,'{copies}',to_jsonb(selected_copies)) order by ord)
      filter(where selected_copies>0 and nullif(row->'fields'->>'barcode','') is not null)
    into original_total, total, rows_to_print from picked;
  if original_total <> source.quantity or total = 0 or total <> coalesce((
    select sum((r->>'copies')::integer) from jsonb_array_elements(rows_to_print) r),0)
    then raise exception 'Select original barcode labels' using errcode='22023'; end if;

  insert into public.print_jobs (business_id, location_id, kind, title, requested_by, requested_from,
    printer_id, template_id, template_snapshot, entity_type, entity_id, payload, quantity,
    reprint_of, reprint_review_token, reprint_selection)
    values (p_business,source.location_id,'labels',source.title,p_actor,'bridge_web',
      source.printer_id,source.template_id,source.template_snapshot,source.entity_type,source.entity_id,rows_to_print,total,
      source.id,p_token,selected) returning id into child;
  update public.print_jobs set operator_reviewed_at=case when source.status='failed' then clock_timestamp() else source.operator_reviewed_at end,
    operator_reviewed_by=case when source.status='failed' then p_actor else source.operator_reviewed_by end,
    operator_outcome=case when source.status='failed' then 'closed' else source.operator_outcome end
    where id=source.id;
  insert into public.bridge_events (business_id,kind,title,audit,actor_user_id,device_id,ref_type,ref_id,detail)
    values (p_business,'print_reprint_authorised','Selected original labels authorised for reprint',true,p_actor,p_device,
      'print_job',source.id::text,jsonb_build_object('jobId',child,'quantity',total));
  return child;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.commit_godown_transfer(p_business uuid, p_group uuid, p_entity uuid, p_actor uuid, p_id uuid, p_revision integer, p_operation uuid, p_hash text, p_document jsonb, p_effect jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare old godown_transfers; prior operational_idempotency_keys; physical jsonb; result jsonb; action text; actor_role text;
begin
 select role into actor_role from user_profiles where user_id=p_actor and business_id=p_business;
 if actor_role is null or actor_role not in ('owner','admin','manager','production','inventory','purchase') then raise exception 'transfer_scope_denied';end if;
 if not exists(select 1 from business_groups where id=p_group and (id=p_business or auth_business_id=p_business)) or not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group) or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and (permissions->>'view'='false' or permissions->>'godown_transfer'='false')) or actor_role not in ('owner','admin','manager') and not exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and permissions->>'view'='true') then raise exception 'transfer_scope_denied';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,97));
 select * into prior from operational_idempotency_keys where business_id=p_business and operation='godown_transfer' and idempotency_key=p_operation::text for update;
 if found then if prior.request_hash is distinct from p_hash then raise exception 'operation_payload_changed' using errcode='40001';end if;return prior.response_snapshot;end if;
 perform pg_advisory_xact_lock(hashtextextended(p_id::text,97));
 select * into old from godown_transfers where id=p_id for update;
 if found and (old.business_id<>p_business or old.company_entity_id<>p_entity or old.revision<>p_revision or old.status='draft' and old.created_by<>p_actor) or not found and p_revision<>0 then raise exception 'transfer_changed' using errcode='40001';end if;
 action:=p_effect#>>'{event,payload,transferAction}';
 if p_document->>'id' is distinct from p_id::text or p_document->>'entity' is distinct from p_entity::text or (p_document->>'revision')::integer is distinct from p_revision+1 or p_effect->>'job' is not null or p_effect#>>'{event,action}' is distinct from 'move' or p_effect#>>'{event,payload,transferId}' is distinct from p_id::text or action is null or action not in ('save','dispatch','arrive','receive_now','discrepancy') or p_effect?'products' or p_effect?'payment' or p_effect?'receipt' or p_effect?'issue' or p_effect?'worker' then raise exception 'invalid_transfer_effect';end if;
 if action in ('save','dispatch','receive_now') and old.id is not null and old.status<>'draft' or action in ('arrive','discrepancy') and (old.id is null or old.status<>'in_transit') then raise exception 'invalid_transfer_transition';end if;
 if action='save' and (p_document->>'status'<>'draft' or jsonb_array_length(p_effect->'stocks')<>0 or jsonb_array_length(p_effect->'movements')<>0) or action='dispatch' and p_document->>'status'<>'in_transit' or action='arrive' and p_document->>'status' not in ('in_transit','arrived') then raise exception 'invalid_transfer_transition';end if;
 if not exists(select 1 from inventory_locations where id=(p_document->>'from')::uuid and company_entity_id=p_entity) or not exists(select 1 from inventory_locations where id=(p_document->>'to')::uuid and company_entity_id=p_entity) then raise exception 'transfer_location_scope';end if;

 if action='receive_now' and (p_document->>'status' is distinct from 'arrived' or exists (
  select 1 from jsonb_array_elements(p_document->'lines') l where (l->>'received')::numeric is distinct from (l->>'quantity')::numeric
 )) then raise exception 'invalid_immediate_receipt';end if;
 if action='discrepancy' and (
  p_document->>'status' is distinct from 'in_transit'
  or jsonb_array_length(p_effect->'stocks')<>0 or jsonb_array_length(p_effect->'movements')<>0
  or (p_document-'revision'-'updatedAt'-'discrepancies') is distinct from (old.document-'revision'-'updatedAt'-'discrepancies')
  or jsonb_array_length(p_document->'discrepancies') is distinct from jsonb_array_length(coalesce(old.document->'discrepancies','[]'::jsonb))+1
  or (p_document->'discrepancies')-(jsonb_array_length(p_document->'discrepancies')-1) is distinct from coalesce(old.document->'discrepancies','[]'::jsonb)
 ) then raise exception 'discrepancy_cannot_change_stock';end if;
  physical:=commit_production_workspace(p_business,p_group,p_actor,p_entity,p_id,0,p_operation,p_hash,p_effect);
 insert into godown_transfers(id,business_id,business_group_id,company_entity_id,created_by,status,revision,document) values(p_id,p_business,p_group,p_entity,p_actor,p_document->>'status',p_revision+1,p_document)
 on conflict(id) do update set status=excluded.status,revision=excluded.revision,document=excluded.document,updated_at=now();
 result:=jsonb_build_object('document',p_document,'physical',physical);
 insert into operational_idempotency_keys(business_id,operation,idempotency_key,request_hash,status,response_snapshot) values(p_business,'godown_transfer',p_operation::text,p_hash,'committed',result);
 return result;
end $function$
;
CREATE OR REPLACE FUNCTION public.commit_production_order_amendment(p_business uuid, p_group uuid, p_entity uuid, p_actor uuid, p_operation uuid, p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare prior public.operational_idempotency_keys; plan public.production_orders; job public.production_jobs; request public.production_change_requests;
 action text:=p_request->>'action'; request_hash text; source_id uuid; row jsonb; old_item jsonb; boundary jsonb; instruction jsonb; group_row jsonb;
 new_items jsonb:='[]'; new_allocations jsonb:='[]'; next_doc jsonb; result jsonb; new_id uuid; issued numeric; remaining numeric; amount numeric;
 selected jsonb; revised integer; source public.sales_orders; line jsonb; allowed numeric; changed boolean;
begin
 perform public.production_amendment_scope(p_business,p_group,p_entity,p_actor);
 if p_operation is null or p_request->>'version' is distinct from '1' or p_request->>'entity' is distinct from p_entity::text or p_request->>'operationId' is distinct from p_operation::text
  or action is null or action not in ('edit','request','respond') then raise exception 'invalid_amendment_request';end if;
 request_hash:=jsonb_build_object('actor',p_actor,'request',p_request)::text;
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,117));
 select * into prior from public.operational_idempotency_keys where business_id=p_business and operation='production_amendment' and idempotency_key=p_operation::text for update;
 if found then
  if prior.request_hash is distinct from request_hash then raise exception 'operation_payload_changed' using errcode='40001';end if;
  return prior.response_snapshot;
 end if;
 select * into plan from public.production_orders where id=(p_request->>'orderId')::uuid and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity;
 if not found then raise exception 'amendment_order_unavailable' using errcode='42501';end if;
 -- Same source-before-plan lock order as line planning. No source record is changed.
 for source_id in select distinct (value->>'orderId')::uuid from jsonb_array_elements(coalesce(plan.document->'sourceAllocations','[]')) order by 1 loop
  perform pg_advisory_xact_lock(hashtextextended(source_id::text,93));
  perform 1 from public.sales_orders where id=source_id for update;
 end loop;
 perform pg_advisory_xact_lock(hashtextextended(plan.id::text,81));
 select * into plan from public.production_orders where id=plan.id for update;
 if plan.revision is distinct from (p_request->>'revision')::integer then raise exception 'order_revision_conflict' using errcode='40001';end if;
 if action='edit' then
  if plan.document->>'status'<>'planned' or jsonb_typeof(p_request->'items') is distinct from 'array'
   or jsonb_array_length(p_request->'items')<>jsonb_array_length(plan.document->'items')
   or (select count(distinct value->>'id') from jsonb_array_elements(p_request->'items'))<>jsonb_array_length(p_request->'items')
   or length(coalesce(p_request->>'contact',''))>200 or length(coalesce(p_request->>'internalNotes',''))>10000
   or p_request->>'due' is null or p_request->>'due'<>'' and to_char((p_request->>'due')::date,'YYYY-MM-DD')<>p_request->>'due'
  then raise exception 'invalid_order_edit';end if;
  for old_item in select value from jsonb_array_elements(plan.document->'items') loop
   select value into row from jsonb_array_elements(p_request->'items') where value->>'id'=old_item->>'id';
   if not found then raise exception 'original_plan_item_required';end if;
   select value into boundary from jsonb_array_elements(public.production_order_edit_items(plan.id)) where value->>'id'=old_item->>'id';
   issued:=(boundary->>'issued')::numeric;remaining:=(boundary->>'unissued')::numeric;amount:=(row->>'quantity')::numeric;
   if issued>(old_item->>'quantity')::numeric then raise exception 'issued_allocation_ambiguous';end if;
   if (plan.document ? 'sourceOrderId' or plan.document ? 'sourceVisitId') and not (plan.document ? 'sourceAllocations') and amount>remaining then raise exception 'legacy_source_quantity_requires_review';end if;
   if amount is null or amount<0 or amount>1000000 or amount<>round(amount,3) or old_item->>'unit' not in ('m','mtr','metre','meter','kg','g','l','litre') and amount<>trunc(amount)
    or length(trim(coalesce(row->>'description',''))) not between 1 and 500 or length(coalesce(row->>'instructions',''))>10000
   then raise exception 'invalid_unissued_item';end if;
   changed:=row->>'description' is distinct from old_item->>'description' or row->>'instructions' is distinct from old_item#>>'{instructions,text}';
   if (boundary->>'ambiguous')::boolean and (amount<>0 or changed) then raise exception 'issued_allocation_ambiguous';end if;
   -- The command contains only the unissued remainder. Issued quantities never shrink.
   if issued=0 then
    if amount>0 then new_items:=new_items||jsonb_build_array(old_item||jsonb_build_object('description',row->>'description','quantity',amount,'instructions',(old_item->'instructions')||jsonb_build_object('text',row->>'instructions','version',(old_item#>>'{instructions,version}')::integer+case when changed then 1 else 0 end)));end if;
   elsif changed and amount>0 then
    new_items:=new_items||jsonb_build_array(old_item||jsonb_build_object('quantity',issued));
    new_id:=gen_random_uuid();
    new_items:=new_items||jsonb_build_array(old_item||jsonb_build_object('id',new_id,'description',row->>'description','quantity',amount,'instructions',(old_item->'instructions')||jsonb_build_object('text',row->>'instructions','version',(old_item#>>'{instructions,version}')::integer+1)));
   else new_items:=new_items||jsonb_build_array(old_item||jsonb_build_object('quantity',issued+amount));end if;
  end loop;
  if jsonb_array_length(new_items) not between 1 and 100 then raise exception 'retain_original_work';end if;
  for row in select value from jsonb_array_elements(new_items) loop
   select value into instruction from jsonb_array_elements(coalesce(plan.document->'sourceAllocations','[]')) where value->>'lineId'=row#>>'{instructions,sourceLineId}' and value->>'orderId'=row#>>'{instructions,sourceSnapshot,sourceOrderId}' limit 1;
   if found then
    select * into source from public.sales_orders where id=(instruction->>'orderId')::uuid and business_id=p_business and company_entity_id=p_entity;
    select value into line from jsonb_array_elements(source.document->'lines') where value->>'id'=instruction->>'lineId';
    if source.id is null or line is null then raise exception 'source_not_open';end if;
    -- Replace only this plan's allocation under the same source locks as planning.
    allowed:=case when source.status='open' then public.production_unplanned_quantity(p_business,p_entity,source.id,line) else 0 end+(select coalesce(sum((i->>'quantity')::numeric),0) from jsonb_array_elements(plan.document->'items') i where i#>>'{instructions,sourceLineId}'=line->>'id' and i#>>'{instructions,sourceSnapshot,sourceOrderId}'=source.id::text);
    if (select sum((i->>'quantity')::numeric) from jsonb_array_elements(new_items) i where i#>>'{instructions,sourceLineId}'=line->>'id' and i#>>'{instructions,sourceSnapshot,sourceOrderId}'=source.id::text)>allowed then raise exception 'demand_already_planned' using errcode='40001';end if;
    new_allocations:=new_allocations||jsonb_build_array(instruction||jsonb_build_object('itemId',row->>'id','quantity',row->'quantity'));
   end if;
  end loop;
  next_doc:=plan.document||jsonb_build_object('items',new_items,'due',p_request->>'due','contact',p_request->>'contact','internalNotes',p_request->>'internalNotes','revision',plan.revision+1);
  if plan.document ? 'sourceAllocations' then next_doc:=next_doc||jsonb_build_object('sourceAllocations',new_allocations);end if;
  -- Audit trigger records this immutable pair. Existing JI snapshots are untouched.
  perform set_config('threadflo.production_edit_actor',p_actor::text,true);
  insert into public.production_order_revisions(order_id,business_id,company_entity_id,revision,before_document,after_document,actor_id) values(plan.id,p_business,p_entity,plan.revision+1,plan.document,next_doc,p_actor);
  update public.production_orders set document=next_doc,revision=revision+1,updated_at=clock_timestamp() where id=plan.id;
  result:=jsonb_build_object('order',next_doc,'operationId',p_operation,'action',action);
 else
  if action='respond' then
   select * into request from public.production_change_requests where id=(p_request->>'requestId')::uuid and order_id=plan.id;
   if not found then raise exception 'request_unavailable' using errcode='42501';end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(coalesce(request.job_id,(p_request->>'jobId')::uuid)::text,33));
  select * into job from public.production_jobs where id=coalesce(request.job_id,(p_request->>'jobId')::uuid) and business_group_id=p_group and company_entity_id=p_entity for update;
  if not found then raise exception 'issued_work_unavailable' using errcode='42501';end if;
  if action='request' then
   if job.workspace->>'status'<>'active' or jsonb_typeof(p_request->'pieces') is distinct from 'array' or jsonb_array_length(p_request->'pieces') not between 1 and 100
    or (select count(distinct value) from jsonb_array_elements_text(p_request->'pieces'))<>jsonb_array_length(p_request->'pieces')
    or length(trim(coalesce(p_request->>'instructions',''))) not between 1 and 10000 or length(trim(coalesce(p_request->>'reason',''))) not between 1 and 2000
   then raise exception 'select_actual_pieces_and_change';end if;
   select value into group_row from jsonb_array_elements(job.workspace->'orderGroups') where value->>'orderId'=plan.id::text;
   select value into old_item from jsonb_array_elements(group_row#>'{snapshot,items}') where value->>'id'=p_request->>'itemId';
   if old_item is null then raise exception 'original_issue_item_required';end if;
   select coalesce(jsonb_agg(p),'[]') into selected from jsonb_array_elements(public.production_order_amendment_context(p_business,p_group,p_entity,p_actor,plan.id)->'issues') j
    cross join lateral jsonb_array_elements(j->'pieces') p where j->>'id'=job.id::text and p->>'itemId'=p_request->>'itemId' and p->>'stockId' in(select value from jsonb_array_elements_text(p_request->'pieces'));
   if jsonb_array_length(selected)<>jsonb_array_length(p_request->'pieces') then raise exception 'piece_custody_changed' using errcode='40001';end if;
   perform 1 from public.inventory_units where id in(select (value->>'stockId')::uuid from jsonb_array_elements(selected)) order by id for update;
   if exists(select 1 from jsonb_array_elements(selected) p join public.inventory_units s on s.id=(p->>'stockId')::uuid where s.status<>'in_production' or s.quantity<>1 or s.metadata->>'productionJob'<>job.id::text) then raise exception 'piece_custody_changed' using errcode='40001';end if;
   if exists(select 1 from public.production_change_requests r join public.production_change_responses a on a.request_id=r.id and not a.accepted where r.job_id=job.id and exists(select 1 from jsonb_array_elements(r.pieces) p where p->>'barcode' in(select value->>'barcode' from jsonb_array_elements(selected)))) then raise exception 'rejected_piece_return_required' using errcode='40001';end if;
   if exists(select 1 from public.production_change_requests r left join public.production_change_responses a on a.request_id=r.id where r.job_id=job.id and a.request_id is null and exists(select 1 from jsonb_array_elements(r.pieces) p where p->>'barcode' in(select value->>'barcode' from jsonb_array_elements(selected)))) then raise exception 'piece_change_pending' using errcode='40001';end if;
   revised:=coalesce((select max(revision) from public.production_change_requests where job_id=job.id),1)+1;
   insert into public.production_change_requests(id,order_id,job_id,business_id,company_entity_id,worker_id,item_id,revision,original_instructions,instructions,reason,pieces,requested_by)
    values(p_operation,plan.id,job.id,p_business,p_entity,(job.workspace->>'worker')::uuid,(old_item->>'id')::uuid,revised,old_item#>>'{instructions,text}',trim(p_request->>'instructions'),trim(p_request->>'reason'),selected,p_actor);
   result:=jsonb_build_object('requestId',p_operation,'revision',revised,'operationId',p_operation,'action',action);
  else
   if jsonb_typeof(p_request->'accepted') is distinct from 'boolean' or length(trim(coalesce(p_request->>'method',''))) not between 1 and 120 or length(trim(coalesce(p_request->>'note',''))) not between 1 and 2000 then raise exception 'record_actual_worker_response';end if;
   if exists(select 1 from public.production_change_responses where request_id=request.id) then raise exception 'response_already_recorded' using errcode='40001';end if;
   if (p_request->>'accepted')::boolean then
    perform 1 from public.inventory_units where id in(select (value->>'stockId')::uuid from jsonb_array_elements(request.pieces)) order by id for update;
    if job.workspace->>'status'<>'active' or (job.workspace->>'worker')::uuid<>request.worker_id or exists(select 1 from jsonb_array_elements(request.pieces) p left join public.inventory_units s on s.id=(p->>'stockId')::uuid where s.id is null or s.status<>'in_production' or s.quantity<>1 or s.barcode<>p->>'barcode' or s.metadata->>'productionJob'<>job.id::text) then raise exception 'piece_custody_changed' using errcode='40001';end if;
   end if;
   insert into public.production_change_responses(request_id,accepted,method,note,recorded_by) values(request.id,(p_request->>'accepted')::boolean,trim(p_request->>'method'),trim(p_request->>'note'),p_actor);
   result:=jsonb_build_object('requestId',request.id,'accepted',(p_request->>'accepted')::boolean,'operationId',p_operation,'action',action);
  end if;
 end if;
 insert into public.operational_idempotency_keys(business_id,operation,idempotency_key,request_hash,status,response_snapshot) values(p_business,'production_amendment',p_operation::text,request_hash,'committed',result);
 return result;
end $function$
;
CREATE OR REPLACE FUNCTION public.commit_production_receive_batch(p_business uuid, p_group uuid, p_actor uuid, p_entity uuid, p_operation uuid, p_hash text, p_entries jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare prior operational_idempotency_keys; entry jsonb; result jsonb; results jsonb:='[]'::jsonb;
begin
 if production_grouped_receive_version()<>1 then raise exception 'grouped_receive_update_required';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,104));
 select * into prior from operational_idempotency_keys where business_id=p_business and operation='production_receive_batch' and idempotency_key=p_operation::text for update;
 if found then
  if prior.request_hash is distinct from p_hash or prior.response_snapshot->>'entity' is distinct from p_entity::text then raise exception 'operation_payload_changed' using errcode='40001';end if;
  if prior.status='committed' then return prior.response_snapshot;end if;
 end if;
 if jsonb_typeof(p_entries) is distinct from 'array' or jsonb_array_length(p_entries) not between 1 and 20 then raise exception 'invalid_receive_batch';end if;
 if (select count(distinct value->>'id') from jsonb_array_elements(p_entries))<>jsonb_array_length(p_entries) or (select count(distinct value->>'operation') from jsonb_array_elements(p_entries))<>jsonb_array_length(p_entries) then raise exception 'duplicate_receive_issue';end if;

 perform 1 from production_orders where id in (
  select (g.value->>'orderId')::uuid from jsonb_array_elements(p_entries) e
   cross join lateral jsonb_array_elements(coalesce(e.value#>'{effect,job,orderGroups}','[]'::jsonb)) g
 ) order by id for update;
 for entry in select value from jsonb_array_elements(p_entries) order by value->>'operation' loop
  perform pg_advisory_xact_lock(hashtextextended(p_business::text||(entry->>'operation'),33));
 end loop;
 -- Jobs then physical stock; nested committers already hold their plan locks.
 
 for entry in select value from jsonb_array_elements(p_entries) order by value->>'id' loop
  perform pg_advisory_xact_lock(hashtextextended(entry->>'id',33));
 end loop;
 perform 1 from inventory_units where id in(select (s.value->'before'->>'id')::uuid from jsonb_array_elements(p_entries) e cross join lateral jsonb_array_elements(e.value->'effect'->'stocks') s where s.value->'before'<>'null'::jsonb) order by id for update;
 for entry in select value from jsonb_array_elements(p_entries) order by value->>'id' loop
  if entry->'effect'->'event'->>'action' is distinct from 'receive' or entry->'effect'->'job'->>'entity' is distinct from p_entity::text or entry->'effect'->'job'->>'id' is distinct from entry->>'id' then raise exception 'invalid_receive_source';end if;
  result:=commit_production_workspace(p_business,p_group,p_actor,p_entity,(entry->>'id')::uuid,(entry->>'revision')::integer,(entry->>'operation')::uuid,entry->>'hash',entry->'effect');
  results:=results||jsonb_build_array(result);
 end loop;
 result:=jsonb_build_object('version',1,'entity',p_entity,'operation',p_operation,'results',results);
 insert into operational_idempotency_keys(business_id,operation,idempotency_key,request_hash,status,response_snapshot) values(p_business,'production_receive_batch',p_operation::text,p_hash,'committed',result);
 return result;
end $function$
;
CREATE OR REPLACE FUNCTION public.commit_production_worker_account(p_business uuid, p_group uuid, p_actor uuid, p_entity uuid, p_id uuid, p_revision integer, p_operation uuid, p_hash text, p_effect jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare original operational_idempotency_keys; source production_worker_advances; allocation numeric;
 prior_job jsonb; applied numeric; recognised numeric; approved numeric;
 result jsonb; total_used numeric; account jsonb; worker uuid:=(p_effect#>>'{job,worker}')::uuid;
 action text:=p_effect#>>'{event,action}';
begin
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,33));
 select * into original from operational_idempotency_keys where business_id=p_business and operation='production_workspace' and idempotency_key=p_operation::text;
 if found then
  if original.request_hash is distinct from p_hash then raise exception 'Operation identity reused with different inputs' using errcode='40001'; end if;
  return original.response_snapshot;
 end if;
 if action='allocate_worker_advance' then
  allocation := (p_effect#>>'{event,payload,amount}')::numeric;
  select * into source from production_worker_advances where id=(p_effect#>>'{event,payload,advanceId}')::uuid
   and worker_id=worker and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity;
  if not found then raise exception 'Advance is unavailable for this worker and branch'; end if;
  -- Serialize every allocation against the same original issuance operation.
  -- A new MVCC version of its idempotency row also makes a stale repeatable-read
  -- transaction retry. The issued advance, receipt and recorded time stay intact.
  update operational_idempotency_keys k set updated_at=k.updated_at
   where k.business_id=p_business and k.operation='production_workspace' and k.idempotency_key=source.id::text
    and k.status='committed' and k.response_snapshot->>'action'='worker_advance'
    and k.response_snapshot->>'entity'=p_entity::text and k.response_snapshot->>'workerId'=worker::text;
  if not found then raise exception 'Original advance payment could not be confirmed'; end if;
  select coalesce(sum(amount),0) into total_used from production_worker_advance_allocations where advance_id=source.id;
  if allocation is null or allocation<=0 or allocation<>round(allocation,2) or allocation>source.amount-total_used then
   raise exception 'Amount exceeds the remaining worker advance'; end if;
  -- Lock in the same order as the production workspace write. Never acquire
  -- a job FK key-share lock before upgrading to the job's write lock.
  perform pg_advisory_xact_lock(hashtextextended(p_id::text,33));
  select j.workspace into prior_job from production_jobs j where j.id=p_id and j.business_group_id=p_group
   and j.company_entity_id=p_entity and j.assigned_party_id=worker and j.status in ('active','completed')
   and j.workspace_revision=p_revision for update;
  if not found then raise exception 'Job changed before advance allocation' using errcode='40001'; end if;
  applied:=coalesce((prior_job->>'advanceApplied')::numeric,0);
  if applied<>(select coalesce(sum(l.amount),0) from production_worker_advance_allocations l where l.job_id=p_id)
   or p_effect->'job' is distinct from (prior_job||jsonb_build_object('revision',p_revision+1,'advanceApplied',applied+allocation))
   or (p_effect-'job'-'event') is distinct from '{"stocks":[],"movements":[]}'::jsonb
   or (p_effect#>>'{event,id}') is distinct from p_operation::text or (p_effect#>>'{event,actor}') is distinct from p_actor::text
  then raise exception 'Invalid worker advance projection'; end if;
  recognised:=round(case when prior_job#>>'{rate,status}'<>'agreed'
     or (prior_job->>'receiptMode'='single' and coalesce(prior_job->>'finalizedAt','')='') then null
    when prior_job#>>'{rate,basis}'='accepted' then coalesce((select sum((o->>'accepted')::numeric)
      from jsonb_array_elements(prior_job->'outputs') o),0)*(prior_job#>>'{rate,rate}')::numeric
    when prior_job->>'status'='completed' then (prior_job#>>'{rate,rate}')::numeric else 0 end,2);
  approved:=case when prior_job#>>'{rate,due}'='approval' then least(recognised,(prior_job#>>'{rate,approved}')::numeric)
    when prior_job#>>'{rate,due}'='completion' and prior_job->>'status'<>'completed' then 0 else recognised end;
  if recognised is null or allocation>approved-coalesce((prior_job->>'paid')::numeric,0)-applied then
   raise exception 'Amount exceeds this job''s approved balance'; end if;
  insert into production_worker_advance_allocations(id,advance_id,job_id,actor_id,amount)
   values(p_operation,source.id,p_id,p_actor,allocation);
 elsif action='payment' then
  account:=production_worker_page_for_actor(p_actor,p_group,p_business,p_entity,worker,'All','Completed','',0,1,(select public.business_today(p_entity)))->'account';
  p_effect:=jsonb_set(p_effect,'{event,payload,pendingApproval}',account->'pendingApproval');
 else raise exception 'Unsupported worker account action';
 end if;
 result:=commit_production_workspace(p_business,p_group,p_actor,p_entity,p_id,p_revision,p_operation,p_hash,p_effect);
 return result;
end $function$
;
CREATE OR REPLACE FUNCTION public.commit_production_workspace_pre_incremental(p_business uuid, p_group uuid, p_actor uuid, p_entity uuid, p_id uuid, p_revision integer, p_operation uuid, p_hash text, p_effect jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare output jsonb; prior operational_idempotency_keys; section jsonb; plan production_orders; doc jsonb; current_job production_jobs;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,33));
 select * into prior from operational_idempotency_keys where business_id=p_business and operation='production_workspace' and idempotency_key=p_operation::text for update;
 if found and prior.status='committed' then
  if prior.request_hash is distinct from p_hash then raise exception 'operation_payload_changed' using errcode='40001';end if;
  return prior.response_snapshot;
 end if;
 doc:=p_effect->'job';
 if doc->'orderGroups' is not null and doc->'orderGroups'<>'null'::jsonb then
  if jsonb_array_length(doc->'orderGroups') not between 1 and 20 then raise exception 'choose_production_orders';end if;
  select * into current_job from production_jobs where id=p_id;
  if current_job.workspace->>'status' in('active','completed') then
   if doc->'orderGroups' is distinct from current_job.workspace->'orderGroups' then raise exception 'issued_instructions_immutable';end if;
  else
   perform 1 from production_orders where id in(select (value->>'orderId')::uuid from jsonb_array_elements(doc->'orderGroups')) order by id for share;
   for section in select value from jsonb_array_elements(doc->'orderGroups') loop
    select * into plan from production_orders where id=(section->>'orderId')::uuid and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity;
    if not found or plan.document->>'status'<>'planned' or plan.revision<>(section->>'orderRevision')::integer or plan.document is distinct from section->'snapshot' then raise exception 'production_order_changed' using errcode='40001';end if;
   end loop;
  end if;
 end if;

 if p_effect ? 'products' then
  if p_effect#>>'{event,action}'<>'receive' or doc->>'receiptMode'<>'grouped' or jsonb_typeof(p_effect->'products')<>'array' or jsonb_array_length(p_effect->'products')>100 then raise exception 'invalid_received_products';end if;
  for output in select value from jsonb_array_elements(p_effect->'products') loop
   if length(trim(output->>'title')) not between 1 and 500 or output->>'stage' not in('wip','finished') or not exists(select 1 from jsonb_array_elements(doc->'outputs') o where o->>'productId'=output->>'id') then raise exception 'invalid_received_product';end if;
   insert into products(id,business_group_id,sku,title,category,status,product_type,internal_code,current_entity_id,image_url,metadata)
   values((output->>'id')::uuid,p_group,output->>'code',output->>'title','other','active','item',output->>'code',p_entity,output->>'photo',
    jsonb_build_object('business_product_code',output->>'code','inventory_stage',output->>'stage','unit',output->>'unit','production_job',p_id,'receipt_operation',p_operation));
  end loop;
 end if;
  return commit_production_workspace_v1(p_business,p_group,p_actor,p_entity,p_id,p_revision,p_operation,p_hash,p_effect);
end $function$
;
CREATE OR REPLACE FUNCTION public.commit_production_workspace_pre_reviewed_outputs(p_business uuid, p_group uuid, p_actor uuid, p_entity uuid, p_id uuid, p_revision integer, p_operation uuid, p_hash text, p_effect jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
 prior operational_idempotency_keys; existing production_jobs;
 doc jsonb:=p_effect->'job'; section jsonb; item jsonb; current_item jsonb; plan production_orders;
 proposed numeric; fulfilled numeric; result jsonb; receipt_id uuid;
begin
 -- A committed acknowledgement is immutable and may be replayed after closure.
 select * into prior from operational_idempotency_keys
 where business_id=p_business and operation='production_workspace' and idempotency_key=p_operation::text;
 if found and prior.status='committed' then
  if prior.request_hash is distinct from p_hash then raise exception 'operation_payload_changed' using errcode='40001';end if;
  return prior.response_snapshot;
 end if;

 -- Global lock ordering: plans, operations, jobs, then physical stock. A plan
 -- may be fulfilled by several issues, so a per-job revision is not sufficient.
 perform 1 from production_orders where id in (
  select (value->>'orderId')::uuid from jsonb_array_elements(coalesce(doc->'orderGroups','[]'::jsonb))
 ) order by id for update;
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,33));
 select * into existing from production_jobs where id=p_id;
 if found and existing.workspace->'receiptWorkflowVersion' is distinct from doc->'receiptWorkflowVersion' then
  raise exception 'receipt_contract_immutable';
 end if;
 if doc->>'receiptWorkflowVersion'='2' then
  if doc->>'receiptMode' is distinct from 'grouped' or doc->>'receiptReconciliation' is distinct from 'incremental' then
   raise exception 'invalid_incremental_contract';
  end if;
  if p_effect#>>'{event,action}'='receive' then
   if existing.workspace->>'status' is distinct from 'active' or p_effect->'receipt' is null then
    raise exception 'incremental_issue_not_active';
   end if;
   for section in select value from jsonb_array_elements(doc->'orderGroups') loop
    select * into plan from production_orders where id=(section->>'orderId')::uuid
      and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity;
    if not found then raise exception 'production_order_outside_store';end if;
    -- Never guess attribution of an old shared/unmapped receipt. Such plans
    -- require an explicit historical reconciliation before further manufacture.
    if exists (
     select 1 from production_jobs j
     cross join lateral jsonb_array_elements(coalesce(j.workspace->'orderGroups','[]'::jsonb)) g
     cross join lateral jsonb_array_elements(coalesce(j.workspace->'outputs','[]'::jsonb)) o
     where j.company_entity_id=p_entity and g->>'orderId'=plan.id::text
      and (o->>'orderGroupId'=g->>'id' or o->'orderGroupIds' ? (g->>'id'))
      and coalesce((o->>'returned')::numeric,0)>0
      and (o->>'orderItemId' is null or o->>'allocationStatus'='unresolved')
    ) then raise exception 'historical_output_attribution_requires_review';end if;

    for item in select value from jsonb_array_elements(section#>'{snapshot,items}') loop
     select coalesce(sum((o->>'returned')::numeric),0) into fulfilled
      from production_jobs j
      cross join lateral jsonb_array_elements(coalesce(j.workspace->'orderGroups','[]'::jsonb)) g
      cross join lateral jsonb_array_elements(coalesce(j.workspace->'outputs','[]'::jsonb)) o
      where j.id<>p_id and j.company_entity_id=p_entity and g->>'orderId'=plan.id::text
       and o->>'orderGroupId'=g->>'id' and o->>'orderItemId'=item->>'id';
     select coalesce(sum((o->>'returned')::numeric),0) into proposed
      from jsonb_array_elements(coalesce(doc->'outputs','[]'::jsonb)) o
      where o->>'orderGroupId'=section->>'id' and o->>'orderItemId'=item->>'id';
     select value into current_item from jsonb_array_elements(plan.document->'items') where value->>'id'=item->>'id';
     if proposed>0 and (not found or current_item->>'unit' is distinct from item->>'unit') then
      raise exception 'planned_item_requires_revision_review' using errcode='40001';
     end if;
     if fulfilled+proposed>least((item->>'quantity')::numeric,(current_item->>'quantity')::numeric) then
      raise exception 'planned_output_already_received' using errcode='40001';
     end if;
    end loop;
   end loop;
  end if;
 end if;
 result:=commit_production_workspace_pre_incremental(p_business,p_group,p_actor,p_entity,p_id,p_revision,p_operation,p_hash,p_effect);
 if doc->>'receiptWorkflowVersion'='2' and p_effect#>>'{event,action}'='receive' then
  receipt_id:=(p_effect#>>'{receipt,id}')::uuid;
  result:=result||jsonb_build_object('receipt',jsonb_build_object('id',receipt_id,'reference','JR/'||upper(replace(receipt_id::text,'-','')),'jobId',p_id,'date',p_effect#>>'{receipt,received_date}'));
  update operational_idempotency_keys set response_snapshot=result where business_id=p_business and operation='production_workspace' and idempotency_key=p_operation::text;
 end if;
 return result;
end $function$
;
CREATE OR REPLACE FUNCTION public.commit_production_workspace_v1(p_business uuid, p_group uuid, p_actor uuid, p_entity uuid, p_id uuid, p_revision integer, p_operation uuid, p_hash text, p_effect jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare existing operational_idempotency_keys; j production_jobs; s inventory_units; prior_row inventory_units; change jsonb; next_row inventory_units; movement jsonb; doc jsonb; result jsonb; action text; target uuid;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,33));
 select * into existing from operational_idempotency_keys where business_id=p_business and operation='production_workspace' and idempotency_key=p_operation::text for update;
 if found then
  if existing.request_hash is distinct from p_hash then raise exception 'operation_payload_changed' using errcode='40001';end if;
  if existing.status='committed' then if existing.response_snapshot#>>'{job,status}' in ('draft','discarded') and not exists(
    select 1 from production_jobs where id=p_id and created_by=p_actor and company_entity_id=p_entity and business_group_id=p_group
   ) then raise exception 'private_draft'; end if;
   return existing.response_snapshot;end if;
 end if;
 if not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group) then raise exception 'entity_outside_business';end if;
 action:=p_effect->'event'->>'action';doc:=p_effect->'job';
 perform set_config('threadflo.production_workspace','on',true);
 if p_effect ? 'worker' then
  insert into external_parties(id,business_group_id,name,phone,party_type,metadata)
  values((p_effect->'worker'->>'id')::uuid,p_group,p_effect->'worker'->>'name',p_effect->'worker'->>'phone','karigar',p_effect->'worker'->'metadata');
 end if;
 if doc is not null and doc<>'null'::jsonb then
  perform pg_advisory_xact_lock(hashtextextended(p_id::text,33));
  select * into j from production_jobs where id=p_id for update;
  if j.id is not null and j.status in ('draft','discarded') and j.created_by is distinct from p_actor then raise exception 'private_draft'; end if;
  if found and (j.workspace is null or j.business_group_id is distinct from p_group or j.company_entity_id is distinct from p_entity or j.workspace_revision<>p_revision) then raise exception 'job_revision_conflict' using errcode='40001';end if;
  if not found and p_revision<>0 then raise exception 'job_missing' using errcode='40001';end if;
  if doc->>'id'<>p_id::text or doc->>'entity'<>p_entity::text or (doc->>'revision')::integer<>p_revision+1 then raise exception 'job_identity_changed';end if;
 end if;
 -- Deterministic row locks protect races against legacy inventory operations too.
 perform 1 from inventory_units where id in(select (value->'before'->>'id')::uuid from jsonb_array_elements(p_effect->'stocks') where value->'before'<>'null'::jsonb) order by id for update;
 for change in select value from jsonb_array_elements(p_effect->'stocks') loop
  if change->'before'<>'null'::jsonb then
   select * into s from inventory_units where id=(change->'before'->>'id')::uuid;
   if not found then raise exception 'stock_revision_conflict' using errcode='40001';end if;
   prior_row:=jsonb_populate_record(null::inventory_units,change->'before');
   -- Typed comparison also protects valuation, reservations and identity, not just quantity.
   if (to_jsonb(s)-'created_at'-'updated_at') is distinct from (to_jsonb(prior_row)-'created_at'-'updated_at') then raise exception 'stock_revision_conflict' using errcode='40001';end if;
  end if;
  next_row:=jsonb_populate_record(null::inventory_units,change->'after');
  if next_row.quantity<0 or not exists(select 1 from products where id=next_row.product_id and business_group_id=p_group) or not exists(select 1 from inventory_locations l join company_entities e on e.id=l.company_entity_id where l.id=next_row.location_id and e.business_group_id=p_group and next_row.company_entity_id=e.id) then raise exception 'stock_scope_or_quantity';end if;
  if change->'before'='null'::jsonb then
   next_row.created_at:=clock_timestamp();next_row.updated_at:=clock_timestamp();insert into inventory_units select next_row.*;
  else
   update inventory_units set quantity=next_row.quantity,status=next_row.status,location_id=next_row.location_id,company_entity_id=next_row.company_entity_id,metadata=next_row.metadata,cost_price=next_row.cost_price,selling_price=next_row.selling_price,updated_at=clock_timestamp() where id=next_row.id;
  end if;
 end loop;
 if doc is not null and doc<>'null'::jsonb then
  insert into production_jobs(id,business_group_id,company_entity_id,product_id,stage,assigned_party_id,status,created_by,instructions_text,due_date,completed_at,workspace,workspace_revision)
  values(p_id,p_group,p_entity,nullif(doc->'inputs'->0->>'productId','')::uuid,coalesce(nullif(doc->>'process',''),'unassigned'),nullif(doc->>'worker','')::uuid,doc->>'status',p_actor,doc->>'instructions',nullif(doc->>'due','')::date,nullif(doc->>'completedAt','')::timestamptz,doc,p_revision+1)
  on conflict(id) do update set workspace=excluded.workspace,workspace_revision=excluded.workspace_revision,stage=excluded.stage,assigned_party_id=excluded.assigned_party_id,status=excluded.status,instructions_text=excluded.instructions_text,due_date=excluded.due_date,completed_at=excluded.completed_at,product_id=excluded.product_id;
  insert into production_job_events(id,production_job_id,event_type,actor_user_id,event_data) values(p_operation,p_id,action,p_actor,p_effect->'event');
 end if;
 for movement in select value from jsonb_array_elements(p_effect->'movements') loop
  movement:=movement||jsonb_build_object('business_group_id',p_group,'created_at',clock_timestamp());
  insert into inventory_movements select (jsonb_populate_record(null::inventory_movements,movement)).*;
 end loop;
 if p_effect ? 'issue' then
  insert into job_issue_slips select (jsonb_populate_record(null::job_issue_slips,p_effect->'issue'||jsonb_build_object('created_at',clock_timestamp()))).*;
 end if;
 if p_effect ? 'receipt' then
  insert into job_receive_records(id,job_id,received_by,received_date,quantity_received,quantity_rejected,quality_status,notes,karigar_quoted_rate,owner_agreed_rate,workspace_lines)
  select (r->>'id')::uuid,(r->>'job_id')::uuid,p_actor,(r->>'received_date')::date,(r->>'quantity_received')::numeric,(r->>'quantity_rejected')::numeric,r->>'quality_status',r->>'notes',null,null,r->'workspace_lines' from (select p_effect->'receipt' r) x;
 end if;
 if p_effect ? 'payment' then
  insert into accounting_transactions select (jsonb_populate_record(null::accounting_transactions,p_effect->'payment'||jsonb_build_object('business_group_id',p_group,'created_at',clock_timestamp(),'updated_at',clock_timestamp(),'warning_status','needs_review'))).*;
 end if;
 if p_effect ? 'review' then
  insert into qc_records select (jsonb_populate_record(null::qc_records,p_effect->'review'||jsonb_build_object('business_group_id',p_group,'created_at',clock_timestamp(),'updated_at',clock_timestamp()))).*;
 end if;
 result:=jsonb_build_object('job',doc,'worker',p_effect->'worker','operationId',p_operation,'action',action,'entity',p_entity,'event',p_effect->'event','recordedAt',clock_timestamp(),'movementIds',(select coalesce(jsonb_agg(value->>'id'),'[]'::jsonb) from jsonb_array_elements(p_effect->'movements')));
 insert into operational_idempotency_keys(business_id,operation,idempotency_key,request_hash,status,response_snapshot) values(p_business,'production_workspace',p_operation::text,p_hash,'committed',result)
 on conflict(business_id,operation,idempotency_key) do update set status='committed',response_snapshot=excluded.response_snapshot,request_hash=excluded.request_hash,updated_at=clock_timestamp();
 return result;
end $function$
;
CREATE OR REPLACE FUNCTION public.commit_production_workspace(p_business uuid, p_group uuid, p_actor uuid, p_entity uuid, p_id uuid, p_revision integer, p_operation uuid, p_hash text, p_effect jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare prior public.operational_idempotency_keys; review jsonb:=p_effect->'outputIdentityReview';
 item jsonb; piece jsonb; stock jsonb; expected integer; actual integer;
begin
 if review is not null then
  select * into prior from public.operational_idempotency_keys where business_id=p_business
   and operation='production_workspace' and idempotency_key=p_operation::text;
  if found and prior.status='committed' then
   if prior.request_hash is distinct from p_hash then raise exception 'operation_payload_changed' using errcode='40001';end if;
   return prior.response_snapshot;
  end if;
  if p_effect#>>'{event,action}' is distinct from 'receive'
   or p_effect#>>'{job,receiptWorkflowVersion}' is distinct from '2'
   or review->>'version' is distinct from '1' or coalesce(review->>'hash','') !~ '^[0-9a-f]{64}$'
   or jsonb_typeof(review->'outputs') is distinct from 'array'
   or jsonb_array_length(review->'outputs')>100 then raise exception 'invalid_reviewed_output_identities';end if;
  -- Preserve established plan -> operation -> job -> physical-stock ordering.
  perform 1 from public.production_orders where id in(select (value->>'orderId')::uuid
   from jsonb_array_elements(coalesce(p_effect#>'{job,orderGroups}','[]'::jsonb))) order by id for update;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business::text||p_operation::text,33));
  -- A simultaneous identical confirmation may have committed while we waited.
  select * into prior from public.operational_idempotency_keys where business_id=p_business
   and operation='production_workspace' and idempotency_key=p_operation::text;
  if found and prior.status='committed' then
   if prior.request_hash is distinct from p_hash then raise exception 'operation_payload_changed' using errcode='40001';end if;
   return prior.response_snapshot;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_id::text,33));
  expected:=0;
  for item in select value from jsonb_array_elements(review->'outputs') loop
   if jsonb_typeof(item->'pieces') is distinct from 'array' then raise exception 'invalid_reviewed_output_identities';end if;
   for piece in select value from jsonb_array_elements(item->'pieces') loop
    expected:=expected+1;
    if expected>5000 or piece->>'barcode' is distinct from 'UF-'||upper(replace((piece->>'id')::uuid::text,'-','')) then
     raise exception 'invalid_reviewed_output_identities';end if;
    select value into stock from jsonb_array_elements(p_effect->'stocks') where value->'before'='null'::jsonb
     and value#>>'{after,id}'=piece->>'id' and value#>>'{after,barcode}'=piece->>'barcode'
     and value#>>'{after,location_id}'=piece->>'location'
     and value#>>'{after,metadata,outputId}'=item->>'outputId'
     and value#>>'{after,metadata,receiptId}'=p_effect#>>'{receipt,id}'
     and value#>>'{after,metadata,physicalIdentityVersion}'='1' and value#>>'{after,quantity}'='1';
    if not found then raise exception 'reviewed_output_map_changed' using errcode='40001';end if;
    -- Primary stock identity is globally unique, and UF is an injective UUID
    -- transform. Check every historical barcode too, including zero stock.
    if exists(select 1 from public.inventory_units where id=(piece->>'id')::uuid or barcode=piece->>'barcode') then
     raise exception 'reviewed_output_identity_collision' using errcode='40001';end if;
   end loop;
  end loop;
  select count(*) into actual from jsonb_array_elements(p_effect->'stocks') s where s->'before'='null'::jsonb
   and s#>>'{after,metadata,receiptId}'=p_effect#>>'{receipt,id}' and s#>>'{after,metadata,physicalIdentityVersion}'='1';
  if actual<>expected or expected<>(select count(distinct p.value->>'id') from jsonb_array_elements(review->'outputs') o
   cross join lateral jsonb_array_elements(o.value->'pieces') p) then raise exception 'reviewed_output_map_changed' using errcode='40001';end if;
 end if;
 return public.commit_production_workspace_pre_reviewed_outputs(p_business,p_group,p_actor,p_entity,p_id,p_revision,p_operation,p_hash,p_effect);
end $function$
;
CREATE OR REPLACE FUNCTION public.customer_master_create(p_business uuid, p_group uuid, p_entity uuid, p_actor uuid, p_customer uuid, p_doc jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare c customers; prior operational_idempotency_keys; request text; result jsonb; normal text:=coalesce(p_doc->>'phone','');
begin
 perform customer_master_scope(p_business,p_group,p_entity,p_actor);
 if p_customer is null or jsonb_typeof(p_doc) is distinct from 'object' then raise exception 'invalid_customer_details';end if;
 request:=jsonb_build_object('actor',p_actor,'entity',p_entity,'customer',p_customer,'doc',p_doc)::text;
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_customer::text,101));
 select * into prior from operational_idempotency_keys where business_id=p_business and operation='customer_create' and idempotency_key=p_customer::text;
 if found then if prior.request_hash is distinct from request then raise exception 'operation_payload_changed' using errcode='40001';end if;return prior.response_snapshot;end if;
 if length(trim(coalesce(p_doc->>'name',''))) not between 1 and 150 or (normal<>'' and normal!~'^[6-9][0-9]{9}$')
 or coalesce(p_doc->>'type','Retail') not in ('Retail','Wholesale') or length(coalesce(p_doc->>'contactNote',''))>500
 or length(coalesce(p_doc->>'address',''))>1000 or length(coalesce(p_doc->>'gstin',''))>15
 or (coalesce(p_doc->>'state','')<>'' and p_doc->>'state'!~'^[0-9]{2}$') then raise exception 'invalid_customer_details';end if;
 -- Same phone lock as the established Sales create command; never coalesce blank phones.
 perform pg_advisory_xact_lock(hashtextextended(p_group::text||':'||case when normal='' then p_customer::text else normal end,0));
 if normal<>'' and exists(select 1 from customers where business_group_id=p_group and right(regexp_replace(coalesce(phone,''),'[^0-9]','','g'),10)=normal) then raise exception 'customer_phone_in_use' using errcode='23505';end if;
 if exists(select 1 from customers where id=p_customer) then raise exception 'customer_identity_in_use' using errcode='40001';end if;
 insert into customers(id,business_group_id,name,phone,location,metadata)
 values(p_customer,p_group,trim(p_doc->>'name'),normal,coalesce(p_doc->>'address',''),jsonb_build_object('customerType',coalesce(p_doc->>'type','Retail'),'contactNote',coalesce(p_doc->>'contactNote',''),'address',coalesce(p_doc->>'address',''),'gstin',coalesce(p_doc->>'gstin',''),'stateCode',coalesce(p_doc->>'state',''))) returning * into c;
 result:=jsonb_build_object('customer',customer_master_contact(c));
 insert into operational_idempotency_keys(business_id,operation,idempotency_key,request_hash,status,response_snapshot) values(p_business,'customer_create',p_customer::text,request,'committed',result);
 return result;
end $function$
;
CREATE OR REPLACE FUNCTION public.customer_profile_command(p_business uuid, p_group uuid, p_entity uuid, p_actor uuid, p_customer uuid, p_action text, p_operation uuid, p_revision integer, p_doc jsonb, p_offset integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare c customers; request text; prior operational_idempotency_keys; result jsonb; history jsonb; notes jsonb; orders jsonb; normal text;
begin
 perform customer_master_scope(p_business,p_group,p_entity,p_actor);
 if p_action is null or p_action not in ('read','edit','note') or p_offset is null or p_offset<0 then raise exception 'invalid_customer_action';end if;
 if p_action<>'read' then
  if p_operation is null then raise exception 'operation_required';end if;
  request:=jsonb_build_object('actor',p_actor,'entity',p_entity,'customer',p_customer,'action',p_action,'revision',p_revision,'doc',p_doc)::text;
  perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,96));
  select * into prior from operational_idempotency_keys where business_id=p_business and operation='customer_profile' and idempotency_key=p_operation::text;
  if found then if prior.request_hash is distinct from request then raise exception 'operation_payload_changed' using errcode='40001';end if;return prior.response_snapshot;end if;
 end if;
 -- Acquire phone before row, matching create and serializing normalized-phone edits.
 if p_action='edit' then
  normal:=coalesce(p_doc->>'phone','');
  perform pg_advisory_xact_lock(hashtextextended(p_group::text||':'||case when normal='' then p_customer::text else normal end,0));
 end if;
 if p_action='read' then select * into c from customers where id=p_customer and business_group_id=p_group;
 else select * into c from customers where id=p_customer and business_group_id=p_group for update;end if;
 if not found then raise exception 'customer_unavailable' using errcode='P0002';end if;
 if p_action='edit' then
  if p_revision is null or c.profile_revision<>p_revision then raise exception 'customer_changed' using errcode='40001';end if;
  if length(trim(coalesce(p_doc->>'name',''))) not between 1 and 150 or (normal<>'' and normal!~'^[6-9][0-9]{9}$') or coalesce(p_doc->>'type','') not in ('Retail','Wholesale')
  or length(coalesce(p_doc->>'contactNote',''))>500 or length(coalesce(p_doc->>'address',''))>1000 or length(coalesce(p_doc->>'gstin',''))>15 or (coalesce(p_doc->>'state','')<>'' and p_doc->>'state'!~'^[0-9]{2}$') then raise exception 'invalid_customer_details';end if;
  if normal<>'' and exists(select 1 from customers where business_group_id=p_group and id<>p_customer and right(regexp_replace(coalesce(phone,''),'[^0-9]','','g'),10)=normal) then raise exception 'customer_phone_in_use' using errcode='23505';end if;
  update customers set name=trim(p_doc->>'name'),phone=normal,
   location=case when p_doc?'address' then p_doc->>'address' else location end,
   metadata=coalesce(metadata,'{}')||jsonb_build_object('customerType',p_doc->>'type','contactNote',p_doc->>'contactNote')
    ||case when p_doc?'address' then jsonb_build_object('address',p_doc->>'address') else '{}' end
    ||case when p_doc?'gstin' then jsonb_build_object('gstin',p_doc->>'gstin') else '{}' end
    ||case when p_doc?'state' then jsonb_build_object('stateCode',p_doc->>'state') else '{}' end,
   profile_revision=profile_revision+1 where id=p_customer returning * into c;
 elsif p_action='note' then
  if length(trim(coalesce(p_doc->>'note',''))) not between 1 and 2000 then raise exception 'invalid_customer_note';end if;
  insert into customer_profile_notes(id,business_group_id,company_entity_id,customer_id,note,created_by) values(p_operation,p_group,p_entity,p_customer,trim(p_doc->>'note'),p_actor);
 end if;
 select coalesce(jsonb_agg(to_jsonb(row)),'[]') into history from(select id,document#>>'{document,h,issued_invoice_number}' reference,document#>>'{document,h,date}' date,total,paid,returned,fulfilled,document#>'{document,lines}' items from sales_visits where business_id=p_business and company_entity_id=p_entity and customer_id=p_customer and status='confirmed' order by updated_at desc,id limit 26 offset p_offset) row;
 select coalesce(jsonb_agg(to_jsonb(row)),'[]') into notes from(select id,note,created_at from customer_profile_notes where business_group_id=p_group and company_entity_id=p_entity and customer_id=p_customer order by created_at desc,id limit 26 offset p_offset) row;
 select coalesce(jsonb_agg(to_jsonb(row)),'[]') into orders from(select id,reference,status,revision,document->'lines' items from sales_orders where business_id=p_business and company_entity_id=p_entity and document#>>'{customer,id}'=p_customer::text order by updated_at desc,id limit 26 offset p_offset) row;
 result:=jsonb_build_object('customer',customer_master_contact(c),'purchases',history,'notes',notes,'orders',orders,'offset',p_offset);
 if p_action<>'read' then insert into operational_idempotency_keys(business_id,operation,idempotency_key,request_hash,status,response_snapshot) values(p_business,'customer_profile',p_operation::text,request,'committed',result);end if;
 return result;
end $function$
;
CREATE OR REPLACE FUNCTION public.guard_production_issued_instructions()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare old_row jsonb; current_row jsonb;
begin

 if old.workspace->>'status' in ('active','completed')
  and old.workspace->'advanceApplied' is distinct from new.workspace->'advanceApplied'
  and new.workspace_revision=old.workspace_revision+1
  and new.workspace=jsonb_set(old.workspace||jsonb_build_object('revision',new.workspace_revision),
    '{advanceApplied}',new.workspace->'advanceApplied')
  and jsonb_typeof(new.workspace->'advanceApplied')='number' then
  if exists (
    select 1 from public.production_worker_advance_allocations l
     join public.production_worker_advances a on a.id=l.advance_id
    where l.job_id=old.id and a.worker_id=old.assigned_party_id
     and a.business_group_id=old.business_group_id and a.company_entity_id=old.company_entity_id
     and (new.workspace->>'advanceApplied')::numeric=coalesce((old.workspace->>'advanceApplied')::numeric,0)+l.amount
     and (new.workspace->>'advanceApplied')::numeric=(select sum(posted.amount)
       from public.production_worker_advance_allocations posted where posted.job_id=old.id)
     and not exists(select 1 from public.production_job_events e where e.id=l.id)
  ) then return new; end if;
 end if;
 if old.workspace->>'status' in ('active','completed') then
  if (old.workspace-'revision'-'due'-'notes'-'outputs'-'rate'-'paid'-'status'-'completedAt'-'inputs'-'receiptId'-'finalizedAt'-'costSummary') is distinct from (new.workspace-'revision'-'due'-'notes'-'outputs'-'rate'-'paid'-'status'-'completedAt'-'inputs'-'receiptId'-'finalizedAt'-'costSummary') then raise exception 'issued_instructions_locked_use_request_change' using errcode='40001';end if;
  for old_row in select value from jsonb_array_elements(old.workspace->'inputs') loop
   select value into current_row from jsonb_array_elements(new.workspace->'inputs') where value->>'id'=old_row->>'id';
   if (old_row-'used'-'unused'-'scrap'-'loss'-'short') is distinct from (current_row-'used'-'unused'-'scrap'-'loss'-'short') then raise exception 'issued_garment_identity_and_quantity_locked' using errcode='40001';end if;
  end loop;
 end if;
 return new;
end $function$
;
CREATE OR REPLACE FUNCTION public.guard_production_workspace_stock()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
 if old.status in ('in_production','damaged') and old.metadata ? 'productionJob' and old.metadata->>'productionJob' is not null
 and exists(select 1 from production_jobs where id::text=old.metadata->>'productionJob' and workspace is not null)
 and (new.quantity,new.status,new.location_id,new.company_entity_id,new.metadata) is distinct from (old.quantity,old.status,old.location_id,old.company_entity_id,old.metadata)
 and current_setting('threadflo.production_workspace',true) is distinct from 'on'
 then raise exception 'Managed Production stock requires an identity-aware Production action' using errcode='40001';end if;
 return new;
end $function$
;
CREATE OR REPLACE FUNCTION public.manage_sales_draft(p_business uuid, p_group uuid, p_entity uuid, p_actor uuid, p_id uuid, p_revision integer, p_operation uuid, p_action text, p_name text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare v sales_visits; prior operational_idempotency_keys; request text; result jsonb; next_status text;
begin
 if p_operation is null or p_id is null or p_revision is null or p_action not in ('rename','discard','restore') or p_action is null or (p_action='rename' and (p_name is null or length(trim(p_name)) not between 1 and 120)) then raise exception 'invalid_draft_action';end if;
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin','manager','sales')) or not exists(select 1 from business_groups where id=p_group and (id=p_business or auth_business_id=p_business)) or not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group) then raise exception 'draft_scope_denied';end if;
 if exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and permissions->>'view'='false') or (exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role='sales') and not exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and permissions->>'view'='true')) then raise exception 'draft_scope_denied';end if;
 request:=jsonb_build_object('actor',p_actor,'entity',p_entity,'id',p_id,'revision',p_revision,'action',p_action,'name',p_name)::text;
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,95));
 select * into prior from operational_idempotency_keys where business_id=p_business and operation='sales_draft_manage' and idempotency_key=p_operation::text for update;
 if found then if prior.request_hash is distinct from request then raise exception 'operation_payload_changed' using errcode='40001';end if;return prior.response_snapshot;end if;
 perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));
 select * into v from sales_visits where id=p_id and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity and created_by=p_actor for update;
 if not found then raise exception 'private_draft';end if;
 if v.status not in ('active','discarded') or v.sale_id is not null or exists(select 1 from sales_visit_lines where visit_id=p_id) or exists(select 1 from sales_receipts where visit_id=p_id) then raise exception 'issued_record_locked';end if;
 if v.revision<>p_revision then raise exception 'draft_changed' using errcode='40001';end if;
 if p_action='restore' and v.status<>'discarded' or p_action in ('rename','discard') and v.status<>'active' then raise exception 'draft_state_changed';end if;
 next_status:=case p_action when 'discard' then 'discarded' when 'restore' then 'active' else v.status end;
 if p_action='rename' then v.document:=jsonb_set(v.document,'{document,h,draft_name}',to_jsonb(trim(p_name)),true);end if;
 v.document:=v.document||jsonb_build_object('status',next_status,'revision',v.revision+1,'updatedAt',now());
 update sales_visits set status=next_status,document=v.document,revision=revision+1,updated_at=now() where id=p_id returning * into v;
 result:=to_jsonb(v);
 insert into sales_visit_events(id,visit_id,business_id,kind,payload,actor_id,request_hash,result_snapshot) values(p_operation,p_id,p_business,'draft_'||p_action,jsonb_build_object('name',p_name),p_actor,request,result);
 insert into operational_idempotency_keys(business_id,operation,idempotency_key,request_hash,status,response_snapshot) values(p_business,'sales_draft_manage',p_operation::text,request,'committed',result);
 return result;
end $function$
;
CREATE OR REPLACE FUNCTION public.plan_production_lines(p_business uuid, p_group uuid, p_entity uuid, p_actor uuid, p_operation uuid, p_name text, p_work_type text, p_due text, p_lines jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare actor_role text; request_hash text; prior operational_idempotency_keys; source sales_orders;
 requested jsonb; line jsonb; snapshot jsonb; items jsonb:='[]'::jsonb; allocations jsonb:='[]'::jsonb;
 qty numeric; planned numeric; remaining numeric; source_id uuid; plan_id uuid:=gen_random_uuid(); item_id uuid;
 doc jsonb; result jsonb; unit text; compatibility text; line_compatibility text;
 preferred_worker uuid; preferred_worker_name text;
begin
 select role into actor_role from user_profiles where user_id=p_actor and business_id=p_business;
 if actor_role is null or actor_role not in ('owner','admin','manager','production')
  or not exists(select 1 from business_groups where id=p_group and (id=p_business or auth_business_id=p_business))
  or not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group)
  or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and (permissions->>'view'='false' or permissions->>'job_issue'='false'))
  or actor_role='production' and not exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and permissions->>'view'='true')
 then raise exception 'planning_scope_denied';end if;
 if p_operation is null or p_name is null or length(trim(p_name)) not between 1 and 200 or p_work_type is null or length(trim(p_work_type)) not between 1 and 120
  or p_due is null or p_due<>'' and to_char(p_due::date,'YYYY-MM-DD')<>p_due
  or jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 100
  or (select count(distinct (value->>'orderId',value->>'lineId')) from jsonb_array_elements(p_lines))<>jsonb_array_length(p_lines)
 then raise exception 'invalid_line_plan';end if;
 request_hash:=jsonb_build_object('actor',p_actor,'entity',p_entity,'name',p_name,'workType',p_work_type,'due',p_due,'lines',p_lines)::text;
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,93));
 select * into prior from operational_idempotency_keys where business_id=p_business and operation='production_line_plan' and idempotency_key=p_operation::text for update;
 if found then
  if prior.request_hash is distinct from request_hash then raise exception 'operation_payload_changed' using errcode='40001';end if;
  return prior.response_snapshot;
 end if;

 -- This is deliberately after the immutable committed-operation readback.
 -- An archived/renamed worker cannot erase an already committed preference.
 if exists(select 1 from jsonb_array_elements(p_lines) where value ? 'preferredWorkerId') then
  if exists(select 1 from jsonb_array_elements(p_lines) where jsonb_typeof(value->'preferredWorkerId') is distinct from 'string')
   or (select count(distinct value->>'preferredWorkerId') from jsonb_array_elements(p_lines))<>1
   or coalesce(p_lines#>>'{0,preferredWorkerId}','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  then raise exception 'invalid_preferred_worker';end if;
  preferred_worker:=(p_lines#>>'{0,preferredWorkerId}')::uuid;
  select w.name into preferred_worker_name from public.external_parties w
   where w.id=preferred_worker and w.business_group_id=p_group
    and w.party_type in ('karigar','jobber','tailor','dyer','finisher','embroiderer','external_workshop')
    and coalesce(w.metadata->>'archived','false')<>'true'
    and coalesce(w.metadata->>'status','')<>'archived'
    and w.name is not null and length(trim(w.name))>0
   for share;
  if not found then raise exception 'preferred_worker_unavailable';end if;
 end if;
 for source_id in select distinct (value->>'orderId')::uuid from jsonb_array_elements(p_lines) order by 1 loop
  perform pg_advisory_xact_lock(hashtextextended(source_id::text,93));
 end loop;
 -- Lock Sales documents before reading quantities/revisions; planning never
 -- modifies them and never reserves or moves stock.
 perform 1 from sales_orders where id in(select (value->>'orderId')::uuid from jsonb_array_elements(p_lines)) order by id for update;
 for requested in select value from jsonb_array_elements(p_lines) loop
  select * into source from sales_orders where id=(requested->>'orderId')::uuid and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity;
  if not found or source.status<>'open' then raise exception 'source_not_open_in_store';end if;
  if source.revision is distinct from (requested->>'revision')::integer then raise exception 'source_changed' using errcode='40001';end if;
  select value into line from jsonb_array_elements(source.document->'lines') where value->>'id'=requested->>'lineId';
  if not found or line->>'kind'<>'custom' or line->>'fulfilment'<>'Make' then raise exception 'line_not_make_demand';end if;
  qty:=(requested->>'quantity')::numeric;unit:=line->>'unit';
  if qty is null or qty<=0 or qty>1000000 or qty<>round(qty,3) or public.sales_v2_quantity_unit(unit) not in ('m','kg','g','l') and qty<>trunc(qty) then raise exception 'invalid_planned_quantity';end if;
  planned:=production_planned_quantity(p_business,p_entity,source.id,(line->>'id')::uuid);
  remaining:=production_unplanned_quantity(p_business,p_entity,source.id,line);
  if qty>remaining then raise exception 'demand_already_planned' using errcode='40001';end if;
  -- Conservative compatibility: same explicit reference/variant (or same name
  -- when no reference exists), same unit. Customizations remain separate items.
  line_compatibility:=coalesce(nullif(line->>'productId',''),nullif(lower(trim(line->>'code')),''),lower(trim(line->>'name')))||':'||unit;
  if compatibility is not null and compatibility<>line_compatibility then raise exception 'incompatible_batch_lines';end if;
  compatibility:=line_compatibility;

  if requested ? 'instructions' and (jsonb_typeof(requested->'instructions') is distinct from 'string' or length(requested->>'instructions')>10000)
    or requested ? 'description' and (jsonb_typeof(requested->'description') is distinct from 'string' or length(trim(requested->>'description')) not between 1 and 500)
  then raise exception 'invalid_plan_instructions';end if;

  if requested ? 'executionAttachments' then
   perform public.production_validate_execution_attachments(p_business,p_group,p_entity,p_actor,source.id,(line->>'id')::uuid,source.revision,requested->'executionAttachments',line);
  end if;
  item_id:=gen_random_uuid();snapshot:=line||jsonb_build_object('sourceOrderId',source.id,'sourceReference',source.reference,'sourceCustomer',source.document->'customer');
  items:=items||jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('id',item_id,'description',coalesce(requested->>'description',line->>'name'),'productId',line->>'productId','quantity',qty,'unit',unit,
   'instructions',jsonb_build_object('text',coalesce(requested->>'instructions',line->>'instructions',''),'version',coalesce((line->>'instructionVersion')::integer,1),'attachmentIds',coalesce(line->'attachmentIds','[]'::jsonb),'executionAttachments',requested->'executionAttachments','sourceLineId',line->>'id','sourceRevision',source.revision,'sourceSnapshot',snapshot))));
  allocations:=allocations||jsonb_build_array(jsonb_build_object('orderId',source.id,'lineId',line->>'id','revision',source.revision,'itemId',item_id,'quantity',qty,'reference',source.reference,'customer',source.document->'customer'));
 end loop;
 doc:=jsonb_build_object('id',plan_id,'entity',p_entity,'reference','PRD/'||upper(replace(plan_id::text,'-','')),'name',trim(p_name),'workType',trim(p_work_type),'due',p_due,'revision',0,'status','planned','planningVersion',2,'sourceAllocations',allocations,'items',items);

 if preferred_worker is not null then
  doc:=doc||jsonb_build_object('preferredWorkerId',preferred_worker,'preferredWorker',jsonb_build_object('id',preferred_worker,'name',preferred_worker_name));
 end if;
 result:=save_production_order(p_business,p_group,p_entity,p_actor,p_operation,doc::text,doc);
 insert into operational_idempotency_keys(business_id,operation,idempotency_key,request_hash,status,response_snapshot) values(p_business,'production_line_plan',p_operation::text,request_hash,'committed',result);
 return result;
end $function$
;
CREATE OR REPLACE FUNCTION public.plan_sales_order(p_business uuid, p_group uuid, p_entity uuid, p_actor uuid, p_operation uuid, p_source uuid, p_revision integer, p_work_type text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare source sales_orders; prior operational_idempotency_keys; existing production_orders;
 req jsonb; result jsonb; doc jsonb; items jsonb:='[]'; line jsonb; qty numeric; order_id uuid; actor_role text; fingerprint text;
begin
 select role into actor_role from user_profiles where user_id=p_actor and business_id=p_business;
 if actor_role is null or actor_role not in ('owner','admin','manager','production') then raise exception 'planning_scope_denied';end if;
 if not exists(select 1 from business_groups where id=p_group and (id=p_business or auth_business_id=p_business))
 or not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group)
 or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and (permissions->>'view'='false' or permissions->>'job_issue'='false'))
 or (actor_role='production' and not exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and permissions->>'view'='true')) then raise exception 'planning_scope_denied';end if;
 if p_operation is null or p_source is null or p_revision is null or p_revision<1 or p_work_type is null or length(trim(p_work_type)) not between 1 and 120 then raise exception 'invalid_plan_request';end if;
 req:=jsonb_build_object('entity',p_entity,'actor',p_actor,'source',p_source,'revision',p_revision,'workType',p_work_type);fingerprint:=req::text;
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,93));
 select * into prior from operational_idempotency_keys where business_id=p_business and operation='saved_demand_plan' and idempotency_key=p_operation::text for update;
 if found then
  if prior.request_hash is distinct from fingerprint then raise exception 'operation_payload_changed' using errcode='40001';end if;
  return prior.response_snapshot;
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_source::text,93));
 select * into source from sales_orders where id=p_source and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity for share;
 if not found then raise exception 'source_outside_store';end if;

 if exists(select 1 from production_orders p cross join lateral jsonb_array_elements(p.document->'items') i where p.business_id=p_business and p.company_entity_id=p_entity and i#>>'{instructions,sourceSnapshot,sourceOrderId}'=p_source::text) then raise exception 'use_partial_line_planning';end if;
  select * into existing from production_orders where business_id=p_business and company_entity_id=p_entity and document->>'sourceOrderId'=p_source::text;
 if found then result:=jsonb_build_object('order',existing.document,'operationId',p_operation,'reused',true);
 else
  if source.status<>'open' then raise exception 'source_not_open';end if;
  if source.revision<>p_revision then raise exception 'source_changed' using errcode='40001';end if;
  for line in select value from jsonb_array_elements(source.document->'lines') loop
   qty:=(line->>'quantity')::numeric-coalesce((line->>'invoiced')::numeric,0)-coalesce((line->>'cancelled')::numeric,0);
   if line->>'kind'='custom' and line->>'fulfilment'='Make' and qty>0 then
    items:=items||jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'description',line->>'name','quantity',qty,'unit',line->>'unit',
     'instructions',jsonb_build_object('text',coalesce(line->>'instructions',''),'version',coalesce((line->>'instructionVersion')::integer,1),'attachmentIds','[]'::jsonb,'sourceLineId',line->>'id','sourceRevision',source.revision,'sourceSnapshot',line)));
   end if;
  end loop;
  if jsonb_array_length(items)=0 then raise exception 'no_make_demand';end if;
  order_id:=gen_random_uuid();
  doc:=jsonb_build_object('id',order_id,'entity',p_entity,'reference','PRD/'||upper(replace(order_id::text,'-','')),'name',source.document->'customer'->>'name','workType',trim(p_work_type),'due',coalesce(source.document->>'neededBy',''),'revision',0,'status','planned','sourceOrderId',p_source,'sourceReference',source.reference,'sourceRevision',source.revision,'customer',source.document->'customer','items',items);
  result:=save_production_order(p_business,p_group,p_entity,p_actor,p_operation,doc::text,doc);
 end if;
 insert into operational_idempotency_keys(business_id,operation,idempotency_key,request_hash,status,response_snapshot) values(p_business,'saved_demand_plan',p_operation::text,fingerprint,'committed',result);
 return result;
end $function$
;
CREATE OR REPLACE FUNCTION public.product_stock_case_command(p_business uuid, p_entity uuid, p_location uuid, p_id uuid, p_actor uuid, p_revision integer, p_command text, p_payload jsonb, p_fresh_fingerprint text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare c public.product_stock_cases; next_status text;
begin
  select * into c from public.product_stock_cases where id=p_id and business_id=p_business and entity_id=p_entity and location_id=p_location for update;
  if not found then raise exception 'product_stock_scope_invalid'; end if;
  if c.revision<>p_revision then raise exception 'product_stock_stale' using errcode='40001'; end if;
  if octet_length(p_payload::text)>200000 then raise exception 'product_stock_payload_limit'; end if;
  if p_command in ('approve','handoff') and p_fresh_fingerprint is distinct from c.fingerprint then
    raise exception 'product_stock_stale' using errcode='40001';
  end if;
  next_status := case
    when p_command='approve' and c.status='open' then 'approved'
    when p_command='reject' and c.status='open' then 'rejected'
    when p_command='dismiss' and c.status in ('open','snoozed') then 'dismissed'
    when p_command='snooze' and c.status='open' then 'snoozed'
    when p_command='resolve' and c.status in ('open','approved','snoozed') then 'resolved'
    when p_command='reopen' and c.status in ('rejected','dismissed','snoozed','resolved') then 'open'
    when p_command='outcome' and c.status in ('approved','rejected','resolved') then c.status
    when p_command='handoff' and c.status='approved' and c.recommendation->>'handoff'='advertising'
      and not exists(select from public.product_stock_case_events h where h.case_id=c.id and h.kind='handoff'
        and h.revision > coalesce((select max(e.revision) from public.product_stock_case_events e where e.case_id=c.id and e.kind in ('detected','refreshed')),0))
      then 'approved' end;
  if next_status is null then raise exception 'product_stock_state_invalid' using errcode='22023'; end if;
  if p_command in ('reject','dismiss','resolve') and length(trim(coalesce(p_payload->>'reason',''))) not between 1 and 600 then
    raise exception 'product_stock_reason_required' using errcode='22023'; end if;
  update public.product_stock_cases set revision=revision+1,status=next_status,
    snoozed_until=case when p_command='snooze' then statement_timestamp()+interval '7 days' end where id=c.id returning * into c;
  insert into public.product_stock_case_events(case_id,revision,kind,actor_id,payload)
    values(c.id,c.revision,p_command,p_actor,case when p_command='handoff' then jsonb_build_object(
      'recipient','advertising','context',p_payload-'sourceProfile','sourceProfile',p_payload->'sourceProfile','effect','review_requested','authorizedActions','[]'::jsonb) else p_payload end);
  return c.id;
end $function$
;
CREATE OR REPLACE FUNCTION public.product_stock_observe(p_business uuid, p_entity uuid, p_location uuid, p_subject text, p_unit text, p_actor uuid, p_at timestamp with time zone, p_authority text, p_sample jsonb, p_days jsonb, p_profile jsonb, p_findings jsonb, p_evaluable jsonb, p_run uuid DEFAULT NULL::uuid, p_lease uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
 declare r product_stock_runs;c product_stock_cases; entry jsonb; newstate text; ids jsonb:='[]'; caseid uuid; latest timestamptz;
 begin
  if p_run is not null then
   select * into r from product_stock_runs where id=p_run and business_id=p_business and entity_id=p_entity and location_id=p_location
    and actor_id=p_actor and lease=p_lease and lease_until>=clock_timestamp() for update;
   if not found then raise exception 'product_stock_lease_lost' using errcode='40001'; end if;
  end if;
  if not exists(select from user_profiles u where u.user_id=p_actor and u.business_id=p_business and u.role in ('owner','admin','manager'))
    or exists(select from entity_access a where a.user_id=p_actor and a.company_entity_id=p_entity
      and (a.permissions->>'view'='false' or a.permissions->>'sales_entry'='false' or a.permissions->>'view_product_ledger'='false'))
  then raise exception 'product_stock_permission_revoked' using errcode='42501'; end if;
  if octet_length(p_profile::text)>300000 or octet_length(p_days::text)>130000 or jsonb_array_length(p_findings)>8 then
   raise exception 'product_stock_payload_limit';
  end if;
  if r.automatic and not coalesce((
    select settings->>'monitoring'='true' from product_stock_reviews
      where business_id=p_business and entity_id=p_entity and audience='branch' and subject='*' order by revision desc limit 1
  ),false) then raise exception 'product_stock_permission_revoked' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(concat_ws('|',p_business,p_entity,p_location,p_subject,p_unit),0));
  select observed_at into latest from product_stock_scope_heads where business_id=p_business and entity_id=p_entity
    and location_id=p_location and subject=p_subject and unit=p_unit;
  if latest is not null and p_at<=latest then
    if p_run is not null then update product_stock_runs set checked_count=checked_count+1,cursor_subject=p_subject,cursor_unit=p_unit where id=p_run; end if;
    if p_run is null and p_at=latest then
     select coalesce(jsonb_agg(saved.id order by finding.position),'[]') into ids
     from jsonb_array_elements(p_findings) with ordinality as finding(decision,position)
     join product_stock_cases saved on saved.business_id=p_business and saved.entity_id=p_entity and saved.location_id=p_location
       and saved.subject=p_subject and saved.unit=p_unit and saved.kind=finding.decision->>'kind' and saved.condition_state='present';
    end if;
    return ids;
  end if;
  insert into product_stock_scope_heads values(p_business,p_entity,p_location,p_subject,p_unit,p_at)
    on conflict(business_id,entity_id,location_id,subject,unit) do update set observed_at=excluded.observed_at;
  if p_sample is not null then
   insert into product_stock_samples(business_id,entity_id,location_id,subject,unit,authority,available,observed_at,known_at,coverage,source_ids,read_snapshot)
   values(p_business,p_entity,p_location,p_subject,p_unit,p_authority,(p_sample->>'available')::numeric,
      coalesce((p_sample->>'observed_at')::timestamptz,p_at),clock_timestamp(),
      case when p_sample->>'coverage'='point' then 'point' else 'unknown' end,p_sample->'source_ids',p_sample->>'snapshot')
   on conflict do nothing;
  end if;
  for entry in select value from jsonb_array_elements(p_days) loop
   if entry->>'version' is distinct from 'stock-observation-v3' or entry->>'availability' not in ('unknown','partial')
     then raise exception 'product_stock_unsupported_continuity'; end if;
   insert into product_stock_days(business_id,entity_id,location_id,subject,unit,authority,day,known_at,evidence)
   select p_business,p_entity,p_location,p_subject,p_unit,p_authority,(entry->>'date')::date,clock_timestamp(),entry
   where (select d.evidence from product_stock_days d where d.business_id=p_business and d.entity_id=p_entity and d.location_id=p_location
      and d.subject=p_subject and d.unit=p_unit and d.authority=p_authority and d.day=(entry->>'date')::date
      order by known_at desc limit 1) is distinct from entry;
  end loop;
  for entry in select value from jsonb_array_elements(p_findings) loop
   caseid:=public.product_stock_detect(p_business,p_entity,p_location,p_subject,p_unit,entry->>'kind',p_actor,
          entry->>'fingerprint',p_profile,entry->'decision',p_at);
   update product_stock_cases set condition_state='present',revision=revision+1,
     status=case when status='approved' then 'open' else status end
     where id=caseid and last_observed_at<=p_at and condition_state<>'present' returning * into c;
   if found then
    insert into product_stock_case_events(case_id,revision,kind,actor_id,payload)
     values(c.id,c.revision,'condition',p_actor,jsonb_build_object('condition','present'));
   end if;
   ids:=ids||to_jsonb(caseid);
  end loop;
  for c in select * from product_stock_cases where business_id=p_business and entity_id=p_entity and location_id=p_location
    and subject=p_subject and unit=p_unit and last_observed_at<=p_at
    and not (ids ? id::text) for update loop
   newstate:=case when p_evaluable ? c.kind then 'clear' else 'unavailable' end;
   if c.condition_state=newstate then
     update product_stock_cases set last_observed_at=p_at where id=c.id; continue;
   end if;
   update product_stock_cases set condition_state=newstate,last_observed_at=p_at,revision=c.revision+1 where id=c.id;
   insert into product_stock_case_events(case_id,revision,kind,actor_id,payload)
    values(c.id,c.revision+1,'condition',p_actor,jsonb_build_object('condition',newstate));
  end loop;
  if p_run is not null then
    update product_stock_runs set checked_count=checked_count+1,cursor_subject=p_subject,cursor_unit=p_unit where id=p_run;
  end if;
  return ids;
 end $function$
;
CREATE OR REPLACE FUNCTION public.product_stock_policy_review(p_business uuid, p_entity uuid, p_actor uuid, p_audience text, p_subject text, p_expected integer, p_settings jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
 declare old product_stock_reviews; result uuid;
 begin
  perform pg_advisory_xact_lock(hashtextextended(concat_ws('|',p_business,p_entity,p_audience,p_subject),0));
  select * into old from product_stock_reviews where business_id=p_business and entity_id=p_entity and audience=p_audience and subject=p_subject
    order by revision desc limit 1;
  if coalesce(old.revision,0)<>p_expected then raise exception 'product_stock_policy_stale' using errcode='40001'; end if;
  result:=coalesce(old.policy_id,gen_random_uuid());
  insert into product_stock_reviews(business_id,entity_id,policy_id,revision,audience,subject,settings,actor_id)
   values(p_business,p_entity,result,p_expected+1,p_audience,p_subject,p_settings,p_actor);
  return result;
 end $function$
;
CREATE OR REPLACE FUNCTION public.production_execution_attachment_reserve(p_business uuid, p_group uuid, p_entity uuid, p_actor uuid, p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare original public.sales_order_attachments;source public.sales_orders;line jsonb;path text;intent integer;
begin
 perform public.production_execution_attachment_scope(p_business,p_group,p_entity,p_actor);
 if jsonb_typeof(p_request) is distinct from 'object' or coalesce(p_request->>'revision','') !~ '^[1-9][0-9]{0,8}$'
  or coalesce(p_request->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  or coalesce(p_request->>'order','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  or coalesce(p_request->>'line','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  or jsonb_typeof(p_request->'name') is distinct from 'string' or length(p_request->>'name') not between 1 and 160
  or jsonb_typeof(p_request->'size') is distinct from 'number' or (p_request->>'size')::numeric not between 1 and 26214400
  or (p_request->>'size')::numeric<>trunc((p_request->>'size')::numeric)
  or coalesce(p_request->>'sha256','') !~ '^[a-f0-9]{64}$'
 then raise exception 'invalid_execution_attachment';end if;
 if ((p_request->>'kind' in ('photo','measurement') and p_request->>'mime' in ('image/jpeg','image/png','image/webp'))
  or (p_request->>'kind'='measurement' and p_request->>'mime'='application/pdf')
  or (p_request->>'kind'='voice' and p_request->>'mime' in ('audio/mpeg','audio/mp4','audio/ogg','audio/webm','audio/wav'))
  or (p_request->>'kind'='video' and p_request->>'mime' in ('video/mp4','video/webm','video/quicktime'))) is not true
 then raise exception 'invalid_execution_attachment';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_actor::text,141));
 select * into original from public.sales_order_attachments where id=(p_request->>'id')::uuid;
 if found then
  select source_revision into intent from public.production_execution_attachment_uploads where asset_id=original.id;
  if original.business_id<>p_business or original.business_group_id<>p_group or original.entity_id<>p_entity or original.uploaded_by<>p_actor
   or original.order_id<>(p_request->>'order')::uuid or original.line_id<>(p_request->>'line')::uuid
   or original.kind<>p_request->>'kind' or original.mime<>p_request->>'mime' or original.name<>p_request->>'name'
   or original.size<>(p_request->>'size')::integer or original.sha256<>p_request->>'sha256'
   or intent is distinct from (p_request->>'revision')::integer then raise exception 'attachment_operation_changed' using errcode='40001';end if;
  -- A completed original remains replayable after the plan consumes demand.
  if original.status='stored' then return to_jsonb(original)-'local_fixture_bytes';end if;
 end if;
 select * into source from public.sales_orders where id=(p_request->>'order')::uuid and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity for share;
 if not found or source.status<>'open' then raise exception 'execution_source_not_open';end if;
 if source.revision is distinct from (p_request->>'revision')::integer then raise exception 'execution_source_changed' using errcode='40001';end if;
 select value into line from jsonb_array_elements(source.document->'lines') where value->>'id'=p_request->>'line';
 if not found or line->>'kind'<>'custom' or line->>'fulfilment'<>'Make'
  or public.production_unplanned_quantity(p_business,p_entity,source.id,line)<=0 then raise exception 'execution_line_not_pending';end if;
 if original.id is not null then return to_jsonb(original)-'local_fixture_bytes';end if;
 if exists(select 1 from public.sales_order_attachments where business_id=p_business and uploaded_by=p_actor and created_at>now()-interval '1 day'
  having count(*)>=200 or coalesce(sum(size),0)+(p_request->>'size')::integer>524288000) then raise exception 'attachment_storage_limit';end if;
 path:='business/'||p_business::text||'/sales-orders/'||(p_request->>'order')||'/'||(p_request->>'line')||'/'||(p_request->>'id');
 insert into public.sales_order_attachments(id,business_id,business_group_id,entity_id,order_id,line_id,uploaded_by,kind,mime,name,size,sha256,object_path)
 values((p_request->>'id')::uuid,p_business,p_group,p_entity,(p_request->>'order')::uuid,(p_request->>'line')::uuid,p_actor,p_request->>'kind',p_request->>'mime',p_request->>'name',(p_request->>'size')::integer,p_request->>'sha256',path) returning * into original;
 insert into public.production_execution_attachment_uploads(asset_id,source_revision) values(original.id,(p_request->>'revision')::integer);
 return to_jsonb(original)-'local_fixture_bytes';
end $function$
;
CREATE OR REPLACE FUNCTION public.production_plan_allocation_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare source sales_orders; item jsonb; requested jsonb; source_id uuid; line_id uuid; qty numeric; baseline numeric;
begin
 if tg_op='UPDATE' then
  if exists(select 1 from production_plan_allocations where production_order_id=old.id) and
   (new.business_id is distinct from old.business_id or new.business_group_id is distinct from old.business_group_id
    or new.company_entity_id is distinct from old.company_entity_id or new.document->'items' is distinct from old.document->'items'
    or new.document->'sourceOrderId' is distinct from old.document->'sourceOrderId'
    or new.document->'sourceAllocations' is distinct from old.document->'sourceAllocations')
  then return public.production_reconcile_approved_edit(old,new);end if;
  if new.document->'items' is not distinct from old.document->'items'
   and new.document->'sourceOrderId' is not distinct from old.document->'sourceOrderId'
   and new.document->'sourceAllocations' is not distinct from old.document->'sourceAllocations' then return new;end if;
 end if;
 -- Lock all sources in a stable order, the same order as plan_production_lines.
 for source_id in
  select distinct coalesce(nullif(new.document->>'sourceOrderId',''),nullif(i#>>'{instructions,sourceSnapshot,sourceOrderId}',''))::uuid
  from jsonb_array_elements(new.document->'items') i
  where new.document ? 'sourceOrderId' or i#>>'{instructions,sourceSnapshot,sourceOrderId}' is not null order by 1
 loop
  perform 1 from sales_orders where id=source_id order by id for update;
 end loop;
 for item in select value from jsonb_array_elements(new.document->'items') loop
  source_id:=coalesce(nullif(new.document->>'sourceOrderId',''),nullif(item#>>'{instructions,sourceSnapshot,sourceOrderId}',''))::uuid;
  if source_id is null then continue;end if;
  line_id:=(item#>>'{instructions,sourceLineId}')::uuid;qty:=(item->>'quantity')::numeric;
  select * into source from sales_orders where id=source_id and business_id=new.business_id
   and business_group_id=new.business_group_id and company_entity_id=new.company_entity_id for update;
  if not found or source.status<>'open' then raise exception 'source_not_open_in_store';end if;
  if source.revision is distinct from (item#>>'{instructions,sourceRevision}')::integer then raise exception 'source_changed' using errcode='40001';end if;
  select value into requested from jsonb_array_elements(source.document->'lines') where value->>'id'=line_id::text;
  if not found or requested->>'kind'<>'custom' or requested->>'fulfilment'<>'Make' then raise exception 'line_not_make_demand';end if;
  if qty is null or qty<=0 or qty<>round(qty,3) or qty>production_unplanned_quantity(new.business_id,new.company_entity_id,source_id,requested)
  then raise exception 'demand_already_planned' using errcode='40001';end if;
  if public.sales_v2_quantity_unit(requested->>'unit') not in ('m','kg','g','l') and qty<>trunc(qty) then raise exception 'whole_order_pieces_required';end if;
  baseline:=coalesce((requested->>'invoiced')::numeric,0);
  insert into production_plan_allocations(id,business_id,business_group_id,company_entity_id,production_order_id,
   production_item_id,sales_order_id,sales_order_line_id,source_revision,quantity,invoiced_baseline,source_snapshot,created_by)
  values(md5(new.id::text||':'||(item->>'id'))::uuid,new.business_id,new.business_group_id,new.company_entity_id,new.id,
   (item->>'id')::uuid,source_id,line_id,source.revision,qty,baseline,
   requested||jsonb_build_object('customer',source.document->'customer','originalInstructions',item->'instructions'),new.created_by);
 end loop;
 return new;
end $function$
;
CREATE OR REPLACE FUNCTION public.production_record_worker_advance(p_business uuid, p_group uuid, p_actor uuid, p_entity uuid, p_worker uuid, p_operation uuid, p_hash text, p_amount numeric, p_date date, p_method text, p_reference text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare original operational_idempotency_keys; result jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,33));
 select * into original from operational_idempotency_keys where business_id=p_business
  and operation='production_workspace' and idempotency_key=p_operation::text;
 if found then
  if original.request_hash is distinct from p_hash then raise exception 'Operation identity reused with different inputs' using errcode='40001'; end if;
  return original.response_snapshot;
 end if;
 if p_amount is null or p_amount <= 0 or p_amount >= 1000000000000 or round(p_amount,2) <> p_amount
  or p_date is null or p_method not in ('Cash','UPI','Bank transfer','Cheque') or length(p_reference) > 160 then
  raise exception 'Review the advance amount, method, date and reference'; end if;
 if not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group)
 or not exists(select 1 from external_parties where id=p_worker and business_group_id=p_group
  and party_type in ('karigar','jobber','tailor','dyer','finisher','embroiderer','external_workshop')
  and coalesce(metadata->>'archived','false')<>'true' and coalesce(metadata->>'status','')<>'archived') then
  raise exception 'Choose an available worker in this business'; end if;
 insert into accounting_transactions (id, business_group_id, company_entity_id, transaction_type, related_entity_type,
  related_entity_id, transaction_date, amount, gst_fields, export_status, warning_status)
 values (p_operation,p_group,p_entity,'payment','production_worker_advance',p_worker,p_date,p_amount,
  jsonb_build_object('method',p_method,'reference',p_reference,'verification','staff_recorded','operation_id',p_operation),
  'not_exported','needs_review');
 insert into production_worker_advances(id,business_id,business_group_id,company_entity_id,worker_id,actor_id,amount,payment_date,method,reference)
 values(p_operation,p_business,p_group,p_entity,p_worker,p_actor,p_amount,p_date,p_method,p_reference);
 result:=jsonb_build_object('action','worker_advance','operationId',p_operation,'entity',p_entity,'workerId',p_worker,
  'amount',p_amount,'stockChanges','[]'::jsonb);
 insert into operational_idempotency_keys(business_id,operation,idempotency_key,request_hash,status,response_snapshot)
 values(p_business,'production_workspace',p_operation::text,p_hash,'committed',result);
 return result;
end $function$
;
CREATE OR REPLACE FUNCTION public.production_update_worker(p_business uuid, p_group uuid, p_entity uuid, p_id uuid, p_operation uuid, p_hash text, p_expected timestamp with time zone, p_patch jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare original operational_idempotency_keys; w external_parties; result jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,33));
 select * into original from operational_idempotency_keys where business_id=p_business and operation='production_workspace' and idempotency_key=p_operation::text;
 if found then if original.request_hash is distinct from p_hash then raise exception 'operation_payload_changed';end if;return original.response_snapshot;end if;
 if not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group) then raise exception 'Branch outside business';end if;
 select * into w from external_parties where id=p_id and business_group_id=p_group and party_type in('karigar','jobber','tailor','dyer','finisher','embroiderer','external_workshop') for update;
 if not found then raise exception 'Worker not found';end if;
 if w.updated_at is distinct from p_expected then raise exception 'Worker changed. Reopen details before saving.' using errcode='40001';end if;
 update external_parties set name=p_patch->>'name',phone=p_patch->>'phone',metadata=metadata||jsonb_build_object('workTypes',p_patch->'workTypes','defaultWorkType',p_patch->'workTypes'->>0,'archived',(p_patch->>'archived')::boolean),updated_at=clock_timestamp() where id=p_id returning * into w;
 result:=jsonb_build_object('worker',to_jsonb(w),'operationId',p_operation,'action','update_worker','entity',p_entity);
 insert into operational_idempotency_keys(business_id,operation,idempotency_key,request_hash,status,response_snapshot) values(p_business,'production_workspace',p_operation::text,p_hash,'committed',result);
 return result;
end $function$
;
CREATE OR REPLACE FUNCTION public.publish_garment_v1(p_id uuid, p_token uuid, p_key text, p_op text, p_status text, p_stages jsonb, p_output jsonb, p_error text DEFAULT NULL::text, p_profile_revision integer DEFAULT NULL::integer, p_profile_document jsonb DEFAULT NULL::jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare j visual_pipeline_runs; c capture_runs; profile clothing_profiles;
begin
 select * into j from visual_pipeline_runs where id=p_id and lease_protocol=1 for update;
 if not found or j.claim_token is distinct from p_token or j.job_key<>p_key then return false;end if;
 if j.published_ops->>p_op=p_token::text then return true;end if;
 if j.status<>'processing' or j.lease_until<=clock_timestamp() then return false;end if;
 if p_status not in ('processing','needs_review','failed') then raise exception 'Invalid publication';end if;
 if j.capture_run_id is not null then
  select * into c from capture_runs where id=j.capture_run_id and business_id=j.business_id for update;
  select * into profile from clothing_profiles where id=c.profile_id and business_id=j.business_id for update;
  if not found or profile.document->'assets' is distinct from j.job_input->'profileAssets'
   or profile.document->'components' is distinct from j.job_input->'components'
   or profile.document->'catalogue_kind' is distinct from j.job_input->'category' then
   update visual_pipeline_runs set status='failed',error='sources_changed',lease_until=null,completed_at=clock_timestamp() where id=j.id;
   update capture_runs set status='stale',stage='sources_changed' where id=c.id;
   return false;
  end if;
  if p_profile_document is not null then
   if not save_clothing_profile(j.business_id,profile.id,p_profile_revision,p_profile_document) then raise exception 'Profile revision conflict' using errcode='40001';end if;
  end if;
  update capture_runs set status=case p_status when 'needs_review' then 'completed' when 'failed' then 'failed' else 'processing' end,
   stage=case p_status when 'needs_review' then 'review_required' when 'failed' then 'retry_available' else 'analysing_details' end,
   result=jsonb_build_object('profileId',c.profile_id,'garmentJobId',j.id,'stages',p_stages),error=p_error,attempts=j.attempts,started_at=j.started_at,
   completed_at=case when p_status='processing' then null else clock_timestamp() end where id=c.id;
 end if;
 update visual_pipeline_runs set status=p_status,stages=p_stages,output=coalesce(p_output,output),error=p_error,
 published_ops=published_ops||jsonb_build_object(p_op,p_token::text),
 lease_until=case when p_status='processing' then lease_until else null end,
 completed_at=case when p_status='processing' then null else clock_timestamp() end,
 attempt_history=case when p_status='processing' then attempt_history else attempt_history||jsonb_build_array(jsonb_build_object('event',p_status,'attempt',attempts,'token',p_token,'at',clock_timestamp(),'error',p_error)) end
 where id=j.id;
 return true;
end $function$
;
CREATE OR REPLACE FUNCTION public.purchase_amount_correct(p_business uuid, p_group uuid, p_actor uuid, p_purchase uuid, p_event uuid, p_revision integer, p_source jsonb, p_request jsonb, p_value jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare p purchase_entries%rowtype;prior purchase_amount_adjustments%rowtype;doc jsonb;v_date date;delta numeric;next_revision integer;target text;
begin
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin','manager')) or not exists(select 1 from business_groups where id=p_group and (id=p_business or auth_business_id=p_business)) then raise exception 'not_authorised';end if;
 perform pg_advisory_xact_lock(hashtextextended('purchase-financial:'||p_event::text,2387));
 if exists(select 1 from purchase_financial_cancellations where id=p_event) then raise exception 'financial_request_cancelled_review_again';end if;
 select * into p from purchase_entries where id=p_purchase and business_group_id=p_group and status='confirmed' for update;
 if not found or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p.company_entity_id and (permissions->>'view'='false' or permissions->>'purchase_entry'='false')) then raise exception 'purchase_scope_denied';end if;
 select * into prior from purchase_amount_adjustments where id=p_event;
 if found then if prior.business_id<>p_business or prior.purchase_id<>p_purchase or prior.request<>p_request then raise exception 'adjustment_replay_conflict';end if;return to_jsonb(prior);end if;
 select document into doc from purchase_invoice_receipts where business_id=p_business and purchase_id=p.id;
 if doc is null or doc<>p_source then raise exception 'adjustment_source_changed';end if;
 select count(*)+1 into next_revision from purchase_amount_adjustments where purchase_id=p.id;
 if p_revision is distinct from next_revision-1 then raise exception 'adjustment_revision_conflict';end if;
 -- Mixed physical/financial corrections require an explicit source reconciliation,
 -- not a guessed reduction after goods have already been credited.
 
 if p_value->>'financialVersion' is distinct from (purchase_financial_state(p_business,p_group,p_actor,p.id)->>'version') then raise exception 'adjustment_financial_basis_changed' using errcode='40001';end if;
 if jsonb_typeof(p_value->'lineDeltas') is distinct from 'array' or (select round(sum((x->>'total')::numeric),2) from jsonb_array_elements(p_value->'lineDeltas')x) is distinct from (p_value->>'total')::numeric then raise exception 'invalid_adjustment_line_basis';end if;
 if jsonb_array_length(p_value->'lineDeltas')<>jsonb_array_length(doc->'lines') or (select count(*)<>count(distinct x->>'documentLineId') from jsonb_array_elements(p_value->'lineDeltas')x)
  or exists(select 1 from jsonb_array_elements(doc->'lines') with ordinality l(item,n)
    left join lateral (select x from jsonb_array_elements(p_value->'lineDeltas')x where x->>'documentLineId'=item->>'id') d on true
    where d.x is null or (d.x->>'quantity')::numeric is distinct from (item->>'qty')::numeric-coalesce((select sum(r.quantity) from purchase_returns r where r.purchase_entry_id=p.id and r.status='posted' and (r.metadata->>'sourceLine'=(select line_ids->>(l.n::int-1) from purchase_invoice_receipts where business_id=p_business and purchase_id=p.id) or (not r.metadata?'sourceLine' and r.product_id=(item->>'pid')::uuid))),0))
 then raise exception 'invalid_adjustment_kept_quantities';end if;
 
 v_date:=(p_request->>'date')::date;target:=p_request->>'target';delta:=(p_value->>'total')::numeric;
 if v_date is null or v_date<p.invoice_date or v_date>(select public.business_today(p.company_entity_id)) or length(trim(coalesce(p_request->>'reason','')))=0 or length(p_request->>'reason')>1000
  or target is distinct from p_value->>'target' or delta is null or delta=0 or delta<>round(delta,2)
  or delta<>((p_value->>'base')::numeric+(p_value->>'cgst')::numeric+(p_value->>'sgst')::numeric+(p_value->>'igst')::numeric+(p_value->>'other')::numeric)
  or (p_value->>'correctedValue')::numeric<0 or (p_value->>'correctedValue')::numeric is distinct from (p_request->>'value')::numeric then raise exception 'invalid_adjustment';end if;
 insert into purchase_amount_adjustments(id,business_id,purchase_id,actor_id,revision,target,original_value,corrected_value,total_delta,tax_snapshot,reason,accounting_date,source_document,request)
 values(p_event,p_business,p.id,p_actor,next_revision,target,(p_value->>'originalValue')::numeric,(p_value->>'correctedValue')::numeric,delta,p_value,p_request->>'reason',v_date,doc,p_request) returning * into prior;
 if not coalesce((select is_demo from business_groups where id=p_group),false) then
 insert into accounting_transactions(business_group_id,company_entity_id,transaction_type,related_entity_type,related_entity_id,transaction_date,amount,export_status,gst_fields)
 values(p_group,p.company_entity_id,case when delta<0 then 'debit_note' else 'credit_note' end,'purchase_amount_adjustment',p_event,v_date,abs(delta),'needs_attention',p_value);
 end if;
 return to_jsonb(prior);
end $function$
;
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
end $function$
;
CREATE OR REPLACE FUNCTION public.purchase_return_batch(p_business uuid, p_group uuid, p_actor uuid, p_purchase uuid, p_event uuid, p_date date, p_reason text, p_lines jsonb, p_demo boolean, p_basis jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare prior purchase_return_batches%rowtype;p purchase_entries%rowtype;line jsonb;result jsonb;results jsonb:='[]';request jsonb;ids text[]:='{}';operation uuid;basis jsonb;idx integer:=0;doc jsonb;
begin
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin','manager','purchase')) or not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business)) then raise exception 'not_authorised';end if;
 if p_event is null or p_date is null or length(trim(coalesce(p_reason,'')))=0 or length(p_reason)>2400 or jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)<1 or jsonb_array_length(p_lines)>150 then raise exception 'invalid_return_request';end if;
 request:=jsonb_build_array(p_purchase,p_date,p_reason,p_lines,p_demo,p_basis);
 perform pg_advisory_xact_lock(hashtextextended('purchase-return-batch:'||p_event::text,2387));
 select * into prior from purchase_return_batches where id=p_event;
 if found then
  if prior.business_id<>p_business or prior.purchase_id<>p_purchase or prior.request<>request then raise exception 'return_replay_conflict' using errcode='40001';end if;
  return prior.response;
 end if;
 if exists(select 1 from purchase_return_cancellations where id=p_event) then raise exception 'return_request_cancelled_review_again';end if;
 -- Match the installed committer's lock ordering, not row-before-table.
 lock table inventory_units,production_jobs,sales_visit_lines in share row exclusive mode;
 select * into p from purchase_entries where id=p_purchase and business_group_id=p_group for update;
 if not found then raise exception 'purchase_outside_business';end if;
 if exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p.company_entity_id and (permissions->>'view'='false' or permissions->>'purchase_entry'='false')) then raise exception 'branch_permission_denied';end if;
 if p_basis is not null then
  select document into doc from purchase_invoice_receipts where business_id=p_business and purchase_id=p.id;
  if doc is distinct from p_basis->'document' or jsonb_array_length(p_basis->'allocations')<>jsonb_array_length(p_lines) then raise exception 'return_source_changed';end if;
 end if;

 if p_basis is null then
  if exists(select 1 from purchase_amount_adjustments where purchase_id=p_purchase) then raise exception 'adjusted_purchase_requires_source_basis';end if;
 elsif p_basis->>'financialVersion' is distinct from (purchase_financial_state(p_business,p_group,p_actor,p.id)->>'version') then raise exception 'return_financial_basis_changed' using errcode='40001';end if;
  for line in select value from jsonb_array_elements(p_lines) loop
  if coalesce(line->>'operationId','')='' or line->>'operationId'=any(ids) or (line->>'quantity')::numeric<=0 or (line->>'quantity')::numeric<>round((line->>'quantity')::numeric,3) or line->>'requestHash' is null then raise exception 'invalid_return_allocation';end if;
  ids:=array_append(ids,line->>'operationId');operation:=md5(p_event::text||':'||(line->>'operationId'))::uuid;
  basis:=p_basis->'allocations'->idx;idx:=idx+1;
    if (line->'unitIds') is distinct from (basis #> '{source,unitIds}') then raise exception 'return_unit_selection_changed'; end if;
  
  if p_basis is not null then
   if not exists(select 1 from purchase_line_items where id=(basis->>'sourceLine')::uuid and purchase_entry_id=p.id and product_id=(line->>'productId')::uuid)
    or basis->>'sourceLine' is distinct from line->>'sourceLine'
    or basis->>'colour' is distinct from line->>'colour' or basis->>'size' is distinct from line->>'size'
    or (basis->>'total')::numeric is distinct from (line->>'credit')::numeric then raise exception 'return_source_changed';end if;
   if (select coalesce(sum(quantity),0) from purchase_returns where purchase_entry_id=p.id and status='posted' and (metadata->>'sourceLine'=basis->>'sourceLine' or (product_id=(line->>'productId')::uuid and not metadata?'sourceLine'))) is distinct from (basis->>'returnedBefore')::numeric then raise exception 'return_source_changed';end if;
  end if;
  perform set_config('threadflo.purchase_return_basis',coalesce(basis::text,''),true);
  result:=bridge_commit_purchase_return(p_business,p_group,p_actor,(line->>'productId')::uuid,(line->>'location')::uuid,p.company_entity_id,(line->>'quantity')::numeric,p_purchase,p.supplier_id,p_reason,(line->>'credit')::numeric,p_demo,p_date,operation,line->>'requestHash');
  results:=results||jsonb_build_array(result);
 end loop;
 perform set_config('threadflo.purchase_return_basis','',true);
 result:=jsonb_build_object('id',p_event,'purchaseId',p_purchase,'returns',results,'clientHash',p_basis->>'clientHash');
 insert into purchase_return_batches(id,business_id,purchase_id,actor_id,request,response) values(p_event,p_business,p_purchase,p_actor,request,result);
 return result;
end $function$
;
CREATE OR REPLACE FUNCTION public.sales_allocate_return_finance(p_business uuid, p_group uuid, p_entity uuid, p_actor uuid, p_visit uuid, p_event uuid, p_due numeric, p_review jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v public.sales_visits;e public.sales_visit_events;r public.sales_return_resolutions;
 total_now numeric;reduction numeric;excess_now numeric;used numeric:=0;prior_target numeric:=0;target numeric;part numeric;
 lines_now jsonb:='[]';result jsonb;
begin
 perform public.customer_master_scope(p_business,p_group,p_entity,p_actor);
 select * into v from public.sales_visits where id=p_visit and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity and status='confirmed' for update;
 if not found or p_due is null or p_due<0 or p_due is distinct from public.sales_v2_due(p_visit) then raise exception 'return_financial_source_changed';end if;
 select * into e from public.sales_visit_events where id=p_event and visit_id=p_visit and business_id=p_business and actor_id=p_actor and kind='return';
 if not found or not exists(select 1 from public.user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin','manager')) then raise exception 'return_financial_scope_denied' using errcode='42501';end if;
 if exists(select 1 from public.sales_return_financial_allocations where event_id=p_event) then raise exception 'return_financial_allocation_exists';end if;
 select sum(amount) into total_now from public.sales_return_resolutions where event_id=p_event and visit_id=p_visit;
 if total_now is null or total_now<0 or total_now<>round(total_now,2) then raise exception 'return_financial_rows_required';end if;
 reduction:=least(p_due,total_now);excess_now:=total_now-reduction;
 if e.payload->>'outcome'='Exchange' and p_due>0 then raise exception 'mixed_unpaid_exchange_requires_review';end if;
 if e.payload->>'outcome'='Balance adjustment' and excess_now>0 then raise exception 'return_exceeds_unpaid_balance';end if;
 -- The employee must review the new split, not merely assert a capability flag.
 if p_due>0 and v.paid>0 and total_now>0 then
  if jsonb_typeof(p_review) is distinct from 'object' or p_review->>'version' is distinct from '1'
   or p_review->'dueBefore' is distinct from to_jsonb(p_due)
   or p_review->'returnValue' is distinct from to_jsonb(total_now)
   or p_review->'balanceReduction' is distinct from to_jsonb(reduction)
   or p_review->'excess' is distinct from to_jsonb(excess_now) then raise exception 'review_return_balance_allocation' using errcode='40001';end if;
 end if;
 -- Payments were never assigned to an arbitrary physical piece. Distribute the
 -- event's excess proportionally in paise, with stable cumulative rounding.
 for r in select * from public.sales_return_resolutions where event_id=p_event and visit_id=p_visit order by line_id,id loop
  used:=used+r.amount;target:=case when total_now=0 then 0 else round(excess_now*used/total_now,2) end;part:=target-prior_target;prior_target:=target;
  lines_now:=lines_now||jsonb_build_array(jsonb_build_object('resolutionId',r.id,'lineId',r.line_id,'amount',r.amount,'balanceReduction',r.amount-part,'excess',part));
  if e.payload->>'outcome' in ('Store credit','Exchange') then update public.sales_return_resolutions set credit_remaining=part where id=r.id;end if;
 end loop;
 if prior_target<>excess_now then raise exception 'return_allocation_conservation';end if;
 insert into public.sales_return_financial_allocations(event_id,business_id,company_entity_id,visit_id,due_before,return_value,balance_reduction,excess,lines,created_by)
 values(p_event,p_business,p_entity,p_visit,p_due,total_now,reduction,excess_now,lines_now,p_actor);
 result:=jsonb_build_object('version',1,'dueBefore',p_due,'returnValue',total_now,'balanceReduction',reduction,'excess',excess_now,'lines',lines_now);
 return result;
end $function$
;
CREATE OR REPLACE FUNCTION public.sales_order_before_v2_fulfilment(p_business uuid, p_group uuid, p_actor uuid, p_entity uuid, p_operation uuid, p_action text, p_document jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare previous sales_order_operations; current_order sales_orders; customer customers; item jsonb; old_item jsonb;
 req jsonb; result jsonb; doc jsonb; items jsonb:='[]'; order_id uuid; rev integer; actor_role text;
 qty numeric; rate numeric; billed numeric; cancelled numeric; instruction_rev integer;
begin
 select role into actor_role from user_profiles where user_id=p_actor and business_id=p_business;
 if actor_role is null or actor_role not in ('owner','admin','manager','sales') then raise exception 'order_scope_denied';end if;
 if not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business))
 or not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group)
 or (actor_role='sales' and not exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and permissions->>'view'='true' and coalesce(permissions->>'sales_entry','true')<>'false' and coalesce(permissions->>'browse_sale_products','true')<>'false')) then raise exception 'order_scope_denied';end if;
 if p_operation is null or p_action is null or p_action not in ('save','cancel') or p_document is null then raise exception 'invalid_order_request';end if;
 req:=jsonb_build_object('entity',p_entity,'action',p_action,'document',p_document);
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,89));
 select * into previous from sales_order_operations where business_id=p_business and operation_id=p_operation;
 if found then
  if previous.actor_id<>p_actor or previous.request<>req then raise exception 'order_operation_changed' using errcode='40001';end if;
  return previous.result;
 end if;
 order_id:=(p_document->>'id')::uuid;rev:=(p_document->>'revision')::integer;
 if order_id is null or rev is null or rev<0 or p_document->>'entity' is distinct from p_entity::text then raise exception 'invalid_order_identity';end if;
 perform pg_advisory_xact_lock(hashtextextended(order_id::text,89));
 select * into current_order from sales_orders where id=order_id for update;
 if found then
  if current_order.business_id<>p_business or current_order.company_entity_id<>p_entity then raise exception 'order_scope_denied';end if;
  if current_order.revision<>rev then raise exception 'order_revision_changed' using errcode='40001';end if;
  if current_order.status<>'open' then raise exception 'order_not_open';end if;
 elsif rev<>0 or p_action='cancel' then raise exception 'order_missing';end if;
 if p_action='cancel' then
  -- Cancelling unbilled demand never cancels or deletes an issued invoice.
  for item in select value from jsonb_array_elements(current_order.document->'lines') loop
   items:=items||jsonb_build_array(item||jsonb_build_object('cancelled',(item->>'quantity')::numeric-(item->>'invoiced')::numeric));
  end loop;
  doc:=current_order.document||jsonb_build_object('revision',rev+1,'status','cancelled','lines',items);
 else
  select * into customer from customers where id=(p_document->'customer'->>'id')::uuid and business_group_id=p_group;
  if not found or length(trim(coalesce(customer.name,'')))=0 then raise exception 'order_customer_required';end if;
  if coalesce(p_document->>'neededBy','')<>'' then perform (p_document->>'neededBy')::date;end if;
  if jsonb_typeof(p_document->'lines') is distinct from 'array' or jsonb_array_length(p_document->'lines') not between 1 and 100 then raise exception 'invalid_order_lines';end if;
  if exists(select 1 from jsonb_array_elements(p_document->'lines') l group by l->>'id' having count(*)>1) then raise exception 'duplicate_order_line';end if;
  -- Dropping prior demand must be an explicit cancellation, not an edit side effect.
  if current_order.id is not null and exists(select 1 from jsonb_array_elements(current_order.document->'lines') old where not exists(select 1 from jsonb_array_elements(p_document->'lines') fresh where fresh->>'id'=old->>'id')) then raise exception 'cancel_order_line_explicitly';end if;
  for item in select value from jsonb_array_elements(p_document->'lines') loop
   if nullif(item->>'id','') is null then raise exception 'invalid_order_line';end if;
   perform (item->>'id')::uuid;
   qty:=(item->>'quantity')::numeric;rate:=(item->>'estimatedRate')::numeric;
   if qty is null or qty::text in ('NaN','Infinity','-Infinity') or qty<=0 or qty>1000000 or round(qty,3)<>qty
    or rate is null or rate::text in ('NaN','Infinity','-Infinity') or rate<0 or rate>100000000 or round(rate,2)<>rate
    or length(trim(coalesce(item->>'name',''))) not between 1 and 500 or length(trim(coalesce(item->>'unit',''))) not between 1 and 20
    or length(coalesce(item->>'code',''))>100 or length(coalesce(item->>'colour',''))>100 or length(coalesce(item->>'instructions',''))>10000 then raise exception 'invalid_order_line';end if;
   if public.sales_v2_quantity_unit(item->>'unit') not in ('m','kg','g','l') and trunc(qty)<>qty then raise exception 'whole_order_pieces_required';end if;
   if item->>'kind' is null or item->>'kind' not in ('ready','custom')
    or (item->>'kind'='ready' and (nullif(item->>'productId','') is null or item->>'fulfilment' is distinct from 'Ready'))
    or (item->>'kind'='custom' and (item->>'fulfilment' is null or item->>'fulfilment' not in ('Make','Source','Later'))) then raise exception 'invalid_order_fulfilment';end if;
   if nullif(item->>'productId','') is not null and not exists(select 1 from products where id=(item->>'productId')::uuid and business_group_id=p_group) then raise exception 'order_product_outside_business';end if;
   select value into old_item from jsonb_array_elements(coalesce(current_order.document->'lines','[]')) where value->>'id'=item->>'id';
   billed:=coalesce((old_item->>'invoiced')::numeric,0);cancelled:=coalesce((old_item->>'cancelled')::numeric,0);
   if qty<billed+cancelled then raise exception 'order_below_committed_quantity';end if;
   if billed>0 and ((old_item->>'productId') is distinct from (item->>'productId') or (old_item->>'kind') is distinct from (item->>'kind') or (old_item->>'unit') is distinct from (item->>'unit')) then raise exception 'invoiced_order_identity_locked';end if;
   instruction_rev:=case when old_item is null then 1 else coalesce((old_item->>'instructionVersion')::integer,1)+case when (old_item->>'instructions' is distinct from coalesce(item->>'instructions','') or coalesce(old_item->>'colour','') is distinct from coalesce(item->>'colour','') or coalesce(old_item->>'size','') is distinct from coalesce(item->>'size','') or old_item->>'code' is distinct from coalesce(item->>'code','') or coalesce(old_item->'referenceAssets','[]'::jsonb) is distinct from coalesce(item->'referenceAssets','[]'::jsonb) or coalesce(old_item->'attachments','[]'::jsonb) is distinct from coalesce(item->'attachments','[]'::jsonb)) then 1 else 0 end end;
   items:=items||jsonb_build_array(jsonb_build_object('id',item->>'id','kind',item->>'kind','productId',nullif(item->>'productId',''),'name',trim(item->>'name'),'code',coalesce(item->>'code',''),'colour',coalesce(item->>'colour',''),'size',coalesce(item->>'size',''),'referenceAssets',coalesce(item->'referenceAssets','[]'::jsonb),'attachments',coalesce(item->'attachments','[]'::jsonb),'quantity',qty,'unit',item->>'unit','estimatedRate',rate,'fulfilment',item->>'fulfilment','instructions',coalesce(item->>'instructions',''),'instructionVersion',instruction_rev,'invoiced',billed,'cancelled',cancelled));
  end loop;
  doc:=jsonb_build_object('id',order_id,'entity',p_entity,'reference',coalesce(current_order.reference,'SO/'||upper(replace(order_id::text,'-',''))),'revision',rev+1,'status','open','customer',jsonb_build_object('id',customer.id,'name',customer.name,'phone',coalesce(customer.phone,'')),'neededBy',coalesce(p_document->>'neededBy',''),'lines',items);
 end if;
 insert into sales_orders(id,business_id,business_group_id,company_entity_id,customer_id,reference,revision,status,document,created_by)
 values(order_id,p_business,p_group,p_entity,(doc->'customer'->>'id')::uuid,doc->>'reference',rev+1,doc->>'status',doc,p_actor)
 on conflict(id) do update set customer_id=excluded.customer_id,revision=excluded.revision,status=excluded.status,document=excluded.document,updated_at=clock_timestamp();
 insert into sales_order_revisions(order_id,revision,operation_id,actor_id,action,document) values(order_id,rev+1,p_operation,p_actor,p_action,doc);
 result:=jsonb_build_object('order',doc,'operation',p_operation);
 insert into sales_order_operations(business_id,operation_id,actor_id,request,result) values(p_business,p_operation,p_actor,req,result);
 return result;
end $function$
;
CREATE OR REPLACE FUNCTION public.sales_refund_before_v2_documents(p_business uuid, p_group uuid, p_entity uuid, p_actor uuid, p_visit uuid, p_payable uuid, p_operation uuid, p_revision integer, p_payments jsonb, p_date date, p_demo boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare v sales_visits; obligation sales_refund_payables; prior sales_refund_payment_operations; request jsonb; result jsonb;
 payment jsonb; total numeric:=0; amount_now numeric; receipt uuid; event uuid; ordinal integer:=0; receipt_ids jsonb:='[]'; actor_role text; today date:=(now() at time zone 'Asia/Kolkata')::date;
begin
 perform customer_master_scope(p_business,p_group,p_entity,p_actor);
 select role into actor_role from user_profiles where business_id=p_business and user_id=p_actor;
 if actor_role not in ('owner','admin','manager') then raise exception 'refund_scope_denied' using errcode='42501';end if;
 if p_operation is null then raise exception 'refund_operation_required';end if;
 request:=jsonb_build_object('actor',p_actor,'entity',p_entity,'visit',p_visit,'payable',p_payable,'revision',p_revision,'payments',p_payments,'date',p_date);
 perform pg_advisory_xact_lock(hashtextextended(p_operation::text,34));
 select * into prior from sales_refund_payment_operations where id=p_operation;
 if found then
  if prior.business_id<>p_business or prior.payable_id<>p_payable or prior.request_snapshot is distinct from request then raise exception 'refund_payload_changed' using errcode='40001';end if;
  return prior.result_snapshot;
 end if;
 -- Same visit lock/order as the existing Sales command. Settlement never runs
 -- the physical-return branch and never changes the immutable issued document.
 perform pg_advisory_xact_lock(hashtextextended(p_visit::text,0));
 select * into v from sales_visits where id=p_visit and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity and status='confirmed' for update;
 if not found then raise exception 'refund_source_not_found' using errcode='P0002';end if;
 select * into obligation from sales_refund_payables where id=p_payable and business_id=p_business and visit_id=p_visit and company_entity_id=p_entity for update;
 if not found then raise exception 'refund_payable_not_found' using errcode='P0002';end if;
 if p_revision is null or p_revision<>obligation.revision then raise exception 'refund_changed' using errcode='40001';end if;
 if p_date is null or p_date>today or p_date<coalesce(nullif(v.document#>>'{document,h,date}','')::date,v.created_at::date) then raise exception 'invalid_refund_date';end if;
 if p_date<obligation.accounting_date then raise exception 'refund_date_before_return';end if;
 if p_date<today and actor_role not in ('owner','admin') then raise exception 'refund_backdate_not_authorised' using errcode='42501';end if;
 if jsonb_typeof(p_payments) is distinct from 'array' or jsonb_array_length(p_payments) not between 1 and 4 then raise exception 'invalid_refund_payments';end if;
 for payment in select value from jsonb_array_elements(p_payments) loop
  if coalesce(payment->>'method','') not in ('Cash','UPI','Card','Bank transfer') or coalesce(payment->>'amount','')!~'^[0-9]+(\.[0-9]{1,2})?$' or length(coalesce(payment->>'reference',''))>200 then raise exception 'invalid_refund_payments';end if;
  amount_now:=(payment->>'amount')::numeric;
  if amount_now<=0 or amount_now>999999999999.99 then raise exception 'invalid_refund_payments';end if;
  total:=total+amount_now;
 end loop;
 if total>obligation.amount-obligation.paid then raise exception 'refund_exceeds_payable';end if;
 insert into sales_visit_events(id,visit_id,business_id,kind,payload,actor_id,request_hash)
 values(p_operation,p_visit,p_business,'refund_settlement',jsonb_build_object('refundPayable',p_payable,'payments',p_payments,'accountingDate',p_date),p_actor,md5(request::text));
 for payment in select value from jsonb_array_elements(p_payments) loop
  ordinal:=ordinal+1;event:=md5(p_operation::text||':refund:'||ordinal::text)::uuid;
  insert into sales_visit_events(id,visit_id,business_id,kind,payload,actor_id,request_hash)
  values(event,p_visit,p_business,'refund_payment',jsonb_build_object('parentOperation',p_operation,'refundPayable',p_payable,'refundMethod',payment->>'method','refundReference',coalesce(payment->>'reference',''),'accountingDate',p_date),p_actor,md5(request::text||ordinal::text));
  insert into sales_receipts(visit_id,event_id,amount,mode,status) values(p_visit,event,(payment->>'amount')::numeric,'Refund','staff_recorded') returning id into receipt;
  receipt_ids:=receipt_ids||jsonb_build_array(receipt);
  if not p_demo then
   insert into accounting_transactions(business_group_id,company_entity_id,transaction_type,related_entity_type,related_entity_id,transaction_date,amount,export_status,gst_fields)
   values(p_group,p_entity,'refund','sales_receipt',receipt,p_date,(payment->>'amount')::numeric,'not_exported',jsonb_build_object('originalSale',v.sale_id,'visit',p_visit,'refundPayable',p_payable,'verification','staff_recorded','method',payment->>'method'));
  end if;
 end loop;
 update sales_refund_payables set paid=paid+total,revision=revision+1 where id=p_payable returning * into obligation;
 update sales_visits set revision=revision+1,updated_at=now() where id=p_visit;
 result:=jsonb_build_object('payable',to_jsonb(obligation)||jsonb_build_object('remaining',obligation.amount-obligation.paid),'receiptIds',receipt_ids);
 insert into sales_refund_payment_operations(id,business_id,payable_id,request_snapshot,result_snapshot) values(p_operation,p_business,p_payable,request,result);
 update sales_visit_events set result_snapshot=result where id=p_operation;
 return result;
end $function$
;
CREATE OR REPLACE FUNCTION public.sales_refund_obligation(p_business uuid, p_group uuid, p_actor uuid, p_visit uuid, p_event uuid, p_amount numeric, p_method text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare v sales_visits; original sales_visit_events; expected numeric; prior sales_refund_payables;
begin
 select * into v from sales_visits where id=p_visit and business_id=p_business and business_group_id=p_group;
 if not found then raise exception 'refund_scope_denied' using errcode='42501';end if;
 perform customer_master_scope(p_business,p_group,v.company_entity_id,p_actor);
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin','manager')) then raise exception 'refund_scope_denied' using errcode='42501';end if;
 select * into original from sales_visit_events where id=p_event and visit_id=p_visit and business_id=p_business and kind='return';
 if not found or original.payload->>'refundPayableVersion' is distinct from '1' or original.payload->>'outcome' is distinct from 'Refund' then raise exception 'refund_original_required';end if;
 select coalesce((select a.excess from public.sales_return_financial_allocations a where a.event_id=p_event and a.visit_id=p_visit and a.business_id=p_business and a.company_entity_id=v.company_entity_id),sum(amount)) into expected from sales_return_resolutions where visit_id=p_visit and event_id=p_event and outcome='Refund';
 if p_amount=0 and expected=0 then return;end if; if p_amount is null or p_amount<=0 or p_amount is distinct from expected or p_method is null or p_method not in ('Cash','UPI','Card','Bank transfer') then raise exception 'invalid_refund_obligation';end if;
 select * into prior from sales_refund_payables where id=p_event;
 if found then
  if prior.business_id<>p_business or prior.visit_id<>p_visit or prior.amount<>p_amount or prior.planned_method<>p_method then raise exception 'refund_payload_changed' using errcode='40001';end if;
  return;
 end if;
 insert into sales_refund_payables(id,business_id,business_group_id,company_entity_id,visit_id,customer_id,amount,planned_method,accounting_date)
 values(p_event,p_business,p_group,v.company_entity_id,p_visit,v.customer_id,p_amount,p_method,coalesce(nullif(original.payload->>'accountingDate','')::date,original.created_at::date));
end $function$
;
CREATE OR REPLACE FUNCTION public.sales_v2_adjust_amount(p_business uuid, p_group uuid, p_entity uuid, p_actor uuid, p_visit uuid, p_operation uuid, p_request jsonb, p_preview jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare source sales_visits;previous sales_visit_events;prior sales_amount_adjustments;request jsonb;result jsonb;actor_role text;
 amount_now numeric;due_now numeric;balance_now numeric;refund_now numeric;date_now date;original jsonb;latest jsonb;line jsonb;source_line sales_visit_lines;
 settlement text;method text;serial integer;fy integer;reference_now text;tax_year integer;refund_event uuid;
begin
 perform customer_master_scope(p_business,p_group,p_entity,p_actor);
 select role into actor_role from user_profiles where business_id=p_business and user_id=p_actor;
 if actor_role not in ('owner','admin') or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and permissions->>'sales_amount_correction'='false')
 then raise exception 'amount_correction_permission_required' using errcode='42501';end if;
 if p_operation is null then raise exception 'sales_operation_required';end if;
 request:=jsonb_build_object('actor',p_actor,'entity',p_entity,'request',p_request,'preview',p_preview);
 perform pg_advisory_xact_lock(hashtextextended(p_operation::text,34));
 select * into previous from sales_visit_events where id=p_operation;
 if found then
  if previous.business_id<>p_business or previous.visit_id<>p_visit or previous.actor_id<>p_actor or previous.payload is distinct from request then raise exception 'operation_payload_changed' using errcode='40001';end if;
  return previous.result_snapshot;
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_visit::text,0));
 select * into source from sales_visits where id=p_visit and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity and status='confirmed' for update;
 if not found then raise exception 'issued_invoice_required';end if;
 if source.revision is distinct from (p_request->>'revision')::integer then raise exception 'revision_conflict' using errcode='40001';end if;
 if source.returned<>0 and p_preview->>'retainedBasisVersion' is distinct from '1' then raise exception 'retained_unit_basis_required';end if;
 original:=source.document#>'{document,taxSnapshot}';
 if original->>'version' is distinct from 'gst-in-v1' then raise exception 'original_reviewed_tax_required';end if;
 date_now:=(p_request->>'date')::date;
 if date_now is null or date_now<(original->>'date')::date or date_now>(now() at time zone 'Asia/Kolkata')::date then raise exception 'invalid_adjustment_date';end if;
 tax_year:=extract(year from (original->>'taxDate')::date)::integer-case when extract(month from (original->>'taxDate')::date)<4 then 1 else 0 end;
 if date_now>make_date(tax_year+1,11,30) or p_request#>>'{legalReview,annualReturnNotFiled}' is distinct from 'true'
  or p_request#>>'{legalReview,taxEligibilityReviewed}' is distinct from 'true' or p_request#>>'{legalReview,recipientTaxReviewed}' is distinct from 'true'
 then raise exception 'credit_note_eligibility_review_required';end if;
 if length(trim(coalesce(p_request->>'reason',''))) not between 3 and 2000 then raise exception 'adjustment_reason_required';end if;
 select * into prior from sales_amount_adjustments where visit_id=p_visit order by source_revision desc limit 1;
 latest:=coalesce(prior.snapshot->'revised',original);
 if p_preview->'original' is distinct from latest or p_preview#>>'{revised,version}' is distinct from 'gst-in-v1'
  or ((p_preview->'revised')-'totals'-'lines'-'summary') is distinct from (latest-'totals'-'lines'-'summary')
 then raise exception 'original_tax_snapshot_changed' using errcode='40001';end if;
 
 if p_preview->>'retainedBasisVersion'='1' then
  if jsonb_typeof(p_preview->'allocations') is distinct from 'array' or jsonb_array_length(p_preview->'allocations')<>(select count(*) from public.sales_visit_lines where visit_id=p_visit)
    or (select count(distinct value->>'lineId') from jsonb_array_elements(p_preview->'allocations'))<>jsonb_array_length(p_preview->'allocations') then raise exception 'invalid_retained_allocations';end if;
  if exists(select 1 from jsonb_array_elements(public.sales_v2_remaining_basis(p_business,p_group,p_entity,p_actor,p_visit)) b
   where not exists(select 1 from jsonb_array_elements(p_preview->'allocations') a where a->>'lineId'=b->>'lineId' and a->'before'=b->'components'
    and (a->>'quantity')::numeric=(b->>'kept')::numeric and (a->>'returned')::numeric=(b->>'returned')::numeric)) then raise exception 'retained_invoice_basis_changed' using errcode='40001';end if;
  if exists(select 1 from jsonb_array_elements(p_preview->'allocations') a
    join public.sales_visit_lines l on l.visit_id=p_visit and l.id=(a->>'lineId')::uuid
    cross join unnest(array['amount','taxable','cgst','sgst','utgst','igst','reverseCharge']) f
    where (a->'delta'->>f)::numeric is distinct from round(((public.sales_v2_tax_components(latest,l.id)->>f)::numeric-(public.sales_v2_tax_components(p_preview->'revised',l.id)->>f)::numeric)*(l.quantity-l.returned)/l.quantity)
     or (a->'after'->>f)::numeric is distinct from (a->'before'->>f)::numeric-(a->'delta'->>f)::numeric
     or (a->'after'->>f)::numeric<0) then raise exception 'invalid_retained_tax_allocation';end if;
  select sum((a#>>'{delta,amount}')::numeric)/100 into amount_now from jsonb_array_elements(p_preview->'allocations') a;
 else
  amount_now:=((latest#>>'{totals,payable}')::numeric-(p_preview#>>'{revised,totals,payable}')::numeric)/100; end if;
 if amount_now is null or amount_now<=0 or amount_now>source.total-source.returned-sales_v2_adjusted_amount(p_visit) or amount_now is distinct from (p_preview->>'amount')::numeric then raise exception 'positive_price_reduction_required';end if;
 if jsonb_typeof(p_preview->'lines') is distinct from 'array' or jsonb_array_length(p_preview->'lines') not between 1 and 150 then raise exception 'adjustment_lines_required';end if;
 for line in select value from jsonb_array_elements(p_preview->'lines') loop
  select * into source_line from sales_visit_lines where visit_id=p_visit and id=(line->>'lineId')::uuid;
  if not found or (source_line.quantity-case when p_preview->>'retainedBasisVersion'='1' then source_line.returned else 0 end) is distinct from (line->>'quantity')::numeric or source_line.quantity=source_line.returned
   or (line->>'newPrice')::numeric<0 or (line->>'newPrice')::numeric>(line->>'oldPrice')::numeric
   or not exists(select 1 from jsonb_array_elements(latest->'lines') t where t->>'id'=line->>'lineId')
  then raise exception 'invalid_adjustment_line';end if;
 end loop;
 due_now:=sales_v2_due(p_visit);balance_now:=round(least(amount_now,due_now),2);refund_now:=round(amount_now-balance_now,2);
 settlement:=p_request->>'settlement';method:=coalesce(p_request->>'method','Cash');
 if refund_now=0 then settlement:='Balance adjustment';
 elsif settlement is null or settlement not in ('Refund later','Store credit','Refund paid') then raise exception 'adjustment_settlement_required';end if;
 if settlement='Store credit' and source.customer_id is null then raise exception 'identified_customer_required_for_credit';end if;
 if settlement='Refund paid' and (method not in ('Cash','UPI','Bank transfer','Card') or jsonb_typeof(p_request->'paymentReference') is distinct from 'string' or length(p_request->>'paymentReference')>200
  or p_request->>'paymentSent' is distinct from 'true') then raise exception 'verify_actual_refund_payment';end if;
 fy:=extract(year from date_now)::integer-case when extract(month from date_now)<4 then 1 else 0 end;
 insert into sales_v2_document_sequences values(p_business,p_entity,'ADJ',fy,1)
 on conflict(business_id,company_entity_id,kind,fiscal_year) do update set last_number=sales_v2_document_sequences.last_number+1 returning last_number into serial;
 reference_now:='ADJ/'||to_char(make_date(fy,4,1),'YY')||to_char(make_date(fy+1,3,31),'YY')||'/'||lpad(serial::text,6,'0');
 insert into sales_visit_events(id,visit_id,business_id,kind,payload,actor_id,request_hash) values(p_operation,p_visit,p_business,'amount_correction',request,p_actor,md5(request::text));
 insert into sales_amount_adjustments(id,business_id,business_group_id,company_entity_id,visit_id,source_revision,customer_id,amount,balance_reduction,reference,accounting_date,reason,settlement,snapshot,created_by)
 values(p_operation,p_business,p_group,p_entity,p_visit,source.revision,source.customer_id,amount_now,balance_now,reference_now,date_now,trim(p_request->>'reason'),settlement,p_preview,p_actor);
 if settlement='Store credit' then
  insert into sales_adjustment_credit_grants(id,business_id,company_entity_id,customer_id,amount) values(p_operation,p_business,p_entity,source.customer_id,refund_now);
 elsif refund_now>0 then
  insert into sales_refund_payables(id,business_id,business_group_id,company_entity_id,visit_id,customer_id,amount,planned_method,accounting_date)
  values(p_operation,p_business,p_group,p_entity,p_visit,source.customer_id,refund_now,method,date_now);
  if settlement='Refund paid' then
   refund_event:=md5(p_operation::text||':actual-payment')::uuid;
   perform sales_refund_payment_command(p_business,p_group,p_entity,p_actor,p_visit,p_operation,refund_event,1,
    jsonb_build_array(jsonb_build_object('method',method,'amount',refund_now,'reference',p_request->>'paymentReference')),date_now,false);
  end if;
 end if;
 insert into accounting_transactions(business_group_id,company_entity_id,transaction_type,related_entity_type,related_entity_id,transaction_date,amount,export_status,gst_fields)
 values(p_group,p_entity,'credit_note','sales_amount_adjustment',p_operation,date_now,amount_now,'not_exported',jsonb_build_object('originalSale',source.sale_id,'originalVisit',p_visit,'taxDifference',p_preview,'legalReview',p_request->'legalReview','settlement',settlement));
 update sales_visits set revision=revision+1,updated_at=now() where id=p_visit;
 result:=jsonb_build_object('id',p_operation,'reference',reference_now,'amount',amount_now,'settlement',settlement,'refundDue',case when settlement='Refund later' then refund_now else 0 end,
  'creditIssued',case when settlement='Store credit' then refund_now else 0 end,'balanceDue',sales_v2_due(p_visit));
 update sales_visit_events set result_snapshot=result where id=p_operation;
 perform public.sales_capture_store_credit_document(p_business,p_group,p_entity,p_actor,p_visit,p_operation,'adjustment');
 return result;
end $function$
;
CREATE OR REPLACE FUNCTION public.sales_visit_before_v2_fulfilment(p_business uuid, p_group uuid, p_actor uuid, p_id uuid, p_revision integer, p_event uuid, p_action text, p_document jsonb, p_payload jsonb, p_financial jsonb, p_demo boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare source sales_visits;previous sales_visit_events;entity uuid;grant_row sales_adjustment_credit_grants;credit jsonb;requested numeric;available numeric;
 credit_total numeric:=0;return_credit_total numeric:=0;payments numeric:=0;result jsonb;selected_grant uuid;customer uuid;return_credit record;credit_amounts jsonb:='{}';
begin
 entity:=coalesce(nullif(p_document#>>'{document,h,company_entity_id}','')::uuid,(select company_entity_id from sales_visits where id=p_id and business_id=p_business));
 perform customer_master_scope(p_business,p_group,entity,p_actor);
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin','manager','sales')) then raise exception 'sales_scope_denied';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_event::text,34));
 select * into previous from sales_visit_events where id=p_event;
 if found then
  if previous.business_id<>p_business or previous.visit_id<>p_id or previous.actor_id<>p_actor or previous.request_hash is distinct from p_payload->>'requestHash' then raise exception 'operation_payload_changed';end if;
  return previous.result_snapshot;
 end if;

 if p_action='handover' and p_payload ? 'handover' then
  if jsonb_typeof(p_payload->'handover') is distinct from 'object'
   or p_payload#>>'{handover,version}' is distinct from '1'
   or jsonb_typeof(p_payload#>'{handover,version}') is distinct from 'number'
   or jsonb_typeof(p_payload#>'{handover,method}') is distinct from 'string'
   or length(p_payload#>>'{handover,method}')>100
   or length(btrim(p_payload#>>'{handover,method}')) not between 1 and 100
   or jsonb_typeof(p_payload#>'{handover,recipient}') is distinct from 'string'
   or length(p_payload#>>'{handover,recipient}')>200
   or length(btrim(p_payload#>>'{handover,recipient}')) not between 1 and 200
   or jsonb_typeof(p_payload->'lines') is distinct from 'array'
   or jsonb_array_length(p_payload->'lines') not between 1 and 150
   or (select count(distinct value->>'id') from jsonb_array_elements(p_payload->'lines'))<>jsonb_array_length(p_payload->'lines')
   or exists(select 1 from jsonb_array_elements(p_payload->'lines') line where jsonb_typeof(line->'quantity') is distinct from 'number' or (line->>'quantity')::numeric<=0 or (line->>'quantity')::numeric<>round((line->>'quantity')::numeric,3))
  then raise exception 'verify_physical_handover_details';end if;
  if p_payload->'handover' ? 'orderId' and (
    not exists(select 1 from public.sales_orders o where o.id::text=p_payload#>>'{handover,orderId}' and o.business_id=p_business and o.business_group_id=p_group and o.company_entity_id=entity)
    or exists(select 1 from jsonb_array_elements(p_payload->'lines') item where not exists(
      select 1 from public.sales_order_invoice_allocations a where a.invoice_line_id::text=item->>'id' and a.visit_id=p_id
       and a.order_id::text=p_payload#>>'{handover,orderId}' and a.business_id=p_business and a.company_entity_id=entity)))
   then raise exception 'handover_original_order_items_required';end if;
 end if;
 if p_action='payment' then
  perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));
  select * into source from sales_visits where id=p_id and business_id=p_business and company_entity_id=entity for update;
  select coalesce(sum((value->>'amount')::numeric),0) into payments from jsonb_array_elements(coalesce(p_payload->'payments','[]'));
  if payments>sales_v2_due(p_id) then raise exception 'payment_exceeds_corrected_balance';end if;
 elsif p_action='return' and sales_v2_adjusted_amount(p_id)>0 then perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));
 elsif p_action='confirm' and jsonb_array_length(coalesce(p_payload->'creditAllocations','[]'))>0 then
  if jsonb_array_length(coalesce(p_payload->'creditIds','[]'))>0 or jsonb_array_length(coalesce(p_payload->'adjustmentCredits','[]'))>0 or p_document ? 'exchange' then raise exception 'credit_paths_cannot_mix';end if;
  customer:=nullif(p_document#>>'{document,h,party}','')::uuid;
  if customer is null then raise exception 'identified_customer_required_for_credit';end if;
  if jsonb_array_length(p_payload->'creditAllocations')>100 or
   (select count(distinct value->>'id') from jsonb_array_elements(p_payload->'creditAllocations'))<>jsonb_array_length(p_payload->'creditAllocations') then raise exception 'duplicate_credit_allocation';end if;
  p_payload:=p_payload||jsonb_build_object('creditIds','[]'::jsonb,'adjustmentCredits','[]'::jsonb);
  -- Stable order across both kinds prevents deadlock and serialises spending.
  for credit in select value from jsonb_array_elements(p_payload->'creditAllocations') order by value->>'id' loop
   requested:=(credit->>'amount')::numeric;
   if requested is null or requested<=0 or requested<>round(requested,2) then raise exception 'invalid_credit_amount';end if;
   if credit->>'kind'='return' then
    select r.*,v.company_entity_id,v.customer_id,v.business_id into return_credit from sales_return_resolutions r join sales_visits v on v.id=r.visit_id
     where r.id=(credit->>'id')::uuid and r.outcome='Store credit' for update of r;
    if not found or return_credit.business_id is distinct from p_business or return_credit.company_entity_id is distinct from entity or return_credit.customer_id is distinct from customer or return_credit.credit_remaining<requested then raise exception 'credit_already_spent';end if;
    return_credit_total:=return_credit_total+requested;
    credit_amounts:=credit_amounts||jsonb_build_object(credit->>'id',requested);
    p_payload:=jsonb_set(p_payload,'{creditIds}',(p_payload->'creditIds')||jsonb_build_array(credit->>'id'));
   elsif credit->>'kind'='adjustment' then
    p_payload:=jsonb_set(p_payload,'{adjustmentCredits}',(p_payload->'adjustmentCredits')||jsonb_build_array(credit));
   
   elsif credit->>'kind'='advance' then
    perform 1 from public.sales_advance_resolutions g where g.id=(credit->>'id')::uuid and g.kind='credit' and g.business_id=p_business and g.company_entity_id=entity and g.customer_id=customer for update;
    if not found then raise exception 'credit_unavailable';end if;
    select g.amount-coalesce((select sum(x.amount) from public.sales_advance_credit_allocations x where x.grant_id=g.id),0) into available from public.sales_advance_resolutions g where g.id=(credit->>'id')::uuid;
    if requested>available then raise exception 'credit_already_spent';end if;
    credit_total:=credit_total+requested;
   else raise exception 'invalid_credit_kind';end if;
 
  end loop;
  p_payload:=p_payload||jsonb_build_object('creditAmounts',credit_amounts);
 end if;
 if p_action='confirm' and jsonb_array_length(coalesce(p_payload->'adjustmentCredits','[]'))>0 then
  customer:=nullif(p_document#>>'{document,h,party}','')::uuid;
  if customer is null then raise exception 'identified_customer_required_for_credit';end if;
  if (select count(distinct value->>'id') from jsonb_array_elements(p_payload->'adjustmentCredits'))<>jsonb_array_length(p_payload->'adjustmentCredits') then raise exception 'duplicate_credit_allocation';end if;
  for selected_grant in select (value->>'id')::uuid from jsonb_array_elements(p_payload->'adjustmentCredits') order by 1 loop
   select * into grant_row from sales_adjustment_credit_grants where id=selected_grant and business_id=p_business and company_entity_id=entity and customer_id=customer for update;
   if not found then raise exception 'credit_unavailable';end if;
   select value into credit from jsonb_array_elements(p_payload->'adjustmentCredits') where value->>'id'=selected_grant::text;
   requested:=(credit->>'amount')::numeric;
   select grant_row.amount-coalesce(sum(amount),0) into available from sales_adjustment_credit_allocations where grant_id=grant_row.id;
   if requested is null or requested<=0 or requested<>round(requested,2) or requested>available then raise exception 'credit_already_spent';end if;
   credit_total:=credit_total+requested;
  end loop;
  select coalesce(sum((value->>'amount')::numeric),0) into payments from jsonb_array_elements(coalesce(p_payload->'payments','[]'));
 end if;
 if p_action='confirm' and (credit_total>0 or return_credit_total>0 or coalesce((p_payload->>'advanceAmount')::numeric,0)>0) then
  select coalesce(sum((value->>'amount')::numeric),0) into payments from jsonb_array_elements(coalesce(p_payload->'payments','[]'));
  if payments+credit_total+return_credit_total+coalesce((p_payload->>'advanceAmount')::numeric,0)>(p_financial->>'net')::numeric then raise exception 'credit_exceeds_invoice';end if;
  if payments+credit_total+return_credit_total+coalesce((p_payload->>'advanceAmount')::numeric,0)=(p_financial->>'net')::numeric then p_payload:=p_payload||jsonb_build_object('allowCredit',true);end if;
 end if;
 result:=sales_visit_before_v2_finance(p_business,p_group,p_actor,p_id,p_revision,p_event,p_action,p_document,p_payload,p_financial,p_demo);
 if p_action='return' and p_payload ? 'actualRefund' then
  if p_payload->>'refundPayableVersion' is distinct from '1' or p_payload->>'outcome' is distinct from 'Refund'
   or p_payload#>>'{actualRefund,sent}' is distinct from 'true' or jsonb_typeof(p_payload#>'{actualRefund,reference}') is distinct from 'string' or length(p_payload#>>'{actualRefund,reference}')>200
  then raise exception 'verify_actual_refund_payment';end if;
  -- Payment and physical return either both commit or both roll back. The
  -- existing deferred-payable ledger remains the only refund cash source.
  if exists(select 1 from public.sales_return_financial_allocations a where a.event_id=p_event and a.visit_id=p_id and a.business_id=p_business and a.company_entity_id=entity and a.excess=0) then raise exception 'no_refund_due_review_return' using errcode='40001';end if;
  perform sales_refund_payment_command(p_business,p_group,entity,p_actor,p_id,p_event,md5(p_event::text||':actual-payment')::uuid,1,
   jsonb_build_array(jsonb_build_object('method',p_payload->>'refundMethod','amount',(select amount from sales_refund_payables where id=p_event),'reference',p_payload#>>'{actualRefund,reference}')),
   coalesce(nullif(p_payload->>'accountingDate','')::date,(now() at time zone 'Asia/Kolkata')::date),p_demo);
  select to_jsonb(v) into result from sales_visits v where id=p_id;
  update sales_visit_events set result_snapshot=result where id=p_event;
 end if;
 if p_action='return' then perform public.sales_capture_return_document(p_business,p_group,p_actor,p_id,p_event,p_payload);end if;
 if credit_total>0 then
  for credit in select value from jsonb_array_elements(p_payload->'adjustmentCredits') loop
   insert into sales_adjustment_credit_allocations(id,grant_id,visit_id,event_id,amount)
   values(md5(p_event::text||':'||(credit->>'id'))::uuid,(credit->>'id')::uuid,p_id,p_event,(credit->>'amount')::numeric);
  end loop;

  for credit in select value from jsonb_array_elements(p_payload->'creditAllocations') where value->>'kind'='advance' loop
   insert into public.sales_advance_credit_allocations(id,grant_id,visit_id,event_id,amount,accounting_date,snapshot)
   values(md5(p_event::text||':'||(credit->>'id'))::uuid,(credit->>'id')::uuid,p_id,p_event,(credit->>'amount')::numeric,(p_document#>>'{document,h,date}')::date,
    jsonb_build_object('invoice',(select document#>>'{document,h,issued_invoice_number}' from public.sales_visits where id=p_id),'items',coalesce((select jsonb_agg(jsonb_build_object('name',l.snapshot->>'name','code',l.snapshot->>'code','colour',coalesce(l.snapshot->>'pieceColour',''),'size',coalesce(l.snapshot->>'pieceSize',''),'quantity',l.quantity,'unit',l.snapshot->>'unit') order by l.id) from public.sales_visit_lines l where l.visit_id=p_id),'[]')));
  end loop;
   insert into sales_receipts(visit_id,event_id,amount,mode,status) values(p_id,p_event,credit_total,'Return credit','allocated');
  update sales_visits set paid=paid+credit_total where id=p_id returning to_jsonb(sales_visits.*) into result;
  update sales_visit_events set result_snapshot=result where id=p_event;
 end if;
 if p_action='confirm' then perform public.sales_capture_store_credit_allocations(p_business,p_group,p_actor,p_id,p_event,p_payload);end if;
 if p_action='confirm' then perform public.sales_capture_checkout_collection(p_business,p_group,p_actor,p_id,p_event,p_payload);end if;
 return result;
end $function$
;
CREATE OR REPLACE FUNCTION public.save_production_order(p_business uuid, p_group uuid, p_entity uuid, p_actor uuid, p_operation uuid, p_hash text, p_document jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare prior operational_idempotency_keys; current_order production_orders; result jsonb; order_id uuid; source_id uuid; rev integer;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,81));
 select * into prior from operational_idempotency_keys where business_id=p_business and operation='production_order' and idempotency_key=p_operation::text for update;
 if found then
  if prior.request_hash is distinct from p_hash then raise exception 'operation_payload_changed' using errcode='40001';end if;
  return prior.response_snapshot;
 end if;
 if not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group)
 or not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business))
 then raise exception 'outside_business';end if;
 order_id:=(p_document->>'id')::uuid;rev:=(p_document->>'revision')::integer;source_id:=nullif(p_document->>'sourceVisitId','')::uuid;
 if p_document->>'entity' is distinct from p_entity::text then raise exception 'outside_store';end if;
 perform pg_advisory_xact_lock(hashtextextended(order_id::text,81));
 -- Source conversion is unique across operation IDs, not just double-clicks.
 if source_id is not null then
  perform pg_advisory_xact_lock(hashtextextended(source_id::text,81));
  perform 1 from sales_visits where id=source_id and business_id=p_business and company_entity_id=p_entity for share;
  if not found then raise exception 'source_outside_store';end if;
  select * into current_order from production_orders where business_id=p_business and company_entity_id=p_entity and source_visit_id=source_id;
  if found and current_order.id<>order_id then
   result:=jsonb_build_object('order',current_order.document,'operationId',p_operation,'reused',true);
   insert into operational_idempotency_keys(business_id,operation,idempotency_key,request_hash,status,response_snapshot) values(p_business,'production_order',p_operation::text,p_hash,'committed',result);
   return result;
  end if;
 end if;
 select * into current_order from production_orders where id=order_id for update;
 if found then
  if current_order.business_id<>p_business or current_order.company_entity_id<>p_entity then raise exception 'outside_store';end if;
  if current_order.revision<>rev then raise exception 'order_revision_conflict' using errcode='40001';end if;
  if current_order.source_visit_id is distinct from source_id then raise exception 'source_immutable';end if;
  if current_order.document->>'reference' is distinct from p_document->>'reference' then raise exception 'reference_immutable';end if;
 elsif rev<>0 then raise exception 'order_missing' using errcode='40001';end if;
 if jsonb_array_length(p_document->'items') not between 1 and 100 then raise exception 'invalid_items';end if;
 result:=jsonb_build_object('order',p_document||jsonb_build_object('revision',rev+1),'operationId',p_operation);
 insert into production_orders(id,business_id,business_group_id,company_entity_id,source_visit_id,document,revision,created_by)
 values(order_id,p_business,p_group,p_entity,source_id,result->'order',rev+1,p_actor)
 on conflict(id) do update set document=excluded.document,revision=excluded.revision,updated_at=clock_timestamp();
 insert into operational_idempotency_keys(business_id,operation,idempotency_key,request_hash,status,response_snapshot)
 values(p_business,'production_order',p_operation::text,p_hash,'committed',result);
 return result;
end $function$
;
CREATE OR REPLACE FUNCTION public.set_capture_selection(p_business uuid, p_user uuid, p_target text, p_revision integer, p_manifest jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare current_row capture_selections;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_user::text||p_target,32));
 select * into current_row from capture_selections where business_id=p_business and user_id=p_user and target_key=p_target for update;
 if found then
  if current_row.manifest=p_manifest then return current_row.revision;end if;
  if current_row.revision<>p_revision then raise exception 'Source selection changed' using errcode='40001';end if;
  update capture_selections set manifest=p_manifest,revision=revision+1,updated_at=clock_timestamp() where business_id=p_business and user_id=p_user and target_key=p_target returning * into current_row;
 else
  if p_revision<>0 then raise exception 'Source selection changed' using errcode='40001';end if;
  insert into capture_selections(business_id,user_id,target_key,manifest) values(p_business,p_user,p_target,p_manifest) returning * into current_row;
 end if;
 return current_row.revision;
end $function$
;
notify pgrst, 'reload schema';
commit;
