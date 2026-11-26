begin;
-- Immutable source events, not editable customer balances. No backfilled money,
-- credits or synthetic historical Sales Orders. 103 refund obligations reused.
create table public.sales_amount_adjustments(
 id uuid primary key references public.sales_visit_events(id),
 business_id uuid not null references public.businesses(id),
 business_group_id uuid not null references public.business_groups(id),
 company_entity_id uuid not null references public.company_entities(id),
 visit_id uuid not null references public.sales_visits(id),
 source_revision integer not null check(source_revision>0),
 customer_id uuid references public.customers(id),
 amount numeric(14,2) not null check(amount>0),
 balance_reduction numeric(14,2) not null check(balance_reduction>=0 and balance_reduction<=amount),
 reference text not null,accounting_date date not null,reason text not null,
 settlement text not null check(settlement in ('Balance adjustment','Refund later','Store credit','Refund paid')),
 snapshot jsonb not null,created_by uuid not null,created_at timestamptz not null default now(),
 unique(business_id,company_entity_id,reference),unique(visit_id,source_revision)
);
create index sales_amount_adjustments_source on public.sales_amount_adjustments(business_id,company_entity_id,visit_id,created_at,id);
create table public.sales_adjustment_credit_grants(
 id uuid primary key references public.sales_amount_adjustments(id),
 business_id uuid not null references public.businesses(id),
 company_entity_id uuid not null references public.company_entities(id),
 customer_id uuid not null references public.customers(id),
 amount numeric(14,2) not null check(amount>0),created_at timestamptz not null default now()
);
create index sales_adjustment_credit_customer on public.sales_adjustment_credit_grants(business_id,company_entity_id,customer_id,created_at,id);
create table public.sales_adjustment_credit_allocations(
 id uuid primary key,grant_id uuid not null references public.sales_adjustment_credit_grants(id),
 visit_id uuid not null references public.sales_visits(id),event_id uuid not null references public.sales_visit_events(id),
 amount numeric(14,2) not null check(amount>0),created_at timestamptz not null default now(),unique(grant_id,event_id)
);
create index sales_adjustment_credit_source on public.sales_adjustment_credit_allocations(grant_id);
create table public.sales_v2_document_sequences(
 business_id uuid not null references public.businesses(id),company_entity_id uuid not null references public.company_entities(id),
 kind text not null check(kind in ('ADJ','RC','SC','ADV')),fiscal_year integer not null,last_number integer not null check(last_number between 1 and 999999),
 primary key(business_id,company_entity_id,kind,fiscal_year)
);
do $$declare t text;begin foreach t in array array['sales_amount_adjustments','sales_adjustment_credit_grants','sales_adjustment_credit_allocations','sales_v2_document_sequences'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from public,anon,authenticated',t);
 execute format('grant select,insert on public.%I to service_role',t);
end loop;end $$;
grant update on public.sales_v2_document_sequences to service_role;

create function public.sales_v2_adjusted_amount(p_visit uuid) returns numeric language sql stable security invoker set search_path=public as $$
 select coalesce(sum(amount),0) from sales_amount_adjustments where visit_id=p_visit
$$;
create function public.sales_v2_due(p_visit uuid) returns numeric language sql stable security invoker set search_path=public as $$
 select greatest(0,total-returned-paid-sales_v2_adjusted_amount(id)) from sales_visits where id=p_visit
$$;
create function public.sales_v2_financial_state(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_visit uuid)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare source sales_visits;adjustments jsonb;credits jsonb;
begin
 perform customer_master_scope(p_business,p_group,p_entity,p_actor);
 select * into source from sales_visits where id=p_visit and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity;
 if not found then raise exception 'sales_source_not_found' using errcode='P0002';end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'reference',reference,'amount',amount,'balanceReduction',balance_reduction,
  'date',accounting_date,'reason',reason,'settlement',settlement,'snapshot',snapshot) order by source_revision),'[]') into adjustments
  from sales_amount_adjustments where visit_id=p_visit and business_id=p_business;
 select coalesce(jsonb_agg(to_jsonb(row)),'[]') into credits from (
  select g.id,g.amount,g.amount-coalesce((select sum(a.amount) from sales_adjustment_credit_allocations a where a.grant_id=g.id),0) remaining
  from sales_adjustment_credit_grants g where g.business_id=p_business and g.company_entity_id=p_entity and g.customer_id=source.customer_id
 ) row where row.remaining>0;
 return jsonb_build_object('version',1,'adjusted',sales_v2_adjusted_amount(p_visit),'balanceDue',sales_v2_due(p_visit),'adjustments',adjustments,'adjustmentCredits',credits);
end $$;

create function public.sales_v2_adjust_amount(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_visit uuid,p_operation uuid,p_request jsonb,p_preview jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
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
 if source.returned<>0 then raise exception 'correct_returned_invoice_requires_accounts_review';end if;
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
 amount_now:=((latest#>>'{totals,payable}')::numeric-(p_preview#>>'{revised,totals,payable}')::numeric)/100;
 if amount_now is null or amount_now<=0 or amount_now>source.total-sales_v2_adjusted_amount(p_visit) or amount_now is distinct from (p_preview->>'amount')::numeric then raise exception 'positive_price_reduction_required';end if;
 if jsonb_typeof(p_preview->'lines') is distinct from 'array' or jsonb_array_length(p_preview->'lines') not between 1 and 150 then raise exception 'adjustment_lines_required';end if;
 for line in select value from jsonb_array_elements(p_preview->'lines') loop
  select * into source_line from sales_visit_lines where visit_id=p_visit and id=(line->>'lineId')::uuid;
  if not found or source_line.quantity is distinct from (line->>'quantity')::numeric or source_line.returned<>0
   or (line->>'newPrice')::numeric<0 or (line->>'newPrice')::numeric>(line->>'oldPrice')::numeric
   or not exists(select 1 from jsonb_array_elements(latest->'lines') t where t->>'id'=line->>'lineId')
  then raise exception 'invalid_adjustment_line';end if;
 end loop;
 due_now:=sales_v2_due(p_visit);balance_now:=round(least(amount_now,due_now),2);refund_now:=round(amount_now-balance_now,2);
 settlement:=p_request->>'settlement';method:=coalesce(p_request->>'method','Cash');
 if refund_now=0 then settlement:='Balance adjustment';
 elsif settlement is null or settlement not in ('Refund later','Store credit','Refund paid') then raise exception 'adjustment_settlement_required';end if;
 if settlement='Store credit' and source.customer_id is null then raise exception 'identified_customer_required_for_credit';end if;
 if settlement='Refund paid' and (method not in ('Cash','UPI','Bank transfer','Card') or length(trim(coalesce(p_request->>'paymentReference',''))) not between 1 and 200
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
 return result;
end $$;

create function public.sales_v2_customer_credits(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_customer uuid)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare result jsonb;
begin
 perform customer_master_scope(p_business,p_group,p_entity,p_actor);
 if not exists(select 1 from customers where id=p_customer and business_group_id=p_group) then raise exception 'customer_scope_denied';end if;
 select coalesce(jsonb_agg(to_jsonb(row) order by row.created_at,row.id),'[]') into result from (
  select r.id,'return' kind,r.credit_remaining remaining,v.id source_id,s.invoice_number reference,r.created_at
  from sales_return_resolutions r join sales_visits v on v.id=r.visit_id left join sale_entries s on s.id=v.sale_id
  where v.business_id=p_business and v.company_entity_id=p_entity and v.customer_id=p_customer and r.outcome='Store credit' and r.credit_remaining>0
  union all
  select g.id,'adjustment',g.amount-coalesce((select sum(a.amount) from sales_adjustment_credit_allocations a where a.grant_id=g.id),0),a.visit_id,a.reference,g.created_at
  from sales_adjustment_credit_grants g join sales_amount_adjustments a on a.id=g.id
  where g.business_id=p_business and g.company_entity_id=p_entity and g.customer_id=p_customer
 ) row where row.remaining>0;
 return jsonb_build_object('version',1,'credits',result);
end $$;

-- Keep legacy exchange allocation semantics, while allowing a later checkout
-- to explicitly choose a smaller amount of an existing return credit.
do $$declare definition text;anchor text;begin
 select pg_get_functiondef('public.sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) into definition;
 anchor:='amt:=least(credit.credit_remaining,greatest(0,total_now-paid_now-credit_now));';
 if position(anchor in definition)=0 then raise exception 'sales_v2_credit_amount_anchor_missing';end if;
 definition:=replace(definition,anchor,'amt:=least(credit.credit_remaining,greatest(0,total_now-paid_now-credit_now),coalesce((p_payload->''creditAmounts''->>credit_id::text)::numeric,credit.credit_remaining));');
 execute definition;
end $$;

-- Guard every collection against source-derived corrected outstanding. The
-- original immutable tax document and total are never rewritten to cache due.
alter function public.sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean) rename to sales_visit_before_v2_finance;
create function public.sales_visit_command(p_business uuid,p_group uuid,p_actor uuid,p_id uuid,p_revision integer,p_event uuid,p_action text,p_document jsonb,p_payload jsonb,p_financial jsonb,p_demo boolean)
returns jsonb language plpgsql security definer set search_path=public as $$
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
 if p_action='payment' then
  perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));
  select * into source from sales_visits where id=p_id and business_id=p_business and company_entity_id=entity for update;
  select coalesce(sum((value->>'amount')::numeric),0) into payments from jsonb_array_elements(coalesce(p_payload->'payments','[]'));
  if payments>sales_v2_due(p_id) then raise exception 'payment_exceeds_corrected_balance';end if;
 elsif p_action='return' and sales_v2_adjusted_amount(p_id)>0 then
  raise exception 'corrected_invoice_return_requires_accounts_review';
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
   or p_payload#>>'{actualRefund,sent}' is distinct from 'true' or length(trim(coalesce(p_payload#>>'{actualRefund,reference}',''))) not between 1 and 200
  then raise exception 'verify_actual_refund_payment';end if;
  -- Payment and physical return either both commit or both roll back. The
  -- existing deferred-payable ledger remains the only refund cash source.
  perform sales_refund_payment_command(p_business,p_group,entity,p_actor,p_id,p_event,md5(p_event::text||':actual-payment')::uuid,1,
   jsonb_build_array(jsonb_build_object('method',p_payload->>'refundMethod','amount',(select amount from sales_refund_payables where id=p_event),'reference',p_payload#>>'{actualRefund,reference}')),
   coalesce(nullif(p_payload->>'accountingDate','')::date,(now() at time zone 'Asia/Kolkata')::date),p_demo);
  select to_jsonb(v) into result from sales_visits v where id=p_id;
  update sales_visit_events set result_snapshot=result where id=p_event;
 end if;
 if credit_total>0 then
  for credit in select value from jsonb_array_elements(p_payload->'adjustmentCredits') loop
   insert into sales_adjustment_credit_allocations(id,grant_id,visit_id,event_id,amount)
   values(md5(p_event::text||':'||(credit->>'id'))::uuid,(credit->>'id')::uuid,p_id,p_event,(credit->>'amount')::numeric);
  end loop;
  insert into sales_receipts(visit_id,event_id,amount,mode,status) values(p_id,p_event,credit_total,'Return credit','allocated');
  update sales_visits set paid=paid+credit_total where id=p_id returning to_jsonb(sales_visits.*) into result;
  update sales_visit_events set result_snapshot=result where id=p_event;
 end if;
 return result;
end $$;

-- Preserve supplier and historical account behavior. Customer summary and
-- invoice rows use the same corrected outstanding as Collections. Adjustments
-- are separate source events; cash totals explicitly exclude credit/refunds.
alter function public.party_account_read(uuid,uuid,uuid,uuid,uuid,text,integer) rename to party_account_before_v2_finance;
create function public.party_account_read(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_party uuid,p_kind text,p_offset integer)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare result jsonb;due_now numeric;credit_now numeric;cash_now numeric;adjusted_now numeric;entries jsonb;extra jsonb;entry jsonb;
begin
 result:=party_account_before_v2_finance(p_business,p_group,p_entity,p_actor,p_party,p_kind,p_offset);
 if p_kind<>'customer' then return result;end if;
 select coalesce(sum(sales_v2_due(v.id)),0),coalesce(sum(sales_v2_adjusted_amount(v.id)),0) into due_now,adjusted_now
 from sales_visits v where v.business_id=p_business and v.company_entity_id=p_entity and v.customer_id=p_party and v.status='confirmed';
 select coalesce(sum(g.amount-coalesce((select sum(a.amount) from sales_adjustment_credit_allocations a where a.grant_id=g.id),0)),0) into credit_now
 from sales_adjustment_credit_grants g where g.business_id=p_business and g.company_entity_id=p_entity and g.customer_id=p_party;
 select coalesce(sum(r.amount),0) into cash_now from sales_receipts r join sales_visits v on v.id=r.visit_id
 where v.business_id=p_business and v.company_entity_id=p_entity and v.customer_id=p_party and r.mode in ('Cash','UPI','Bank transfer','Card') and r.status='staff_recorded';
 result:=jsonb_set(result,'{summary,balanceDue}',to_jsonb(due_now));
 result:=jsonb_set(result,'{summary,spendableCredit}',to_jsonb(coalesce((result#>>'{summary,spendableCredit}')::numeric,0)+credit_now));
 result:=jsonb_set(result,'{summary,actualCollected}',to_jsonb(cash_now));
 result:=jsonb_set(result,'{summary,amountCorrections}',to_jsonb(adjusted_now));
 entries:='[]';
 for entry in select value from jsonb_array_elements(result->'entries') loop
  if entry->>'kind'='invoice' then entry:=entry||jsonb_build_object('balance',sales_v2_due((entry->>'invoice_id')::uuid));end if;
  entries:=entries||jsonb_build_array(entry);
 end loop;
 select coalesce(jsonb_agg(to_jsonb(row)),'[]') into extra from (
  select 'adjustment:'||a.id key,'amount_correction' kind,a.id source_id,a.visit_id invoice_id,a.reference,
   a.accounting_date date,a.created_at recorded_at,a.amount,a.settlement mode,'Posted' status
  from sales_amount_adjustments a where a.business_id=p_business and a.company_entity_id=p_entity and a.customer_id=p_party
  order by a.created_at desc,a.id limit 31 offset p_offset
 ) row;
 -- A separate paginated source collection avoids dropping existing account
 -- entries/receipts when new adjustments have identical dates.
 return result||jsonb_build_object('entries',entries,'amountCorrections',extra,'adjustmentNext',case when jsonb_array_length(extra)=31 then p_offset+30 else null end);
end $$;
-- Recompute before filtering/pagination, not just after rows reach the browser.
-- Keep 088's actor-private draft selection and source-shaped imported rows.
do $$declare signature text;definition text;begin
 foreach signature in array array['sales_home_page(uuid,uuid,uuid,text,text,integer,integer)','sales_home_page_for_actor(uuid,uuid,uuid,uuid,text,text,integer,integer)'] loop
  if to_regprocedure('public.'||signature) is null then continue;end if;
  select pg_get_functiondef(('public.'||signature)::regprocedure) into definition;
  if position('v.total-v.returned-v.paid' in definition)=0 or position('total-returned-paid>0' in definition)=0 then raise exception 'sales_v2_home_projection_anchor_missing';end if;
  definition:=replace(definition,'v.total-v.returned-v.paid','sales_v2_due(v.id)');
  definition:=replace(definition,'v.total,v.paid,v.returned,v.fulfilled,','v.total,v.paid,v.returned,v.fulfilled,sales_v2_adjusted_amount(v.id) adjusted,sales_v2_due(v.id) balance_due,');
  definition:=replace(definition,'total-returned-paid>0','balance_due>0');execute definition;
 end loop;
end $$;
create or replace function public.sales_customer_balance(p_business uuid,p_entity uuid,p_customer uuid,p_exclude uuid default null)
returns numeric language sql stable security invoker set search_path=public as $$
 select coalesce(sum(sales_v2_due(id)),0) from sales_visits where business_id=p_business and company_entity_id=p_entity
 and customer_id=p_customer and status='confirmed' and (p_exclude is null or id<>p_exclude)
$$;
revoke all on function public.sales_customer_balance(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.sales_customer_balance(uuid,uuid,uuid,uuid) to service_role;
revoke all on function public.sales_visit_before_v2_finance(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean) from public,anon,authenticated,service_role;
create function public.sales_v2_finance_version() returns integer language sql stable as $$select 1$$;
do $$declare signature text;begin foreach signature in array array[
 'sales_v2_adjusted_amount(uuid)','sales_v2_due(uuid)','sales_v2_financial_state(uuid,uuid,uuid,uuid,uuid)',
 'sales_v2_customer_credits(uuid,uuid,uuid,uuid,uuid)',
 'sales_v2_adjust_amount(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb)','sales_v2_finance_version()',
 'party_account_read(uuid,uuid,uuid,uuid,uuid,text,integer)',
 'sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'] loop
 execute 'revoke all on function public.'||signature||' from public,anon,authenticated';
 execute 'grant execute on function public.'||signature||' to service_role';
end loop;end $$;
notify pgrst,'reload schema';
commit;
