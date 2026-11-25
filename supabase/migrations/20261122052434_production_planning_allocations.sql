begin;
-- Source allocations live with their original plan, not in duplicate demand
-- documents. This helper counts legacy whole-order plans and new line plans.
create function public.production_planned_quantity(p_business uuid,p_entity uuid,p_order uuid,p_line uuid)
returns numeric language sql stable security invoker set search_path=public as $$
 select coalesce(sum((i->>'quantity')::numeric),0)
 from production_orders p cross join lateral jsonb_array_elements(p.document->'items') i
 where p.business_id=p_business and p.company_entity_id=p_entity
  and (p.document->>'sourceOrderId'=p_order::text or i#>>'{instructions,sourceSnapshot,sourceOrderId}'=p_order::text)
  and i#>>'{instructions,sourceLineId}'=p_line::text
$$;
revoke all on function public.production_planned_quantity(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.production_planned_quantity(uuid,uuid,uuid,uuid) to service_role;

create function public.production_unplanned_quantity(p_business uuid,p_entity uuid,p_order uuid,p_line jsonb)
returns numeric language sql stable security invoker set search_path=public as $$
 select greatest(0,(p_line->>'quantity')::numeric-coalesce((p_line->>'cancelled')::numeric,0)
  -greatest(coalesce((p_line->>'invoiced')::numeric,0),coalesce(sum((i->>'quantity')::numeric),0)+coalesce(min((i#>>'{instructions,sourceSnapshot,invoiced}')::numeric),0)))
 from production_orders p cross join lateral jsonb_array_elements(p.document->'items') i
 where p.business_id=p_business and p.company_entity_id=p_entity
  and (p.document->>'sourceOrderId'=p_order::text or i#>>'{instructions,sourceSnapshot,sourceOrderId}'=p_order::text)
  and i#>>'{instructions,sourceLineId}'=p_line->>'id'
$$;
-- Invoices already present at first planning are a baseline, not production
-- fulfilment. Later invoicing consumes that commitment rather than counting
-- both the plan and its invoice twice against demand.
revoke all on function public.production_unplanned_quantity(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.production_unplanned_quantity(uuid,uuid,uuid,jsonb) to service_role;

create function public.production_unplanned_demand(p_business uuid,p_group uuid,p_entity uuid)
returns jsonb language sql stable security invoker set search_path=public as $$
 select coalesce(jsonb_agg(row order by row->>'reference',row->>'id'),'[]'::jsonb) from (
  select jsonb_build_object('id',s.id,'sourceKind','order','reference',s.reference,'revision',s.revision,
   'customer',s.document#>>'{customer,name}','neededBy',s.document->>'neededBy','lines',lines.items) row
  from sales_orders s cross join lateral (
   select jsonb_agg(line || jsonb_build_object('quantity',remaining,'unplanned',remaining,'planned',planned,'needed',greatest(0,(line->>'quantity')::numeric-coalesce((line->>'cancelled')::numeric,0)),'referenceCode',line->>'code')) items
   from (
    select line,planned,production_unplanned_quantity(p_business,p_entity,s.id,line) remaining
    from (
     select l.value line,production_planned_quantity(p_business,p_entity,s.id,(l.value->>'id')::uuid) planned
      from jsonb_array_elements(s.document->'lines') l
      where l.value->>'kind'='custom' and l.value->>'fulfilment'='Make'
    ) calculated
   ) remaining where remaining>0
  ) lines
  where s.business_id=p_business and s.business_group_id=p_group and s.company_entity_id=p_entity and s.status='open' and lines.items is not null
 ) demand
$$;
revoke all on function public.production_unplanned_demand(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.production_unplanned_demand(uuid,uuid,uuid) to service_role;

create function public.plan_production_lines(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_operation uuid,p_name text,p_work_type text,p_due text,p_lines jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare actor_role text; request_hash text; prior operational_idempotency_keys; source sales_orders;
 requested jsonb; line jsonb; snapshot jsonb; items jsonb:='[]'::jsonb; allocations jsonb:='[]'::jsonb;
 qty numeric; planned numeric; remaining numeric; source_id uuid; plan_id uuid:=gen_random_uuid(); item_id uuid;
 doc jsonb; result jsonb; unit text; compatibility text; line_compatibility text;
begin
 select role into actor_role from user_profiles where user_id=p_actor and business_id=p_business;
 if actor_role is null or actor_role not in ('owner','admin','manager','production')
  or not exists(select 1 from business_groups where id=p_group and (id=p_business or auth_business_id=p_business))
  or not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group)
  or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and (permissions->>'view'='false' or permissions->>'job_issue'='false'))
  or actor_role='production' and not exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and permissions->>'view'='true')
 then raise exception 'planning_scope_denied';end if;
 if p_operation is null or p_name is null or length(trim(p_name)) not between 1 and 200 or p_work_type is null or length(trim(p_work_type)) not between 1 and 120
  or p_due is null or p_due<>'' and to_char(p_due::date,'YYYY-MM-DD')<>p_due
  or jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 100
  or (select count(distinct (value->>'orderId',value->>'lineId')) from jsonb_array_elements(p_lines))<>jsonb_array_length(p_lines)
 then raise exception 'invalid_line_plan';end if;
 request_hash:=jsonb_build_object('actor',p_actor,'entity',p_entity,'name',p_name,'workType',p_work_type,'due',p_due,'lines',p_lines)::text;
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,93));
 select * into prior from operational_idempotency_keys where business_id=p_business and operation='production_line_plan' and idempotency_key=p_operation::text for update;
 if found then
  if prior.request_hash is distinct from request_hash then raise exception 'operation_payload_changed' using errcode='40001';end if;
  return prior.response_snapshot;
 end if;
 for source_id in select distinct (value->>'orderId')::uuid from jsonb_array_elements(p_lines) order by 1 loop
  perform pg_advisory_xact_lock(hashtextextended(source_id::text,93));
 end loop;
 -- Lock Sales documents before reading quantities/revisions; planning never
 -- modifies them and never reserves or moves stock.
 perform 1 from sales_orders where id in(select (value->>'orderId')::uuid from jsonb_array_elements(p_lines)) order by id for update;
 for requested in select value from jsonb_array_elements(p_lines) loop
  select * into source from sales_orders where id=(requested->>'orderId')::uuid and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity;
  if not found or source.status<>'open' then raise exception 'source_not_open_in_store';end if;
  if source.revision is distinct from (requested->>'revision')::integer then raise exception 'source_changed' using errcode='40001';end if;
  select value into line from jsonb_array_elements(source.document->'lines') where value->>'id'=requested->>'lineId';
  if not found or line->>'kind'<>'custom' or line->>'fulfilment'<>'Make' then raise exception 'line_not_make_demand';end if;
  qty:=(requested->>'quantity')::numeric;unit:=line->>'unit';
  if qty is null or qty<=0 or qty>1000000 or qty<>round(qty,3) or unit not in ('m','mtr','metre','meter','kg','g','l','litre') and qty<>trunc(qty) then raise exception 'invalid_planned_quantity';end if;
  planned:=production_planned_quantity(p_business,p_entity,source.id,(line->>'id')::uuid);
  remaining:=production_unplanned_quantity(p_business,p_entity,source.id,line);
  if qty>remaining then raise exception 'demand_already_planned' using errcode='40001';end if;
  -- Conservative compatibility: same explicit reference/variant (or same name
  -- when no reference exists), same unit. Customizations remain separate items.
  line_compatibility:=coalesce(nullif(line->>'productId',''),nullif(lower(trim(line->>'code')),''),lower(trim(line->>'name')))||':'||unit;
  if compatibility is not null and compatibility<>line_compatibility then raise exception 'incompatible_batch_lines';end if;
  compatibility:=line_compatibility;
  item_id:=gen_random_uuid();snapshot:=line||jsonb_build_object('sourceOrderId',source.id,'sourceReference',source.reference,'sourceCustomer',source.document->'customer');
  items:=items||jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('id',item_id,'description',line->>'name','productId',line->>'productId','quantity',qty,'unit',unit,
   'instructions',jsonb_build_object('text',coalesce(line->>'instructions',''),'version',coalesce((line->>'instructionVersion')::integer,1),'attachmentIds',coalesce(line->'attachmentIds','[]'::jsonb),'sourceLineId',line->>'id','sourceRevision',source.revision,'sourceSnapshot',snapshot))));
  allocations:=allocations||jsonb_build_array(jsonb_build_object('orderId',source.id,'lineId',line->>'id','revision',source.revision,'itemId',item_id,'quantity',qty,'reference',source.reference,'customer',source.document->'customer'));
 end loop;
 doc:=jsonb_build_object('id',plan_id,'entity',p_entity,'reference','PRD/'||upper(replace(plan_id::text,'-','')),'name',trim(p_name),'workType',trim(p_work_type),'due',p_due,'revision',0,'status','planned','planningVersion',2,'sourceAllocations',allocations,'items',items);
 result:=save_production_order(p_business,p_group,p_entity,p_actor,p_operation,doc::text,doc);
 insert into operational_idempotency_keys(business_id,operation,idempotency_key,request_hash,status,response_snapshot) values(p_business,'production_line_plan',p_operation::text,request_hash,'committed',result);
 return result;
end $$;
revoke all on function public.plan_production_lines(uuid,uuid,uuid,uuid,uuid,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.plan_production_lines(uuid,uuid,uuid,uuid,uuid,text,text,text,jsonb) to service_role;

-- An old whole-order client cannot create another plan over partial demand.
do $migration$
declare definition text; anchor text;
begin
 select pg_get_functiondef('public.plan_sales_order(uuid,uuid,uuid,uuid,uuid,uuid,integer,text)'::regprocedure) into definition;
 anchor:=' select * into existing from production_orders';
 if position(anchor in definition)=0 then raise exception 'Review legacy planning before allocation migration';end if;
 definition:=replace(definition,anchor,$guard$
 if exists(select 1 from production_orders p cross join lateral jsonb_array_elements(p.document->'items') i where p.business_id=p_business and p.company_entity_id=p_entity and i#>>'{instructions,sourceSnapshot,sourceOrderId}'=p_source::text) then raise exception 'use_partial_line_planning';end if;
 $guard$||anchor);
 execute definition;
end $migration$;
create function public.production_line_planning_version() returns integer language sql stable as $$select 2$$;
revoke all on function public.production_line_planning_version() from public,anon,authenticated;
grant execute on function public.production_line_planning_version() to service_role;
notify pgrst,'reload schema';
commit;
