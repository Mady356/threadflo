begin;
-- Manual design creation is descriptive only. Retain the existing creation,
-- operation ledger, family identity and pricing branches; never receive stock.
alter function public.item_master_command(uuid,uuid,uuid,uuid,uuid,jsonb) rename to item_master_command_before_code;
create function public.item_master_command(p_business uuid,p_group uuid,p_actor uuid,p_entity uuid,p_operation uuid,p_request jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
<<creation>>
declare prior catalogue_operations%rowtype; result jsonb; code text:=trim(coalesce(p_request->>'code','')); product uuid; parent products%rowtype; format jsonb;parts jsonb;
begin
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin','manager','purchase'))
  or not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business))
  or not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group)
  or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and (permissions->>'view'='false' or permissions->>'item_master_create'='false'))
 then raise exception 'catalogue_permission_denied';end if;
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin','manager'))
  and not exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and permissions->>'view'='true') then raise exception 'catalogue_permission_denied';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||':catalogue-code',0));
 select * into prior from catalogue_operations where business_id=p_business and operation_id=p_operation;
 if found then
  if prior.actor_id<>p_actor or prior.request<>p_request or not exists(select 1 from products where id=prior.product_id and business_group_id=p_group and current_entity_id=p_entity) then raise exception 'catalogue_operation_changed';end if;
  return prior.result;
 end if;
 if p_request->>'action'<>'create' then return item_master_command_before_code(p_business,p_group,p_actor,p_entity,p_operation,p_request);end if;
 if nullif(p_request->>'parent','') is not null then
  select * into parent from products where id=(p_request->>'parent')::uuid and business_group_id=p_group and current_entity_id=p_entity;
  if not found then raise exception 'catalogue_not_found';end if;
  if code='' and nullif(trim(p_request->>'colour'),'') is not null and nullif(trim(p_request->>'size'),'') is not null and to_regprocedure('public.item_group_code_rule(uuid,text)') is not null then
   execute 'select item_group_code_rule($1,$2)' into format using p_business,coalesce(nullif(p_request->>'category',''),parent.category);
   parts:=jsonb_build_object('design',coalesce(nullif(parent.metadata->>'business_product_code',''),parent.internal_code,''),'who','','product',coalesce(parent.category,''),'colour',p_request->>'colour','size',p_request->>'size');
   code:=item_business_code(format,parts);
  end if;
 end if;
 if length(code)>160 or code ~ '[[:cntrl:]]' or code ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'catalogue_invalid';end if;
 -- Current codes and retained aliases share one business-scoped namespace.
 if code<>'' and (exists(select 1 from products where business_group_id=p_group and (lower(metadata->>'business_product_code')=lower(code) or lower(internal_code)=lower(code) or lower(barcode)=lower(code)))
  or exists(select 1 from item_colour_code_aliases a where a.business_id=p_business and lower(a.code)=lower(creation.code))) then raise exception 'catalogue_code_in_use';end if;
 result:=item_master_command_before_code(p_business,p_group,p_actor,p_entity,p_operation,p_request);
 product:=(result->>'id')::uuid;
 update products set metadata=coalesce(metadata,'{}')||jsonb_build_object('colour',coalesce(p_request->>'colour',''),'size',coalesce(p_request->>'size','')) where id=product;
 if code<>'' then
  update products set metadata=coalesce(metadata,'{}')||jsonb_build_object('business_product_code',code,'catalogue_code_pending',false),updated_at=now() where id=product;
 end if;
 result:=result||jsonb_build_object('code',code,'after',coalesce(result->'after','{}')||jsonb_build_object('code',code,'code_status',case when code='' then 'pending' else 'assigned' end));
 update catalogue_operations o set result=creation.result where o.business_id=p_business and o.operation_id=p_operation;
 return result;
end $$;
revoke all on function public.item_master_command_before_code(uuid,uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.item_master_command(uuid,uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.item_master_command(uuid,uuid,uuid,uuid,uuid,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
