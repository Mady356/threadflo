begin;
-- Read-only worklist. Filtering/sorting happen before paging; plans, historical
-- imports and a product description do not manufacture received inventory.
create function public.sales_v2_order_work_state(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_order uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare source public.sales_orders;line jsonb;pool jsonb;stock_pool jsonb;counts jsonb:='{}';quantities jsonb:='{}';
 needed numeric;taken numeric;available numeric;ready numeric;ordered numeric:=0;invoiced numeric:=0;remaining numeric:=0;
 make_qty numeric:=0;source_qty numeric:=0;planned numeric;unplanned numeric;all_ready boolean:=true;any_ready boolean:=false;
 desired_location uuid;one_location_ready boolean:=false;one_location_partial boolean:=false;
begin
 perform public.customer_master_scope(p_business,p_group,p_entity,p_actor);
 select * into source from public.sales_orders where id=p_order and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity;
 if not found then raise exception 'order_scope_denied';end if;
 -- Pool interchangeable quantities only for a read projection. Actual issue
 -- still identifies, locks and revalidates exact pieces in the command.
 select coalesce(jsonb_agg(to_jsonb(s)),'[]') into stock_pool from (
  select u.location_id,u.product_id,lower(trim(coalesce(u.metadata->>'pieceColour',''))) colour,
   lower(trim(coalesce(u.metadata->>'pieceSize',u.metadata->>'size',''))) size,
   lower(trim(coalesce(u.metadata->>'unit','pcs'))) unit,
   coalesce(u.metadata->>'salesOrderLine',(select m.line_id::text from public.sales_order_source_matches m where m.order_id=p_order and m.stock_id=u.id order by m.created_at desc limit 1)) allocated_line,
   sum(u.quantity) quantity
  from public.inventory_units u join public.products p on p.id=u.product_id and p.business_group_id=p_group
  where u.company_entity_id=p_entity and u.quantity>0 and coalesce(u.metadata->>'condition','')=''
   and coalesce(u.metadata->>'inventoryStage','')<>'wip' and coalesce(u.metadata->>'ownership','')<>'customer'
   and ((u.status='in_stock' and coalesce(u.metadata->>'reservation','')='') or (u.status='reserved' and u.metadata->>'salesOrder'=p_order::text))
   and (u.metadata->>'salesOrder'=p_order::text or exists(select 1 from public.sales_order_source_matches m where m.order_id=p_order and m.stock_id=u.id)
    or exists(select 1 from jsonb_array_elements(source.document->'lines') l where l->>'productId'=u.product_id::text))
  group by u.location_id,u.product_id,colour,size,unit,allocated_line
 ) s;
 -- Specific size/colour demand gets its pool before unconstrained demand.
 -- Every pool quantity is consumed at most once within this order projection.
 for desired_location in select null::uuid union select distinct (p->>'location_id')::uuid from jsonb_array_elements(stock_pool) p where p->>'location_id' is not null loop
 counts:='{}';all_ready:=true;any_ready:=false;
 for line in select l from jsonb_array_elements(source.document->'lines') l order by
  (case when coalesce(l->>'colour','')<>'' then 1 else 0 end+case when coalesce(l->>'size','')<>'' then 1 else 0 end) desc,l->>'id'
 loop
  if desired_location is null then ordered:=ordered+(line->>'quantity')::numeric;invoiced:=invoiced+coalesce((line->>'invoiced')::numeric,0);end if;
  needed:=greatest(0,(line->>'quantity')::numeric-coalesce((line->>'invoiced')::numeric,0)-coalesce((line->>'cancelled')::numeric,0));
  if desired_location is null then
   remaining:=remaining+needed;
   quantities:=jsonb_set(quantities,array[coalesce(line->>'unit','pcs')],to_jsonb(coalesce((quantities->>coalesce(line->>'unit','pcs'))::numeric,0)+needed));
  end if;
  ready:=0;
  for pool in select value from jsonb_array_elements(stock_pool) where desired_location is null or (value->>'location_id')::uuid=desired_location loop
   if needed<=0 then exit;end if;
   if (pool->>'allocated_line'=line->>'id' or (pool->>'allocated_line' is null and line->>'kind'='ready' and pool->>'product_id'=line->>'productId'
    and (coalesce(trim(line->>'colour'),'')='' or lower(trim(line->>'colour'))=pool->>'colour')
    and (coalesce(trim(line->>'size'),'')='' or lower(trim(line->>'size'))=pool->>'size')))
    and lower(trim(coalesce(line->>'unit','pcs')))=pool->>'unit' then
    available:=greatest(0,(pool->>'quantity')::numeric-coalesce((counts->>md5(pool::text))::numeric,0));
    taken:=least(needed,available);ready:=ready+taken;needed:=needed-taken;
    counts:=jsonb_set(counts,array[md5(pool::text)],to_jsonb(coalesce((counts->>md5(pool::text))::numeric,0)+taken));
   end if;
  end loop;
  if ready>0 then any_ready:=true;end if;
  if needed>0 then
   all_ready:=false;
   if desired_location is null then
    if line->>'fulfilment'='Make' then make_qty:=make_qty+needed;
    elsif line->>'fulfilment'='Source' then source_qty:=source_qty+needed;end if;
   end if;
  end if;
 end loop;
 if desired_location is not null then one_location_ready:=one_location_ready or all_ready;one_location_partial:=one_location_partial or any_ready;end if;
 end loop;
 select coalesce(sum(a.quantity),0) into planned from public.production_plan_allocations a where a.business_id=p_business and a.company_entity_id=p_entity and a.sales_order_id=p_order;
 select coalesce(sum(public.production_unplanned_quantity(p_business,p_entity,p_order,l)),0) into unplanned from jsonb_array_elements(source.document->'lines') l where l->>'fulfilment'='Make';
 return jsonb_build_object('ordered',ordered,'invoiced',invoiced,'remaining',remaining,'quantities',quantities,'planned',planned,'unplanned',unplanned,
  'needsProduction',make_qty,'needsPurchase',source_qty,
  'readyToInvoice',remaining>0 and (one_location_ready or (source.delivery_preference='partial' and one_location_partial)),
  'awaitingFulfilment',remaining>0 and not one_location_ready);
end $$;

create function public.sales_v2_order_worklist(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_query text default '',p_filters jsonb default '{}',p_offset integer default 0)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;sort_key text:=coalesce(p_filters->>'sort','newest');work jsonb:=coalesce(p_filters->'work','[]');statuses jsonb:=coalesce(p_filters->'statuses','[]');
begin
 perform public.customer_master_scope(p_business,p_group,p_entity,p_actor);
 if p_offset<0 or p_offset>100000 or length(coalesce(p_query,''))>100 or jsonb_typeof(p_filters)<>'object'
  or sort_key not in ('newest','oldest','due','customer') or jsonb_typeof(work)<>'array' or jsonb_typeof(statuses)<>'array'
  or jsonb_array_length(work)>4 or jsonb_array_length(statuses)>2 or length(coalesce(p_filters->>'customer',''))>100
  or exists(select 1 from jsonb_array_elements_text(work) x where x not in ('production','purchase','ready','awaiting'))
  or exists(select 1 from jsonb_array_elements_text(statuses) x where x not in ('open','partial')) then raise exception 'invalid_order_worklist';end if;
 if coalesce(p_filters->>'from','')<>'' then perform (p_filters->>'from')::date;end if;
 if coalesce(p_filters->>'to','')<>'' then perform (p_filters->>'to')::date;end if;
 if coalesce(p_filters->>'from','')<>'' and coalesce(p_filters->>'to','')<>'' and (p_filters->>'from')::date>(p_filters->>'to')::date then raise exception 'invalid_order_date_range';end if;
 with scoped as materialized (
  select o.* from public.sales_orders o where o.business_id=p_business and o.business_group_id=p_group and o.company_entity_id=p_entity and o.status='open'
   and (position(lower(trim(coalesce(p_query,''))) in lower(o.reference||' '||coalesce(o.document#>>'{customer,name}','')||' '||coalesce(o.document#>>'{customer,phone}','')))>0)
   and position(lower(trim(coalesce(p_filters->>'customer',''))) in lower(coalesce(o.document#>>'{customer,name}','')||' '||coalesce(o.document#>>'{customer,phone}','')))>0
   and (coalesce(p_filters->>'from','')='' or (o.created_at at time zone 'Asia/Kolkata')::date>=(p_filters->>'from')::date)
   and (coalesce(p_filters->>'to','')='' or (o.created_at at time zone 'Asia/Kolkata')::date<=(p_filters->>'to')::date)
 ), projected as materialized (
  select s.*,public.sales_v2_order_work_state(p_business,p_group,p_entity,p_actor,s.id) work_state from scoped s
 ), filtered as materialized (
  select * from projected s where (s.work_state->>'remaining')::numeric>0
   and (jsonb_array_length(statuses)=0 or statuses ? 'open' or (statuses ? 'partial' and (s.work_state->>'invoiced')::numeric>0))
   and (jsonb_array_length(work)=0
    or (work ? 'production' and (s.work_state->>'needsProduction')::numeric>0)
    or (work ? 'purchase' and (s.work_state->>'needsPurchase')::numeric>0)
    or (work ? 'ready' and (s.work_state->>'readyToInvoice')::boolean)
    or (work ? 'awaiting' and (s.work_state->>'awaitingFulfilment')::boolean))
 ), page as (
  select * from filtered order by
   case when sort_key='newest' then created_at end desc,
   case when sort_key='oldest' then created_at end asc,
   case when sort_key='due' then nullif(document->>'neededBy','')::date end asc nulls last,
   case when sort_key='customer' then lower(document#>>'{customer,name}') end asc,
   created_at desc,id limit 41 offset p_offset
 )
 select jsonb_build_object('orders',coalesce((select jsonb_agg(p.document) from (select * from page limit 40) p),'[]'),
  'summaries',coalesce((select jsonb_object_agg(p.id::text,p.work_state) from (select * from page limit 40) p),'{}'),
  'next',case when (select count(*) from page)>40 then p_offset+40 else null end,'total',(select count(*) from filtered)) into result;
 return result;
end $$;
revoke all on function public.sales_v2_order_work_state(uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated;
revoke all on function public.sales_v2_order_worklist(uuid,uuid,uuid,uuid,text,jsonb,integer) from public,anon,authenticated;
grant execute on function public.sales_v2_order_work_state(uuid,uuid,uuid,uuid,uuid) to service_role;
grant execute on function public.sales_v2_order_worklist(uuid,uuid,uuid,uuid,text,jsonb,integer) to service_role;
notify pgrst,'reload schema';
create index sales_visits_parked_worklist on public.sales_visits(business_id,business_group_id,company_entity_id,created_by,updated_at desc,id) where status='active';
create function public.sales_v2_draft_worklist(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_query text default '',p_offset integer default 0,p_discarded boolean default false,p_exclude uuid default null,p_counts_only boolean default false,p_retained jsonb default '[]')
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;
begin
 perform public.customer_master_scope(p_business,p_group,p_entity,p_actor);
 if p_offset<0 or p_offset>100000 or length(coalesce(p_query,''))>100 or jsonb_typeof(p_retained)<>'array' or jsonb_array_length(p_retained)>50 then raise exception 'invalid_draft_worklist';end if;
 perform x::uuid from jsonb_array_elements_text(p_retained) x;
 with owned as materialized (
  select v.id,v.revision,v.status,v.document,v.updated_at,v.created_at from public.sales_visits v
   where v.business_id=p_business and v.business_group_id=p_group and v.company_entity_id=p_entity and v.created_by=p_actor
 ), filtered as materialized (
  select * from owned v where v.status=case when p_discarded then 'discarded' else 'active' end
   and (p_discarded or coalesce(v.document#>>'{document,h,draft_state}','parked')='parked')
   and (p_exclude is null or v.id<>p_exclude)
   and position(lower(trim(coalesce(p_query,''))) in lower(coalesce(v.document#>>'{document,h,draft_name}','')||' '||coalesce(v.document#>>'{document,h,customer_name}','')||' '||coalesce(v.document#>>'{document,h,mobile}','')))>0
 ), page as (select * from filtered order by updated_at desc,id limit 26 offset p_offset)
 select jsonb_build_object('drafts',case when p_counts_only then '[]'::jsonb else coalesce((select jsonb_agg(to_jsonb(p)) from (select * from page limit 25) p),'[]') end,
  'count',(select count(*) from filtered),'hasDrafts',exists(select 1 from filtered),
  'retained',coalesce((select jsonb_agg(jsonb_build_object('id',v.id,'status',v.status,'revision',v.revision,'updated_at',v.updated_at,'draft_state',v.document#>>'{document,h,draft_state}')) from owned v where v.id in(select x::uuid from jsonb_array_elements_text(p_retained) x)),'[]'),
  'next',case when not p_counts_only and (select count(*) from page)>25 then p_offset+25 else null end) into result;
 return result;
end $$;
revoke all on function public.sales_v2_draft_worklist(uuid,uuid,uuid,uuid,text,integer,boolean,uuid,boolean,jsonb) from public,anon,authenticated;
grant execute on function public.sales_v2_draft_worklist(uuid,uuid,uuid,uuid,text,integer,boolean,uuid,boolean,jsonb) to service_role;
commit;
