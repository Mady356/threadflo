-- Effective body from a fresh install of supabase/migrations (reference only, never applied).
CREATE OR REPLACE FUNCTION public.commit_job_issue(p_business_group_id uuid, p_actor uuid, p_product_id uuid, p_from_location_id uuid, p_to_location_id uuid, p_company_entity_id uuid, p_quantity numeric, p_stage text, p_party_id uuid, p_slip_number text, p_instructions text, p_expected_return_date date, p_reason text, p_sku text, p_barcode text, p_rate numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  job_id uuid;
  slip_id uuid;
begin
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'invalid_quantity';
  end if;
  if not exists (
    select 1 from products where id = p_product_id and business_group_id = p_business_group_id
  ) then
    raise exception 'product_outside_business';
  end if;
  if not exists (
    select 1 from company_entities where id = p_company_entity_id and business_group_id = p_business_group_id
  ) then
    raise exception 'entity_outside_business';
  end if;

  perform public.apply_stock_delta(
    p_product_id, p_from_location_id, p_company_entity_id, -p_quantity,
    array['in_stock','reserved'], 'sold', null, null, null, null
  );

  insert into inventory_units (
    product_id, company_entity_id, location_id, sku, barcode, quantity, status, cost_price, metadata
  ) values (
    p_product_id, p_company_entity_id, coalesce(p_to_location_id, p_from_location_id),
    coalesce(p_sku, 'job-' || left(p_product_id::text, 8)), p_barcode, p_quantity, 'in_production', p_rate, '{}'::jsonb
  );

  insert into production_jobs (
    business_group_id, product_id, stage, assigned_party_id, status, created_by
  ) values (
    p_business_group_id, p_product_id, coalesce(p_stage, 'embroidery'), p_party_id, 'sent', p_actor
  ) returning id into job_id;

  insert into job_issue_slips (
    job_id, slip_number, issued_to_party_id, product_id, quantity, instructions,
    expected_return_date, issued_by, issue_date
  ) values (
    job_id, p_slip_number, p_party_id, p_product_id, p_quantity,
    coalesce(p_instructions, 'Work as instructed.'), p_expected_return_date, p_actor, current_date
  ) returning id into slip_id;

  insert into inventory_movements (
    business_group_id, product_id, from_location_id, to_location_id, movement_type, quantity, reason,
    related_entity_type, related_entity_id, authorized_by, created_by
  ) values (
    p_business_group_id, p_product_id, p_from_location_id, coalesce(p_to_location_id, p_from_location_id),
    'job_issue', p_quantity, coalesce(p_reason, 'Job issue'), 'production_job', job_id, p_actor, p_actor
  );

  return jsonb_build_object('jobId', job_id, 'slipId', slip_id, 'productId', p_product_id, 'quantity', p_quantity);
end;
$function$

