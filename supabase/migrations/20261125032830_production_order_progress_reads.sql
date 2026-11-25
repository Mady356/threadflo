-- Read-only, derived plan progress. Planning and issue closure do not themselves
-- fulfil manufacturing demand. Only attributable actual returned output does.
create or replace function public.production_order_progress_page(
 p_business uuid,p_group uuid,p_entity uuid,p_id uuid default null,
 p_query text default '',p_state text default 'active',p_offset integer default 0
) returns table(document jsonb,progress jsonb)
language sql stable security invoker set search_path='' as $$
 with scoped as (
  select p.* from public.production_orders p
  where p.business_id=p_business and p.business_group_id=p_group and p.company_entity_id=p_entity
   and (p_id is null or p.id=p_id)
   and length(coalesce(p_query,''))<=200
   and (coalesce(p_query,'')='' or strpos(lower(p.document::text),lower(p_query))>0)
 ), item_stats as (
  select p.id,item->>'id' item_id,item->>'unit' unit,(item->>'quantity')::numeric planned,
   coalesce((select sum((o->>'returned')::numeric)
    from public.production_jobs j
    cross join lateral jsonb_array_elements(coalesce(j.workspace->'orderGroups','[]'::jsonb)) g
    cross join lateral jsonb_array_elements(coalesce(j.workspace->'outputs','[]'::jsonb)) o
    where j.business_group_id=p_group and j.company_entity_id=p_entity
     and j.workspace->>'status' in ('active','completed') and g->>'orderId'=p.id::text
     and o->>'orderGroupId'=g->>'id' and o->>'orderItemId'=item->>'id'
     and coalesce(o->>'allocationStatus','')<>'unresolved'),0) received
  from scoped p cross join lateral jsonb_array_elements(p.document->'items') item
 ), plan_stats as (
  select p.id,
   coalesce((select jsonb_agg(jsonb_build_object('itemId',s.item_id,'unit',s.unit,'planned',s.planned,'received',s.received,'remaining',greatest(0,s.planned-s.received)) order by s.item_id) from item_stats s where s.id=p.id),'[]'::jsonb) items,
   exists(select 1 from item_stats s where s.id=p.id) and not exists(select 1 from item_stats s where s.id=p.id and s.received<s.planned) fulfilled,
   (select count(*) from public.production_jobs j where j.business_group_id=p_group and j.company_entity_id=p_entity and j.workspace->>'status' in ('active','completed') and j.workspace->'orderGroups' @> jsonb_build_array(jsonb_build_object('orderId',p.id))) issues,
   (select count(*) from public.production_jobs j where j.business_group_id=p_group and j.company_entity_id=p_entity and j.workspace->>'status'='active' and j.workspace->'orderGroups' @> jsonb_build_array(jsonb_build_object('orderId',p.id))) active_issues,
   exists(select 1 from public.production_jobs j
    cross join lateral jsonb_array_elements(coalesce(j.workspace->'orderGroups','[]'::jsonb)) g
    cross join lateral jsonb_array_elements(coalesce(j.workspace->'outputs','[]'::jsonb)) o
    where j.business_group_id=p_group and j.company_entity_id=p_entity and j.workspace->>'status' in ('active','completed') and g->>'orderId'=p.id::text
     and (o->>'orderGroupId'=g->>'id' or o->'orderGroupIds' ? (g->>'id'))
     and coalesce((o->>'returned')::numeric,0)>0
     and (o->>'orderItemId' is null or o->>'allocationStatus'='unresolved')) ambiguous
  from scoped p
 ), classified as (
  select p.document,p.created_at,p.id,s.items,s.issues,s.active_issues,s.ambiguous,
   case when s.ambiguous or exists(select 1 from item_stats i where i.id=p.id and i.received>i.planned) then 'needs_review' when p.document->>'status'='closed' or s.fulfilled then 'completed' when s.issues>0 then 'in_progress' else 'planned' end state
  from scoped p join plan_stats s using(id)
 )
 select c.document,jsonb_build_object('state',c.state,'items',c.items,'issues',c.issues,'activeIssues',c.active_issues,'ambiguous',c.ambiguous)
 from classified c
 where (p_id is not null or (p_state='active' and c.state<>'completed') or (p_state='completed' and c.state='completed'))
  and p_offset between 0 and 100000
 order by c.created_at desc,c.id limit 26 offset greatest(0,least(p_offset,100000));
$$;
revoke all on function public.production_order_progress_page(uuid,uuid,uuid,uuid,text,text,integer) from public,anon,authenticated;
grant execute on function public.production_order_progress_page(uuid,uuid,uuid,uuid,text,text,integer) to service_role;
