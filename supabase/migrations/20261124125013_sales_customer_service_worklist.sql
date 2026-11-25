-- Customer property remains unfinished until physical handover, even when its
-- service SO has been fully invoiced. This read does not create or change work.
create function public.sales_v2_service_worklist(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_query text default '',p_filters jsonb default '{}',p_offset integer default 0)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;sort_key text:=coalesce(p_filters->>'sort','newest');work jsonb:=coalesce(p_filters->'work','[]');statuses jsonb:=coalesce(p_filters->'statuses','[]');
begin
 perform public.customer_master_scope(p_business,p_group,p_entity,p_actor);
 if p_offset<0 or p_offset>100000 or length(coalesce(p_query,''))>100 or jsonb_typeof(p_filters)<>'object'
  or sort_key not in ('newest','oldest','due','customer') or jsonb_typeof(work)<>'array' or jsonb_typeof(statuses)<>'array'
  or jsonb_array_length(work)>4 or jsonb_array_length(statuses)>2 or length(coalesce(p_filters->>'customer',''))>100
  or exists(select 1 from jsonb_array_elements_text(work) x where x not in ('production','purchase','ready','awaiting'))
  or exists(select 1 from jsonb_array_elements_text(statuses) x where x not in ('open','partial')) then raise exception 'invalid_service_worklist';end if;
 if coalesce(p_filters->>'from','')<>'' then perform (p_filters->>'from')::date;end if;
 if coalesce(p_filters->>'to','')<>'' then perform (p_filters->>'to')::date;end if;
 if coalesce(p_filters->>'from','')<>'' and coalesce(p_filters->>'to','')<>'' and (p_filters->>'from')::date>(p_filters->>'to')::date then raise exception 'invalid_service_dates';end if;
 with scoped as materialized (
  select c.id,c.stage,c.garment,c.updated_at,o.id order_id,o.reference,o.document,o.created_at
  from public.sales_customer_custody c join public.sales_orders o on o.id=c.order_id and o.business_id=c.business_id and o.business_group_id=c.business_group_id and o.company_entity_id=c.company_entity_id
  where c.business_id=p_business and c.business_group_id=p_group and c.company_entity_id=p_entity and c.stage<>'handed_over'
   and o.document#>>'{customer,id}'=c.customer_id::text
   and position(lower(trim(coalesce(p_query,''))) in lower(o.reference||' '||coalesce(o.document#>>'{customer,name}','')||' '||coalesce(o.document#>>'{customer,phone}','')||' '||c.garment))>0
   and position(lower(trim(coalesce(p_filters->>'customer',''))) in lower(coalesce(o.document#>>'{customer,name}','')||' '||coalesce(o.document#>>'{customer,phone}','')))>0
   and (coalesce(p_filters->>'from','')='' or (o.created_at at time zone 'Asia/Kolkata')::date>=(p_filters->>'from')::date)
   and (coalesce(p_filters->>'to','')='' or (o.created_at at time zone 'Asia/Kolkata')::date<=(p_filters->>'to')::date)
 ), projected as materialized (
  select s.*,public.sales_v2_order_work_state(p_business,p_group,p_entity,p_actor,s.order_id) state from scoped s
 ), filtered as (
  select * from projected where (jsonb_array_length(statuses)=0 or statuses ? 'open' or (statuses ? 'partial' and (state->>'invoiced')::numeric>0))
   and (jsonb_array_length(work)=0
    or (work ? 'production' and (state->>'needsProduction')::numeric>0)
    or (work ? 'purchase' and (state->>'needsPurchase')::numeric>0)
    or (work ? 'ready' and (state->>'readyToInvoice')::boolean)
    or (work ? 'awaiting' and (state->>'awaitingFulfilment')::boolean))
 ), page as materialized (
  select * from filtered order by
   case when sort_key='newest' then created_at end desc,
   case when sort_key='oldest' then created_at end asc,
   case when sort_key='due' then nullif(document->>'neededBy','')::date end asc nulls last,
   case when sort_key='customer' then lower(document#>>'{customer,name}') end asc,
   created_at desc,id limit 41 offset p_offset
 )
 select jsonb_build_object('version',1,'entity',p_entity,'items',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'orderId',p.order_id,'reference',p.reference,'customer',p.document#>>'{customer,name}','garment',p.garment,'stage',p.stage)) from (select * from page limit 40) p),'[]'),
  'next',case when (select count(*) from page)>40 then p_offset+40 else null end) into result;
 return result;
end $$;
revoke all on function public.sales_v2_service_worklist(uuid,uuid,uuid,uuid,text,jsonb,integer) from public,anon,authenticated;
grant execute on function public.sales_v2_service_worklist(uuid,uuid,uuid,uuid,text,jsonb,integer) to service_role;
notify pgrst,'reload schema';
