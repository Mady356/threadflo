-- Effective body from a fresh install of supabase/migrations (reference only, never applied).
CREATE OR REPLACE FUNCTION public.commit_safe_purchase_return(p_business_group_id uuid, p_actor uuid, p_product_id uuid, p_location_id uuid, p_company_entity_id uuid, p_quantity numeric, p_purchase_entry_id uuid, p_supplier_id uuid, p_reason text, p_total_amount numeric, p_is_demo boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  return_id uuid; stock record; remaining numeric; take numeric; requested jsonb; selected_units uuid[];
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
  if nullif(current_setting('threadflo.purchase_return_basis',true),'') is not null then credit:=(current_setting('threadflo.purchase_return_basis')::jsonb->>'total')::numeric;else credit:=round(purchase.total*item_value/invoice_lines*p_quantity/purchased,2);end if;
  -- Never post a different credit than the amount reviewed by the caller.
  -- Adjusted invoices need a dedicated reviewed debit-note allocation screen.
  if p_total_amount is null or abs(p_total_amount-credit)>0.01 then raise exception 'return_credit_review_required';end if;

  
    requested := nullif(current_setting('threadflo.purchase_return_basis',true),'')::jsonb #> '{source,unitIds}';
    if requested is not null then
      if jsonb_typeof(requested) is distinct from 'array' then raise exception 'invalid_selected_return_units'; end if;
      select array_agg(distinct value::uuid) into selected_units from jsonb_array_elements_text(requested);
      if cardinality(selected_units) is distinct from p_quantity or jsonb_array_length(requested) <> p_quantity
        or array_position(selected_units,null) is not null then raise exception 'invalid_selected_return_units'; end if;
    end if;
    remaining:=p_quantity;
  
  for stock in select * from inventory_units
    where product_id=p_product_id and location_id=p_location_id and company_entity_id=p_company_entity_id
      and status='in_stock' and quantity>0 and nullif(metadata->>'condition','') is null
      and metadata->>'purchaseId'=p_purchase_entry_id::text
      and not metadata?'reservation' and coalesce(metadata->>'inventoryStage','')<>'wip' and coalesce(metadata->>'ownership','')<>'customer'
      and (nullif(current_setting('threadflo.purchase_return_basis',true),'') is null or (
        metadata->>'purchaseLineId'=(nullif(current_setting('threadflo.purchase_return_basis',true),'')::jsonb->>'sourceLine')
        and coalesce(metadata->>'pieceColour','')=coalesce(nullif(current_setting('threadflo.purchase_return_basis',true),'')::jsonb->>'colour','')
        and coalesce(metadata->>'pieceSize','')=coalesce(nullif(current_setting('threadflo.purchase_return_basis',true),'')::jsonb->>'size','')))
 
    
    and (selected_units is null or (id=any(selected_units) and quantity=1 and barcode is not null and metadata->>'physicalIdentityVersion'='1'))
    order by created_at,id for update
  
  loop
    exit when remaining=0;
    take:=least(stock.quantity,remaining);
    if stock.metadata->>'physicalIdentityVersion'='1' then
      if take<>1 then raise exception 'return_requires_whole_pieces';end if;
      update inventory_units set status='returned',updated_at=now(),
        metadata=metadata||jsonb_build_object('pieceRevision',coalesce((metadata->>'pieceRevision')::integer,0)+1)
        where id=stock.id;
    elsif take=stock.quantity then
      update inventory_units set status='returned',updated_at=now() where id=stock.id;
    else
      update inventory_units set quantity=quantity-take,updated_at=now() where id=stock.id;
      insert into inventory_units(product_id,location_id,company_entity_id,sku,barcode,quantity,status,cost_price,selling_price,metadata)
      values(stock.product_id,stock.location_id,stock.company_entity_id,stock.sku,null,take,'returned',stock.cost_price,stock.selling_price,stock.metadata);
    end if;
    remaining:=remaining-take;
  end loop;
  if remaining>0 then raise exception 'return_original_stock_unavailable';end if;
  

  insert into purchase_returns (
    purchase_entry_id, supplier_id, reason, status, total_amount, product_id, quantity, metadata, tax_snapshot
  ) values (
    p_purchase_entry_id, p_supplier_id, coalesce(p_reason, 'Purchase return'), 'posted',
    credit, p_product_id, p_quantity, coalesce(nullif(current_setting('threadflo.purchase_return_basis',true),'')::jsonb->'source','{}'::jsonb), nullif(current_setting('threadflo.purchase_return_basis',true),'')::jsonb->'taxSnapshot'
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
$function$

