begin;
-- Prospective financial allocation only. Physical returned value/tax, original
-- SI, actual receipts and historical return acknowledgements remain intact.
create table public.sales_return_financial_allocations (
 event_id uuid primary key references public.sales_visit_events(id),
 business_id uuid not null references public.businesses(id),
 company_entity_id uuid not null references public.company_entities(id),
 visit_id uuid not null references public.sales_visits(id),
 due_before numeric(14,2) not null check(due_before>=0),
 return_value numeric(14,2) not null check(return_value>=0),
 balance_reduction numeric(14,2) not null check(balance_reduction>=0 and balance_reduction<=due_before),
 excess numeric(14,2) not null check(excess>=0),
 lines jsonb not null check(jsonb_typeof(lines)='array'),
 created_by uuid not null,created_at timestamptz not null default now(),
 check(return_value=balance_reduction+excess)
);
create index sales_return_financial_source on public.sales_return_financial_allocations(business_id,company_entity_id,visit_id,event_id);
alter table public.sales_return_financial_allocations enable row level security;
revoke all on public.sales_return_financial_allocations from public,anon,authenticated,service_role;
grant select on public.sales_return_financial_allocations to service_role;
create trigger sales_return_financial_immutable before update or delete on public.sales_return_financial_allocations
 for each row execute function public.sales_aftercare_document_reject_mutation();

-- Private, called inside the original return transaction after actual physical
-- rows exist but before paid/returned aggregates or refund/SC capture change.
create function public.sales_allocate_return_finance(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_visit uuid,p_event uuid,p_due numeric,p_review jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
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
end $$;
revoke all on function public.sales_allocate_return_finance(uuid,uuid,uuid,uuid,uuid,uuid,numeric,jsonb) from public,anon,authenticated,service_role;

do $$declare definition text;anchor text;replacement text;begin
 select pg_get_functiondef('public.sales_visit_before_v2_finance(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) into definition;
 anchor:='result jsonb; credit record;';
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'return_allocation_declaration_anchor_missing';end if;
 definition:=replace(definition,anchor,'result jsonb; return_due numeric; return_allocation jsonb; credit record;');
 anchor:='elsif p_action=''return'' then';
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'return_allocation_branch_anchor_missing';end if;
 definition:=replace(definition,anchor,anchor||E'\n return_due:=public.sales_v2_due(p_id);');
 anchor:=$old$  if p_payload->>'outcome'='Balance adjustment' then
   if total_now>public.sales_v2_due(p_id) then raise exception 'return_exceeds_unpaid_balance';end if;
  else
   if total_now>v.paid then raise exception 'return_exceeds_paid_amount';end if;
   update sales_visits set paid=paid-total_now where id=p_id;
   if total_now>0 and p_payload->>'outcome'='Refund' and p_payload->>'refundPayableVersion' is distinct from '1' then insert into sales_receipts(visit_id,event_id,amount,mode) values(p_id,p_event,total_now,'Refund');end if;
  end if;$old$;
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'return_allocation_settlement_anchor_missing';end if;
 replacement:=$new$  return_allocation:=public.sales_allocate_return_finance(p_business,p_group,entity,p_actor,p_id,p_event,return_due,p_payload->'returnAllocation');
  if (return_allocation->>'excess')::numeric>v.paid then raise exception 'return_exceeds_paid_amount';end if;
  if (return_allocation->>'excess')::numeric>0 then
   update sales_visits set paid=paid-(return_allocation->>'excess')::numeric where id=p_id;
   if p_payload->>'outcome'='Refund' and p_payload->>'refundPayableVersion' is distinct from '1' then
    if return_due>0 then raise exception 'reviewed_deferred_refund_required';end if;
    -- Preserve the established fully-paid legacy path. New mixed returns may
    -- never use it to infer a cash payout from the physical-return choice.
    insert into sales_receipts(visit_id,event_id,amount,mode) values(p_id,p_event,(return_allocation->>'excess')::numeric,'Refund');
   end if;
  end if;$new$;
 definition:=replace(definition,anchor,replacement);
 anchor:='perform sales_refund_obligation(p_business,p_group,p_actor,p_id,p_event,total_now,p_payload->>''refundMethod'')';
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'return_allocation_payable_anchor_missing';end if;
 definition:=replace(definition,anchor,'perform sales_refund_obligation(p_business,p_group,p_actor,p_id,p_event,(return_allocation->>''excess'')::numeric,p_payload->>''refundMethod'')');
 execute definition;
 -- A reviewed balance-only return cannot manufacture a payable merely because
 -- an older client had chosen immediate refund before seeing the new split.
 -- Keep explicit actual-sent/reference validation and reject the conflicting
 -- payout intent atomically, rather than acknowledging money that was not sent.
 select pg_get_functiondef('public.sales_visit_before_v2_fulfilment(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) into definition;
 anchor:=$old$  perform sales_refund_payment_command(p_business,p_group,entity,p_actor,p_id,p_event,md5(p_event::text||':actual-payment')::uuid,1,
   jsonb_build_array(jsonb_build_object('method',p_payload->>'refundMethod','amount',(select amount from sales_refund_payables where id=p_event),'reference',p_payload#>>'{actualRefund,reference}')),
   coalesce(nullif(p_payload->>'accountingDate','')::date,(now() at time zone 'Asia/Kolkata')::date),p_demo);$old$;
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'return_allocation_actual_payout_anchor_missing';end if;
 definition:=replace(definition,anchor,'  if exists(select 1 from public.sales_return_financial_allocations a where a.event_id=p_event and a.visit_id=p_id and a.business_id=p_business and a.company_entity_id=entity and a.excess=0) then raise exception ''no_refund_due_review_return'' using errcode=''40001'';end if;'||E'\n'||anchor);execute definition;
 -- Source-linked obligation remains the only actual refund payment path.
 select pg_get_functiondef('public.sales_refund_obligation(uuid,uuid,uuid,uuid,uuid,numeric,text)'::regprocedure) into definition;
 anchor:='select sum(amount) into expected from sales_return_resolutions where visit_id=p_visit and event_id=p_event and outcome=''Refund'';';
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'return_allocation_obligation_anchor_missing';end if;
 definition:=replace(definition,anchor,'select coalesce((select a.excess from public.sales_return_financial_allocations a where a.event_id=p_event and a.visit_id=p_visit and a.business_id=p_business and a.company_entity_id=v.company_entity_id),sum(amount)) into expected from sales_return_resolutions where visit_id=p_visit and event_id=p_event and outcome=''Refund'';');
 execute definition;
 -- The old refund-due fallback must not call a balance-only return unpaid cash.
 select pg_get_functiondef('public.party_account_before_v2_finance(uuid,uuid,uuid,uuid,uuid,text,integer)'::regprocedure) into definition;
 anchor:='select c.visit_id,c.event_id,sum(c.amount) amount from sales_return_resolutions c';
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'return_allocation_account_anchor_missing';end if;
 definition:=replace(definition,anchor,'select c.visit_id,c.event_id,coalesce((select a.excess from public.sales_return_financial_allocations a where a.event_id=c.event_id and a.visit_id=c.visit_id and a.business_id=p_business and a.company_entity_id=p_entity),sum(c.amount)) amount from sales_return_resolutions c');execute definition;
 -- Preserve full SR physical/tax value and retain the separate actual split.
 select pg_get_functiondef('public.sales_capture_return_document(uuid,uuid,uuid,uuid,uuid,jsonb)'::regprocedure) into definition;
 anchor:='''lines'',returned_lines),p_actor);';
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'return_allocation_document_anchor_missing';end if;
 definition:=replace(definition,anchor,'''lines'',returned_lines,''financialAllocation'',(select jsonb_build_object(''version'',1,''dueBefore'',a.due_before,''returnValue'',a.return_value,''balanceReduction'',a.balance_reduction,''excess'',a.excess,''lines'',a.lines) from public.sales_return_financial_allocations a where a.event_id=p_event and a.visit_id=p_id and a.business_id=p_business and a.company_entity_id=source.company_entity_id)),p_actor);');execute definition;
 select pg_get_functiondef('public.sales_v2_financial_state(uuid,uuid,uuid,uuid,uuid)'::regprocedure) into definition;
 anchor:='''adjustmentCredits'',credits)';
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'return_allocation_capability_anchor_missing';end if;
 definition:=replace(definition,anchor,'''adjustmentCredits'',credits,''returnAllocationVersion'',1)');execute definition;
end $$;
notify pgrst,'reload schema';
commit;
