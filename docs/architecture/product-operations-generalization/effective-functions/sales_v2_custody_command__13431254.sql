-- Effective body from a fresh install of supabase/migrations (reference only, never applied).
CREATE OR REPLACE FUNCTION public.sales_v2_custody_command(p_business uuid, p_group uuid, p_entity uuid, p_actor uuid, p_id uuid, p_operation uuid, p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_result jsonb; source public.sales_customer_custody; ref text; snapshot jsonb;
begin
 perform public.customer_master_scope(p_business,p_group,p_entity,p_actor);
 perform pg_advisory_xact_lock(hashtextextended(p_operation::text,114));
 -- The original command validates actor, source and exact payload on replay.
 -- Do not retrospectively manufacture a missing receipt for a historic issue.
 if exists(select 1 from public.sales_customer_custody_events where id=p_operation) then
  return public.sales_v2_custody_before_receipt_command(p_business,p_group,p_entity,p_actor,p_id,p_operation,p_request);
 end if;
 v_result:=public.sales_v2_custody_before_receipt_command(p_business,p_group,p_entity,p_actor,p_id,p_operation,p_request);
 if p_request->>'action'='issue' then
  select * into source from public.sales_customer_custody where id=p_id and business_id=p_business and company_entity_id=p_entity;
  if not found or source.stage<>'with_karigar' then raise exception 'custody_issue_source_changed'; end if;
  ref:='JI/'||upper(substr(replace(p_operation::text,'-',''),1,16));
  select jsonb_build_object('version',1,'sourceType','customer_custody','ownership','customer','eventId',p_operation,
   'custodyId',source.id,'custodyRevision',source.revision,'orderId',source.order_id,'orderReference',v_result->>'reference',
   'serviceLineId',source.service_line_id,'garment',source.garment,'instructions',source.instructions,
   'quantity',1,'unit','piece','customer',v_result->'customer','karigar',jsonb_build_object('id',w.id,'name',w.name),
   'location',jsonb_build_object('id',l.id,'name',l.name),'issuedBy',p_actor,'issuedAt',now()) into snapshot
  from public.external_parties w cross join public.inventory_locations l where w.id=source.karigar_id and l.id=source.location_id;
  if snapshot is null then raise exception 'custody_issue_source_changed'; end if;
  insert into public.sales_customer_custody_issue_receipts(id,business_id,company_entity_id,custody_id,reference,snapshot)
   values(p_operation,p_business,p_entity,p_id,ref,snapshot);
  v_result:=public.sales_v2_custody_read(p_business,p_group,p_entity,p_actor,p_id);
  -- Finalize only this newly inserted event in this transaction. A replay never
  -- edits an earlier event, and network loss returns this identical snapshot.
  update public.sales_customer_custody_events e set result=v_result where e.id=p_operation;
 end if;
 return v_result;
end $function$

