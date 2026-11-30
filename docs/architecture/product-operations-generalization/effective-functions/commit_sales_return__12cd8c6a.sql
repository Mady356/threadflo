-- Effective body from a fresh install of supabase/migrations (reference only, never applied).
CREATE OR REPLACE FUNCTION public.commit_sales_return(p_business_group_id uuid, p_actor uuid, p_product_id uuid, p_location_id uuid, p_company_entity_id uuid, p_quantity numeric, p_sale_id uuid, p_reason text, p_condition text, p_refund_amount numeric, p_is_demo boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  return_id uuid;
  sold_qty numeric;
  already numeric;
begin
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'invalid_quantity';
  end if;
  if not exists (
    select 1 from sale_entries
    where id = p_sale_id and business_group_id = p_business_group_id
  ) then
    raise exception 'sale_outside_business';
  end if;
  if not exists (
    select 1 from products where id = p_product_id and business_group_id = p_business_group_id
  ) then
    raise exception 'product_outside_business';
  end if;

  select coalesce(sum(quantity), 0) into sold_qty
  from sale_line_items
  where sale_entry_id = p_sale_id and product_id = p_product_id;
  if sold_qty <= 0 then
    raise exception 'sale_line_missing';
  end if;
  select coalesce(sum(quantity), 0) into already
  from sales_returns
  where sale_id = p_sale_id and product_id = p_product_id and status = 'posted';
  if already + p_quantity > sold_qty then
    raise exception 'return_exceeds_sale';
  end if;

  insert into sales_returns (
    business_group_id, sale_id, product_id, company_entity_id, quantity, refund_amount, reason, condition, status
  ) values (
    p_business_group_id, p_sale_id, p_product_id, p_company_entity_id, p_quantity,
    coalesce(p_refund_amount, 0), coalesce(p_reason, 'Sales return'), coalesce(p_condition, 'resellable'), 'posted'
  ) returning id into return_id;

  perform public.apply_stock_delta(
    p_product_id, p_location_id, p_company_entity_id, p_quantity,
    array['in_stock'], 'in_stock', null, null, null, null
  );

  insert into inventory_movements (
    business_group_id, product_id, to_location_id, movement_type, quantity, reason,
    related_entity_type, related_entity_id, authorized_by, created_by
  ) values (
    p_business_group_id, p_product_id, p_location_id, 'return', p_quantity,
    coalesce(p_reason, 'Sales return'), 'sales_return', return_id, p_actor, p_actor
  );

  if not coalesce(p_is_demo, false) then
    insert into accounting_transactions (
      business_group_id, company_entity_id, transaction_type, related_entity_type, related_entity_id,
      transaction_date, amount, export_status, gst_fields
    ) values (
      p_business_group_id, p_company_entity_id, 'return', 'sales_return', return_id,
      current_date, coalesce(p_refund_amount, 0), 'not_exported',
      jsonb_build_object(
        'original_sale_id', p_sale_id,
        'product_id', p_product_id,
        'quantity', p_quantity,
        'reason', coalesce(p_reason, 'Sales return'),
        'condition', coalesce(p_condition, 'resellable')
      )
    );
  end if;

  return jsonb_build_object(
    'returnId', return_id, 'productId', p_product_id, 'quantity', p_quantity,
    'saleId', p_sale_id, 'accountingBlocked', coalesce(p_is_demo, false)
  );
end;
$function$

