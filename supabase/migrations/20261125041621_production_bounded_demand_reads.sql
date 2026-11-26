create or replace function public.production_demand_page(p_business uuid,p_group uuid,p_entity uuid,p_id uuid default null,p_query text default '',p_offset integer default 0)
returns table(source jsonb) language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('id',s->'id','reference',s->'reference','revision',s->'revision','customer',s->'customer','neededBy',s->'neededBy','sourceKind',s->'sourceKind',
 'lines',(select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',l->'id','name',l->'name','code',l->'code','productId',l->'productId','colour',l->'colour','size',l->'size','quantity',l->'quantity','unplanned',l->'unplanned','unit',l->'unit','instructions',l->'instructions','instructionVersion',l->'instructionVersion','attachmentIds',l->'attachmentIds'))) from jsonb_array_elements(s->'lines') l))
 from jsonb_array_elements(public.production_unplanned_demand(p_business,p_group,p_entity)) s
 where (p_id is null or s->>'id'=p_id::text) and length(coalesce(p_query,''))<=200 and p_offset between 0 and 100000
 and (coalesce(p_query,'')='' or strpos(lower(concat_ws(' ',s->>'reference',s->>'customer',(select string_agg(concat_ws(' ',l->>'name',l->>'code'),' ') from jsonb_array_elements(s->'lines') l))),lower(p_query))>0)
 order by s->>'reference',s->>'id' limit 26 offset greatest(0,least(p_offset,100000));
$$;
revoke all on function public.production_demand_page(uuid,uuid,uuid,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.production_demand_page(uuid,uuid,uuid,uuid,text,integer) to service_role;
