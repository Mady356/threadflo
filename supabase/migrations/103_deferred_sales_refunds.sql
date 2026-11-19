begin;
-- Prospective refund obligations. Older returns retain their existing paid
-- refund records; no historical cash/credit/stock event is replayed or inferred.
create table public.sales_refund_payables (
 id uuid primary key references public.sales_visit_events(id),
 business_id uuid not null references public.businesses(id),
 business_group_id uuid not null references public.business_groups(id),
 company_entity_id uuid not null references public.company_entities(id),
 visit_id uuid not null references public.sales_visits(id),
 customer_id uuid references public.customers(id),
 amount numeric(14,2) not null check(amount>0),
 paid numeric(14,2) not null default 0 check(paid>=0 and paid<=amount),
 planned_method text not null check(planned_method in ('Cash','UPI','Card','Bank transfer')),
 revision integer not null default 1 check(revision>0),
 accounting_date date not null,
 created_at timestamptz not null default now()
);
create index sales_refund_payables_visit on public.sales_refund_payables(business_id,company_entity_id,visit_id,created_at,id);
create index sales_refund_payables_customer on public.sales_refund_payables(business_id,company_entity_id,customer_id,created_at desc,id);
create table public.sales_refund_payment_operations (
 id uuid primary key,
 business_id uuid not null references public.businesses(id),
 payable_id uuid not null references public.sales_refund_payables(id),
 request_snapshot jsonb not null,
 result_snapshot jsonb not null,
 created_at timestamptz not null default now()
);
alter table public.sales_refund_payables enable row level security;
alter table public.sales_refund_payment_operations enable row level security;
revoke all on public.sales_refund_payables,public.sales_refund_payment_operations from public,anon,authenticated;
grant select,insert,update on public.sales_refund_payables to service_role;
grant select,insert on public.sales_refund_payment_operations to service_role;

create function public.sales_refund_obligation(p_business uuid,p_group uuid,p_actor uuid,p_visit uuid,p_event uuid,p_amount numeric,p_method text)
returns void language plpgsql security invoker set search_path=public as $$
declare v sales_visits; original sales_visit_events; expected numeric; prior sales_refund_payables;
begin
 select * into v from sales_visits where id=p_visit and business_id=p_business and business_group_id=p_group;
 if not found then raise exception 'refund_scope_denied' using errcode='42501';end if;
 perform customer_master_scope(p_business,p_group,v.company_entity_id,p_actor);
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin','manager')) then raise exception 'refund_scope_denied' using errcode='42501';end if;
 select * into original from sales_visit_events where id=p_event and visit_id=p_visit and business_id=p_business and kind='return';
 if not found or original.payload->>'refundPayableVersion' is distinct from '1' or original.payload->>'outcome' is distinct from 'Refund' then raise exception 'refund_original_required';end if;
 select sum(amount) into expected from sales_return_resolutions where visit_id=p_visit and event_id=p_event and outcome='Refund';
 if p_amount is null or p_amount<=0 or p_amount is distinct from expected or p_method is null or p_method not in ('Cash','UPI','Card','Bank transfer') then raise exception 'invalid_refund_obligation';end if;
 select * into prior from sales_refund_payables where id=p_event;
 if found then
  if prior.business_id<>p_business or prior.visit_id<>p_visit or prior.amount<>p_amount or prior.planned_method<>p_method then raise exception 'refund_payload_changed' using errcode='40001';end if;
  return;
 end if;
 insert into sales_refund_payables(id,business_id,business_group_id,company_entity_id,visit_id,customer_id,amount,planned_method,accounting_date)
 values(p_event,p_business,p_group,v.company_entity_id,p_visit,v.customer_id,p_amount,p_method,coalesce(nullif(original.payload->>'accountingDate','')::date,original.created_at::date));
end $$;

-- Change only the new explicit version. Established legacy commands keep their
-- old behavior, including their original receipts and exchange semantics.
do $migration$
declare definition text;
 refund_anchor constant text:='if p_payload->>''outcome''=''Refund'' then insert into sales_receipts(visit_id,event_id,amount,mode) values(p_id,p_event,total_now,''Refund'');end if;';
 return_anchor constant text:='update sales_visits set returned=returned+total_now where id=p_id;';
 branch_anchor constant text:='elsif p_action=''return'' then';
begin
 select pg_get_functiondef('public.sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) into definition;
 if position(refund_anchor in definition)=0 or position(return_anchor in definition)=0 or position(branch_anchor in definition)=0 then raise exception 'review_sales_command_before_refund_payables';end if;
 definition:=replace(definition,branch_anchor,branch_anchor||E'\n'||'if p_payload ? ''refundPayableVersion'' and (p_payload->>''refundPayableVersion'' is distinct from ''1'' or p_payload->>''outcome'' is distinct from ''Refund'') then raise exception ''unsupported_refund_version'';end if;');
 definition:=replace(definition,refund_anchor,
  'if p_payload->>''outcome''=''Refund'' and p_payload->>''refundPayableVersion'' is distinct from ''1'' then insert into sales_receipts(visit_id,event_id,amount,mode) values(p_id,p_event,total_now,''Refund'');end if;');
 definition:=replace(definition,return_anchor,return_anchor||E'\n'||
  'if p_payload->>''outcome''=''Refund'' and p_payload->>''refundPayableVersion''=''1'' then perform sales_refund_obligation(p_business,p_group,p_actor,p_id,p_event,total_now,p_payload->>''refundMethod'');end if;');
 execute definition;
end $migration$;

create function public.sales_refund_state(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_visit uuid,p_offset integer default 0)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare payables jsonb; payments jsonb;
begin
 perform customer_master_scope(p_business,p_group,p_entity,p_actor);
 if p_offset is null or p_offset<0 then raise exception 'invalid_refund_offset';end if;
 if not exists(select 1 from sales_visits where id=p_visit and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity and status='confirmed') then raise exception 'refund_source_not_found' using errcode='P0002';end if;
 select coalesce(jsonb_agg(to_jsonb(row)),'[]') into payables from
  (select id,visit_id,amount,paid,amount-paid remaining,planned_method,revision,accounting_date,created_at from sales_refund_payables where business_id=p_business and company_entity_id=p_entity and visit_id=p_visit order by created_at desc,id limit 31 offset p_offset) row;
 select coalesce(jsonb_agg(to_jsonb(row)),'[]') into payments from
  (select r.id,r.amount,e.payload->>'refundMethod' method,e.payload->>'refundReference' reference,e.payload->>'refundPayable' payable,e.payload->>'accountingDate' date,r.created_at
   from sales_receipts r join sales_visit_events e on e.id=r.event_id and e.visit_id=r.visit_id
   where r.visit_id=p_visit and r.mode='Refund' and e.kind='refund_payment' and e.business_id=p_business order by r.created_at desc,r.id limit 31 offset p_offset) row;
 return jsonb_build_object('ledgerVersion',1,'payables',payables,'payments',payments);
end $$;

create function public.sales_refund_payment_command(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_visit uuid,p_payable uuid,p_operation uuid,p_revision integer,p_payments jsonb,p_date date,p_demo boolean)
returns jsonb language plpgsql security invoker set search_path=public as $$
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
end $$;

-- Existing 102 entries already display each actual refund's method/source.
-- New obligations are authoritative for payable totals; legacy inline refunds
-- continue to reconcile against their own original event receipts.
alter function public.party_account_read(uuid,uuid,uuid,uuid,uuid,text,integer) rename to party_account_before_refund_payables;
create function public.party_account_read(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_party uuid,p_kind text,p_offset integer)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare result jsonb; remaining numeric; obligations jsonb;
begin
 result:=party_account_before_refund_payables(p_business,p_group,p_entity,p_actor,p_party,p_kind,p_offset);
 if p_kind='customer' then
  select coalesce(sum(greatest(0,e.amount-coalesce((select sum(r.amount) from sales_receipts r where r.event_id=e.event_id and r.visit_id=e.visit_id and r.mode='Refund' and r.status='staff_recorded'),0))),0) into remaining from
   (select c.visit_id,c.event_id,sum(c.amount) amount from sales_return_resolutions c join sales_visits v on v.id=c.visit_id where v.business_id=p_business and v.company_entity_id=p_entity and v.customer_id=p_party and v.status='confirmed' and c.outcome='Refund' and not exists(select 1 from sales_refund_payables p where p.id=c.event_id) group by c.visit_id,c.event_id) e;
  select remaining+coalesce(sum(amount-paid),0) into remaining from sales_refund_payables where business_id=p_business and company_entity_id=p_entity and customer_id=p_party;
  result:=jsonb_set(result,'{summary,refundDue}',to_jsonb(remaining));
  select coalesce(jsonb_agg(to_jsonb(row)),'[]') into obligations from(select id,visit_id,amount,paid,amount-paid remaining,planned_method,revision,accounting_date,created_at from sales_refund_payables where business_id=p_business and company_entity_id=p_entity and customer_id=p_party order by created_at desc,id limit 31 offset p_offset) row;
  result:=result||jsonb_build_object('refundPayables',obligations);
 end if;
 return result;
end $$;
revoke all on function public.sales_refund_obligation(uuid,uuid,uuid,uuid,uuid,numeric,text),public.sales_refund_state(uuid,uuid,uuid,uuid,uuid,integer),public.sales_refund_payment_command(uuid,uuid,uuid,uuid,uuid,uuid,uuid,integer,jsonb,date,boolean),public.party_account_read(uuid,uuid,uuid,uuid,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.sales_refund_obligation(uuid,uuid,uuid,uuid,uuid,numeric,text),public.sales_refund_state(uuid,uuid,uuid,uuid,uuid,integer),public.sales_refund_payment_command(uuid,uuid,uuid,uuid,uuid,uuid,uuid,integer,jsonb,date,boolean),public.party_account_read(uuid,uuid,uuid,uuid,uuid,text,integer) to service_role;
notify pgrst,'reload schema';
commit;
