-- Effective body from a fresh install of supabase/migrations (reference only, never applied).
CREATE OR REPLACE FUNCTION public.commit_godown_transfer(p_business_group_id uuid, p_actor uuid, p_product_id uuid, p_from_location_id uuid, p_to_location_id uuid, p_company_entity_id uuid, p_quantity numeric, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  movement_id uuid;
begin
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'invalid_quantity';
  end if;
  if not exists (
    select 1 from products
    where id = p_product_id and business_group_id = p_business_group_id
  ) then
    raise exception 'product_outside_business';
  end if;
  if not exists (
    select 1 from company_entities
    where id = p_company_entity_id and business_group_id = p_business_group_id
  ) then
    raise exception 'entity_outside_business';
  end if;

  perform public.apply_stock_delta(
    p_product_id, p_from_location_id, p_company_entity_id, -p_quantity,
    array['in_stock','reserved','in_production'], 'sold', null, null, null, null
  );
  perform public.apply_stock_delta(
    p_product_id, p_to_location_id, p_company_entity_id, p_quantity,
    array['in_stock'], 'in_stock', null, null, null, null
  );

  insert into inventory_movements (
    business_group_id, product_id, from_location_id, to_location_id, to_entity_id,
    movement_type, quantity, reason, authorized_by, created_by
  ) values (
    p_business_group_id, p_product_id, p_from_location_id, p_to_location_id, p_company_entity_id,
    'transfer', p_quantity, coalesce(p_reason, 'Godown transfer'), p_actor, p_actor
  ) returning id into movement_id;

  update products
  set current_location_id = p_to_location_id, updated_at = now()
  where id = p_product_id;

  return jsonb_build_object('movementId', movement_id, 'productId', p_product_id, 'quantity', p_quantity);
end;
$function$

