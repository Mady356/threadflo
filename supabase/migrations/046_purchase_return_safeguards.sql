begin;
-- Reuse the atomic return operation. Never erase the original bill or consume
-- reserved/in-production stock. Credit is derived from saved invoice values.
create or replace function public.commit_safe_purchase_return(
  p_business_group_id uuid,
  p_actor uuid,
  p_product_id uuid,
  p_location_id uuid,
  p_company_entity_id uuid,
  p_quantity numeric,
  p_purchase_entry_id uuid,
  p_supplier_id uuid,
  p_reason text,
  p_total_amount numeric,
  p_is_demo boolean
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  return_id uuid;
  purchase purchase_entries%rowtype;
  purchased numeric; already_returned numeric; item_value numeric; invoice_lines numeric; credit numeric;
begin
  -- Confirmation only: serialize with writes that may allocate the same units.
  lock table inventory_units,production_jobs,sales_visit_lines in share row exclusive mode;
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

  select * into purchase from purchase_entries where id=p_purchase_entry_id and business_group_id=p_business_group_id for update;
  if purchase.company_entity_id<>p_company_entity_id or purchase.supplier_id is distinct from p_supplier_id then raise exception 'return_identity_mismatch';end if;
  if not exists(select 1 from inventory_locations where id=p_location_id and company_entity_id=p_company_entity_id) then raise exception 'return_location_mismatch';end if;
  select coalesce(sum(quantity),0),coalesce(sum(line_total),0) into purchased,item_value from purchase_line_items where purchase_entry_id=p_purchase_entry_id and product_id=p_product_id;
  select coalesce(sum(quantity),0) into already_returned from purchase_returns where purchase_entry_id=p_purchase_entry_id and product_id=p_product_id and status='posted';
  if p_quantity>purchased-already_returned then raise exception 'return_exceeds_remaining';end if;
  -- Do not consume stock promised to a customer or held for unfinished work.
  if exists(select 1 from production_jobs where (product_id=p_product_id or workspace::text like '%'||p_product_id::text||'%') and status not in ('completed','closed','cancelled'))
  or exists(select 1 from sales_visit_lines l join sales_visits v on v.id=l.visit_id where l.product_id=p_product_id and v.status in ('active','confirmed') and l.handed+l.returned<l.quantity) then raise exception 'return_active_obligations';end if;
  select coalesce(sum(line_total),0) into invoice_lines from purchase_line_items where purchase_entry_id=p_purchase_entry_id;
  if purchased<=0 or invoice_lines<=0 or purchase.total<0 then raise exception 'return_amount_unavailable';end if;
  credit:=round(purchase.total*item_value/invoice_lines*p_quantity/purchased,2);
  -- Never post a different credit than the amount reviewed by the caller.
  -- Adjusted invoices need a dedicated reviewed debit-note allocation screen.
  if p_total_amount is null or abs(p_total_amount-credit)>0.01 then raise exception 'return_credit_review_required';end if;
  perform public.apply_stock_delta(
    p_product_id, p_location_id, p_company_entity_id, -p_quantity,
    array['in_stock'], 'returned', null, null, null, null
  );

  insert into purchase_returns (
    purchase_entry_id, supplier_id, reason, status, total_amount, product_id, quantity
  ) values (
    p_purchase_entry_id, p_supplier_id, coalesce(p_reason, 'Purchase return'), 'posted',
    credit, p_product_id, p_quantity
  ) returning id into return_id;

  insert into inventory_movements (
    business_group_id, product_id, from_location_id, movement_type, quantity, reason,
    related_entity_type, related_entity_id, authorized_by, created_by
  ) values (
    p_business_group_id, p_product_id, p_location_id, 'return', p_quantity,
    coalesce(p_reason, 'Purchase return'), 'purchase_return', return_id, p_actor, p_actor
  );

  if not coalesce(p_is_demo, false) and exists(select 1 from accounting_transactions where related_entity_type='purchase_entry' and related_entity_id=p_purchase_entry_id and business_group_id=p_business_group_id and transaction_type='purchase') then
    insert into accounting_transactions (
      business_group_id, company_entity_id, transaction_type, related_entity_type, related_entity_id,
      transaction_date, amount, export_status
    ) values (
      p_business_group_id, p_company_entity_id, 'return', 'purchase_return', return_id,
      current_date, credit, 'not_exported'
    );
  end if;

  return jsonb_build_object(
    'returnId', return_id, 'productId', p_product_id, 'quantity', p_quantity,
    'accountingBlocked', coalesce(p_is_demo, false)
  );
end;
$$;
revoke all on function commit_safe_purchase_return(uuid,uuid,uuid,uuid,uuid,numeric,uuid,uuid,text,numeric,boolean) from public,anon,authenticated;
grant execute on function commit_safe_purchase_return(uuid,uuid,uuid,uuid,uuid,numeric,uuid,uuid,text,numeric,boolean) to service_role;

commit;
