begin;
-- An order receipt is not an invoice/return. Keep its settlement sources
-- separate: creating a refund obligation is NOT recording money sent.
create table public.sales_advance_aftercare_operations(
 id uuid primary key,business_id uuid not null references public.businesses(id),
 company_entity_id uuid not null references public.company_entities(id),
 order_id uuid not null references public.sales_orders(id),advance_id uuid not null references public.sales_order_advances(id),
 actor_id uuid not null,request_snapshot jsonb not null,result_snapshot jsonb not null,
 created_at timestamptz not null default now()
);
create table public.sales_advance_resolutions(
 id uuid primary key references public.sales_advance_aftercare_operations(id) deferrable initially deferred,
 business_id uuid not null references public.businesses(id),business_group_id uuid not null references public.business_groups(id),
 company_entity_id uuid not null references public.company_entities(id),customer_id uuid not null references public.customers(id),
 order_id uuid not null references public.sales_orders(id),advance_id uuid not null references public.sales_order_advances(id),
 kind text not null check(kind in ('refund_due','credit')),amount numeric(14,2) not null check(amount>0),
 accounting_date date not null,reason text not null check(length(reason) between 1 and 500),
 reference text,source_snapshot jsonb not null,created_by uuid not null,created_at timestamptz not null default now(),
 check((kind='credit' and reference is not null) or (kind='refund_due' and reference is null)),
 unique(business_id,company_entity_id,reference)
);
create index sales_advance_resolutions_source on public.sales_advance_resolutions(advance_id,id);
create index sales_advance_resolutions_customer on public.sales_advance_resolutions(business_id,company_entity_id,customer_id,created_at,id);
create table public.sales_advance_refund_payments(
 id uuid primary key references public.sales_advance_aftercare_operations(id) deferrable initially deferred,
 resolution_id uuid not null references public.sales_advance_resolutions(id),
 amount numeric(14,2) not null check(amount>0),accounting_date date not null,reference text not null,
 methods jsonb not null check(jsonb_typeof(methods)='array' and jsonb_array_length(methods) between 1 and 4),
 created_by uuid not null,created_at timestamptz not null default now()
);
create index sales_advance_refund_payments_source on public.sales_advance_refund_payments(resolution_id,id);
create table public.sales_advance_credit_allocations(
 id uuid primary key,grant_id uuid not null references public.sales_advance_resolutions(id),
 visit_id uuid not null references public.sales_visits(id),event_id uuid not null references public.sales_visit_events(id),
 amount numeric(14,2) not null check(amount>0),accounting_date date not null,snapshot jsonb not null,
 created_at timestamptz not null default now(),unique(grant_id,event_id)
);
create index sales_advance_credit_allocations_source on public.sales_advance_credit_allocations(grant_id,id);
do $$declare t text;begin
 foreach t in array array['sales_advance_aftercare_operations','sales_advance_resolutions','sales_advance_refund_payments','sales_advance_credit_allocations'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated,service_role',t);
  execute format('grant select on public.%I to service_role',t);
  execute format('create trigger %I before update or delete on public.%I for each row execute function public.sales_aftercare_document_reject_mutation()',t||'_immutable',t);
 end loop;
end $$;

create function public.sales_advance_available(p_advance uuid) returns numeric
language sql stable security invoker set search_path='' as $$
 select a.amount-coalesce((select sum(x.amount) from public.sales_order_advance_allocations x where x.advance_id=a.id),0)
  -coalesce((select sum(r.amount) from public.sales_advance_resolutions r where r.advance_id=a.id),0)
 from public.sales_order_advances a where a.id=p_advance
$$;
revoke all on function public.sales_advance_available(uuid) from public,anon,authenticated;
grant execute on function public.sales_advance_available(uuid) to service_role;

create function public.sales_v2_advance_aftercare_state(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_order uuid,p_offset integer default 0)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare source public.sales_orders;result jsonb;
begin
 perform public.customer_master_scope(p_business,p_group,p_entity,p_actor);
 select * into source from public.sales_orders where id=p_order and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity;
 if not found then raise exception 'advance_order_not_found' using errcode='P0002';end if;
 if exists(select 1 from public.sales_order_advances a where a.order_id=p_order and (a.business_id<>p_business or a.company_entity_id<>p_entity or a.customer_id is distinct from source.customer_id)) then raise exception 'advance_source_customer_mismatch';end if;
 if p_offset is null or p_offset<0 or p_offset>100000 then raise exception 'invalid_advance_offset';end if;
 select jsonb_build_object('version',1,'orderId',p_order,'entity',p_entity,'customerId',source.customer_id,
  'orderRevision',source.revision,'fulfilmentRevision',source.fulfilment_revision,
  'received',coalesce((select sum(a.amount) from public.sales_order_advances a where a.order_id=p_order),0),
  'applied',coalesce((select sum(x.amount) from public.sales_order_advance_allocations x join public.sales_order_advances a on a.id=x.advance_id where a.order_id=p_order),0),
  'remaining',coalesce((select sum(public.sales_advance_available(a.id)) from public.sales_order_advances a where a.order_id=p_order),0),
  'refundDue',coalesce((select sum(r.amount-coalesce((select sum(p.amount) from public.sales_advance_refund_payments p where p.resolution_id=r.id),0)) from public.sales_advance_resolutions r where r.order_id=p_order and r.kind='refund_due'),0),
  'refunded',coalesce((select sum(p.amount) from public.sales_advance_refund_payments p join public.sales_advance_resolutions r on r.id=p.resolution_id where r.order_id=p_order),0),
  'converted',coalesce((select sum(r.amount) from public.sales_advance_resolutions r where r.order_id=p_order and r.kind='credit'),0),
  'advances',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'amount',a.amount,'remaining',public.sales_advance_available(a.id),'method',a.method,'reference',a.payment_reference,'date',a.accounting_date) order by a.created_at,a.id) from public.sales_order_advances a where a.order_id=p_order),'[]'),
  'resolutions',coalesce((select jsonb_agg(to_jsonb(r)||jsonb_build_object('paid',coalesce((select sum(p.amount) from public.sales_advance_refund_payments p where p.resolution_id=r.id),0),'revision',1+(select count(*) from public.sales_advance_refund_payments p where p.resolution_id=r.id),'creditRemaining',case when r.kind='credit' then r.amount-coalesce((select sum(x.amount) from public.sales_advance_credit_allocations x where x.grant_id=r.id),0) else null end) order by r.created_at,r.id) from (select * from public.sales_advance_resolutions where order_id=p_order order by created_at,id limit 31 offset p_offset)r),'[]'),
  'payments',coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at,p.id) from (select p.* from public.sales_advance_refund_payments p join public.sales_advance_resolutions r on r.id=p.resolution_id where r.order_id=p_order order by p.created_at,p.id limit 31 offset p_offset)p),'[]'),
  'offset',p_offset) into result;
 if (result->>'remaining')::numeric<0 or (result->>'refundDue')::numeric<0 then raise exception 'advance_source_inconsistent';end if;
 return result;
end $$;

-- Private INVOKER helper runs only through the existing authorised fulfilment
-- owner boundary. Do not grant UPDATE on an immutable original receipt just
-- to acquire its row lock, and do not introduce a second owner boundary.
create function public.sales_v2_advance_aftercare_command(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_order uuid,p_operation uuid,p_request jsonb,p_demo boolean)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare source public.sales_orders;a public.sales_order_advances;prior public.sales_advance_aftercare_operations;r public.sales_advance_resolutions;
 request_now jsonb;result jsonb;action_now text;amount_now numeric;available numeric;date_now date;paid numeric;payment jsonb;methods jsonb;
 fy integer;serial integer;reference_now text;revision_now integer;
begin
 perform public.customer_master_scope(p_business,p_group,p_entity,p_actor);
 if not exists(select 1 from public.user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin','manager')) then raise exception 'advance_aftercare_scope_denied' using errcode='42501';end if;
 if p_request is null or jsonb_typeof(p_request)<>'object' or p_request->>'version' is distinct from '1' or p_operation is null then raise exception 'invalid_advance_request';end if;
 request_now:=jsonb_build_object('business',p_business,'group',p_group,'entity',p_entity,'actor',p_actor,'order',p_order,'request',p_request,'demo',p_demo);
 perform pg_advisory_xact_lock(hashtextextended(p_operation::text,89));
 select * into prior from public.sales_advance_aftercare_operations where id=p_operation;
 if found then
  if prior.request_snapshot is distinct from request_now then raise exception 'operation_payload_changed';end if;
  return prior.result_snapshot;
 end if;
 if exists(select 1 from public.sales_order_fulfilment_operations where id=p_operation) then raise exception 'operation_payload_changed';end if;
 action_now:=p_request->>'action';
 if action_now not in ('refund_due','credit','refund_payment') or action_now is null then raise exception 'invalid_advance_action';end if;
 if exists(select 1 from jsonb_object_keys(p_request) key where key<>all(case when action_now='refund_payment' then array['version','action','advanceId','orderRevision','fulfilmentRevision','date','resolutionId','revision','sent','payments'] else array['version','action','advanceId','orderRevision','fulfilmentRevision','date','amount','reason'] end)) then raise exception 'invalid_advance_request';end if;
 -- Match invoice confirmation's advance -> SO lock ordering. No source can
 -- be applied to an invoice concurrently with refund/credit conversion.
 select * into a from public.sales_order_advances where id=(p_request->>'advanceId')::uuid and business_id=p_business and company_entity_id=p_entity and order_id=p_order for update;
 if not found then raise exception 'advance_source_not_found' using errcode='P0002';end if;
 select * into source from public.sales_orders where id=p_order and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity and customer_id=a.customer_id for update;
 if not found then raise exception 'advance_order_not_found' using errcode='P0002';end if;
 if p_request->>'orderRevision' is distinct from source.revision::text or p_request->>'fulfilmentRevision' is distinct from source.fulfilment_revision::text then raise exception 'advance_source_changed';end if;
 if coalesce(p_request->>'date','')!~'^\d{4}-\d{2}-\d{2}$' then raise exception 'invalid_advance_date';end if;
 date_now:=(p_request->>'date')::date;
 if date_now<a.accounting_date or date_now>(now() at time zone 'Asia/Kolkata')::date then raise exception 'invalid_advance_date';end if;
 if date_now<(now() at time zone 'Asia/Kolkata')::date and not exists(select 1 from public.user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin')) then raise exception 'advance_backdate_not_authorised' using errcode='42501';end if;
 if action_now in ('refund_due','credit') then
  if coalesce(p_request->>'amount','')!~'^[0-9]+(\.[0-9]{1,2})?$' or length(trim(coalesce(p_request->>'reason',''))) not between 1 and 500 then raise exception 'invalid_advance_resolution';end if;
  amount_now:=(p_request->>'amount')::numeric;available:=public.sales_advance_available(a.id);
  if amount_now<=0 or amount_now>available then raise exception 'advance_exceeds_available';end if;
  if action_now='credit' then
   fy:=extract(year from date_now)::integer-case when extract(month from date_now)<4 then 1 else 0 end;
   insert into public.sales_v2_document_sequences values(p_business,p_entity,'SC',fy,1)
   on conflict(business_id,company_entity_id,kind,fiscal_year) do update set last_number=public.sales_v2_document_sequences.last_number+1 returning last_number into serial;
   if serial>999999 then raise exception 'advance_document_sequence_exhausted';end if;
   reference_now:='SC/'||to_char(make_date(fy,4,1),'YY')||to_char(make_date(fy+1,3,31),'YY')||'/'||lpad(serial::text,6,'0');
   if exists(select 1 from public.sales_store_credit_documents where business_id=p_business and company_entity_id=p_entity and reference=reference_now) then raise exception 'advance_document_reference_collision';end if;
  end if;
  insert into public.sales_advance_resolutions(id,business_id,business_group_id,company_entity_id,customer_id,order_id,advance_id,kind,amount,accounting_date,reason,reference,source_snapshot,created_by)
  values(p_operation,p_business,p_group,p_entity,a.customer_id,p_order,a.id,action_now,amount_now,date_now,trim(p_request->>'reason'),reference_now,
   jsonb_build_object('order',source.reference,'orderRevision',source.revision,'customerId',a.customer_id,'customer',(select c.name from public.customers c where c.id=a.customer_id and c.business_group_id=p_group),
    'advance',jsonb_build_object('id',a.id,'amount',a.amount,'method',a.method,'reference',a.payment_reference,'date',a.accounting_date,'receivedAt',a.created_at)),p_actor);
 else
  select * into r from public.sales_advance_resolutions where id=(p_request->>'resolutionId')::uuid and advance_id=a.id and order_id=p_order and kind='refund_due';
  if not found then raise exception 'advance_refund_not_found' using errcode='P0002';end if;
  select coalesce(sum(p.amount),0),1+count(*) into paid,revision_now from public.sales_advance_refund_payments p where p.resolution_id=r.id;
  if p_request->>'revision' is distinct from revision_now::text then raise exception 'advance_refund_changed';end if;
  if p_request->>'sent' is distinct from 'true' or jsonb_typeof(p_request->'payments') is distinct from 'array' or jsonb_array_length(p_request->'payments') not between 1 and 4 or date_now<r.accounting_date then raise exception 'verify_actual_advance_refund';end if;
  amount_now:=0;methods:='[]';
  for payment in select value from jsonb_array_elements(p_request->'payments') loop
   if coalesce(payment->>'method','') not in ('Cash','UPI','Card','Bank transfer') or coalesce(payment->>'amount','')!~'^[0-9]+(\.[0-9]{1,2})?$' or jsonb_typeof(payment->'reference') is distinct from 'string' or length(payment->>'reference')>200 then raise exception 'invalid_advance_refund_payment';end if;
   if (payment->>'amount')::numeric<=0 then raise exception 'invalid_advance_refund_payment';end if;
   amount_now:=amount_now+(payment->>'amount')::numeric;
   methods:=methods||jsonb_build_array(jsonb_build_object('method',payment->>'method','amount',(payment->>'amount')::numeric,'reference',payment->>'reference'));
  end loop;
  if amount_now>r.amount-paid then raise exception 'advance_refund_exceeds_payable';end if;
  fy:=extract(year from date_now)::integer-case when extract(month from date_now)<4 then 1 else 0 end;
  insert into public.sales_v2_document_sequences values(p_business,p_entity,'RF',fy,1)
  on conflict(business_id,company_entity_id,kind,fiscal_year) do update set last_number=public.sales_v2_document_sequences.last_number+1 returning last_number into serial;
  if serial>999999 then raise exception 'advance_document_sequence_exhausted';end if;
  reference_now:='RF/'||to_char(make_date(fy,4,1),'YY')||to_char(make_date(fy+1,3,31),'YY')||'/'||lpad(serial::text,6,'0');
  if exists(select 1 from public.sales_refund_documents where business_id=p_business and company_entity_id=p_entity and reference=reference_now) or exists(select 1 from public.sales_advance_refund_payments p join public.sales_advance_resolutions res on res.id=p.resolution_id where res.business_id=p_business and res.company_entity_id=p_entity and p.reference=reference_now) then raise exception 'advance_document_reference_collision';end if;
  insert into public.sales_advance_refund_payments(id,resolution_id,amount,accounting_date,reference,methods,created_by) values(p_operation,r.id,amount_now,date_now,reference_now,methods,p_actor);
  if not p_demo then
   for payment in select value from jsonb_array_elements(methods) loop
    insert into public.accounting_transactions(business_group_id,company_entity_id,transaction_type,related_entity_type,related_entity_id,transaction_date,amount,export_status,gst_fields)
    values(p_group,p_entity,'refund','sales_order_advance_refund',p_operation,date_now,(payment->>'amount')::numeric,'not_exported',jsonb_build_object('advance',a.id,'order',p_order,'refundPayable',r.id,'verification','staff_recorded','method',payment->>'method','reference',payment->>'reference'));
   end loop;
  end if;
 end if;
 update public.sales_orders set fulfilment_revision=fulfilment_revision+1 where id=p_order;
 result:=jsonb_build_object('version',1,'operation',p_operation,'orderId',p_order,'entity',p_entity,'advanceId',a.id,'action',action_now,'amount',amount_now,'reference',reference_now,
  'state',public.sales_v2_advance_aftercare_state(p_business,p_group,p_entity,p_actor,p_order,0));
 insert into public.sales_advance_aftercare_operations(id,business_id,company_entity_id,order_id,advance_id,actor_id,request_snapshot,result_snapshot) values(p_operation,p_business,p_entity,p_order,a.id,p_actor,request_now,result);
 return result;
end $$;

do $$declare d text;name text;matched integer:=0;anchor text:='if source.customer_id::text is distinct from p_document#>>''{customer,id}'' and (exists(select 1 from sales_order_reservations where order_id=source.id and status=''held'') or exists(select 1 from sales_order_invoice_allocations where order_id=source.id)) then';begin
 for name in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'sales_order%' loop
  select pg_get_functiondef(name::regprocedure) into d;
  if position(anchor in d)>0 then execute replace(d,anchor,replace(anchor,') then',' or exists(select 1 from public.sales_order_advances where order_id=source.id)) then'));matched:=matched+1;end if;
 end loop;
 if matched<>1 then raise exception 'advance_customer_identity_anchor_missing';end if;
end $$;

-- Patch only checked authoritative predecessor expressions, not historical
-- migration files. Failing an unexpected baseline aborts the whole migration.
do $$declare d text;anchor text;name text;matched integer:=0;begin
 for name in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and (p.proname='sales_v2_order_fulfilment' or p.proname like 'party_account%') loop
  select pg_get_functiondef(name::regprocedure) into d;
  anchor:='a.amount-coalesce((select sum(x.amount) from sales_order_advance_allocations x where x.advance_id=a.id),0)';
  if position(anchor in d)>0 then execute replace(d,anchor,'public.sales_advance_available(a.id)');matched:=matched+1;end if;
 end loop;
 if matched<>2 then raise exception 'advance_read_remaining_anchor_missing';end if;
end $$;
do $$declare d text;name text;matched integer:=0;anchor text:='chosen:=(claim->>''amount'')::numeric;select advance.amount-coalesce(sum(amount),0) into remaining from sales_order_advance_allocations where advance_id=advance.id;';begin
 for name in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'sales_visit%' loop
  select pg_get_functiondef(name::regprocedure) into d;
  if position(anchor in d)>0 then execute replace(d,anchor,'chosen:=(claim->>''amount'')::numeric;remaining:=public.sales_advance_available(advance.id);');matched:=matched+1;end if;
 end loop;
 if matched<>1 then raise exception 'advance_application_remaining_anchor_missing';end if;
end $$;

do $$declare d text;anchor text;begin
 select pg_get_functiondef('public.sales_v2_fulfilment_command(uuid,uuid,uuid,uuid,uuid,uuid,jsonb)'::regprocedure) into d;
 anchor:=' if p_operation is null then raise exception ''operation_identity_required'';end if;';
 if (length(d)-length(replace(d,anchor,'')))/length(anchor)<>1 then raise exception 'advance_owner_dispatch_anchor_missing';end if;
 execute replace(d,anchor,anchor||E'\n if p_request->>''action''=''advance_aftercare'' then return public.sales_v2_advance_aftercare_command(p_business,p_group,p_entity,p_actor,p_order,p_operation,p_request->''request'',coalesce((p_request->>''demo'')::boolean,false));end if;\n perform pg_advisory_xact_lock(hashtextextended(p_operation::text,89));\n if exists(select 1 from public.sales_advance_aftercare_operations where id=p_operation) then raise exception ''operation_payload_changed'';end if;');
end $$;

-- Third credit source is a genuine order advance conversion, never a fake
-- return, ADJ or SI. Its grant is locked in the existing explicit credit path.
do $$declare d text;anchor text;begin
 select pg_get_functiondef('public.sales_visit_before_v2_fulfilment(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) into d;
 anchor:='else raise exception ''invalid_credit_kind'';end if;';
 if (length(d)-length(replace(d,anchor,'')))/length(anchor)<>1 then raise exception 'advance_credit_kind_anchor_missing';end if;
 d:=replace(d,anchor,$new$
   elsif credit->>'kind'='advance' then
    perform 1 from public.sales_advance_resolutions g where g.id=(credit->>'id')::uuid and g.kind='credit' and g.business_id=p_business and g.company_entity_id=entity and g.customer_id=customer for update;
    if not found then raise exception 'credit_unavailable';end if;
    select g.amount-coalesce((select sum(x.amount) from public.sales_advance_credit_allocations x where x.grant_id=g.id),0) into available from public.sales_advance_resolutions g where g.id=(credit->>'id')::uuid;
    if requested>available then raise exception 'credit_already_spent';end if;
    credit_total:=credit_total+requested;
   else raise exception 'invalid_credit_kind';end if;
 $new$);
 anchor:='  insert into sales_receipts(visit_id,event_id,amount,mode,status) values(p_id,p_event,credit_total,''Return credit'',''allocated'');';
 if (length(d)-length(replace(d,anchor,'')))/length(anchor)<>1 then raise exception 'advance_credit_write_anchor_missing';end if;
 d:=replace(d,anchor,$new$
  for credit in select value from jsonb_array_elements(p_payload->'creditAllocations') where value->>'kind'='advance' loop
   insert into public.sales_advance_credit_allocations(id,grant_id,visit_id,event_id,amount,accounting_date,snapshot)
   values(md5(p_event::text||':'||(credit->>'id'))::uuid,(credit->>'id')::uuid,p_id,p_event,(credit->>'amount')::numeric,(p_document#>>'{document,h,date}')::date,
    jsonb_build_object('invoice',(select document#>>'{document,h,issued_invoice_number}' from public.sales_visits where id=p_id),'items',coalesce((select jsonb_agg(jsonb_build_object('name',l.snapshot->>'name','code',l.snapshot->>'code','colour',coalesce(l.snapshot->>'pieceColour',''),'size',coalesce(l.snapshot->>'pieceSize',''),'quantity',l.quantity,'unit',l.snapshot->>'unit') order by l.id) from public.sales_visit_lines l where l.visit_id=p_id),'[]')));
  end loop;
 $new$||anchor);
 execute d;
end $$;

alter function public.sales_v2_customer_credits(uuid,uuid,uuid,uuid,uuid) rename to sales_v2_customer_credits_before_advance_aftercare;
create function public.sales_v2_customer_credits(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_customer uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;credits jsonb;begin
 result:=public.sales_v2_customer_credits_before_advance_aftercare(p_business,p_group,p_entity,p_actor,p_customer);
 select coalesce(jsonb_agg(jsonb_build_object('id',g.id,'kind','advance','remaining',g.amount-coalesce((select sum(a.amount) from public.sales_advance_credit_allocations a where a.grant_id=g.id),0),'source_id',g.order_id,'reference',g.source_snapshot->>'order','created_at',g.created_at,'documentReference',g.reference,'returnReference',null,'documentEvent',g.id) order by g.created_at,g.id),'[]') into credits
 from public.sales_advance_resolutions g join public.sales_orders o on o.id=g.order_id
 where g.business_id=p_business and g.company_entity_id=p_entity and g.customer_id=p_customer and g.kind='credit'
 and g.amount>coalesce((select sum(a.amount) from public.sales_advance_credit_allocations a where a.grant_id=g.id),0);
 return result||jsonb_build_object('credits',(result->'credits')||credits,'advanceAftercareVersion',1);
end $$;

-- Keep I32's approved received/applied presentation unchanged. Hidden actual
-- resolution deltas correct available/running balances and invalidate paging
-- snapshots, without inventing a new owner-unapproved decision/history UI.
do $$declare d text;anchor text;begin
 select pg_get_functiondef('public.sales_v2_order_advance_page(uuid,uuid,uuid,uuid,uuid,integer)'::regprocedure) into d;
 anchor:='union all select u.id,''applied'',u.amount,-u.amount,u.at,u.date,null,u.reference,u.visit_id from usage u';
 if (length(d)-length(replace(d,anchor,'')))/length(anchor)<>1 then raise exception 'advance_ledger_event_anchor_missing';end if;
 d:=replace(d,anchor,anchor||E'\n  union all select r.id,r.kind,r.amount,-r.amount,r.created_at,r.accounting_date::text,null,coalesce(r.reference,''Refund due''),null from public.sales_advance_resolutions r where r.order_id=p_order and r.business_id=p_business and r.company_entity_id=p_entity');
 anchor:='select * from ledger order by at,case kind when ''received'' then 0 else 1 end,id limit 41 offset p_offset';
 if (length(d)-length(replace(d,anchor,'')))/length(anchor)<>1 then raise exception 'advance_ledger_presentation_anchor_missing';end if;
 d:=replace(d,anchor,'select * from ledger where kind in (''received'',''applied'') order by at,case kind when ''received'' then 0 else 1 end,id limit 41 offset p_offset');
 anchor:='''remaining'',coalesce((select sum(delta) from raw),0),';
 if (length(d)-length(replace(d,anchor,'')))/length(anchor)<>1 then raise exception 'advance_ledger_total_anchor_missing';end if;
 execute replace(d,anchor,anchor||E'\n  ''aftercareVersion'',1,''resolved'',coalesce((select sum(r.amount) from public.sales_advance_resolutions r where r.order_id=p_order and r.business_id=p_business and r.company_entity_id=p_entity),0),');
end $$;

alter function public.sales_v2_store_credit_history(uuid,uuid,uuid,uuid,uuid,uuid,integer) rename to sales_v2_store_credit_history_before_advance_aftercare;
create function public.sales_v2_store_credit_history(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_customer uuid,p_visit uuid default null,p_offset integer default 0)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;documents jsonb;allocations jsonb;credits jsonb;
begin
 -- Reuse exact existing role/customer/visit validation. Fetch no unbounded
 -- page from it; each final union independently pages immutable real records.
 result:=public.sales_v2_store_credit_history_before_advance_aftercare(p_business,p_group,p_entity,p_actor,p_customer,p_visit,p_offset);
 credits:=public.sales_v2_customer_credits(p_business,p_group,p_entity,p_actor,p_customer);
 with rows as (
  select d.created_at,d.event_id,jsonb_build_object('event_id',d.event_id,'visit_id',d.visit_id,'customer_id',d.customer_id,'reference',d.reference,'accounting_date',d.accounting_date,'source_kind',d.source_kind,'amount',d.amount,'snapshot',d.snapshot,'created_at',d.created_at,
   'remaining',coalesce((select sum(case when g.kind='return' then r.credit_remaining else a.amount-coalesce((select sum(x.amount) from public.sales_adjustment_credit_allocations x where x.grant_id=a.id),0) end) from public.sales_store_credit_document_grants g left join public.sales_return_resolutions r on g.kind='return' and r.id=g.grant_id left join public.sales_adjustment_credit_grants a on g.kind='adjustment' and a.id=g.grant_id where g.document_event_id=d.event_id),0)) document
  from public.sales_store_credit_documents d where d.business_id=p_business and d.business_group_id=p_group and d.company_entity_id=p_entity and d.customer_id=p_customer and (p_visit is null or d.visit_id=p_visit)
  union all
  select r.created_at,r.id,jsonb_build_object('event_id',r.id,'visit_id',null,'order_id',r.order_id,'customer_id',r.customer_id,'reference',r.reference,'accounting_date',r.accounting_date,'source_kind','advance','amount',r.amount,'remaining',r.amount-coalesce((select sum(x.amount) from public.sales_advance_credit_allocations x where x.grant_id=r.id),0),'created_at',r.created_at,
   'snapshot',jsonb_build_object('invoice',null,'order',r.source_snapshot->>'order','returnReference',null,'customer',r.source_snapshot->>'customer','advance',r.source_snapshot->'advance','lines','[]'::jsonb,'grants',jsonb_build_array(jsonb_build_object('id',r.id,'kind','advance','amount',r.amount))))
  from public.sales_advance_resolutions r join public.sales_orders o on o.id=r.order_id where r.business_id=p_business and r.business_group_id=p_group and r.company_entity_id=p_entity and r.customer_id=p_customer and r.kind='credit' and p_visit is null
 ) select coalesce(jsonb_agg(document order by created_at desc,event_id desc),'[]') into documents from (select * from rows order by created_at desc,event_id desc limit 31 offset p_offset)chosen;
 with rows as (
  select a.created_at,a.event_id,a.grant_id,jsonb_build_object('event_id',a.event_id,'grant_id',a.grant_id,'document_event_id',d.event_id,'reference',d.reference,'source_visit_id',d.visit_id,'target_visit_id',a.target_visit_id,'target_invoice',a.snapshot->>'invoice','amount',a.amount,'date',a.accounting_date,'created_at',a.created_at,'items',a.snapshot->'items') allocation
  from public.sales_store_credit_document_allocations a join public.sales_store_credit_documents d on d.event_id=a.document_event_id where d.business_id=p_business and d.business_group_id=p_group and d.company_entity_id=p_entity and d.customer_id=p_customer and (p_visit is null or d.visit_id=p_visit or a.target_visit_id=p_visit)
  union all
  select a.created_at,a.event_id,a.grant_id,jsonb_build_object('event_id',a.event_id,'grant_id',a.grant_id,'document_event_id',r.id,'reference',r.reference,'source_visit_id',null,'source_order_id',r.order_id,'target_visit_id',a.visit_id,'target_invoice',a.snapshot->>'invoice','amount',a.amount,'date',a.accounting_date,'created_at',a.created_at,'items',a.snapshot->'items')
  from public.sales_advance_credit_allocations a join public.sales_advance_resolutions r on r.id=a.grant_id where r.business_id=p_business and r.business_group_id=p_group and r.company_entity_id=p_entity and r.customer_id=p_customer and (p_visit is null or a.visit_id=p_visit)
 ) select coalesce(jsonb_agg(allocation order by created_at desc,event_id desc,grant_id desc),'[]') into allocations from (select * from rows order by created_at desc,event_id desc,grant_id desc limit 31 offset p_offset)chosen;
 return result||jsonb_build_object('documents',documents,'allocations',allocations,'available',coalesce((select sum((g->>'remaining')::numeric) from jsonb_array_elements(credits->'credits')g),0),'advanceAftercareVersion',1);
end $$;

alter function public.party_account_read(uuid,uuid,uuid,uuid,uuid,text,integer) rename to party_account_before_advance_aftercare;
create function public.party_account_read(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_party uuid,p_kind text,p_offset integer)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;due_now numeric;refunded_now numeric;credit_now numeric;begin
 result:=public.party_account_before_advance_aftercare(p_business,p_group,p_entity,p_actor,p_party,p_kind,p_offset);
 if p_kind<>'customer' then return result;end if;
 select coalesce(sum(r.amount-coalesce((select sum(p.amount) from public.sales_advance_refund_payments p where p.resolution_id=r.id),0)),0),coalesce(sum(coalesce((select sum(p.amount) from public.sales_advance_refund_payments p where p.resolution_id=r.id),0)),0) into due_now,refunded_now
 from public.sales_advance_resolutions r where r.business_id=p_business and r.company_entity_id=p_entity and r.customer_id=p_party and r.kind='refund_due';
 select coalesce(sum(r.amount-coalesce((select sum(a.amount) from public.sales_advance_credit_allocations a where a.grant_id=r.id),0)),0) into credit_now from public.sales_advance_resolutions r where r.business_id=p_business and r.company_entity_id=p_entity and r.customer_id=p_party and r.kind='credit';
 return result||jsonb_build_object('advanceAftercareVersion',1,'summary',(result->'summary')||jsonb_build_object(
  'advanceRefundDue',due_now,'advanceRefunded',refunded_now,
  'refundDue',coalesce((result#>>'{summary,refundDue}')::numeric,0)+due_now,
  'actualRefunded',coalesce((result#>>'{summary,actualRefunded}')::numeric,0)+refunded_now,
  'spendableCredit',coalesce((result#>>'{summary,spendableCredit}')::numeric,0)+credit_now));
end $$;

create function public.sales_v2_advance_aftercare_operation(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_order uuid,p_operation uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare prior public.sales_advance_aftercare_operations;begin
 perform public.customer_master_scope(p_business,p_group,p_entity,p_actor);
 if not exists(select 1 from public.sales_orders where id=p_order and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity) then raise exception 'advance_order_not_found' using errcode='P0002';end if;
 select * into prior from public.sales_advance_aftercare_operations where id=p_operation;
 if found then
  if prior.business_id<>p_business or prior.company_entity_id<>p_entity or prior.order_id<>p_order or prior.actor_id<>p_actor then raise exception 'advance_operation_scope_denied' using errcode='42501';end if;
  return jsonb_build_object('version',1,'orderId',p_order,'entity',p_entity,'operation',p_operation,'confirmedAbsent',false,'request',prior.request_snapshot->'request','result',prior.result_snapshot);
 end if;
 return jsonb_build_object('version',1,'orderId',p_order,'entity',p_entity,'operation',p_operation,'confirmedAbsent',true,'request',null,'result',null);
end $$;

-- Every new public entry is denied to browser roles. No mutable source receipt
-- permission was added, and no historical counter or document was backfilled.
revoke all on function public.sales_v2_advance_aftercare_command(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,boolean) from public,anon,authenticated,service_role;
revoke all on function public.sales_v2_advance_aftercare_state(uuid,uuid,uuid,uuid,uuid,integer),public.sales_v2_customer_credits_before_advance_aftercare(uuid,uuid,uuid,uuid,uuid),public.sales_v2_customer_credits(uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.sales_v2_advance_aftercare_state(uuid,uuid,uuid,uuid,uuid,integer),public.sales_v2_customer_credits_before_advance_aftercare(uuid,uuid,uuid,uuid,uuid),public.sales_v2_customer_credits(uuid,uuid,uuid,uuid,uuid) to service_role;
revoke all on function public.sales_v2_store_credit_history_before_advance_aftercare(uuid,uuid,uuid,uuid,uuid,uuid,integer),public.sales_v2_store_credit_history(uuid,uuid,uuid,uuid,uuid,uuid,integer),public.party_account_before_advance_aftercare(uuid,uuid,uuid,uuid,uuid,text,integer),public.party_account_read(uuid,uuid,uuid,uuid,uuid,text,integer),public.sales_v2_advance_aftercare_operation(uuid,uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.sales_v2_store_credit_history_before_advance_aftercare(uuid,uuid,uuid,uuid,uuid,uuid,integer),public.sales_v2_store_credit_history(uuid,uuid,uuid,uuid,uuid,uuid,integer),public.party_account_before_advance_aftercare(uuid,uuid,uuid,uuid,uuid,text,integer),public.party_account_read(uuid,uuid,uuid,uuid,uuid,text,integer),public.sales_v2_advance_aftercare_operation(uuid,uuid,uuid,uuid,uuid,uuid) to service_role;
notify pgrst,'reload schema';
commit;
