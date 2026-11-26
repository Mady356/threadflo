begin;
-- Preserve the balance recorded by this exact ADJ. A later collection must not
-- rewrite the historical 'reduced to' value. Missing legacy evidence stays null.
do $$declare definition text;anchor text;replacement text;begin
 select pg_get_functiondef('public.sales_v2_financial_state(uuid,uuid,uuid,uuid,uuid)'::regprocedure) into definition;
 anchor:='''settlement'',settlement,''snapshot'',snapshot)';
 replacement:='''settlement'',settlement,''snapshot'',snapshot,''balanceAfter'',
  (select case when jsonb_typeof(e.result_snapshot->''balanceDue'')=''number'' then case when
   (e.result_snapshot->>''balanceDue'')::numeric>=0
   and e.result_snapshot->>''id''=sales_amount_adjustments.id::text
   and e.result_snapshot->>''reference''=sales_amount_adjustments.reference
   and e.result_snapshot->''amount''=to_jsonb(sales_amount_adjustments.amount)
   and e.result_snapshot->>''settlement''=sales_amount_adjustments.settlement
   then (e.result_snapshot->>''balanceDue'')::numeric else null end else null end
   from public.sales_visit_events e where e.id=sales_amount_adjustments.id
   and e.visit_id=p_visit and e.business_id=p_business and e.kind=''amount_correction''))';
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'adjustment_history_identity_anchor_missing';end if;
 execute replace(definition,anchor,replacement);
end $$;

-- Prospective SC identities only. Grant balances remain the original locked
-- return/adjustment ledgers; these documents neither create nor spend credit.
create table public.sales_store_credit_documents (
 event_id uuid primary key references public.sales_visit_events(id),
 business_id uuid not null references public.businesses(id),
 business_group_id uuid not null references public.business_groups(id),
 company_entity_id uuid not null references public.company_entities(id),
 customer_id uuid not null references public.customers(id),
 visit_id uuid not null references public.sales_visits(id),
 reference text not null,accounting_date date not null,
 source_kind text not null check(source_kind in ('return','adjustment')),
 amount numeric(14,2) not null check(amount>0),snapshot jsonb not null,
 created_by uuid not null,created_at timestamptz not null default now(),
 unique(business_id,company_entity_id,reference)
);
create index sales_store_credit_documents_customer on public.sales_store_credit_documents(business_id,company_entity_id,customer_id,created_at desc,event_id desc);
create index sales_store_credit_documents_visit on public.sales_store_credit_documents(business_id,company_entity_id,visit_id,created_at desc,event_id desc);
create table public.sales_store_credit_document_grants (
 grant_id uuid primary key,document_event_id uuid not null references public.sales_store_credit_documents(event_id),
 kind text not null check(kind in ('return','adjustment')),amount numeric(14,2) not null check(amount>0)
);
create index sales_store_credit_document_grants_document on public.sales_store_credit_document_grants(document_event_id,grant_id);
create table public.sales_store_credit_document_allocations (
 event_id uuid not null references public.sales_visit_events(id),
 grant_id uuid not null references public.sales_store_credit_document_grants(grant_id),
 document_event_id uuid not null references public.sales_store_credit_documents(event_id),
 target_visit_id uuid not null references public.sales_visits(id),
 amount numeric(14,2) not null check(amount>0),accounting_date date not null,
 snapshot jsonb not null,created_at timestamptz not null default now(),primary key(event_id,grant_id)
);
create index sales_store_credit_allocations_document on public.sales_store_credit_document_allocations(document_event_id,created_at desc,event_id desc);
do $$declare t text;begin
 foreach t in array array['sales_store_credit_documents','sales_store_credit_document_grants','sales_store_credit_document_allocations'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated,service_role',t);
  execute format('grant select on public.%I to service_role',t);
  execute format('create trigger %I before update or delete on public.%I for each row execute function public.sales_aftercare_document_reject_mutation()',t||'_immutable',t);
 end loop;
end $$;
-- The existing ADJ command is INVOKER. Its scoped capture below therefore needs
-- INSERT, like its existing immutable ADJ/grant tables; no UPDATE/DELETE grant.
grant insert on public.sales_store_credit_documents,public.sales_store_credit_document_grants to service_role;

create function public.sales_capture_store_credit_document(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_visit uuid,p_event uuid,p_kind text)
returns void language plpgsql security invoker set search_path='' as $$
declare source public.sales_visits;event public.sales_visit_events;sr public.sales_return_documents;adj public.sales_amount_adjustments;
 grants jsonb;lines jsonb;amount_now numeric;entry_date date;fy integer;serial integer;reference_now text;
begin
 perform public.customer_master_scope(p_business,p_group,p_entity,p_actor);
 select * into source from public.sales_visits where id=p_visit and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity and status='confirmed' for update;
 if not found then raise exception 'credit_source_not_found';end if;
 select * into event from public.sales_visit_events where id=p_event and visit_id=p_visit and business_id=p_business and actor_id=p_actor;
 if not found or p_kind not in ('return','adjustment') or event.kind<>(case when p_kind='return' then 'return' else 'amount_correction' end) then raise exception 'credit_document_source_mismatch';end if;
 if not exists(select 1 from public.user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin',case when p_kind='return' then 'manager' else 'owner' end)) then raise exception 'credit_document_scope_denied' using errcode='42501';end if;
 if exists(select 1 from public.sales_store_credit_documents where event_id=p_event) then return;end if;
 if p_kind='return' then
  select * into sr from public.sales_return_documents where event_id=p_event and visit_id=p_visit and business_id=p_business and company_entity_id=p_entity and outcome='Store credit';
  if not found then return;end if;
  select sum(r.credit_remaining),jsonb_agg(jsonb_build_object('id',r.id,'kind','return','amount',r.credit_remaining) order by r.id)
  into amount_now,grants from public.sales_return_resolutions r where r.event_id=p_event and r.visit_id=p_visit and r.outcome='Store credit' and r.credit_remaining>0;
  lines:=sr.snapshot->'lines';entry_date:=sr.accounting_date;
 else
  select * into adj from public.sales_amount_adjustments where id=p_event and visit_id=p_visit and business_id=p_business and company_entity_id=p_entity and settlement='Store credit';
  if not found then return;end if;
  select g.amount,jsonb_build_array(jsonb_build_object('id',g.id,'kind','adjustment','amount',g.amount)) into amount_now,grants from public.sales_adjustment_credit_grants g where g.id=p_event and g.customer_id=source.customer_id and g.business_id=p_business and g.company_entity_id=p_entity;
  select jsonb_agg(jsonb_build_object('name',l.snapshot->>'name','code',l.snapshot->>'code','colour',coalesce(l.snapshot->>'pieceColour',''),'size',coalesce(l.snapshot->>'pieceSize',''),'unit',l.snapshot->>'unit','quantity',(c->>'quantity')::numeric) order by c->>'lineId')
  into lines from jsonb_array_elements(adj.snapshot->'lines') c join public.sales_visit_lines l on l.id=(c->>'lineId')::uuid and l.visit_id=p_visit;
  entry_date:=adj.accounting_date;
 end if;
 if coalesce(amount_now,0)<=0 then return;end if;
 if source.customer_id is null or grants is null or lines is null then raise exception 'credit_document_source_mismatch';end if;
 fy:=extract(year from entry_date)::integer-case when extract(month from entry_date)<4 then 1 else 0 end;
 insert into public.sales_v2_document_sequences values(p_business,p_entity,'SC',fy,1)
 on conflict(business_id,company_entity_id,kind,fiscal_year) do update set last_number=public.sales_v2_document_sequences.last_number+1 returning last_number into serial;
 reference_now:='SC/'||to_char(make_date(fy,4,1),'YY')||to_char(make_date(fy+1,3,31),'YY')||'/'||lpad(serial::text,6,'0');
 insert into public.sales_store_credit_documents(event_id,business_id,business_group_id,company_entity_id,customer_id,visit_id,reference,accounting_date,source_kind,amount,snapshot,created_by)
 values(p_event,p_business,p_group,p_entity,source.customer_id,p_visit,reference_now,entry_date,p_kind,amount_now,
  jsonb_build_object('invoice',source.document#>>'{document,h,issued_invoice_number}','returnReference',sr.reference,'customer',source.document#>>'{document,h,customer_name}','lines',lines,'grants',grants),p_actor);
 insert into public.sales_store_credit_document_grants(grant_id,document_event_id,kind,amount)
 select (g->>'id')::uuid,p_event,g->>'kind',(g->>'amount')::numeric from jsonb_array_elements(grants) g;
end $$;
revoke all on function public.sales_capture_store_credit_document(uuid,uuid,uuid,uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.sales_capture_store_credit_document(uuid,uuid,uuid,uuid,uuid,uuid,text) to service_role;

do $$declare definition text;anchor text;begin
 select pg_get_functiondef('public.sales_capture_return_document(uuid,uuid,uuid,uuid,uuid,jsonb)'::regprocedure) into definition;
 anchor:='end';
 -- Replace the exact end of the capture body, not its internal conditionals.
 anchor:=E'\nend';
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'store_credit_return_capture_anchor_missing';end if;
 execute replace(definition,anchor,E'\n perform public.sales_capture_store_credit_document(p_business,p_group,source.company_entity_id,p_actor,p_id,p_event,''return'');\nend');
 select pg_get_functiondef('public.sales_v2_adjust_amount(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb)'::regprocedure) into definition;
 anchor:=' update sales_visit_events set result_snapshot=result where id=p_operation;';
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'store_credit_adjustment_capture_anchor_missing';end if;
 execute replace(definition,anchor,anchor||E'\n perform public.sales_capture_store_credit_document(p_business,p_group,p_entity,p_actor,p_visit,p_operation,''adjustment'');');
end $$;

-- Capture exact, newly committed credit allocations from the validated command
-- payload and actual receipt totals, never from mutable replacement_visit_id.
create function public.sales_capture_store_credit_allocations(p_business uuid,p_group uuid,p_actor uuid,p_visit uuid,p_event uuid,p_payload jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare source public.sales_visits;allocation jsonb;grant_row public.sales_store_credit_document_grants;doc public.sales_store_credit_documents;
 expected numeric;recorded numeric;items jsonb;
begin
 if jsonb_array_length(coalesce(p_payload->'creditAllocations','[]'))=0 then return;end if;
 select * into source from public.sales_visits where id=p_visit and business_id=p_business and business_group_id=p_group and status='confirmed';
 if not found then raise exception 'credit_allocation_source_mismatch';end if;
 perform public.customer_master_scope(p_business,p_group,source.company_entity_id,p_actor);
 if not exists(select 1 from public.sales_visit_events where id=p_event and visit_id=p_visit and business_id=p_business and actor_id=p_actor and kind='confirm') then raise exception 'credit_allocation_source_mismatch';end if;
 select coalesce(sum((p->>'amount')::numeric),0) into expected from jsonb_array_elements(p_payload->'creditAllocations') p;
 select coalesce(sum(amount),0) into recorded from public.sales_receipts where event_id=p_event and visit_id=p_visit and mode='Return credit';
 if expected<>recorded then raise exception 'credit_allocation_receipt_mismatch';end if;
 select jsonb_agg(jsonb_build_object('name',l.snapshot->>'name','code',l.snapshot->>'code','colour',coalesce(l.snapshot->>'pieceColour',''),'size',coalesce(l.snapshot->>'pieceSize',''),'unit',l.snapshot->>'unit','quantity',l.quantity) order by l.id) into items from public.sales_visit_lines l where l.visit_id=p_visit;
 for allocation in select value from jsonb_array_elements(p_payload->'creditAllocations') loop
  select * into grant_row from public.sales_store_credit_document_grants where grant_id=(allocation->>'id')::uuid and kind=allocation->>'kind';
  if not found then continue;end if; -- Real historical credit, no invented SC.
  select * into doc from public.sales_store_credit_documents where event_id=grant_row.document_event_id and business_id=p_business and business_group_id=p_group and company_entity_id=source.company_entity_id and customer_id=source.customer_id;
  if not found or (allocation->>'amount')::numeric<=0 then raise exception 'credit_allocation_document_mismatch';end if;
  insert into public.sales_store_credit_document_allocations(event_id,grant_id,document_event_id,target_visit_id,amount,accounting_date,snapshot)
  values(p_event,grant_row.grant_id,doc.event_id,p_visit,(allocation->>'amount')::numeric,(source.document#>>'{document,h,date}')::date,
   jsonb_build_object('invoice',source.document#>>'{document,h,issued_invoice_number}','items',items));
 end loop;
end $$;
revoke all on function public.sales_capture_store_credit_allocations(uuid,uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
do $$declare definition text;anchor text;begin
 select pg_get_functiondef('public.sales_visit_before_v2_fulfilment(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) into definition;
 anchor:=' return result;';
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'store_credit_allocation_capture_anchor_missing';end if;
 execute replace(definition,anchor,E' if p_action=''confirm'' then perform public.sales_capture_store_credit_allocations(p_business,p_group,p_actor,p_id,p_event,p_payload);end if;\n'||anchor);
end $$;

-- Existing available-grant API stays backward compatible. A real SC reference
-- is additive and nullable for historical credit; the old invoice reference is
-- not mislabelled as an SC document number.
alter function public.sales_v2_customer_credits(uuid,uuid,uuid,uuid,uuid) rename to sales_v2_customer_credits_before_documents;
create function public.sales_v2_customer_credits(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_customer uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;credits jsonb;
begin
 result:=public.sales_v2_customer_credits_before_documents(p_business,p_group,p_entity,p_actor,p_customer);
 select coalesce(jsonb_agg(c.value||jsonb_build_object('documentReference',d.reference,'returnReference',d.snapshot->>'returnReference','documentEvent',d.event_id) order by c.ordinality),'[]') into credits
 from jsonb_array_elements(result->'credits') with ordinality c(value,ordinality)
 left join public.sales_store_credit_document_grants g on g.grant_id=(c.value->>'id')::uuid and g.kind=c.value->>'kind'
 left join public.sales_store_credit_documents d on d.event_id=g.document_event_id and d.business_id=p_business and d.company_entity_id=p_entity and d.customer_id=p_customer;
 return result||jsonb_build_object('credits',credits,'documentVersion',1);
end $$;
revoke all on function public.sales_v2_customer_credits_before_documents(uuid,uuid,uuid,uuid,uuid),public.sales_v2_customer_credits(uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.sales_v2_customer_credits_before_documents(uuid,uuid,uuid,uuid,uuid),public.sales_v2_customer_credits(uuid,uuid,uuid,uuid,uuid) to service_role;

create function public.sales_v2_store_credit_history(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_customer uuid,p_visit uuid default null,p_offset integer default 0)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare credits jsonb;documents jsonb;allocations jsonb;
begin
 perform public.customer_master_scope(p_business,p_group,p_entity,p_actor);
 if p_offset is null or p_offset<0 then raise exception 'invalid_credit_history_page';end if;
 if not exists(select 1 from public.customers where id=p_customer and business_group_id=p_group) then raise exception 'credit_customer_not_found' using errcode='P0002';end if;
 if p_visit is not null and not exists(select 1 from public.sales_visits where id=p_visit and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity and customer_id=p_customer and status='confirmed') then raise exception 'credit_visit_not_found' using errcode='P0002';end if;
 credits:=public.sales_v2_customer_credits(p_business,p_group,p_entity,p_actor,p_customer);
 select coalesce(jsonb_agg(row.document order by row.created_at desc,row.event_id desc),'[]') into documents from (
  select d.created_at,d.event_id,jsonb_build_object('event_id',d.event_id,'visit_id',d.visit_id,'customer_id',d.customer_id,'reference',d.reference,'accounting_date',d.accounting_date,'source_kind',d.source_kind,'amount',d.amount,'snapshot',d.snapshot,'created_at',d.created_at,
   'remaining',coalesce((select sum(case when g.kind='return' then r.credit_remaining else a.amount-coalesce((select sum(x.amount) from public.sales_adjustment_credit_allocations x where x.grant_id=a.id),0) end)
    from public.sales_store_credit_document_grants g left join public.sales_return_resolutions r on g.kind='return' and r.id=g.grant_id left join public.sales_adjustment_credit_grants a on g.kind='adjustment' and a.id=g.grant_id where g.document_event_id=d.event_id),0)) document
  from public.sales_store_credit_documents d where d.business_id=p_business and d.business_group_id=p_group and d.company_entity_id=p_entity and d.customer_id=p_customer and (p_visit is null or d.visit_id=p_visit)
  order by d.created_at desc,d.event_id desc limit 31 offset p_offset
 ) row;
 select coalesce(jsonb_agg(row.allocation order by row.created_at desc,row.event_id desc),'[]') into allocations from (
  select a.created_at,a.event_id,jsonb_build_object('event_id',a.event_id,'grant_id',a.grant_id,'document_event_id',d.event_id,'reference',d.reference,'source_visit_id',d.visit_id,'target_visit_id',a.target_visit_id,'target_invoice',a.snapshot->>'invoice','amount',a.amount,'date',a.accounting_date,'created_at',a.created_at,'items',a.snapshot->'items') allocation
  from public.sales_store_credit_document_allocations a join public.sales_store_credit_documents d on d.event_id=a.document_event_id
  where d.business_id=p_business and d.business_group_id=p_group and d.company_entity_id=p_entity and d.customer_id=p_customer and (p_visit is null or d.visit_id=p_visit or a.target_visit_id=p_visit)
  order by a.created_at desc,a.event_id desc,a.grant_id desc limit 31 offset p_offset
 ) row;
 return jsonb_build_object('version',1,'entity',p_entity,'customer',p_customer,'visit',p_visit,'available',coalesce((select sum((c->>'remaining')::numeric) from jsonb_array_elements(credits->'credits') c),0),'documents',documents,'allocations',allocations);
end $$;
revoke all on function public.sales_v2_store_credit_history(uuid,uuid,uuid,uuid,uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.sales_v2_store_credit_history(uuid,uuid,uuid,uuid,uuid,uuid,integer) to service_role;
notify pgrst,'reload schema';
commit;
