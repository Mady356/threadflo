begin;
create table public.sales_order_reference_assets(
 order_id uuid not null references sales_orders(id),line_id uuid not null,asset_id uuid not null references capture_assets(id),
 business_id uuid not null references businesses(id),company_entity_id uuid not null references company_entities(id),
 first_revision integer not null,created_by uuid not null,created_at timestamptz not null default now(),primary key(order_id,line_id,asset_id)
);
create table public.sales_order_production_impacts(
 id uuid primary key,operation_id uuid not null,order_id uuid not null references sales_orders(id),line_id uuid not null,
 allocation_id uuid not null references production_plan_allocations(id),production_order_id uuid not null references production_orders(id),
 source_revision integer not null,new_revision integer not null,original_snapshot jsonb not null,requested_snapshot jsonb not null,
 status text not null default 'needs_production_review' check(status='needs_production_review'),
 created_by uuid not null,created_at timestamptz not null default now(),unique(operation_id,allocation_id)
);
create index sales_order_production_impact_source on public.sales_order_production_impacts(order_id,new_revision);
do $$declare t text;begin foreach t in array array['sales_order_reference_assets','sales_order_production_impacts'] loop
 execute format('alter table public.%I enable row level security',t);execute format('revoke all on public.%I from public,anon,authenticated',t);execute format('grant select,insert on public.%I to service_role',t);
end loop;end $$;
-- Extend inspected 092's private document normalizer, not deployed history.
-- Source photos/size are explicit facts, never parsed from free-form names.
do $$declare definition text;anchor text;begin
 select pg_get_functiondef('public.sales_order_before_v2_fulfilment(uuid,uuid,uuid,uuid,uuid,text,jsonb)'::regprocedure) into definition;
 anchor:='''colour'',coalesce(item->>''colour'',''''),''quantity'',qty';
 if position(anchor in definition)=0 then raise exception 'sales_reference_normalizer_anchor_missing';end if;
 definition:=replace(definition,anchor,'''colour'',coalesce(item->>''colour'',''''),''size'',coalesce(item->>''size'',''''),''referenceAssets'',coalesce(item->''referenceAssets'',''[]''::jsonb),''quantity'',qty');
 anchor:='old_item->>''instructions'' is distinct from coalesce(item->>''instructions'','''')';
 if position(anchor in definition)=0 then raise exception 'sales_spec_version_anchor_missing';end if;
 definition:=replace(definition,anchor,'(old_item->>''instructions'' is distinct from coalesce(item->>''instructions'','''') or coalesce(old_item->>''colour'','''') is distinct from coalesce(item->>''colour'','''') or coalesce(old_item->>''size'','''') is distinct from coalesce(item->>''size'','''') or old_item->>''code'' is distinct from coalesce(item->>''code'','''') or coalesce(old_item->''referenceAssets'',''[]''::jsonb) is distinct from coalesce(item->''referenceAssets'',''[]''::jsonb))');
 execute definition;
end $$;
create function public.sales_v2_order_impact(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_document jsonb)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare source sales_orders;result jsonb;
begin
 perform customer_master_scope(p_business,p_group,p_entity,p_actor);
 select * into source from sales_orders where id=(p_document->>'id')::uuid and business_id=p_business and company_entity_id=p_entity;
 if not found then return '[]'::jsonb;end if;
 if source.revision is distinct from (p_document->>'revision')::integer then raise exception 'order_revision_changed';end if;
 select coalesce(jsonb_agg(jsonb_build_object('allocationId',a.id,'productionOrderId',a.production_order_id,'productionItemId',a.production_item_id,'lineId',a.sales_order_line_id,
  'sourceRevision',a.source_revision,'currentRevision',source.revision,'original',a.source_snapshot,'requested',l.value) order by a.id),'[]') into result
 from production_plan_allocations a join lateral jsonb_array_elements(p_document->'lines') l on l.value->>'id'=a.sales_order_line_id::text
 join lateral jsonb_array_elements(source.document->'lines') old on old.value->>'id'=a.sales_order_line_id::text
 where a.sales_order_id=source.id and a.business_id=p_business and a.company_entity_id=p_entity
  and jsonb_build_array(old.value->>'instructions',old.value->>'colour',coalesce(old.value->>'size',''),old.value->>'code',old.value->>'fulfilment',coalesce(old.value->'referenceAssets','[]'),old.value->'quantity',old.value->>'kind',old.value->>'productId',old.value->>'unit')
   is distinct from jsonb_build_array(l.value->>'instructions',l.value->>'colour',coalesce(l.value->>'size',''),l.value->>'code',l.value->>'fulfilment',coalesce(l.value->'referenceAssets','[]'),l.value->'quantity',l.value->>'kind',l.value->>'productId',l.value->>'unit');
 return result;
end $$;
alter function public.sales_order_command(uuid,uuid,uuid,uuid,uuid,text,jsonb) rename to sales_order_before_v2_references;
create function public.sales_order_command(p_business uuid,p_group uuid,p_actor uuid,p_entity uuid,p_operation uuid,p_action text,p_document jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare source sales_orders;prior sales_order_operations;impacts jsonb;impact jsonb;line jsonb;asset uuid;result jsonb;
begin
 perform customer_master_scope(p_business,p_group,p_entity,p_actor);
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,89));
 select * into prior from sales_order_operations where business_id=p_business and operation_id=p_operation;
 if found then return sales_order_before_v2_references(p_business,p_group,p_actor,p_entity,p_operation,p_action,p_document);end if;
 perform pg_advisory_xact_lock(hashtextextended(p_document->>'id',89));
 select * into source from sales_orders where id=(p_document->>'id')::uuid and business_id=p_business and company_entity_id=p_entity for update;
 if exists(select 1 from sales_customer_custody where order_id=source.id) then raise exception 'manage_customer_garment_through_custody';end if;
 if p_action='save' then
  if source.id is not null and source.customer_id::text is distinct from p_document#>>'{customer,id}' and (exists(select 1 from sales_order_advances where order_id=source.id) or exists(select 1 from production_plan_allocations where sales_order_id=source.id)) then raise exception 'allocated_order_customer_immutable';end if;
  impacts:=sales_v2_order_impact(p_business,p_group,p_entity,p_actor,p_document);
  if jsonb_array_length(impacts)>0 and ((p_document#>>'{productionImpactReview,revision}')::integer is distinct from source.revision or
   (select jsonb_agg(value order by value) from jsonb_array_elements_text(coalesce(p_document#>'{productionImpactReview,allocationIds}','[]')))
    is distinct from (select jsonb_agg(value->>'allocationId' order by value->>'allocationId') from jsonb_array_elements(impacts))) then raise exception 'production_impact_review_required';end if;
  for line in select value from jsonb_array_elements(p_document->'lines') loop
   if exists(select 1 from production_plan_allocations a join lateral jsonb_array_elements(source.document->'lines') old on old.value->>'id'=a.sales_order_line_id::text where a.sales_order_id=source.id and a.sales_order_line_id=(line->>'id')::uuid and old.value->>'unit' is distinct from line->>'unit') then raise exception 'planned_order_unit_immutable';end if;
   if (line->>'quantity')::numeric < coalesce((select sum(quantity) from production_plan_allocations where sales_order_id=source.id and sales_order_line_id=(line->>'id')::uuid),0) then raise exception 'quantity_below_existing_production_allocation';end if;
   if length(coalesce(line->>'size',''))>100 or jsonb_typeof(coalesce(line->'referenceAssets','[]'))<>'array' or jsonb_array_length(coalesce(line->'referenceAssets','[]'))>8 then raise exception 'invalid_reference_details';end if;
   for asset in select value::uuid from jsonb_array_elements_text(coalesce(line->'referenceAssets','[]')) loop
    if not exists(select 1 from capture_assets c where c.id=asset and c.business_id=p_business and c.entity_id=p_entity and c.status='stored'
     and c.target_type='draft' and c.target_id=p_document->>'id' and c.line_id=line->>'id' and c.removal_requested_at is null
     and (c.user_id=p_actor or exists(select 1 from sales_order_reference_assets r where r.order_id=(p_document->>'id')::uuid and r.line_id=(line->>'id')::uuid and r.asset_id=c.id))) then raise exception 'original_reference_photo_required';end if;
   end loop;
  end loop;
 end if;
 result:=sales_order_before_v2_references(p_business,p_group,p_actor,p_entity,p_operation,p_action,p_document);
 if p_action='save' then
  for line in select value from jsonb_array_elements(result#>'{order,lines}') loop
   for asset in select value::uuid from jsonb_array_elements_text(coalesce(line->'referenceAssets','[]')) loop
    insert into sales_order_reference_assets(order_id,line_id,asset_id,business_id,company_entity_id,first_revision,created_by)
     values((p_document->>'id')::uuid,(line->>'id')::uuid,asset,p_business,p_entity,(result#>>'{order,revision}')::integer,p_actor) on conflict do nothing;
   end loop;
  end loop;
  for impact in select value from jsonb_array_elements(impacts) loop
   insert into sales_order_production_impacts(id,operation_id,order_id,line_id,allocation_id,production_order_id,source_revision,new_revision,original_snapshot,requested_snapshot,created_by)
   values(md5(p_operation::text||(impact->>'allocationId'))::uuid,p_operation,(p_document->>'id')::uuid,(impact->>'lineId')::uuid,(impact->>'allocationId')::uuid,(impact->>'productionOrderId')::uuid,
    (impact->>'sourceRevision')::integer,(result#>>'{order,revision}')::integer,impact->'original',impact->'requested',p_actor);
  end loop;
 end if;
 return result;
end $$;
-- A saved reference is source evidence, even after a later spec removes its
-- active display. Draft-photo cleanup must not erase revision history.
create function public.keep_sales_reference_original() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if exists(select 1 from sales_order_reference_assets where asset_id=old.id) then raise exception 'saved_sales_reference_must_be_retained';end if;
 if tg_op='DELETE' then return old;end if;return new;
end $$;
create trigger keep_sales_reference_original before delete or update of removal_requested_at on capture_assets for each row execute function keep_sales_reference_original();
revoke all on function public.sales_order_before_v2_references(uuid,uuid,uuid,uuid,uuid,text,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.keep_sales_reference_original() from public,anon,authenticated;
create function public.sales_v2_reference_version() returns integer language sql stable as $$select 1$$;
create function public.sales_v2_order_overview(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_order uuid)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare source sales_orders;plans jsonb;held numeric;advance numeric;impacts jsonb;custody uuid;
begin
 perform customer_master_scope(p_business,p_group,p_entity,p_actor);
 select * into source from sales_orders where id=p_order and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity;
 if not found then raise exception 'order_scope_denied';end if;
 select coalesce(jsonb_agg(jsonb_build_object('lineId',row.sales_order_line_id,'quantity',row.quantity)),'[]') into plans from (select sales_order_line_id,sum(quantity) quantity from production_plan_allocations where sales_order_id=p_order group by sales_order_line_id) row;
 select coalesce(sum(quantity),0) into held from sales_order_reservations where order_id=p_order and status='held';
 select coalesce(sum(amount),0) into advance from sales_order_advances where order_id=p_order;
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'productionOrderId',production_order_id,'lineId',line_id,'revision',new_revision,'status',status) order by new_revision,id),'[]') into impacts from sales_order_production_impacts where order_id=p_order;
 select id into custody from sales_customer_custody where order_id=p_order;
 return jsonb_build_object('version',1,'plans',plans,'reserved',held,'advanceReceived',advance,'impacts',impacts,'custodyId',custody);
end $$;
do $$declare signature text;begin foreach signature in array array['sales_v2_order_overview(uuid,uuid,uuid,uuid,uuid)','sales_v2_reference_version()','sales_v2_order_impact(uuid,uuid,uuid,uuid,jsonb)','sales_order_command(uuid,uuid,uuid,uuid,uuid,text,jsonb)'] loop
 execute 'revoke all on function public.'||signature||' from public,anon,authenticated';execute 'grant execute on function public.'||signature||' to service_role';
end loop;end $$;
notify pgrst,'reload schema';
commit;
