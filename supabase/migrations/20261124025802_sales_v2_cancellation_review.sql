begin;
-- Cancellation is demand-only. Preserve the source-locked command and its
-- replay/hash boundary; record a separate Production review obligation rather
-- than rewriting a PRD, issued instructions, costs or physical stock history.
do $$
declare definition text; anchor text;
begin
 select pg_get_functiondef('public.sales_order_command(uuid,uuid,uuid,uuid,uuid,text,jsonb)'::regprocedure) into definition;
 anchor:=E' if p_action=''save'' then\n  for line in select value from jsonb_array_elements(result#>''{order,lines}'') loop';
 if position(anchor in definition)=0 then raise exception 'cancellation_review_command_anchor_missing';end if;
 definition:=replace(definition,anchor,$cancel$
 if p_action='cancel' then
  insert into public.sales_order_production_impacts(
   id,operation_id,order_id,line_id,allocation_id,production_order_id,
   source_revision,new_revision,original_snapshot,requested_snapshot,created_by)
  select md5(p_operation::text||a.id::text)::uuid,p_operation,source.id,a.sales_order_line_id,a.id,a.production_order_id,
   a.source_revision,(result#>>'{order,revision}')::integer,a.source_snapshot,fresh.value,p_actor
  from public.production_plan_allocations a
  join lateral jsonb_array_elements(source.document->'lines') old on old.value->>'id'=a.sales_order_line_id::text
  join lateral jsonb_array_elements(result#>'{order,lines}') fresh on fresh.value->>'id'=a.sales_order_line_id::text
  where a.sales_order_id=source.id and a.business_id=p_business and a.company_entity_id=p_entity
   and (fresh.value->>'cancelled')::numeric>coalesce((old.value->>'cancelled')::numeric,0);
 end if;
$cancel$||anchor);
 execute definition;
end $$;

create function public.sales_v2_cancellation_review(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_order uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare fulfilment jsonb; overview jsonb; remaining numeric;
begin
 -- Both reads share this statement's snapshot and their existing exact scope.
 fulfilment:=public.sales_v2_order_fulfilment(p_business,p_group,p_entity,p_actor,p_order);
 overview:=public.sales_v2_order_overview(p_business,p_group,p_entity,p_actor,p_order);
 select coalesce(sum((a->>'remaining')::numeric),0) into remaining from jsonb_array_elements(fulfilment->'advances') a;
 if remaining<0 then raise exception 'invalid_unapplied_advance';end if;
 return jsonb_build_object('version',1,'order',fulfilment->'order','overview',overview,
  'advanceRemaining',remaining,'fulfilmentRevision',fulfilment->'revision');
end $$;
create function public.sales_v2_cancellation_version() returns integer language sql stable security invoker set search_path='' as $$select 1$$;
revoke all on function public.sales_v2_cancellation_review(uuid,uuid,uuid,uuid,uuid),public.sales_v2_cancellation_version() from public,anon,authenticated;
grant execute on function public.sales_v2_cancellation_review(uuid,uuid,uuid,uuid,uuid),public.sales_v2_cancellation_version() to service_role;
notify pgrst,'reload schema';
commit;
