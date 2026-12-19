-- Effective body from a fresh install of supabase/migrations (reference only, never applied).
CREATE OR REPLACE FUNCTION public.commit_purchase_return(p_business_group_id uuid, p_actor uuid, p_product_id uuid, p_location_id uuid, p_company_entity_id uuid, p_quantity numeric, p_purchase_entry_id uuid, p_supplier_id uuid, p_reason text, p_total_amount numeric, p_is_demo boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  return_id uuid;
begin
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'invalid_quantity';
  end if;
  if not exists (
    select 1 from purchase_entries
    where id = p_purchase_entry_id and business_group_id = p_business_group_id
  ) then
    raise exception 'purchase_outside_business';
  end if;
  if not exists (
    select 1 from products where id = p_product_id and business_group_id = p_business_group_id
  ) then
    raise exception 'product_outside_business';
  end if;

  perform public.apply_stock_delta(
    p_product_id, p_location_id, p_company_entity_id, -p_quantity,
    array['in_stock','reserved','in_production'], 'returned', null, null, null, null
  );

  insert into purchase_returns (
    purchase_entry_id, supplier_id, reason, status, total_amount, product_id, quantity
  ) values (
    p_purchase_entry_id, p_supplier_id, coalesce(p_reason, 'Purchase return'), 'posted',
    coalesce(p_total_amount, 0), p_product_id, p_quantity
  ) returning id into return_id;

  insert into inventory_movements (
    business_group_id, product_id, from_location_id, movement_type, quantity, reason,
    related_entity_type, related_entity_id, authorized_by, created_by
  ) values (
    p_business_group_id, p_product_id, p_location_id, 'return', p_quantity,
    coalesce(p_reason, 'Purchase return'), 'purchase_return', return_id, p_actor, p_actor
  );

  if not coalesce(p_is_demo, false) then
    insert into accounting_transactions (
      business_group_id, company_entity_id, transaction_type, related_entity_type, related_entity_id,
      transaction_date, amount, export_status
    ) values (
      p_business_group_id, p_company_entity_id, 'return', 'purchase_return', return_id,
      current_date, coalesce(p_total_amount, 0), 'not_exported'
    );
  end if;

  return jsonb_build_object(
    'returnId', return_id, 'productId', p_product_id, 'quantity', p_quantity,
    'accountingBlocked', coalesce(p_is_demo, false)
  );
end;
$function$

