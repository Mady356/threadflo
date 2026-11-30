-- Effective body from a fresh install of supabase/migrations (reference only, never applied).
CREATE OR REPLACE FUNCTION public.commit_sale(p_business_group_id uuid, p_actor uuid, p_company_entity_id uuid, p_customer_name text, p_invoice_number text, p_sale_date date, p_total numeric, p_is_demo boolean, p_lines jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  sale_id uuid;
  line record;
begin
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'sale_requires_lines';
  end if;
  if not exists (
    select 1 from company_entities
    where id = p_company_entity_id and business_group_id = p_business_group_id
  ) then
    raise exception 'entity_outside_business';
  end if;

  for line in
    select * from jsonb_to_recordset(p_lines) as x(
      product_id uuid, quantity numeric, location_id uuid, rate numeric, discount numeric, line_total numeric
    )
  loop
    if line.quantity is null or line.quantity <= 0 or line.location_id is null then
      raise exception 'invalid_sale_line';
    end if;
    if not exists (
      select 1 from products
      where id = line.product_id and business_group_id = p_business_group_id
    ) then
      raise exception 'product_outside_business';
    end if;
    perform public.apply_stock_delta(
      line.product_id, line.location_id, p_company_entity_id, -line.quantity,
      array['in_stock','reserved'], 'sold', null, null, null, null
    );
  end loop;

  insert into sale_entries (
    business_group_id, company_entity_id, invoice_number, sale_date, total, status, customer_name, created_by
  ) values (
    p_business_group_id, p_company_entity_id, p_invoice_number, coalesce(p_sale_date, current_date),
    p_total, 'confirmed', coalesce(p_customer_name, 'Walk-in customer'), p_actor
  ) returning id into sale_id;

  for line in
    select * from jsonb_to_recordset(p_lines) as x(
      product_id uuid, quantity numeric, location_id uuid, rate numeric, discount numeric, line_total numeric
    )
  loop
    insert into sale_line_items (
      sale_entry_id, product_id, quantity, selling_price, discount, line_total
    ) values (
      sale_id, line.product_id, line.quantity, coalesce(line.rate, 0), coalesce(line.discount, 0), coalesce(line.line_total, 0)
    );
    insert into inventory_movements (
      business_group_id, product_id, from_location_id, movement_type, quantity, reason,
      related_entity_type, related_entity_id, authorized_by, created_by
    ) values (
      p_business_group_id, line.product_id, line.location_id, 'sale', line.quantity,
      'Sale ' || coalesce(p_invoice_number, sale_id::text),
      'sale_entry', sale_id, p_actor, p_actor
    );
  end loop;

  if not coalesce(p_is_demo, false) then
    insert into accounting_transactions (
      business_group_id, company_entity_id, transaction_type, related_entity_type, related_entity_id,
      transaction_date, amount, export_status
    ) values (
      p_business_group_id, p_company_entity_id, 'sale', 'sale_entry', sale_id,
      coalesce(p_sale_date, current_date), p_total, 'not_exported'
    );
  end if;

  return jsonb_build_object(
    'saleId', sale_id,
    'invoiceNumber', p_invoice_number,
    'accountingBlocked', coalesce(p_is_demo, false)
  );
end;
$function$

