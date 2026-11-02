begin;
-- Extend, do not replace, the stock/custody transaction engine. Historical
-- handovers without PRDs remain readable and obey their original contract.
alter function public.commit_production_workspace(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,jsonb) rename to commit_production_workspace_v1;
revoke all on function public.commit_production_workspace_v1(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,jsonb) from public,anon,authenticated,service_role;
create function public.commit_production_workspace(p_business uuid,p_group uuid,p_actor uuid,p_entity uuid,p_id uuid,p_revision integer,p_operation uuid,p_hash text,p_effect jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare prior operational_idempotency_keys; section jsonb; plan production_orders; doc jsonb; current_job production_jobs;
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
 return commit_production_workspace_v1(p_business,p_group,p_actor,p_entity,p_id,p_revision,p_operation,p_hash,p_effect);
end $$;
revoke all on function public.commit_production_workspace(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.commit_production_workspace(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
