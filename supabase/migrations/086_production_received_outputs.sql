begin;
-- Add received WIP/finished masters in the SAME revision/CAS/idempotency
-- transaction as the physical receipt. Planning and draft saves create no stock.
do $migration$
declare definition text;anchor text;
begin
 select pg_get_functiondef('public.commit_production_workspace(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,jsonb)'::regprocedure) into definition;
 definition:=replace(definition,'declare prior operational_idempotency_keys;','declare output jsonb; prior operational_idempotency_keys;');
 anchor:=' return commit_production_workspace_v1(p_business,p_group,p_actor,p_entity,p_id,p_revision,p_operation,p_hash,p_effect);';
 if position(anchor in definition)=0 then raise exception 'Review snapshot committer before migration 086';end if;
 definition:=replace(definition,anchor,$outputs$
 if p_effect ? 'products' then
  if p_effect#>>'{event,action}'<>'receive' or doc->>'receiptMode'<>'grouped' or jsonb_typeof(p_effect->'products')<>'array' or jsonb_array_length(p_effect->'products')>100 then raise exception 'invalid_received_products';end if;
  for output in select value from jsonb_array_elements(p_effect->'products') loop
   if length(trim(output->>'title')) not between 1 and 500 or output->>'stage' not in('wip','finished') or not exists(select 1 from jsonb_array_elements(doc->'outputs') o where o->>'productId'=output->>'id') then raise exception 'invalid_received_product';end if;
   insert into products(id,business_group_id,sku,title,category,status,product_type,internal_code,current_entity_id,image_url,metadata)
   values((output->>'id')::uuid,p_group,output->>'code',output->>'title','other','active','item',output->>'code',p_entity,output->>'photo',
    jsonb_build_object('business_product_code',output->>'code','inventory_stage',output->>'stage','unit',output->>'unit','production_job',p_id,'receipt_operation',p_operation));
  end loop;
 end if;
 $outputs$||anchor);
 execute definition;
end $migration$;
create function public.production_grouped_receive_version() returns integer language sql stable as $$select 1$$;
revoke all on function public.production_grouped_receive_version() from public,anon,authenticated;
grant execute on function public.production_grouped_receive_version() to service_role;
notify pgrst,'reload schema';
commit;
