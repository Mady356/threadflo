begin;
-- C01–C06 / 2774:6079. Append-only communication, never a stock or money event.
create table public.production_order_revisions (
 id uuid primary key default gen_random_uuid(), order_id uuid not null references public.production_orders(id),
 business_id uuid not null references public.businesses(id), company_entity_id uuid not null references public.company_entities(id),
 revision integer not null, before_document jsonb not null, after_document jsonb not null,
 actor_id uuid not null, created_at timestamptz not null default now(), unique(order_id,revision)
);
create table public.production_change_requests (
 id uuid primary key, order_id uuid not null references public.production_orders(id), job_id uuid not null references public.production_jobs(id),
 business_id uuid not null references public.businesses(id), company_entity_id uuid not null references public.company_entities(id),
 worker_id uuid not null references public.external_parties(id), item_id uuid not null, revision integer not null,
 original_instructions text not null, instructions text not null check(length(trim(instructions)) between 1 and 10000),
 reason text not null check(length(trim(reason)) between 1 and 2000), pieces jsonb not null check(jsonb_array_length(pieces) between 1 and 100),
 requested_by uuid not null, created_at timestamptz not null default now(), unique(job_id,revision)
);
create table public.production_change_responses (
 request_id uuid primary key references public.production_change_requests(id), accepted boolean not null,
 method text not null check(length(trim(method)) between 1 and 120), note text not null check(length(trim(note)) between 1 and 2000),
 recorded_by uuid not null, created_at timestamptz not null default now()
);
create table public.production_change_reissues (
 request_id uuid not null references public.production_change_requests(id), piece_barcode text not null,
 job_id uuid not null references public.production_jobs(id), created_at timestamptz not null default now(),
 primary key(request_id,piece_barcode,job_id)
);
create index production_changes_order on public.production_change_requests(business_id,company_entity_id,order_id,created_at,id);
create index production_changes_job on public.production_change_requests(job_id,revision);
create index production_changes_pieces on public.production_change_requests using gin(pieces jsonb_path_ops);
alter table public.production_order_revisions enable row level security;
alter table public.production_change_requests enable row level security;
alter table public.production_change_responses enable row level security;
alter table public.production_change_reissues enable row level security;
revoke all on public.production_order_revisions,public.production_change_requests,public.production_change_responses,public.production_change_reissues from public,anon,authenticated;
grant select,insert on public.production_order_revisions,public.production_change_requests,public.production_change_responses,public.production_change_reissues to service_role;

create function public.production_amendment_scope(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid)
returns void language plpgsql stable security invoker set search_path='' as $$
declare actor_role text;
begin
 select role into actor_role from public.user_profiles where user_id=p_actor and business_id=p_business;
 if actor_role is null or actor_role not in ('owner','admin','manager','production')
  or not exists(select 1 from public.business_groups where id=p_group and (id=p_business or auth_business_id=p_business))
  or not exists(select 1 from public.company_entities where id=p_entity and business_group_id=p_group)
  or exists(select 1 from public.entity_access where user_id=p_actor and company_entity_id=p_entity and (permissions->>'view'='false' or permissions->>'job_issue'='false'))
  or actor_role='production' and not exists(select 1 from public.entity_access where user_id=p_actor and company_entity_id=p_entity and permissions->>'view'='true')
 then raise exception 'amendment_scope_denied' using errcode='42501';end if;
end $$;

-- A garment count is proved by original same-item barcode identities, not by
-- converting fabric metres into a guessed number of garments. Reissued original
-- barcodes count once across sequential stages. Ambiguous legacy/raw work locks
-- the original planned item until its allocation can be explicitly established.
create function public.production_order_edit_items(p_order uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 with original as (
  select p.id,p.business_group_id,p.company_entity_id,i
  from public.production_orders p cross join lateral jsonb_array_elements(p.document->'items') i where p.id=p_order
 ), handed as (
  select o.i->>'id' item_id,m,s.barcode,
   (m->>'unit'=o.i->>'unit' and m->>'productId'=o.i->>'productId' and (m->>'quantity')::numeric=1 and nullif(s.barcode,'') is not null and s.metadata->>'physicalIdentityVersion'='1') exact
  from original o join public.production_jobs j on j.business_group_id=o.business_group_id and j.company_entity_id=o.company_entity_id and j.workspace->>'status' in ('active','completed')
  cross join lateral jsonb_array_elements(coalesce(j.workspace->'orderGroups','[]')) g
  cross join lateral jsonb_array_elements(coalesce(j.workspace->'inputs','[]')) m
  left join public.inventory_units s on s.id=(m->>'stockId')::uuid
  where g->>'orderId'=o.id::text and (m->>'orderGroupId'=g->>'id' or nullif(m->>'orderGroupId','') is null)
   and (m->>'orderItemId'=o.i->>'id' or nullif(m->>'orderItemId','') is null)
 ), counts as (
  select o.i,coalesce(bool_or(not coalesce(h.exact,false)) filter(where h.item_id is not null),false) ambiguous,
   count(distinct h.barcode) filter(where h.exact) issued
  from original o left join handed h on h.item_id=o.i->>'id' group by o.i
 ) select coalesce(jsonb_agg(jsonb_build_object('id',i->>'id','issued',case when ambiguous then (i->>'quantity')::numeric else issued end,
  'unissued',case when ambiguous then 0 else greatest(0,(i->>'quantity')::numeric-issued) end,'ambiguous',ambiguous)),'[]') from counts;
$$;

create function public.production_order_amendment_context(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_order uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare plan public.production_orders; jobs jsonb; requests jsonb;
begin
 perform public.production_amendment_scope(p_business,p_group,p_entity,p_actor);
 select * into plan from public.production_orders where id=p_order and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity;
 if not found then raise exception 'amendment_order_unavailable' using errcode='42501';end if;
 if (select count(*) from public.production_jobs j where j.business_group_id=p_group and j.company_entity_id=p_entity and j.workspace->>'status' in ('active','completed') and j.workspace->'orderGroups' @> jsonb_build_array(jsonb_build_object('orderId',p_order)))>100
  or (select count(*) from public.production_change_requests where order_id=p_order)>500
 then raise exception 'amendment_history_requires_paging';end if;
 select coalesce(jsonb_agg(row order by row->>'issuedAt',row->>'id'),'[]') into jobs from (
  select jsonb_build_object('id',j.id,'reference',j.workspace->>'reference','revision',j.workspace_revision,
   'worker',j.workspace->>'worker','workerName',w.name,'process',j.workspace->>'process','status',j.workspace->>'status','issuedAt',coalesce(j.workspace->>'issueDate',j.workspace->>'createdAt'),
   'groupId',g->>'id','items',coalesce((select jsonb_agg(jsonb_build_object('id',i->>'id','description',i->>'description','instructions',i#>>'{instructions,text}','quantity',i->'quantity','unit',i->>'unit')) from jsonb_array_elements(g#>'{snapshot,items}') i where exists(select 1 from jsonb_array_elements(j.workspace->'inputs') m where m->>'orderGroupId'=g->>'id' and m->>'orderItemId'=i->>'id')),'[]'),
   'pieces',coalesce((select jsonb_agg(jsonb_build_object('stockId',s.id,'barcode',s.barcode,'itemId',m->>'orderItemId','code',s.sku,
    'changeBlocked',case when exists(select 1 from public.production_change_requests r join public.production_change_responses a on a.request_id=r.id and not a.accepted where r.job_id=j.id and r.pieces @> jsonb_build_array(jsonb_build_object('barcode',s.barcode))) then 'return_required'
      when exists(select 1 from public.production_change_requests r left join public.production_change_responses a on a.request_id=r.id where r.job_id=j.id and a.request_id is null and r.pieces @> jsonb_build_array(jsonb_build_object('barcode',s.barcode))) then 'pending' else null end) order by s.barcode)
    from jsonb_array_elements(coalesce(j.workspace->'inputs','[]')) m join public.inventory_units s on s.id=(m->>'stockId')::uuid
    where m->>'orderGroupId'=g->>'id' and s.company_entity_id=p_entity and s.status='in_production' and s.quantity=1 and s.metadata->>'physicalIdentityVersion'='1'
     and s.metadata->>'productionJob'=j.id::text and nullif(s.barcode,'') is not null
     and exists(select 1 from jsonb_array_elements(g#>'{snapshot,items}') i where i->>'id'=m->>'orderItemId' and i->>'productId'=m->>'productId' and i->>'unit'=m->>'unit')),'[]')) row
  from public.production_jobs j cross join lateral jsonb_array_elements(coalesce(j.workspace->'orderGroups','[]')) g
  join public.external_parties w on w.id=(j.workspace->>'worker')::uuid and w.business_group_id=p_group
  where j.business_group_id=p_group and j.company_entity_id=p_entity and j.workspace->>'status' in ('active','completed') and g->>'orderId'=p_order::text
 ) scoped;
 select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'orderId',r.order_id,'jobId',r.job_id,'itemId',r.item_id,'worker',r.worker_id,
  'revision',r.revision,'originalInstructions',r.original_instructions,'instructions',r.instructions,'reason',r.reason,'pieces',r.pieces,
  'requestedAt',r.created_at,'requestedBy',r.requested_by,'staffName',u.full_name,'response',case when a.request_id is null then null else jsonb_build_object('accepted',a.accepted,'method',a.method,'note',a.note,'recordedAt',a.created_at,'recordedBy',a.recorded_by,'staffName',v.full_name) end)
  order by r.created_at,r.id),'[]') into requests
 from public.production_change_requests r left join public.production_change_responses a on a.request_id=r.id
 left join public.user_profiles u on u.user_id=r.requested_by and u.business_id=p_business
 left join public.user_profiles v on v.user_id=a.recorded_by and v.business_id=p_business where r.order_id=p_order;
 return jsonb_build_object('version',1,'order',plan.document,'items',public.production_order_edit_items(p_order),'issues',jobs,'requests',requests);
end $$;

create function public.commit_production_order_amendment(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_operation uuid,p_request jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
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
end $$;

-- All write paths, including legacy save/revise, retain issued historical work.
create function public.guard_production_amendment_history() returns trigger language plpgsql security invoker set search_path='' as $$
begin raise exception 'production_revision_history_immutable';end $$;
create trigger production_revision_immutable before update or delete on public.production_order_revisions for each row execute function public.guard_production_amendment_history();
create trigger production_request_immutable before update or delete on public.production_change_requests for each row execute function public.guard_production_amendment_history();
create trigger production_response_immutable before update or delete on public.production_change_responses for each row execute function public.guard_production_amendment_history();
create trigger production_reissue_immutable before update or delete on public.production_change_reissues for each row execute function public.guard_production_amendment_history();

create function public.guard_production_issued_instructions() returns trigger language plpgsql security invoker set search_path='' as $$
declare old_row jsonb; current_row jsonb;
begin
 if old.workspace->>'status' in ('active','completed') then
  if (old.workspace-'revision'-'due'-'notes'-'outputs'-'rate'-'paid'-'status'-'completedAt'-'inputs'-'receiptId'-'finalizedAt'-'costSummary') is distinct from (new.workspace-'revision'-'due'-'notes'-'outputs'-'rate'-'paid'-'status'-'completedAt'-'inputs'-'receiptId'-'finalizedAt'-'costSummary') then raise exception 'issued_instructions_locked_use_request_change' using errcode='40001';end if;
  for old_row in select value from jsonb_array_elements(old.workspace->'inputs') loop
   select value into current_row from jsonb_array_elements(new.workspace->'inputs') where value->>'id'=old_row->>'id';
   if (old_row-'used'-'unused'-'scrap'-'loss'-'short') is distinct from (current_row-'used'-'unused'-'scrap'-'loss'-'short') then raise exception 'issued_garment_identity_and_quantity_locked' using errcode='40001';end if;
  end loop;
 end if;
 return new;
end $$;
create trigger production_issued_instructions_locked before update on public.production_jobs for each row execute function public.guard_production_issued_instructions();

create function public.audit_production_order_edit() returns trigger language plpgsql security invoker set search_path='' as $$
declare actor uuid;
begin
 if exists(select 1 from public.production_jobs j where j.company_entity_id=old.company_entity_id and j.business_group_id=old.business_group_id and j.workspace->>'status' in ('active','completed') and j.workspace->'orderGroups' @> jsonb_build_array(jsonb_build_object('orderId',old.id)))
  then
  actor:=nullif(current_setting('threadflo.production_edit_actor',true),'')::uuid;
  if actor is null then raise exception 'use_protected_order_edit';end if;
 end if;
 return new;
end $$;
create trigger production_order_edit_history before update on public.production_orders for each row execute function public.audit_production_order_edit();

-- The physical engine already requires eligible boutique stock for every new
-- handover. Also prove the original rejection's recorded return and retain the
-- link on subsequent issues. Acknowledgement itself never returns a piece.
create function public.link_production_rejected_reissue() returns trigger language plpgsql security invoker set search_path='' as $$
declare link record;
begin
 if new.workspace->>'status'='active' and (tg_op='INSERT' or old.workspace->>'status'='draft') then
  for link in select distinct r.id request_id,r.job_id original_job,s.barcode,s.metadata
   from jsonb_array_elements(new.workspace->'inputs') m join public.inventory_units s on s.id=(m->>'stockId')::uuid
   join public.production_change_requests r on r.company_entity_id=new.company_entity_id and r.job_id<>new.id and r.pieces @> jsonb_build_array(jsonb_build_object('barcode',s.barcode))
   join public.production_change_responses a on a.request_id=r.id and not a.accepted loop
   if not exists(select 1 from public.inventory_units s where s.barcode=link.barcode and s.metadata->>'returnedFromJob'=link.original_job::text)
    or not exists(select 1 from public.job_receive_records where job_id=link.original_job)
   then raise exception 'rejected_piece_must_return_to_boutique';end if;
   insert into public.production_change_reissues(request_id,piece_barcode,job_id) values(link.request_id,link.barcode,new.id);
  end loop;
 end if;
 return new;
end $$;
create trigger production_rejected_reissue after insert or update on public.production_jobs for each row execute function public.link_production_rejected_reissue();
revoke all on function public.link_production_rejected_reissue() from public,anon,authenticated;
grant execute on function public.link_production_rejected_reissue() to service_role;

revoke all on function public.production_amendment_scope(uuid,uuid,uuid,uuid),public.production_order_edit_items(uuid),public.production_order_amendment_context(uuid,uuid,uuid,uuid,uuid),public.commit_production_order_amendment(uuid,uuid,uuid,uuid,uuid,jsonb),public.guard_production_amendment_history(),public.guard_production_issued_instructions(),public.audit_production_order_edit() from public,anon,authenticated;
grant execute on function public.production_amendment_scope(uuid,uuid,uuid,uuid),public.production_order_edit_items(uuid),public.production_order_amendment_context(uuid,uuid,uuid,uuid,uuid),public.commit_production_order_amendment(uuid,uuid,uuid,uuid,uuid,jsonb),public.guard_production_amendment_history(),public.guard_production_issued_instructions(),public.audit_production_order_edit() to service_role;
notify pgrst,'reload schema';
commit;
