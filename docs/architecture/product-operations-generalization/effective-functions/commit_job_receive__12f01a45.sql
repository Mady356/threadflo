-- Effective body from a fresh install of supabase/migrations (reference only, never applied).
CREATE OR REPLACE FUNCTION public.commit_job_receive(p_business_group_id uuid, p_actor uuid, p_product_id uuid, p_received_location_id uuid, p_from_location_id uuid, p_company_entity_id uuid, p_quantity numeric, p_job_id uuid, p_received_date date, p_quantity_rejected numeric, p_quality_status text, p_karigar_quoted_rate numeric, p_owner_agreed_rate numeric, p_notes text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  from_location uuid;
  receive_id uuid;
begin
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'invalid_quantity';
  end if;
  if not exists (
    select 1 from products where id = p_product_id and business_group_id = p_business_group_id
  ) then
    raise exception 'product_outside_business';
  end if;
  if p_job_id is not null and not exists (
    select 1 from production_jobs where id = p_job_id and business_group_id = p_business_group_id
  ) then
    raise exception 'job_outside_business';
  end if;

  select location_id into from_location
  from inventory_units
  where product_id = p_product_id and status = 'in_production' and quantity > 0
  order by (location_id = p_from_location_id) desc, created_at desc
  limit 1
  for update;

  if from_location is null then
    raise exception 'no_in_production_stock';
  end if;

  perform public.apply_stock_delta(
    p_product_id, from_location, p_company_entity_id, -p_quantity,
    array['in_production'], 'sold', null, null, null, null
  );
  perform public.apply_stock_delta(
    p_product_id, p_received_location_id, p_company_entity_id, p_quantity,
    array['in_stock'], 'in_stock', null, null, null, p_owner_agreed_rate
  );

  insert into job_receive_records (
    job_id, received_by, received_date, quantity_received, quantity_rejected,
    quality_status, karigar_quoted_rate, owner_agreed_rate, notes
  ) values (
    p_job_id, p_actor, coalesce(p_received_date, current_date), p_quantity, coalesce(p_quantity_rejected, 0),
    coalesce(p_quality_status, 'needs_review'), coalesce(p_karigar_quoted_rate, 0), coalesce(p_owner_agreed_rate, 0), p_notes
  ) returning id into receive_id;

  insert into inventory_movements (
    business_group_id, product_id, to_location_id, movement_type, quantity, reason,
    related_entity_type, related_entity_id, authorized_by, created_by
  ) values (
    p_business_group_id, p_product_id, p_received_location_id, 'job_receive', p_quantity, 'Job receive',
    'job_receive_record', receive_id, p_actor, p_actor
  );

  return jsonb_build_object('receiveId', receive_id, 'productId', p_product_id, 'quantity', p_quantity);
end;
$function$

