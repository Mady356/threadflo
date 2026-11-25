begin;

-- Opt-in contract for newly created issues only. The existing committer keeps
-- historical receipts, authorization, stock CAS, valuation and replay intact.
alter function public.commit_production_workspace(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,jsonb)
 rename to commit_production_workspace_pre_incremental;
revoke all on function public.commit_production_workspace_pre_incremental(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,jsonb)
 from public,anon,authenticated,service_role;

create function public.commit_production_workspace(
 p_business uuid,p_group uuid,p_actor uuid,p_entity uuid,p_id uuid,
 p_revision integer,p_operation uuid,p_hash text,p_effect jsonb
) returns jsonb language plpgsql security definer set search_path=public as $$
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
end $$;
revoke all on function public.commit_production_workspace(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.commit_production_workspace(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,jsonb) to service_role;

-- Bring the atomic batch into the same plan -> operation -> job -> stock order.
do $migration$
declare definition text; anchor text;
begin
 select pg_get_functiondef('public.commit_production_receive_batch(uuid,uuid,uuid,uuid,uuid,text,jsonb)'::regprocedure) into definition;
 anchor:=' -- Same job-before-stock ordering as the existing single-issue transaction.';
 if position(anchor in definition)=0 then raise exception 'Review batch lock ordering before incremental receipt migration';end if;
 definition:=replace(definition,anchor,$locks$
 perform 1 from production_orders where id in (
  select (g.value->>'orderId')::uuid from jsonb_array_elements(p_entries) e
   cross join lateral jsonb_array_elements(coalesce(e.value#>'{effect,job,orderGroups}','[]'::jsonb)) g
 ) order by id for update;
 for entry in select value from jsonb_array_elements(p_entries) order by value->>'operation' loop
  perform pg_advisory_xact_lock(hashtextextended(p_business::text||(entry->>'operation'),33));
 end loop;
 -- Jobs then physical stock; nested committers already hold their plan locks.
 $locks$);
 execute definition;
end $migration$;

create function public.production_incremental_receive_version() returns integer language sql stable as $$select 2$$;
revoke all on function public.production_incremental_receive_version() from public,anon,authenticated;
grant execute on function public.production_incremental_receive_version() to service_role;
notify pgrst,'reload schema';
commit;
