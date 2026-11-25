begin;
-- Prospective, immutable SR/RF document identities. Do not backfill or renumber
-- historical returns, infer money sent, or replay stock/accounting events.
alter table public.sales_v2_document_sequences drop constraint sales_v2_document_sequences_kind_check;
alter table public.sales_v2_document_sequences add constraint sales_v2_document_sequences_kind_check
 check(kind in ('ADJ','RC','SC','ADV','SR','RF'));

create table public.sales_return_documents (
 event_id uuid primary key references public.sales_visit_events(id),
 business_id uuid not null references public.businesses(id),
 business_group_id uuid not null references public.business_groups(id),
 company_entity_id uuid not null references public.company_entities(id),
 visit_id uuid not null references public.sales_visits(id),
 reference text not null,
 accounting_date date not null,
 amount numeric(14,2) not null check(amount>=0),
 outcome text not null check(outcome in ('Refund','Store credit','Exchange','Balance adjustment')),
 snapshot jsonb not null,
 created_by uuid not null,
 created_at timestamptz not null default now(),
 unique(business_id,company_entity_id,reference)
);
create index sales_return_documents_source on public.sales_return_documents(business_id,company_entity_id,visit_id,created_at,event_id);
create table public.sales_refund_documents (
 operation_id uuid primary key references public.sales_refund_payment_operations(id),
 business_id uuid not null references public.businesses(id),
 business_group_id uuid not null references public.business_groups(id),
 company_entity_id uuid not null references public.company_entities(id),
 visit_id uuid not null references public.sales_visits(id),
 payable_id uuid not null references public.sales_refund_payables(id),
 reference text not null,
 accounting_date date not null,
 amount numeric(14,2) not null check(amount>0),
 snapshot jsonb not null,
 created_by uuid not null,
 created_at timestamptz not null default now(),
 unique(business_id,company_entity_id,reference)
);
create index sales_refund_documents_source on public.sales_refund_documents(business_id,company_entity_id,visit_id,created_at,operation_id);
do $$declare t text;begin
 foreach t in array array['sales_return_documents','sales_refund_documents'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated,service_role',t);
  execute format('grant select on public.%I to service_role',t);
 end loop;
end $$;
create function public.sales_aftercare_document_reject_mutation() returns trigger language plpgsql security invoker set search_path='' as $$
begin raise exception 'aftercare_document_is_immutable';end $$;
revoke all on function public.sales_aftercare_document_reject_mutation() from public,anon,authenticated,service_role;
create trigger sales_return_documents_immutable before update or delete on public.sales_return_documents
 for each row execute function public.sales_aftercare_document_reject_mutation();
create trigger sales_refund_documents_immutable before update or delete on public.sales_refund_documents
 for each row execute function public.sales_aftercare_document_reject_mutation();

-- Capture inside the existing return hook, not another layer around every
-- command (especially recursive atomic exchanges). Private INVOKER helper,
-- callable only by that already-authorised command's owner.
create function public.sales_capture_return_document(p_business uuid,p_group uuid,p_actor uuid,p_id uuid,p_event uuid,p_payload jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare source public.sales_visits;entry_date date;fy integer;serial integer;reference_now text;
 returned_lines jsonb;returned_amount numeric;location_now uuid;location_name text;
begin
 select * into source from public.sales_visits where id=p_id and business_id=p_business and business_group_id=p_group for update;
 if not found then raise exception 'sale_not_found';end if;
 perform public.customer_master_scope(p_business,p_group,source.company_entity_id,p_actor);
 if not exists(select 1 from public.user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin','manager')) then raise exception 'return_scope_denied' using errcode='42501';end if;
 if not exists(select 1 from public.sales_visit_events where id=p_event and visit_id=p_id and business_id=p_business and actor_id=p_actor and kind='return') then raise exception 'return_document_source_mismatch';end if;
 if jsonb_typeof(p_payload->'lines') is distinct from 'array' or jsonb_array_length(p_payload->'lines') not between 1 and 150 or
  (select count(distinct l->>'id') from jsonb_array_elements(p_payload->'lines') l)<>jsonb_array_length(p_payload->'lines') then raise exception 'distinct_original_return_lines_required';end if;
 select coalesce(sum(r.amount),0),jsonb_agg(jsonb_build_object(
  'resolutionId',r.id,'returnId',r.return_id,'lineId',r.line_id,'name',l.snapshot->>'name','code',l.snapshot->>'code',
  'colour',coalesce(l.snapshot->>'pieceColour',''),'size',coalesce(l.snapshot->>'pieceSize',''),'unit',l.snapshot->>'unit',
  'quantity',r.quantity,'amount',r.amount,'condition',s.condition,'disposition',p.value->>'disposition','taxSnapshot',r.tax_snapshot) order by p.ordinality)
 into returned_amount,returned_lines
 from public.sales_return_resolutions r join public.sales_visit_lines l on l.id=r.line_id and l.visit_id=p_id
 join public.sales_returns s on s.id=r.return_id
 join jsonb_array_elements(p_payload->'lines') with ordinality p(value,ordinality) on p.value->>'id'=r.line_id::text
 where r.event_id=p_event and r.visit_id=p_id;
 if returned_lines is null or jsonb_array_length(returned_lines)<>jsonb_array_length(p_payload->'lines') then raise exception 'return_document_source_mismatch';end if;
 location_now:=coalesce(nullif(p_payload->>'location','')::uuid,source.location_id);
 select to_jsonb(l)->>'name' into location_name from public.inventory_locations l where l.id=location_now and l.company_entity_id=source.company_entity_id;
 if not found then raise exception 'return_location_not_authorised';end if;
 entry_date:=coalesce(nullif(p_payload->>'accountingDate','')::date,(now() at time zone 'Asia/Kolkata')::date);
 if entry_date<(source.document#>>'{document,h,date}')::date or entry_date>(now() at time zone 'Asia/Kolkata')::date then raise exception 'invalid_return_date';end if;
 if entry_date<(now() at time zone 'Asia/Kolkata')::date and not exists(select 1 from public.user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin')) then raise exception 'backdated_return_requires_owner' using errcode='42501';end if;
 fy:=extract(year from entry_date)::integer-case when extract(month from entry_date)<4 then 1 else 0 end;
 insert into public.sales_v2_document_sequences values(p_business,source.company_entity_id,'SR',fy,1)
 on conflict(business_id,company_entity_id,kind,fiscal_year) do update set last_number=public.sales_v2_document_sequences.last_number+1 returning last_number into serial;
 reference_now:='SR/'||to_char(make_date(fy,4,1),'YY')||to_char(make_date(fy+1,3,31),'YY')||'/'||lpad(serial::text,6,'0');
 insert into public.sales_return_documents(event_id,business_id,business_group_id,company_entity_id,visit_id,reference,accounting_date,amount,outcome,snapshot,created_by)
 values(p_event,p_business,p_group,source.company_entity_id,p_id,reference_now,entry_date,returned_amount,p_payload->>'outcome',
  jsonb_build_object('invoice',source.document#>>'{document,h,issued_invoice_number}','customer',source.document#>>'{document,h,customer_name}',
   'locationId',location_now,'location',coalesce(location_name,''),'reason',coalesce(p_payload->>'reason',''),'lines',returned_lines),p_actor);
end $$;
revoke all on function public.sales_capture_return_document(uuid,uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
do $$declare definition text;anchor text;begin
 select pg_get_functiondef('public.sales_visit_before_v2_fulfilment(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) into definition;
 anchor:=' if credit_total>0 then';
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'return_document_capture_anchor_missing';end if;
 definition:=replace(definition,anchor,' if p_action=''return'' then perform public.sales_capture_return_document(p_business,p_group,p_actor,p_id,p_event,p_payload);end if;'||E'\n'||anchor);
 execute definition;
end $$;

alter function public.sales_refund_payment_command(uuid,uuid,uuid,uuid,uuid,uuid,uuid,integer,jsonb,date,boolean) rename to sales_refund_before_v2_documents;
create function public.sales_refund_payment_command(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_visit uuid,p_payable uuid,p_operation uuid,p_revision integer,p_payments jsonb,p_date date,p_demo boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;source public.sales_visits;methods jsonb;amount_now numeric;fy integer;serial integer;reference_now text;
begin
 perform public.customer_master_scope(p_business,p_group,p_entity,p_actor);
 if not exists(select 1 from public.user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin','manager')) then raise exception 'refund_scope_denied' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_operation::text,34));
 if exists(select 1 from public.sales_refund_payment_operations where id=p_operation) then
  return public.sales_refund_before_v2_documents(p_business,p_group,p_entity,p_actor,p_visit,p_payable,p_operation,p_revision,p_payments,p_date,p_demo);
 end if;
 result:=public.sales_refund_before_v2_documents(p_business,p_group,p_entity,p_actor,p_visit,p_payable,p_operation,p_revision,p_payments,p_date,p_demo);
 select * into source from public.sales_visits where id=p_visit and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity;
 if not found then raise exception 'refund_scope_denied' using errcode='42501';end if;
 select sum(r.amount),jsonb_agg(jsonb_build_object('receiptId',r.id,'method',e.payload->>'refundMethod','amount',r.amount,'reference',coalesce(e.payload->>'refundReference','')) order by r.created_at,r.id)
 into amount_now,methods from public.sales_receipts r join public.sales_visit_events e on e.id=r.event_id and e.visit_id=r.visit_id
 where r.visit_id=p_visit and r.mode='Refund' and e.business_id=p_business and e.kind='refund_payment' and e.payload->>'parentOperation'=p_operation::text and e.payload->>'refundPayable'=p_payable::text;
 if amount_now is null or amount_now<=0 or jsonb_array_length(methods)<>jsonb_array_length(p_payments) or amount_now is distinct from (select sum((p->>'amount')::numeric) from jsonb_array_elements(p_payments) p) then raise exception 'refund_document_source_mismatch';end if;
 fy:=extract(year from p_date)::integer-case when extract(month from p_date)<4 then 1 else 0 end;
 insert into public.sales_v2_document_sequences values(p_business,p_entity,'RF',fy,1)
 on conflict(business_id,company_entity_id,kind,fiscal_year) do update set last_number=public.sales_v2_document_sequences.last_number+1 returning last_number into serial;
 reference_now:='RF/'||to_char(make_date(fy,4,1),'YY')||to_char(make_date(fy+1,3,31),'YY')||'/'||lpad(serial::text,6,'0');
 insert into public.sales_refund_documents(operation_id,business_id,business_group_id,company_entity_id,visit_id,payable_id,reference,accounting_date,amount,snapshot,created_by)
 values(p_operation,p_business,p_group,p_entity,p_visit,p_payable,reference_now,p_date,amount_now,
  jsonb_build_object('invoice',source.document#>>'{document,h,issued_invoice_number}','customer',source.document#>>'{document,h,customer_name}','methods',methods,'verification','staff_recorded'),p_actor);
 return result;
end $$;
revoke all on function public.sales_refund_payment_command(uuid,uuid,uuid,uuid,uuid,uuid,uuid,integer,jsonb,date,boolean) from public,anon,authenticated;
grant execute on function public.sales_refund_payment_command(uuid,uuid,uuid,uuid,uuid,uuid,uuid,integer,jsonb,date,boolean) to service_role;
revoke all on function public.sales_refund_before_v2_documents(uuid,uuid,uuid,uuid,uuid,uuid,uuid,integer,jsonb,date,boolean) from public,anon,authenticated,service_role;

alter function public.sales_refund_state(uuid,uuid,uuid,uuid,uuid,integer) rename to sales_refund_state_before_v2_documents;
create function public.sales_refund_state(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_visit uuid,p_offset integer default 0)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;payments jsonb;
begin
 result:=public.sales_refund_state_before_v2_documents(p_business,p_group,p_entity,p_actor,p_visit,p_offset);
 select coalesce(jsonb_agg(p.value||jsonb_build_object('documentReference',d.reference) order by p.ordinality),'[]') into payments
 from jsonb_array_elements(result->'payments') with ordinality p(value,ordinality)
 left join public.sales_receipts r on r.id=(p.value->>'id')::uuid and r.visit_id=p_visit
 left join public.sales_visit_events e on e.id=r.event_id and e.business_id=p_business and e.visit_id=p_visit
 left join public.sales_refund_documents d on d.operation_id=(e.payload->>'parentOperation')::uuid and d.business_id=p_business and d.company_entity_id=p_entity and d.visit_id=p_visit;
 return result||jsonb_build_object('payments',payments,'documentVersion',1);
end $$;
revoke all on function public.sales_refund_state(uuid,uuid,uuid,uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.sales_refund_state(uuid,uuid,uuid,uuid,uuid,integer) to service_role;
-- The prior read already performs identical explicit actor/store checks and
-- must remain callable by the INVOKER projection, not a new DEFINER bypass.
revoke all on function public.sales_refund_state_before_v2_documents(uuid,uuid,uuid,uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.sales_refund_state_before_v2_documents(uuid,uuid,uuid,uuid,uuid,integer) to service_role;

create index sales_exchange_original_lookup on public.sales_visit_events(business_id,(payload->>'originalVisit'),created_at desc,id desc) where kind='exchange';
create function public.sales_v2_exchange_links(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_visit uuid,p_offset integer default 0)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare links jsonb;
begin
 perform public.customer_master_scope(p_business,p_group,p_entity,p_actor);
 if p_offset is null or p_offset<0 then raise exception 'invalid_exchange_history_page';end if;
 if not exists(select 1 from public.sales_visits where id=p_visit and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity and status='confirmed') then raise exception 'exchange_source_not_found' using errcode='P0002';end if;
 select coalesce(jsonb_agg(row.link order by row.created_at desc,row.id desc),'[]') into links from (
 select e.id,e.created_at,jsonb_build_object('operationId',e.id,'date',e.created_at,
  'originalVisitId',o.id,'returnEventId',e.payload->>'returnEvent','returnReference',d.reference,
  'replacementVisitId',n.id,'replacementInvoice',coalesce(nullif(n.document#>>'{document,h,issued_invoice_number}',''),s.invoice_number),
  'replacementTotal',n.total,'customer',n.document#>>'{document,h,customer_name}',
  'returnDocument',case when d.event_id is null then null else jsonb_build_object('event_id',d.event_id,'visit_id',d.visit_id,'reference',d.reference,'accounting_date',d.accounting_date,'amount',d.amount,'outcome',d.outcome,'snapshot',d.snapshot,'created_at',d.created_at) end,
  'replacementLines',coalesce((select jsonb_agg(jsonb_build_object('lineId',l.id,'name',l.snapshot->>'name','code',l.snapshot->>'code',
   'colour',coalesce(l.snapshot->>'pieceColour',''),'size',coalesce(l.snapshot->>'pieceSize',''),'quantity',l.quantity,'unit',l.snapshot->>'unit','amount',l.total) order by l.id) from public.sales_visit_lines l where l.visit_id=n.id),'[]'),
  'payments',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'method',r.mode,'amount',r.amount,'reference',
   case when (select count(*) from jsonb_array_elements(coalesce(c.payload->'payments','[]')) p where p->>'mode'=r.mode and (p->>'amount')::numeric=r.amount)=1
    then (select p->>'reference' from jsonb_array_elements(coalesce(c.payload->'payments','[]')) p where p->>'mode'=r.mode and (p->>'amount')::numeric=r.amount limit 1) else null end)
   order by r.created_at,r.id) from public.sales_receipts r join public.sales_visit_events c on c.id=r.event_id and c.visit_id=r.visit_id
   where r.visit_id=n.id and r.event_id=(e.payload->>'replacementEvent')::uuid and r.mode in ('Cash','UPI','Card','Bank transfer')),'[]')) link
 from public.sales_visit_events e
 join public.sales_visits n on n.id=e.visit_id and n.business_id=p_business and n.business_group_id=p_group and n.company_entity_id=p_entity and n.status='confirmed'
 join public.sales_visits o on o.id=(e.payload->>'originalVisit')::uuid and o.business_id=p_business and o.business_group_id=p_group and o.company_entity_id=p_entity and o.status='confirmed'
 left join public.sale_entries s on s.id=n.sale_id
 left join public.sales_return_documents d on d.event_id=(e.payload->>'returnEvent')::uuid and d.visit_id=o.id and d.business_id=p_business and d.company_entity_id=p_entity
 where e.kind='exchange' and e.business_id=p_business and (n.id=p_visit or o.id=p_visit)
 order by e.created_at desc,e.id desc limit 31 offset p_offset
 ) row;
 return jsonb_build_object('version',1,'entity',p_entity,'visit',p_visit,'links',links);
end $$;
revoke all on function public.sales_v2_exchange_links(uuid,uuid,uuid,uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.sales_v2_exchange_links(uuid,uuid,uuid,uuid,uuid,integer) to service_role;
notify pgrst,'reload schema';
commit;
