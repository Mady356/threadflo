-- Effective body from a fresh install of supabase/migrations (reference only, never applied).
CREATE OR REPLACE FUNCTION public.sales_order_command(p_business uuid, p_group uuid, p_actor uuid, p_entity uuid, p_operation uuid, p_action text, p_document jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
   
 if jsonb_typeof(coalesce(line->'attachments','[]'))<>'array' or jsonb_array_length(coalesce(line->'attachments','[]'))>16
  or (select count(distinct a->>'id') from jsonb_array_elements(coalesce(line->'attachments','[]')) a)<>jsonb_array_length(coalesce(line->'attachments','[]')) then raise exception 'invalid_order_attachments';end if;
 if exists(select 1 from jsonb_array_elements(coalesce(line->'attachments','[]')) a where not exists(
  select 1 from public.sales_order_attachments m where m.id=(a->>'id')::uuid and m.business_id=p_business and m.business_group_id=p_group and m.entity_id=p_entity
   and m.order_id=(p_document->>'id')::uuid and m.line_id=(line->>'id')::uuid and m.status='stored'
   and jsonb_build_object('id',m.id,'kind',m.kind,'mime',m.mime,'name',m.name,'size',m.size)=a
   and (m.uploaded_by=p_actor or exists(select 1 from public.sales_order_attachment_claims c where c.asset_id=m.id and c.order_id=m.order_id and c.line_id=m.line_id))
 )) then raise exception 'original_instruction_attachment_required';end if;
 if length(coalesce(line->>'size',''))>100 or jsonb_typeof(coalesce(line->'referenceAssets','[]'))<>'array' or jsonb_array_length(coalesce(line->'referenceAssets','[]'))>8 then raise exception 'invalid_reference_details';end if;
   for asset in select value::uuid from jsonb_array_elements_text(coalesce(line->'referenceAssets','[]')) loop
    if not exists(select 1 from capture_assets c where c.id=asset and c.business_id=p_business and c.entity_id=p_entity and c.status='stored'
     and c.target_type in ('draft','sales_order_reference') and c.target_id=p_document->>'id' and c.line_id=line->>'id' and c.removal_requested_at is null
     and (c.user_id=p_actor or exists(select 1 from sales_order_reference_assets r where r.order_id=(p_document->>'id')::uuid and r.line_id=(line->>'id')::uuid and r.asset_id=c.id))) then raise exception 'original_reference_photo_required';end if;
   end loop;
  end loop;
 end if;
 result:=sales_order_before_v2_references(p_business,p_group,p_actor,p_entity,p_operation,p_action,p_document);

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
 if p_action='save' then
  for line in select value from jsonb_array_elements(result#>'{order,lines}') loop
   for asset in select value::uuid from jsonb_array_elements_text(coalesce(line->'referenceAssets','[]')) loop
    insert into sales_order_reference_assets(order_id,line_id,asset_id,business_id,company_entity_id,first_revision,created_by)
     values((p_document->>'id')::uuid,(line->>'id')::uuid,asset,p_business,p_entity,(result#>>'{order,revision}')::integer,p_actor) on conflict do nothing;
   end loop;
  end loop;
  
 for line in select value from jsonb_array_elements(result#>'{order,lines}') loop
  insert into public.sales_order_attachment_claims(order_id,line_id,asset_id,first_revision)
   select (p_document->>'id')::uuid,(line->>'id')::uuid,(a->>'id')::uuid,(result#>>'{order,revision}')::integer from jsonb_array_elements(coalesce(line->'attachments','[]')) a on conflict do nothing;
 end loop;
 for impact in select value from jsonb_array_elements(impacts) loop
   insert into sales_order_production_impacts(id,operation_id,order_id,line_id,allocation_id,production_order_id,source_revision,new_revision,original_snapshot,requested_snapshot,created_by)
   values(md5(p_operation::text||(impact->>'allocationId'))::uuid,p_operation,(p_document->>'id')::uuid,(impact->>'lineId')::uuid,(impact->>'allocationId')::uuid,(impact->>'productionOrderId')::uuid,
    (impact->>'sourceRevision')::integer,(result#>>'{order,revision}')::integer,impact->'original',impact->'requested',p_actor);
  end loop;
 end if;
 return result;
end $function$

