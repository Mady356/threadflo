begin;
-- Replace aggregated-only counters with immutable allocation identities.
-- Multiple PRDs for one SO line remain individually discoverable.
do $$declare definition text;anchor text;begin
 select pg_get_functiondef('public.sales_v2_order_overview(uuid,uuid,uuid,uuid,uuid)'::regprocedure) into definition;
 anchor:='select coalesce(jsonb_agg(jsonb_build_object(''lineId'',row.sales_order_line_id,''quantity'',row.quantity)),''[]'') into plans from (select sales_order_line_id,sum(quantity) quantity from production_plan_allocations where sales_order_id=p_order group by sales_order_line_id) row;';
 if position(anchor in definition)=0 then raise exception 'order_allocation_overview_anchor_missing';end if;
 definition:=replace(definition,anchor,$plans$
 select coalesce(jsonb_agg(jsonb_build_object('lineId',a.sales_order_line_id,'quantity',a.quantity,'allocationId',a.id,
  'productionOrderId',p.id,'productionItemId',a.production_item_id,'reference',p.document->>'reference','status',p.document->>'status',
  'issued',exists(select 1 from public.production_jobs j cross join lateral jsonb_array_elements(coalesce(j.workspace->'orderGroups','[]')) g
    where j.business_group_id=p_group and j.company_entity_id=p_entity and j.workspace->>'status' in ('active','completed')
    and g->>'orderId'=p.id::text and exists(select 1 from jsonb_array_elements(coalesce(j.workspace->'inputs','[]')) i where i->>'orderGroupId'=g->>'id' and i->>'orderItemId'=a.production_item_id::text))) order by a.created_at,a.id),'[]') into plans
 from public.production_plan_allocations a join public.production_orders p on p.id=a.production_order_id
 where a.sales_order_id=p_order and a.business_id=p_business and a.company_entity_id=p_entity and p.business_id=p_business and p.business_group_id=p_group and p.company_entity_id=p_entity;
 $plans$);
 anchor:='''custodyId'',custody)';
 if position(anchor in definition)=0 then raise exception 'order_work_projection_anchor_missing';end if;
 definition:=replace(definition,anchor,'''custodyId'',custody,''workState'',public.sales_v2_order_work_state(p_business,p_group,p_entity,p_actor,p_order))');execute definition;
end $$;
-- Page exact linked plans before returning them. Never search only the newest
-- 100 whole-store records or match an SO using a mutable display name.
create function public.production_source_plan_page(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_source uuid,p_offset integer default 0)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare actor_role text;source public.sales_orders;result jsonb;
begin
 select role into actor_role from public.user_profiles where business_id=p_business and user_id=p_actor;
 if actor_role is null or actor_role not in ('owner','admin','manager','production')
  or not exists(select 1 from public.business_groups where id=p_group and (id=p_business or auth_business_id=p_business))
  or not exists(select 1 from public.company_entities where id=p_entity and business_group_id=p_group)
  or exists(select 1 from public.entity_access where user_id=p_actor and company_entity_id=p_entity and (permissions->>'view'='false' or permissions->>'job_issue'='false'))
  or actor_role='production' and not exists(select 1 from public.entity_access where user_id=p_actor and company_entity_id=p_entity and permissions->>'view'='true')
 then raise exception 'planning_scope_denied' using errcode='42501';end if;
 if p_offset is null or p_offset<0 or p_offset>100000 then raise exception 'invalid_plan_offset';end if;
 select * into source from public.sales_orders where id=p_source and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity;
 if not found then raise exception 'linked_order_scope_denied' using errcode='42501';end if;
 with page as materialized (
  select p.id,p.document from public.production_orders p where p.business_id=p_business and p.business_group_id=p_group and p.company_entity_id=p_entity
   and exists(select 1 from public.production_plan_allocations a where a.production_order_id=p.id and a.sales_order_id=p_source and a.business_id=p_business and a.company_entity_id=p_entity)
  order by p.created_at desc,p.id limit 41 offset p_offset
 ) select jsonb_build_object('orders',coalesce((select jsonb_agg(document) from (select * from page limit 40) selected),'[]'),
  'pending','[]'::jsonb,'next',case when (select count(*) from page)>40 then p_offset+40 else null end,'source',jsonb_build_object('id',source.id,'reference',source.reference)) into result;
 return result;
end $$;
revoke all on function public.production_source_plan_page(uuid,uuid,uuid,uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.production_source_plan_page(uuid,uuid,uuid,uuid,uuid,integer) to service_role;
notify pgrst,'reload schema';
commit;
