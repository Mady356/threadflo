begin;
-- A source order is demand, not an issued sales_visit. Never overload that FK.
create unique index production_order_saved_demand on public.production_orders(business_id,company_entity_id,(document->>'sourceOrderId')) where document ? 'sourceOrderId';
create function public.plan_sales_order(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_operation uuid,p_source uuid,p_revision integer,p_work_type text)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare source sales_orders; prior operational_idempotency_keys; existing production_orders;
 req jsonb; result jsonb; doc jsonb; items jsonb:='[]'; line jsonb; qty numeric; order_id uuid; actor_role text; fingerprint text;
begin
 select role into actor_role from user_profiles where user_id=p_actor and business_id=p_business;
 if actor_role is null or actor_role not in ('owner','admin','manager','production') then raise exception 'planning_scope_denied';end if;
 if not exists(select 1 from business_groups where id=p_group and (id=p_business or auth_business_id=p_business))
 or not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group)
 or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and (permissions->>'view'='false' or permissions->>'job_issue'='false'))
 or (actor_role='production' and not exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and permissions->>'view'='true')) then raise exception 'planning_scope_denied';end if;
 if p_operation is null or p_source is null or p_revision is null or p_revision<1 or p_work_type is null or length(trim(p_work_type)) not between 1 and 120 then raise exception 'invalid_plan_request';end if;
 req:=jsonb_build_object('entity',p_entity,'actor',p_actor,'source',p_source,'revision',p_revision,'workType',p_work_type);fingerprint:=req::text;
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,93));
 select * into prior from operational_idempotency_keys where business_id=p_business and operation='saved_demand_plan' and idempotency_key=p_operation::text for update;
 if found then
  if prior.request_hash is distinct from fingerprint then raise exception 'operation_payload_changed' using errcode='40001';end if;
  return prior.response_snapshot;
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_source::text,93));
 select * into source from sales_orders where id=p_source and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity for share;
 if not found then raise exception 'source_outside_store';end if;
 select * into existing from production_orders where business_id=p_business and company_entity_id=p_entity and document->>'sourceOrderId'=p_source::text;
 if found then result:=jsonb_build_object('order',existing.document,'operationId',p_operation,'reused',true);
 else
  if source.status<>'open' then raise exception 'source_not_open';end if;
  if source.revision<>p_revision then raise exception 'source_changed' using errcode='40001';end if;
  for line in select value from jsonb_array_elements(source.document->'lines') loop
   qty:=(line->>'quantity')::numeric-coalesce((line->>'invoiced')::numeric,0)-coalesce((line->>'cancelled')::numeric,0);
   if line->>'kind'='custom' and line->>'fulfilment'='Make' and qty>0 then
    items:=items||jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'description',line->>'name','quantity',qty,'unit',line->>'unit',
     'instructions',jsonb_build_object('text',coalesce(line->>'instructions',''),'version',coalesce((line->>'instructionVersion')::integer,1),'attachmentIds','[]'::jsonb,'sourceLineId',line->>'id','sourceRevision',source.revision,'sourceSnapshot',line)));
   end if;
  end loop;
  if jsonb_array_length(items)=0 then raise exception 'no_make_demand';end if;
  order_id:=gen_random_uuid();
  doc:=jsonb_build_object('id',order_id,'entity',p_entity,'reference','PRD/'||upper(replace(order_id::text,'-','')),'name',source.document->'customer'->>'name','workType',trim(p_work_type),'due',coalesce(source.document->>'neededBy',''),'revision',0,'status','planned','sourceOrderId',p_source,'sourceReference',source.reference,'sourceRevision',source.revision,'customer',source.document->'customer','items',items);
  result:=save_production_order(p_business,p_group,p_entity,p_actor,p_operation,doc::text,doc);
 end if;
 insert into operational_idempotency_keys(business_id,operation,idempotency_key,request_hash,status,response_snapshot) values(p_business,'saved_demand_plan',p_operation::text,fingerprint,'committed',result);
 return result;
end $$;
revoke all on function public.plan_sales_order(uuid,uuid,uuid,uuid,uuid,uuid,integer,text) from public,anon,authenticated;
grant execute on function public.plan_sales_order(uuid,uuid,uuid,uuid,uuid,uuid,integer,text) to service_role;
notify pgrst,'reload schema';
commit;
