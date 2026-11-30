-- Effective body from a fresh install of supabase/migrations (reference only, never applied).
CREATE OR REPLACE FUNCTION public.purchase_return_batch(p_business uuid, p_group uuid, p_actor uuid, p_purchase uuid, p_event uuid, p_date date, p_reason text, p_lines jsonb, p_demo boolean, p_basis jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare prior purchase_return_batches%rowtype;p purchase_entries%rowtype;line jsonb;result jsonb;results jsonb:='[]';request jsonb;ids text[]:='{}';operation uuid;basis jsonb;idx integer:=0;doc jsonb;
begin
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin','manager','purchase')) or not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business)) then raise exception 'not_authorised';end if;
 if p_event is null or p_date is null or length(trim(coalesce(p_reason,'')))=0 or length(p_reason)>2400 or jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)<1 or jsonb_array_length(p_lines)>150 then raise exception 'invalid_return_request';end if;
 request:=jsonb_build_array(p_purchase,p_date,p_reason,p_lines,p_demo,p_basis);
 perform pg_advisory_xact_lock(hashtextextended('purchase-return-batch:'||p_event::text,2387));
 select * into prior from purchase_return_batches where id=p_event;
 if found then
  if prior.business_id<>p_business or prior.purchase_id<>p_purchase or prior.request<>request then raise exception 'return_replay_conflict' using errcode='40001';end if;
  return prior.response;
 end if;
 if exists(select 1 from purchase_return_cancellations where id=p_event) then raise exception 'return_request_cancelled_review_again';end if;
 -- Match the installed committer's lock ordering, not row-before-table.
 lock table inventory_units,production_jobs,sales_visit_lines in share row exclusive mode;
 select * into p from purchase_entries where id=p_purchase and business_group_id=p_group for update;
 if not found then raise exception 'purchase_outside_business';end if;
 if exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p.company_entity_id and (permissions->>'view'='false' or permissions->>'purchase_entry'='false')) then raise exception 'branch_permission_denied';end if;
 if p_basis is not null then
  select document into doc from purchase_invoice_receipts where business_id=p_business and purchase_id=p.id;
  if doc is distinct from p_basis->'document' or jsonb_array_length(p_basis->'allocations')<>jsonb_array_length(p_lines) then raise exception 'return_source_changed';end if;
 end if;

 if p_basis is null then
  if exists(select 1 from purchase_amount_adjustments where purchase_id=p_purchase) then raise exception 'adjusted_purchase_requires_source_basis';end if;
 elsif p_basis->>'financialVersion' is distinct from (purchase_financial_state(p_business,p_group,p_actor,p.id)->>'version') then raise exception 'return_financial_basis_changed' using errcode='40001';end if;
  for line in select value from jsonb_array_elements(p_lines) loop
  if coalesce(line->>'operationId','')='' or line->>'operationId'=any(ids) or (line->>'quantity')::numeric<=0 or (line->>'quantity')::numeric<>round((line->>'quantity')::numeric,3) or line->>'requestHash' is null then raise exception 'invalid_return_allocation';end if;
  ids:=array_append(ids,line->>'operationId');operation:=md5(p_event::text||':'||(line->>'operationId'))::uuid;
  basis:=p_basis->'allocations'->idx;idx:=idx+1;
    if (line->'unitIds') is distinct from (basis #> '{source,unitIds}') then raise exception 'return_unit_selection_changed'; end if;
  
  if p_basis is not null then
   if not exists(select 1 from purchase_line_items where id=(basis->>'sourceLine')::uuid and purchase_entry_id=p.id and product_id=(line->>'productId')::uuid)
    or basis->>'sourceLine' is distinct from line->>'sourceLine'
    or basis->>'colour' is distinct from line->>'colour' or basis->>'size' is distinct from line->>'size'
    or (basis->>'total')::numeric is distinct from (line->>'credit')::numeric then raise exception 'return_source_changed';end if;
   if (select coalesce(sum(quantity),0) from purchase_returns where purchase_entry_id=p.id and status='posted' and (metadata->>'sourceLine'=basis->>'sourceLine' or (product_id=(line->>'productId')::uuid and not metadata?'sourceLine'))) is distinct from (basis->>'returnedBefore')::numeric then raise exception 'return_source_changed';end if;
  end if;
  perform set_config('threadflo.purchase_return_basis',coalesce(basis::text,''),true);
  result:=bridge_commit_purchase_return(p_business,p_group,p_actor,(line->>'productId')::uuid,(line->>'location')::uuid,p.company_entity_id,(line->>'quantity')::numeric,p_purchase,p.supplier_id,p_reason,(line->>'credit')::numeric,p_demo,p_date,operation,line->>'requestHash');
  results:=results||jsonb_build_array(result);
 end loop;
 perform set_config('threadflo.purchase_return_basis','',true);
 result:=jsonb_build_object('id',p_event,'purchaseId',p_purchase,'returns',results,'clientHash',p_basis->>'clientHash');
 insert into purchase_return_batches(id,business_id,purchase_id,actor_id,request,response) values(p_event,p_business,p_purchase,p_actor,request,result);
 return result;
end $function$

