begin;
-- ADV01–29: a funding transfer is NOT another cash receipt. Original rows
-- retain their immutable identity/amount/method/reference/date and default to
-- receipt; newly created children explicitly carry the original root trace.
alter table public.sales_order_advances
 add column funding_kind text not null default 'receipt' check(funding_kind in ('receipt','transfer')),
 add column root_advance_id uuid references public.sales_order_advances(id),
 add column funding_snapshot jsonb,
 add constraint sales_advance_funding_kind_source check(
  (funding_kind='receipt' and root_advance_id is null and funding_snapshot is null)
  or(funding_kind='transfer' and root_advance_id is not null and root_advance_id<>id and jsonb_typeof(funding_snapshot)='object'));
create table public.sales_advance_management_operations(
 id uuid primary key,business_id uuid not null references public.businesses(id),business_group_id uuid not null references public.business_groups(id),
 company_entity_id uuid not null references public.company_entities(id),order_id uuid not null references public.sales_orders(id),
 actor_id uuid not null,request_snapshot jsonb not null,action text not null check(action in ('refund_due','refund_paid','refund_payment','transfer')),
 amount numeric(14,2) not null check(amount>0),accounting_date date not null,source_snapshot jsonb not null,
 created_at timestamptz not null default now()
);
create table public.sales_advance_management_results(
 operation_id uuid primary key references public.sales_advance_management_operations(id),result_snapshot jsonb not null
);
create table public.sales_advance_transfers(
 id uuid primary key,operation_id uuid not null references public.sales_advance_management_operations(id),
 source_advance_id uuid not null references public.sales_order_advances(id),target_advance_id uuid not null unique references public.sales_order_advances(id),
 root_advance_id uuid not null references public.sales_order_advances(id),source_order_id uuid not null references public.sales_orders(id),target_order_id uuid not null references public.sales_orders(id),
 amount numeric(14,2) not null check(amount>0),snapshot jsonb not null,created_at timestamptz not null default now(),
 check(source_order_id<>target_order_id and source_advance_id<>target_advance_id and target_advance_id<>root_advance_id)
);
create index sales_advance_transfers_source on public.sales_advance_transfers(source_advance_id,id);
create index sales_advance_transfers_target on public.sales_advance_transfers(target_order_id,operation_id);
create table public.sales_advance_management_parts(
 operation_id uuid not null references public.sales_advance_management_operations(id),ordinal integer not null check(ordinal>0),
 source_advance_id uuid not null references public.sales_order_advances(id),amount numeric(14,2) not null check(amount>0),
 resolution_id uuid references public.sales_advance_resolutions(id),payment_id uuid references public.sales_advance_refund_payments(id),
 transfer_id uuid references public.sales_advance_transfers(id),primary key(operation_id,ordinal),
 check((resolution_id is not null and transfer_id is null) or(resolution_id is null and payment_id is null and transfer_id is not null))
);
create index sales_advance_management_parts_resolution on public.sales_advance_management_parts(resolution_id,operation_id);
create index sales_advance_management_parts_payment on public.sales_advance_management_parts(payment_id);
do $$declare t text;begin
 foreach t in array array['sales_advance_management_operations','sales_advance_management_results','sales_advance_transfers','sales_advance_management_parts'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated,service_role',t);
  execute format('grant select on public.%I to service_role',t);
  execute format('create trigger %I before update or delete on public.%I for each row execute function public.sales_aftercare_document_reject_mutation()',t||'_immutable',t);
 end loop;
end $$;
create or replace function public.sales_advance_available(p_advance uuid) returns numeric
language sql stable security invoker set search_path='' as $$
 select a.amount-coalesce((select sum(x.amount) from public.sales_order_advance_allocations x where x.advance_id=a.id),0)
  -coalesce((select sum(r.amount) from public.sales_advance_resolutions r where r.advance_id=a.id),0)
  -coalesce((select sum(t.amount) from public.sales_advance_transfers t where t.source_advance_id=a.id),0)
 from public.sales_order_advances a where a.id=p_advance
$$;

-- Explicitly distinguish transferred funding in every prior received/cash
-- projection. Availability still includes the child funding once, net of its
-- outgoing edges. Never post another accounting or cash event for a transfer.
do $$declare d text;name text;anchor text;matched integer:=0;begin
 for name in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'party_account%' loop
  select pg_get_functiondef(name::regprocedure) into d;
  anchor:='select coalesce(sum(a.amount),0),coalesce(sum(public.sales_advance_available(a.id)),0) into received,unapplied';
  if position(anchor in d)>0 then execute replace(d,anchor,'select coalesce(sum(case when a.funding_kind=''receipt'' then a.amount else 0 end),0),coalesce(sum(public.sales_advance_available(a.id)),0) into received,unapplied');matched:=matched+1;end if;
 end loop;
 if matched<>1 then raise exception 'advance_transfer_cash_projection_anchor_missing';end if;
 select pg_get_functiondef('public.sales_v2_advance_aftercare_state(uuid,uuid,uuid,uuid,uuid,integer)'::regprocedure) into d;
 anchor:='''received'',coalesce((select sum(a.amount) from public.sales_order_advances a where a.order_id=p_order),0),';
 if position(anchor in d)=0 then raise exception 'advance_transfer_state_cash_anchor_missing';end if;
 d:=replace(d,anchor,'''received'',coalesce((select sum(a.amount) from public.sales_order_advances a where a.order_id=p_order and a.funding_kind=''receipt''),0),''fundingVersion'',1,''transferIn'',coalesce((select sum(t.amount) from public.sales_advance_transfers t where t.target_order_id=p_order),0),''transferOut'',coalesce((select sum(t.amount) from public.sales_advance_transfers t where t.source_order_id=p_order),0),');
 execute d;
 select pg_get_functiondef('public.sales_v2_order_advance_page(uuid,uuid,uuid,uuid,uuid,integer)'::regprocedure) into d;
 anchor:='select a.id,''received''::text kind,a.amount,a.amount delta';
 if position(anchor in d)=0 then raise exception 'advance_transfer_legacy_ledger_event_anchor_missing';end if;
 d:=replace(d,anchor,'select a.id,(case when a.funding_kind=''receipt'' then ''received'' else ''transfer_in'' end)::text kind,a.amount,a.amount delta');
 anchor:='''received'',coalesce((select sum(amount) from receipts),0),';
 if position(anchor in d)=0 then raise exception 'advance_transfer_legacy_ledger_cash_anchor_missing';end if;
 d:=replace(d,anchor,'''received'',coalesce((select sum(amount) from receipts where funding_kind=''receipt''),0),''fundingVersion'',1,''transferIn'',coalesce((select sum(t.amount) from public.sales_advance_transfers t where t.target_order_id=p_order),0),''transferOut'',coalesce((select sum(t.amount) from public.sales_advance_transfers t where t.source_order_id=p_order),0),');
 anchor:='union all select r.id,r.kind,r.amount,-r.amount,r.created_at,r.accounting_date::text,null,coalesce(r.reference,''Refund due''),null from public.sales_advance_resolutions r where r.order_id=p_order and r.business_id=p_business and r.company_entity_id=p_entity';
 if (length(d)-length(replace(d,anchor,'')))/length(anchor)<>1 then raise exception 'advance_transfer_legacy_ledger_delta_anchor_missing';end if;
 d:=replace(d,anchor,anchor||E'\n  union all select t.id,''transfer_out'',t.amount,-t.amount,t.created_at,a.accounting_date::text,null,''Transfer'',null from public.sales_advance_transfers t join public.sales_order_advances a on a.id=t.source_advance_id where t.source_order_id=p_order');
 execute d;
end $$;

create function public.sales_v2_advance_management_state(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_order uuid,p_offset integer default 0)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare source public.sales_orders;result jsonb;funding jsonb;payables jsonb;events jsonb;snapshot_now text;more boolean;
begin
 perform public.customer_master_scope(p_business,p_group,p_entity,p_actor);
 select * into source from public.sales_orders where id=p_order and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity;
 if not found then raise exception 'advance_order_not_found' using errcode='P0002';end if;
 if p_offset is null or p_offset<0 or p_offset>100000 then raise exception 'invalid_advance_offset';end if;
 if exists(select 1 from public.sales_order_advances where order_id=p_order and (business_id<>p_business or company_entity_id<>p_entity or customer_id is distinct from source.customer_id)) then raise exception 'advance_source_customer_mismatch';end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'kind',a.funding_kind,'amount',a.amount,'remaining',public.sales_advance_available(a.id),'method',a.method,'reference',a.payment_reference,'date',a.accounting_date,'rootAdvanceId',coalesce(a.root_advance_id,a.id),
  'sourceOrderId',coalesce(t.source_order_id,a.order_id),'sourceOrderReference',case when a.funding_kind='transfer' then a.funding_snapshot->>'order' else source.reference end) order by a.accounting_date,a.created_at,a.id),'[]') into funding
 from public.sales_order_advances a left join public.sales_advance_transfers t on t.target_advance_id=a.id where a.order_id=p_order;
 if jsonb_array_length(funding)>1000 or exists(select 1 from jsonb_array_elements(funding) f where (f->>'remaining')::numeric<0) then raise exception 'advance_funding_source_inconsistent';end if;
 with grouped as(
  select coalesce(part.operation_id,r.id) id,r.amount,coalesce((select sum(p.amount) from public.sales_advance_refund_payments p where p.resolution_id=r.id),0) paid,
   (select count(*) from public.sales_advance_refund_payments p where p.resolution_id=r.id) paid_operations,r.accounting_date
  from public.sales_advance_resolutions r left join public.sales_advance_management_parts part on part.resolution_id=r.id and exists(select 1 from public.sales_advance_management_operations op where op.id=part.operation_id and op.action in ('refund_due','refund_paid'))
  where r.order_id=p_order and r.kind='refund_due'
 ),rows as(select id,sum(amount) amount,sum(paid) paid,sum(amount-paid) remaining,1+sum(paid_operations) revision,min(accounting_date) date from grouped group by id)
 select coalesce(jsonb_agg(to_jsonb(rows) order by date,id),'[]') into payables from rows;
 if jsonb_array_length(payables)>1000 or exists(select 1 from jsonb_array_elements(payables)p where (p->>'remaining')::numeric<0) then raise exception 'advance_payable_source_inconsistent';end if;
 with receipt_events as(
  select a.id,'received'::text kind,a.amount,a.amount delta,a.created_at at,a.accounting_date date,a.method,a.payment_reference reference,p_order source_order_id,source.reference source_reference,
   null::uuid target_order_id,null::text target_reference,null::uuid visit_id,null::uuid payable_id
  from public.sales_order_advances a where a.order_id=p_order and a.funding_kind='receipt'
 ),usage as(
  select x.event_id id,'applied'::text kind,sum(x.amount) amount,-sum(x.amount) delta,min(x.created_at) at,(v.document#>>'{document,h,date}')::date date,null::text method,s.invoice_number reference,p_order source_order_id,source.reference source_reference,
   null::uuid target_order_id,null::text target_reference,v.id visit_id,null::uuid payable_id
  from public.sales_order_advance_allocations x join public.sales_order_advances a on a.id=x.advance_id join public.sales_visits v on v.id=x.visit_id and v.business_id=p_business and v.company_entity_id=p_entity and v.customer_id=source.customer_id and v.status='confirmed' join public.sale_entries s on s.id=v.sale_id
  where a.order_id=p_order group by x.event_id,v.id,v.document,s.invoice_number
 ),management_events as(
  select op.id,case op.action when 'transfer' then 'transfer_out' when 'refund_payment' then 'refund_paid' else op.action end kind,op.amount,
   case when op.action='refund_payment' then 0 else -op.amount end delta,op.created_at at,op.accounting_date date,op.source_snapshot->>'method' method,op.source_snapshot->>'reference' reference,
   op.order_id source_order_id,op.source_snapshot->>'order' source_reference,nullif(op.source_snapshot->>'targetOrderId','')::uuid target_order_id,op.source_snapshot->>'targetOrder' target_reference,
   null::uuid visit_id,case when op.action='refund_due' then op.id when op.action='refund_payment' then nullif(op.request_snapshot#>>'{request,payableId}','')::uuid else null end payable_id
  from public.sales_advance_management_operations op where op.order_id=p_order and op.business_id=p_business and op.company_entity_id=p_entity
 ),incoming as(
  select op.id,'transfer_in'::text kind,sum(t.amount) amount,sum(t.amount) delta,min(t.created_at) at,op.accounting_date date,null::text method,null::text reference,t.source_order_id,op.source_snapshot->>'order' source_reference,p_order target_order_id,op.source_snapshot->>'targetOrder' target_reference,null::uuid visit_id,null::uuid payable_id
  from public.sales_advance_transfers t join public.sales_advance_management_operations op on op.id=t.operation_id where t.target_order_id=p_order group by op.id,op.accounting_date,t.source_order_id,op.source_snapshot
 ),legacy_due as(
  select r.id,case r.kind when 'credit' then 'credit' else 'refund_due' end kind,r.amount,-r.amount delta,r.created_at at,r.accounting_date date,null::text method,r.reference,
   p_order source_order_id,r.source_snapshot->>'order' source_reference,null::uuid target_order_id,null::text target_reference,null::uuid visit_id,case when r.kind='refund_due' then r.id else null::uuid end payable_id
  from public.sales_advance_resolutions r where r.order_id=p_order and not exists(select 1 from public.sales_advance_management_parts part join public.sales_advance_management_operations op on op.id=part.operation_id where part.resolution_id=r.id and op.action in ('refund_due','refund_paid'))
 ),legacy_paid as(
  select p.id,'refund_paid'::text kind,p.amount,0::numeric delta,p.created_at at,p.accounting_date date,case when jsonb_array_length(p.methods)=1 then p.methods#>>'{0,method}' else 'Split payment' end method,p.reference,
   p_order source_order_id,r.source_snapshot->>'order' source_reference,null::uuid target_order_id,null::text target_reference,null::uuid visit_id,r.id payable_id
  from public.sales_advance_refund_payments p join public.sales_advance_resolutions r on r.id=p.resolution_id where r.order_id=p_order and not exists(select 1 from public.sales_advance_management_parts part where part.payment_id=p.id)
 ),raw as(select * from receipt_events union all select * from usage union all select * from management_events union all select * from incoming union all select * from legacy_due union all select * from legacy_paid),
 ledger as(select raw.*,sum(delta) over(order by at range between unbounded preceding and current row) balance from raw),
 chosen as(select * from ledger order by at,id,kind limit 41 offset p_offset)
 select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'kind',c.kind,'amount',c.amount,'recordedAt',c.at,'date',c.date,'method',c.method,'reference',c.reference,
  'sourceOrderId',c.source_order_id,'sourceOrderReference',c.source_reference,'targetOrderId',c.target_order_id,'targetOrderReference',c.target_reference,'visitId',c.visit_id,
  'invoiceOrdinal',case when c.visit_id is null then 0 else(select count(*) from public.sales_visits v where v.company_entity_id=p_entity and v.business_id=p_business and v.status='confirmed' and (v.created_at,v.id)<=(select created_at,id from public.sales_visits where id=c.visit_id) and exists(select 1 from public.sales_order_invoice_allocations x where x.order_id=p_order and x.visit_id=v.id)) end,
  'quantities',coalesce((select jsonb_object_agg(unit,quantity) from(select a.source_snapshot->>'unit' unit,sum(a.quantity) quantity from public.sales_order_invoice_allocations a where a.order_id=p_order and a.visit_id=c.visit_id group by a.source_snapshot->>'unit')q),'{}'),
  'ready',coalesce((select sum(a.quantity) from public.sales_order_invoice_allocations a where a.order_id=p_order and a.visit_id=c.visit_id and a.source_snapshot->>'kind'='ready'),0),'custom',coalesce((select sum(a.quantity) from public.sales_order_invoice_allocations a where a.order_id=p_order and a.visit_id=c.visit_id and a.source_snapshot->>'kind'='custom'),0),
  'remainingAfter',c.balance,'payableId',c.payable_id,'payableRemaining',(select (p->>'remaining')::numeric from jsonb_array_elements(payables)p where p->>'id'=c.payable_id::text)) order by c.at,c.id,c.kind),'[]'),
  md5(coalesce((select jsonb_agg(to_jsonb(r) order by r.at,r.id,r.kind)::text from raw r),'')||source.document::text||source.fulfilment_revision::text),(select count(*) from chosen)>40
 into events,snapshot_now,more from(select * from chosen order by at,id,kind limit 40)c;
 select jsonb_build_object('version',2,'orderId',p_order,'entity',p_entity,'order',source.document,'orderRevision',source.revision,'fulfilmentRevision',source.fulfilment_revision,
  'received',coalesce((select sum(amount) from public.sales_order_advances where order_id=p_order and funding_kind='receipt'),0),
  'transferIn',coalesce((select sum(amount) from public.sales_advance_transfers where target_order_id=p_order),0),'transferOut',coalesce((select sum(amount) from public.sales_advance_transfers where source_order_id=p_order),0),
  'applied',coalesce((select sum(x.amount) from public.sales_order_advance_allocations x join public.sales_order_advances a on a.id=x.advance_id where a.order_id=p_order),0),
  'resolved',coalesce((select sum(amount) from public.sales_advance_resolutions where order_id=p_order),0),'remaining',coalesce((select sum(public.sales_advance_available(id)) from public.sales_order_advances where order_id=p_order),0),
  'refundDue',coalesce((select sum((p->>'remaining')::numeric) from jsonb_array_elements(payables)p),0),'refunded',coalesce((select sum(p.amount) from public.sales_advance_refund_payments p join public.sales_advance_resolutions r on r.id=p.resolution_id where r.order_id=p_order),0),
  'converted',coalesce((select sum(amount) from public.sales_advance_resolutions where order_id=p_order and kind='credit'),0),'funding',funding,'payables',payables,'events',events,'snapshot',snapshot_now,'offset',p_offset,
  'next',case when more then p_offset+40 else null end) into result;
 if (result->>'remaining')::numeric<0 then raise exception 'advance_management_source_inconsistent';end if;
 return result;
end $$;

create function public.sales_v2_advance_management_operation(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_order uuid,p_operation uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare prior public.sales_advance_management_operations;result jsonb;begin
 perform public.customer_master_scope(p_business,p_group,p_entity,p_actor);
 if not exists(select 1 from public.sales_orders where id=p_order and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity) then raise exception 'advance_order_not_found' using errcode='P0002';end if;
 select * into prior from public.sales_advance_management_operations where id=p_operation;
 if found then
  if prior.business_id<>p_business or prior.business_group_id<>p_group or prior.company_entity_id<>p_entity or prior.order_id<>p_order or prior.actor_id<>p_actor then raise exception 'advance_operation_scope_denied' using errcode='42501';end if;
  select result_snapshot into result from public.sales_advance_management_results where operation_id=p_operation;
  if result is null then raise exception 'advance_management_result_inconsistent';end if;
  return jsonb_build_object('version',2,'orderId',p_order,'entity',p_entity,'operation',p_operation,'confirmedAbsent',false,'request',prior.request_snapshot->'request','result',result);
 end if;
 return jsonb_build_object('version',2,'orderId',p_order,'entity',p_entity,'operation',p_operation,'confirmedAbsent',true,'request',null,'result',null);
end $$;

create function public.sales_v2_advance_management_targets(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_order uuid,p_query text default '',p_offset integer default 0)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare source public.sales_orders;targets jsonb;begin
 perform public.customer_master_scope(p_business,p_group,p_entity,p_actor);
 select * into source from public.sales_orders where id=p_order and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity;
 if not found then raise exception 'advance_order_not_found' using errcode='P0002';end if;
 if p_query is null or length(p_query)>100 or p_offset is null or p_offset<0 or p_offset>100000 then raise exception 'invalid_advance_targets';end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'reference',o.reference,'customerId',o.customer_id,'customerName',c.name,'revision',o.revision,'fulfilmentRevision',o.fulfilment_revision,'neededBy',coalesce(o.document->>'neededBy','')) order by o.created_at desc,o.id),'[]') into targets
 from(select * from public.sales_orders o where o.business_id=p_business and o.business_group_id=p_group and o.company_entity_id=p_entity and o.customer_id=source.customer_id and o.id<>p_order and o.status='open'
  and exists(select 1 from jsonb_array_elements(o.document->'lines') l where (l->>'quantity')::numeric>coalesce((l->>'invoiced')::numeric,0)+coalesce((l->>'cancelled')::numeric,0))
  and(position(lower(p_query) in lower(o.reference))>0 or position(lower(p_query) in lower(coalesce(o.document#>>'{customer,name}','')))>0)
  order by o.created_at desc,o.id limit 31 offset p_offset)o join public.customers c on c.id=o.customer_id and c.business_group_id=p_group;
 return jsonb_build_object('version',2,'orderId',p_order,'entity',p_entity,'customerId',source.customer_id,'query',p_query,'targets',(select coalesce(jsonb_agg(t.value order by t.ordinality),'[]') from jsonb_array_elements(targets) with ordinality t(value,ordinality) where t.ordinality<=30),'offset',p_offset,'next',case when jsonb_array_length(targets)>30 then p_offset+30 else null end);
end $$;

create function public.sales_v2_advance_management_command(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_order uuid,p_operation uuid,p_request jsonb,p_demo boolean)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare source public.sales_orders;target public.sales_orders;a public.sales_order_advances;root_receipt public.sales_order_advances;obligation public.sales_advance_resolutions;
 prior public.sales_advance_management_operations;prior_result jsonb;request_now jsonb;action_now text;amount_now numeric;left_now numeric;available numeric;chosen numeric;date_now date;
 ordinal integer:=0;child uuid;edge uuid;resolution uuid;payment uuid;child_request jsonb;child_result jsonb;result jsonb;allocations jsonb:='[]';
 payable_total numeric;payable_paid numeric;payable_revision integer;source_snapshot jsonb;lock_order uuid;
begin
 perform public.customer_master_scope(p_business,p_group,p_entity,p_actor);
 if not exists(select 1 from public.user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin','manager')) then raise exception 'advance_aftercare_scope_denied' using errcode='42501';end if;
 if p_operation is null or jsonb_typeof(p_request) is distinct from 'object' or p_request->>'version' is distinct from '2' then raise exception 'invalid_advance_management_request';end if;
 request_now:=jsonb_build_object('business',p_business,'group',p_group,'entity',p_entity,'actor',p_actor,'order',p_order,'request',p_request,'demo',p_demo);
 perform pg_advisory_xact_lock(hashtextextended(p_operation::text,89));
 select * into prior from public.sales_advance_management_operations where id=p_operation;
 if found then
  if prior.request_snapshot is distinct from request_now then raise exception 'operation_payload_changed';end if;
  select result_snapshot into prior_result from public.sales_advance_management_results where operation_id=p_operation;
  if prior_result is null then raise exception 'advance_management_result_inconsistent';end if;return prior_result;
 end if;
 if exists(select 1 from public.sales_advance_aftercare_operations where id=p_operation) or exists(select 1 from public.sales_order_fulfilment_operations where id=p_operation) then raise exception 'operation_payload_changed';end if;
 action_now:=p_request->>'action';
 if action_now is null or action_now not in ('refund_due','refund_paid','refund_payment','transfer') or coalesce(p_request->>'amount','')!~'^[0-9]+(\.[0-9]{1,2})?$' then raise exception 'invalid_advance_management_request';end if;
 amount_now:=(p_request->>'amount')::numeric;
 if amount_now<=0 or amount_now>9999999999.99 or coalesce(p_request->>'date','')!~'^\d{4}-\d{2}-\d{2}$' then raise exception 'invalid_advance_management_amount';end if;
 date_now:=(p_request->>'date')::date;
 if date_now>(now() at time zone 'Asia/Kolkata')::date then raise exception 'invalid_advance_date';end if;
 if date_now<(now() at time zone 'Asia/Kolkata')::date and not exists(select 1 from public.user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin')) then raise exception 'advance_backdate_not_authorised' using errcode='42501';end if;
 if exists(select 1 from jsonb_object_keys(p_request) k where k<>all(array['version','action','amount','date','orderRevision','fulfilmentRevision']||case action_now when 'transfer' then array['targetOrderId','targetRevision','targetFulfilmentRevision'] when 'refund_paid' then array['method','reference','sent'] when 'refund_payment' then array['payableId','payableRevision','method','reference','sent'] else array[]::text[] end)) then raise exception 'invalid_advance_management_request';end if;
 if action_now in ('refund_paid','refund_payment') and (p_request->>'sent' is distinct from 'true' or p_request->>'method' not in ('Cash','UPI','Bank transfer') or length(trim(coalesce(p_request->>'reference',''))) not between 1 and 200) then raise exception 'verify_actual_advance_refund';end if;
 -- Funding rows always precede SO locks, just like invoice confirmation.
 perform 1 from public.sales_order_advances where order_id=p_order and business_id=p_business and company_entity_id=p_entity order by id for update;
 for lock_order in select x.id from public.sales_orders x where x.business_id=p_business and x.business_group_id=p_group and x.company_entity_id=p_entity and(x.id=p_order or(action_now='transfer' and x.id=nullif(p_request->>'targetOrderId','')::uuid)) order by x.id loop
  perform 1 from public.sales_orders where id=lock_order for update;
 end loop;
 select * into source from public.sales_orders where id=p_order and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity;
 if not found then raise exception 'advance_order_not_found' using errcode='P0002';end if;
 if source.revision::text is distinct from p_request->>'orderRevision' or source.fulfilment_revision::text is distinct from p_request->>'fulfilmentRevision' then raise exception 'advance_source_changed';end if;
 if exists(select 1 from public.sales_order_advances where order_id=p_order and customer_id is distinct from source.customer_id) then raise exception 'advance_source_customer_mismatch';end if;
 if action_now='transfer' then
  select * into target from public.sales_orders where id=nullif(p_request->>'targetOrderId','')::uuid and id<>p_order and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity and customer_id=source.customer_id and status='open';
  if not found or not exists(select 1 from jsonb_array_elements(target.document->'lines')l where (l->>'quantity')::numeric>coalesce((l->>'invoiced')::numeric,0)+coalesce((l->>'cancelled')::numeric,0)) then raise exception 'advance_target_not_eligible';end if;
  if target.revision::text is distinct from p_request->>'targetRevision' or target.fulfilment_revision::text is distinct from p_request->>'targetFulfilmentRevision' then raise exception 'advance_target_changed';end if;
 end if;
 if action_now='refund_payment' then
  select coalesce(sum(r.amount),0),coalesce(sum(coalesce((select sum(p.amount) from public.sales_advance_refund_payments p where p.resolution_id=r.id),0)),0),1+coalesce(sum((select count(*) from public.sales_advance_refund_payments p where p.resolution_id=r.id)),0)
  into payable_total,payable_paid,payable_revision from public.sales_advance_resolutions r
  where r.order_id=p_order and r.kind='refund_due' and(r.id=nullif(p_request->>'payableId','')::uuid or exists(select 1 from public.sales_advance_management_parts part join public.sales_advance_management_operations op on op.id=part.operation_id where part.resolution_id=r.id and op.action in ('refund_due','refund_paid') and part.operation_id=nullif(p_request->>'payableId','')::uuid));
  if payable_total=0 or payable_revision::text is distinct from p_request->>'payableRevision' then raise exception 'advance_refund_changed';end if;
  if amount_now>payable_total-payable_paid then raise exception 'advance_refund_exceeds_payable';end if;
 else
  select coalesce(sum(public.sales_advance_available(id)),0) into available from public.sales_order_advances where order_id=p_order and business_id=p_business and company_entity_id=p_entity;
  if amount_now>available then raise exception 'advance_exceeds_available';end if;
 end if;
 source_snapshot:=jsonb_build_object('order',source.reference,'customerId',source.customer_id,'customer',(select c.name from public.customers c where c.id=source.customer_id and c.business_group_id=p_group),'targetOrder',target.reference,'targetOrderId',target.id,'method',p_request->>'method','reference',p_request->>'reference');
 insert into public.sales_advance_management_operations(id,business_id,business_group_id,company_entity_id,order_id,actor_id,request_snapshot,action,amount,accounting_date,source_snapshot) values(p_operation,p_business,p_group,p_entity,p_order,p_actor,request_now,action_now,amount_now,date_now,source_snapshot);
 left_now:=amount_now;
 if action_now='refund_payment' then
  for obligation in select r.* from public.sales_advance_resolutions r where r.order_id=p_order and r.kind='refund_due' and(r.id=nullif(p_request->>'payableId','')::uuid or exists(select 1 from public.sales_advance_management_parts part join public.sales_advance_management_operations op on op.id=part.operation_id where part.resolution_id=r.id and op.action in ('refund_due','refund_paid') and part.operation_id=nullif(p_request->>'payableId','')::uuid)) order by r.accounting_date,r.created_at,r.id loop
   exit when left_now=0;
   select obligation.amount-coalesce(sum(p.amount),0) into available from public.sales_advance_refund_payments p where p.resolution_id=obligation.id;
   if available<=0 then continue;end if;chosen:=least(left_now,available);ordinal:=ordinal+1;
   payment:=md5(p_operation::text||':'||ordinal::text||':payout')::uuid;
   select * into source from public.sales_orders where id=p_order;
   child_request:=jsonb_build_object('version',1,'action','refund_payment','advanceId',obligation.advance_id,'orderRevision',source.revision,'fulfilmentRevision',source.fulfilment_revision,'date',date_now,'resolutionId',obligation.id,'revision',1+(select count(*) from public.sales_advance_refund_payments where resolution_id=obligation.id),'sent',true,'payments',jsonb_build_array(jsonb_build_object('method',p_request->>'method','amount',chosen,'reference',p_request->>'reference')));
   child_result:=public.sales_v2_advance_aftercare_command(p_business,p_group,p_entity,p_actor,p_order,payment,child_request,p_demo);
   insert into public.sales_advance_management_parts values(p_operation,ordinal,obligation.advance_id,chosen,obligation.id,payment,null);
   allocations:=allocations||jsonb_build_array(jsonb_build_object('sourceAdvanceId',obligation.advance_id,'amount',chosen,'resolutionId',obligation.id,'paymentId',payment,'targetAdvanceId',null,'transferId',null));left_now:=left_now-chosen;
  end loop;
 else
  for a in select * from public.sales_order_advances where order_id=p_order and business_id=p_business and company_entity_id=p_entity order by accounting_date,created_at,id loop
   exit when left_now=0;available:=public.sales_advance_available(a.id);
   if available<=0 then continue;end if;chosen:=least(left_now,available);ordinal:=ordinal+1;
   if date_now<a.accounting_date then raise exception 'invalid_advance_date';end if;
   if action_now='transfer' then
    select * into root_receipt from public.sales_order_advances where id=coalesce(a.root_advance_id,a.id) and funding_kind='receipt' and business_id=p_business and company_entity_id=p_entity and customer_id=source.customer_id;
    if not found then raise exception 'advance_root_source_inconsistent';end if;
    edge:=md5(p_operation::text||':'||ordinal::text||':transfer')::uuid;child:=md5(p_operation::text||':'||ordinal::text||':target-funding')::uuid;
    insert into public.sales_order_advances(id,business_id,company_entity_id,order_id,customer_id,amount,method,payment_reference,accounting_date,created_by,funding_kind,root_advance_id,funding_snapshot)
    values(child,p_business,p_entity,target.id,source.customer_id,chosen,root_receipt.method,root_receipt.payment_reference,date_now,p_actor,'transfer',root_receipt.id,
     source_snapshot||jsonb_build_object('transferOperation',p_operation,'rootReceipt',jsonb_build_object('id',root_receipt.id,'amount',root_receipt.amount,'method',root_receipt.method,'reference',root_receipt.payment_reference,'date',root_receipt.accounting_date,'orderId',root_receipt.order_id)));
    insert into public.sales_advance_transfers values(edge,p_operation,a.id,child,root_receipt.id,p_order,target.id,chosen,source_snapshot,now());
    insert into public.sales_order_fulfilment_operations(id,business_id,order_id,actor_id,request,result,created_at)
    values(child,p_business,target.id,p_actor,jsonb_build_object('action','transfer_funding','operation',p_operation,'sourceAdvance',a.id),jsonb_build_object('version',2,'fundingKind','transfer','transferOperation',p_operation,'rootAdvanceId',root_receipt.id,'amount',chosen),now());
    insert into public.sales_advance_management_parts values(p_operation,ordinal,a.id,chosen,null,null,edge);
    allocations:=allocations||jsonb_build_array(jsonb_build_object('sourceAdvanceId',a.id,'amount',chosen,'resolutionId',null,'paymentId',null,'targetAdvanceId',child,'transferId',edge));
   else
    resolution:=md5(p_operation::text||':'||ordinal::text||':refund-due')::uuid;payment:=null;
    select * into source from public.sales_orders where id=p_order;
    child_result:=public.sales_v2_advance_aftercare_command(p_business,p_group,p_entity,p_actor,p_order,resolution,jsonb_build_object('version',1,'action','refund_due','advanceId',a.id,'orderRevision',source.revision,'fulfilmentRevision',source.fulfilment_revision,'date',date_now,'amount',chosen,'reason','Unused order advance refund'),p_demo);
    if action_now='refund_paid' then
     payment:=md5(p_operation::text||':'||ordinal::text||':payout')::uuid;
     select * into source from public.sales_orders where id=p_order;
     child_result:=public.sales_v2_advance_aftercare_command(p_business,p_group,p_entity,p_actor,p_order,payment,jsonb_build_object('version',1,'action','refund_payment','advanceId',a.id,'orderRevision',source.revision,'fulfilmentRevision',source.fulfilment_revision,'date',date_now,'resolutionId',resolution,'revision',1,'sent',true,'payments',jsonb_build_array(jsonb_build_object('method',p_request->>'method','amount',chosen,'reference',p_request->>'reference'))),p_demo);
    end if;
    insert into public.sales_advance_management_parts values(p_operation,ordinal,a.id,chosen,resolution,payment,null);
    allocations:=allocations||jsonb_build_array(jsonb_build_object('sourceAdvanceId',a.id,'amount',chosen,'resolutionId',resolution,'paymentId',payment,'targetAdvanceId',null,'transferId',null));
   end if;left_now:=left_now-chosen;
  end loop;
 end if;
 if left_now<>0 then raise exception 'advance_management_allocation_inconsistent';end if;
 if action_now='transfer' then update public.sales_orders set fulfilment_revision=fulfilment_revision+1 where id in(p_order,target.id);end if;
 result:=jsonb_build_object('version',2,'operation',p_operation,'orderId',p_order,'entity',p_entity,'action',action_now,'amount',amount_now,'allocations',allocations,
  'state',public.sales_v2_advance_management_state(p_business,p_group,p_entity,p_actor,p_order,0));
 insert into public.sales_advance_management_results values(p_operation,result);return result;
end $$;

-- Existing trusted owner entry only; management helper itself remains private
-- INVOKER. No new SD/RLS bypass, mutable receipt grant or browser grant.
do $$declare d text;anchor text;begin
 select pg_get_functiondef('public.sales_v2_fulfilment_command(uuid,uuid,uuid,uuid,uuid,uuid,jsonb)'::regprocedure) into d;
 anchor:=' if p_request->>''action''=''advance_aftercare'' then';
 if position(anchor in d)=0 then raise exception 'advance_management_owner_dispatch_missing';end if;
 d:=replace(d,anchor,E' if p_request->>''action''=''manage_advance'' then return public.sales_v2_advance_management_command(p_business,p_group,p_entity,p_actor,p_order,p_operation,p_request->''request'',coalesce((p_request->>''demo'')::boolean,false));end if;\n'||anchor);
 anchor:=' if exists(select 1 from public.sales_advance_aftercare_operations where id=p_operation) then raise exception ''operation_payload_changed'';end if;';
 if position(anchor in d)=0 then raise exception 'advance_management_legacy_owner_identity_anchor_missing';end if;
 execute replace(d,anchor,' if exists(select 1 from public.sales_advance_aftercare_operations where id=p_operation) or exists(select 1 from public.sales_advance_management_operations where id=p_operation) then raise exception ''operation_payload_changed'';end if;');
 select pg_get_functiondef('public.sales_v2_advance_aftercare_command(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,boolean)'::regprocedure) into d;
 anchor:=' if exists(select 1 from public.sales_order_fulfilment_operations where id=p_operation) then raise exception ''operation_payload_changed'';end if;';
 if position(anchor in d)=0 then raise exception 'advance_management_legacy_identity_anchor_missing';end if;
 d:=replace(d,anchor,anchor||E'\n if exists(select 1 from public.sales_advance_management_operations where id=p_operation) then raise exception ''operation_payload_changed'';end if;');
 anchor:='''advance'',jsonb_build_object(''id'',a.id,''amount'',a.amount,''method'',a.method,''reference'',a.payment_reference,''date'',a.accounting_date,''receivedAt'',a.created_at)';
 if position(anchor in d)=0 then raise exception 'advance_management_root_snapshot_anchor_missing';end if;
 execute replace(d,anchor,'''advance'',jsonb_build_object(''id'',a.id,''amount'',a.amount,''method'',a.method,''reference'',a.payment_reference,''date'',a.accounting_date,''receivedAt'',a.created_at,''fundingKind'',a.funding_kind,''rootAdvanceId'',coalesce(a.root_advance_id,a.id),''originalReceipt'',case when a.funding_kind=''transfer'' then a.funding_snapshot->''rootReceipt'' else jsonb_build_object(''id'',a.id,''amount'',a.amount,''method'',a.method,''reference'',a.payment_reference,''date'',a.accounting_date,''orderId'',a.order_id) end)');
end $$;

revoke all on function public.sales_v2_advance_management_command(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,boolean) from public,anon,authenticated,service_role;
revoke all on function public.sales_v2_advance_management_targets(uuid,uuid,uuid,uuid,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.sales_v2_advance_management_targets(uuid,uuid,uuid,uuid,uuid,text,integer) to service_role;
revoke all on function public.sales_v2_advance_management_state(uuid,uuid,uuid,uuid,uuid,integer),public.sales_v2_advance_management_operation(uuid,uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.sales_v2_advance_management_state(uuid,uuid,uuid,uuid,uuid,integer),public.sales_v2_advance_management_operation(uuid,uuid,uuid,uuid,uuid,uuid) to service_role;
notify pgrst,'reload schema';
commit;
