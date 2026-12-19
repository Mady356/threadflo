begin;
-- Restores the transaction functions and column defaults exactly as they were before
-- 20261213090000_business_timezone_calendar.sql (generated from a database built from this branch's preceding chain).
-- Grants are kept by CREATE OR REPLACE. Stored transaction rows are not touched.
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
;
CREATE OR REPLACE FUNCTION public.commit_purchase_inward(p_business_group_id uuid, p_actor uuid, p_company_entity_id uuid, p_supplier_id uuid, p_invoice_number text, p_invoice_date date, p_subtotal numeric, p_tax_total numeric, p_total numeric, p_is_demo boolean, p_lines jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  purchase_id uuid;
  line record;
  line_id uuid;
  line_ids jsonb := '[]'::jsonb;
  qty_sum numeric := 0;
  parts jsonb; part jsonb; part_qty numeric; assigned numeric; part_held numeric; part_location uuid; counter numeric; colour text; first_product uuid; received numeric; held numeric; amount numeric; countable boolean; piece uuid; n integer;
  target uuid; part_countable boolean; quantity_mode boolean;
begin
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'purchase_requires_lines';
  end if;
  if not exists (
    select 1 from company_entities
    where id = p_company_entity_id and business_group_id = p_business_group_id
  ) then
    raise exception 'entity_outside_business';
  end if;

  insert into purchase_entries (
    business_group_id, company_entity_id, supplier_id, invoice_number, invoice_date,
    status, subtotal, tax_total, total, created_by
  ) values (
    p_business_group_id, p_company_entity_id, p_supplier_id, p_invoice_number, coalesce(p_invoice_date, current_date),
    'confirmed', p_subtotal, coalesce(p_tax_total, 0), p_total, p_actor
  ) returning id into purchase_id;

  for line in
    select * from jsonb_to_recordset(p_lines) as x(
      product_id uuid, location_id uuid, quantity numeric, rate numeric, sku text, barcode text,
      unit text, hsn_code text, gst_rate numeric, line_total numeric, raw_description text,
      internal_code text, item_master_id text, pending_details boolean, received_quantity numeric, held_quantity numeric, physical_identity boolean, receipt_partitions jsonb
    )
  loop
    if line.quantity is null or line.quantity <= 0 or line.location_id is null then
      raise exception 'invalid_purchase_line';
    end if;
    if not exists (
      select 1 from products
      where id = line.product_id and business_group_id = p_business_group_id
    ) then
      raise exception 'product_outside_business';
    end if;

    if not exists(select 1 from inventory_locations where id=line.location_id and company_entity_id=p_company_entity_id) then raise exception 'return_location_mismatch';end if;
        if first_product is null then
      first_product := line.product_id;
    end if;
    qty_sum := qty_sum + line.quantity;

    insert into purchase_line_items (
      purchase_entry_id, product_id, raw_description, internal_code, quantity, unit, rate,
      hsn_code, gst_rate, line_total, metadata
    ) values (
      purchase_id, line.product_id, line.raw_description, line.internal_code, line.quantity,
      coalesce(line.unit, 'pcs'), coalesce(line.rate, 0), line.hsn_code, line.gst_rate,
      coalesce(line.line_total, line.quantity * coalesce(line.rate, 0)),
      jsonb_build_object('location_id', line.location_id, 'item_master_id', line.item_master_id)
    ) returning id into line_id;
    line_ids := line_ids || to_jsonb(line_id);

    received:=coalesce(line.received_quantity,line.quantity);held:=coalesce(line.held_quantity,0);
    if received<0 or received>line.quantity or held<0 or held>received then raise exception 'invalid_received_quantity';end if;
    countable:=coalesce(line.physical_identity,false) and lower(coalesce(line.unit,'pcs')) in ('pc','pcs','piece','pieces');
    if countable and (received<>trunc(received) or held<>trunc(held) or received>10000) then raise exception 'invalid_piece_quantity';end if;

    parts:=coalesce(line.receipt_partitions,'[]'::jsonb);
    if jsonb_typeof(parts)<>'array' or jsonb_array_length(parts)>50 then raise exception 'invalid_receipt_partitions';end if;
    assigned:=0;counter:=0;
    if (select count(*)<>count(distinct value->>'id') from jsonb_array_elements(parts)) then raise exception 'duplicate_receipt_partition';end if;
    for part in select value from jsonb_array_elements(parts) loop
      part_qty:=(part->>'quantity')::numeric;
      if coalesce(part->>'id','')='' or part_qty is null or part_qty<0 or part_qty<>round(part_qty,3) or length(coalesce(part->>'colour',''))>80 or length(coalesce(part->>'size',''))>80 or (part?'size' and jsonb_typeof(part->'size')<>'string') or countable and part_qty<>trunc(part_qty) then raise exception 'invalid_receipt_partition';end if;
      part_location:=coalesce(nullif(part->>'location','')::uuid,line.location_id);
      if not exists(select 1 from inventory_locations where id=part_location and company_entity_id=p_company_entity_id) then raise exception 'return_location_mismatch';end if;
      assigned:=assigned+part_qty;
    end loop;
    if assigned>received then raise exception 'receipt_partition_exceeds_received';end if;
    parts:=parts||jsonb_build_array(jsonb_build_object('id','unspecified','colour','','quantity',received-assigned,'location',line.location_id));
    -- Decided once per line, before any of its stock exists, so a receipt never mixes modes within one design.
    quantity_mode:=public.colourway_quantity_tracked(line.product_id);
    update purchase_line_items set metadata=coalesce(metadata,'{}')||jsonb_build_object('receipt_partitions',parts) where id=line_id;
    for part in select value from jsonb_array_elements(parts) loop
      part_qty:=(part->>'quantity')::numeric;if part_qty=0 then continue;end if;
      part_location:=coalesce(nullif(part->>'location','')::uuid,line.location_id);colour:=trim(coalesce(part->>'colour',''));
      part_held:=greatest(0,part_qty-greatest(0,received-held-counter));
      -- A colour (and size) naming exactly one active colourway of this design is that colourway's stock.
      target:=coalesce(public.colourway_variant_for(line.product_id,colour,part->>'size'),line.product_id);
      part_countable:=countable and not (target<>line.product_id and quantity_mode);
      if part_countable then
        for n in 1..part_qty::integer loop
          piece:=gen_random_uuid();
          insert into inventory_units(id,product_id,location_id,company_entity_id,sku,barcode,quantity,status,cost_price,metadata)
          values(piece,target,part_location,p_company_entity_id,coalesce(line.sku,line.product_id::text),'UF-'||piece::text,1,
            case when n>part_qty-part_held then 'damaged' else 'in_stock' end,line.rate,
            jsonb_build_object('unit',coalesce(line.unit,'pcs'),'purchaseId',purchase_id,'purchaseLineId',line_id,'physicalIdentityVersion',1,'pieceColour',colour,'pieceSize',trim(coalesce(part->>'size','')),'pieceRevision',0,'receiptPartition',part->>'id')
            ||case when target<>line.product_id then jsonb_build_object('designId',line.product_id) else '{}'::jsonb end
            ||case when n>part_qty-part_held then '{"condition":"held"}'::jsonb when coalesce(line.pending_details,false) then '{"condition":"awaiting_details"}'::jsonb else '{}'::jsonb end);
        end loop;
      else
        for n in 1..2 loop
          amount:=case when n=1 then part_qty-part_held else part_held end;if amount<=0 then continue;end if;
          insert into inventory_units(product_id,location_id,company_entity_id,sku,barcode,quantity,status,cost_price,metadata)
          values(target,part_location,p_company_entity_id,coalesce(line.sku,line.product_id::text),line.barcode,amount,case when n=2 then 'damaged' else 'in_stock' end,line.rate,
            jsonb_build_object('unit',coalesce(line.unit,'pcs'),'purchaseId',purchase_id,'purchaseLineId',line_id,'pieceColour',colour,'pieceSize',trim(coalesce(part->>'size','')),'receiptPartition',part->>'id')
            ||case when target<>line.product_id then jsonb_build_object('designId',line.product_id) else '{}'::jsonb end
            ||case when n=2 then '{"condition":"held"}'::jsonb when coalesce(line.pending_details,false) then '{"condition":"awaiting_details"}'::jsonb else '{}'::jsonb end);
        end loop;
      end if;
      insert into inventory_movements(business_group_id,product_id,to_entity_id,to_location_id,movement_type,quantity,reason,related_entity_type,related_entity_id,authorized_by,created_by)
      values(p_business_group_id,target,p_company_entity_id,part_location,'inward',part_qty,'Purchase '||coalesce(p_invoice_number,purchase_id::text),'purchase_entry',purchase_id,p_actor,p_actor);
      counter:=counter+part_qty;
    end loop;
  end loop;

  if not coalesce(p_is_demo, false) then
    insert into accounting_transactions (
      business_group_id, company_entity_id, transaction_type, related_entity_type, related_entity_id,
      transaction_date, amount, export_status
    ) values (
      p_business_group_id, p_company_entity_id, 'purchase', 'purchase_entry', purchase_id,
      coalesce(p_invoice_date, current_date), p_total, 'not_exported'
    );
  end if;

  return jsonb_build_object(
    'purchaseId', purchase_id,
    'lineIds', line_ids,
    'lineCount', jsonb_array_length(p_lines),
    'productId', first_product,
    'quantity', qty_sum,
    'accountingBlocked', coalesce(p_is_demo, false)
  );
end;
$function$
;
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
;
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
;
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
;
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
  taken jsonb := '{}'::jsonb; moved record;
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
  
  -- Stock received on a colourway of this design is still this purchase line's stock.
  for stock in select * from inventory_units
    where (product_id=p_product_id or (product_id in (select c.id from products c where c.parent_product_id=p_product_id)
        and not exists(select 1 from sales_visit_lines l join sales_visits v on v.id=l.visit_id where l.product_id=inventory_units.product_id and v.status in ('active','confirmed') and l.handed+l.returned<l.quantity)
        and not exists(select 1 from production_jobs j where (j.product_id=inventory_units.product_id or j.workspace::text like '%'||inventory_units.product_id::text||'%') and j.status not in ('completed','closed','cancelled'))))
      and location_id=p_location_id and company_entity_id=p_company_entity_id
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
    taken:=jsonb_set(taken,array[stock.product_id::text],to_jsonb(coalesce((taken->>stock.product_id::text)::numeric,0)+take));
  end loop;
  if remaining>0 then raise exception 'return_original_stock_unavailable';end if;
  

  insert into purchase_returns (
    purchase_entry_id, supplier_id, reason, status, total_amount, product_id, quantity, metadata, tax_snapshot
  ) values (
    p_purchase_entry_id, p_supplier_id, coalesce(p_reason, 'Purchase return'), 'posted',
    credit, p_product_id, p_quantity, coalesce(nullif(current_setting('threadflo.purchase_return_basis',true),'')::jsonb->'source','{}'::jsonb), nullif(current_setting('threadflo.purchase_return_basis',true),'')::jsonb->'taxSnapshot'
  ) returning id into return_id;

  -- The movement is recorded on the product whose stock left: the colourway when it owned the units.
  for moved in select key::uuid as product_id, value::numeric as quantity from jsonb_each_text(taken) loop
    insert into inventory_movements (
      business_group_id, product_id, from_location_id, movement_type, quantity, reason,
      related_entity_type, related_entity_id, authorized_by, created_by
    ) values (
      p_business_group_id, moved.product_id, p_location_id, 'return', moved.quantity,
      coalesce(p_reason, 'Purchase return'), 'purchase_return', return_id, p_actor, p_actor
    );
  end loop;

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
;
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

  if lower(coalesce(p_condition, 'resellable')) = 'damaged' then
    insert into inventory_units(product_id, company_entity_id, location_id, quantity, status, cost_price, metadata)
    values (p_product_id, p_company_entity_id, p_location_id, p_quantity, 'damaged',
      (select cost_price from inventory_units where product_id = p_product_id and cost_price is not null order by created_at desc limit 1),
      jsonb_build_object('salesReturnHeld', return_id, 'condition', 'held'));
  else
    perform public.apply_stock_delta(
      p_product_id, p_location_id, p_company_entity_id, p_quantity,
      array['in_stock'], 'in_stock', null, null, null, null
    );
  end if;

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
;
CREATE OR REPLACE FUNCTION public.production_home_page(p_group uuid, p_business uuid, p_entity uuid, p_filter text DEFAULT 'Active'::text, p_query text DEFAULT ''::text, p_offset integer DEFAULT 0, p_limit integer DEFAULT 20, p_read_jobs boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
with matching as (
  select id,workspace,status,due_date,created_at,workspace_search
  from production_jobs
  where p_read_jobs and business_group_id=p_group and company_entity_id=p_entity
    and workspace is not null and status not in('draft','discarded')
    and (p_query='' or workspace_search like '%'||lower(p_query)||'%' or exists (select 1 from external_parties w where w.id::text=workspace->>'worker' and w.business_group_id=p_group and lower(w.name) like '%'||lower(p_query)||'%'))
), selected as (
  select * from matching where
    p_filter='All' or (p_filter='Completed' and status='completed')
    or (p_filter='Overdue' and status<>'completed' and due_date<current_date)
    or (p_filter not in('Completed','Overdue') and status<>'completed')
  order by created_at desc,id desc
), page_rows as (
  select * from selected offset greatest(p_offset,0) limit least(greatest(p_limit,1),50)
), drafts as (
  select workspace from production_jobs
  where p_read_jobs and business_group_id=p_group and company_entity_id=p_entity
    and workspace is not null and status='draft' and false
  order by created_at desc,id desc limit 20
), legacy_rows as (
  select id,stage,status,product_id from production_jobs
  where p_read_jobs and business_group_id=p_group and workspace is null and status not in ('draft','discarded')
    and (company_entity_id=p_entity or company_entity_id is null)
  order by created_at desc,id desc limit 20
), totals as (
  select count(*) filter(where status<>'completed')::integer active,
    count(*) filter(where status<>'completed' and due_date<current_date)::integer overdue,
    count(*) filter(where status='completed')::integer completed
  from matching
), selected_total as (select count(*)::integer value from selected), relevant_workers as (
  select distinct nullif(workspace->>'worker','')::uuid id from page_rows
  union select distinct nullif(workspace->>'worker','')::uuid from drafts
), workers as (
  select e.id,e.name,e.phone,e.party_type,e.metadata from external_parties e
  join relevant_workers r on r.id=e.id where e.business_group_id=p_group
), moves as (
  select response_snapshot from operational_idempotency_keys
  where business_id=p_business and operation='production_workspace' and status='committed'
    and response_snapshot->>'action'='move' and response_snapshot->>'entity'=p_entity::text
  order by created_at desc limit 20
)
select jsonb_build_object(
  'jobs',coalesce((select jsonb_agg(workspace order by created_at desc,id desc) from page_rows),'[]'::jsonb),
  'drafts',coalesce((select jsonb_agg(workspace) from drafts),'[]'::jsonb),
  'legacy',coalesce((select jsonb_agg(to_jsonb(l)) from legacy_rows l),'[]'::jsonb),
  'workers',coalesce((select jsonb_agg(to_jsonb(w)) from workers w),'[]'::jsonb),
  'stocks',coalesce((select jsonb_agg(to_jsonb(u)) from inventory_units u where u.company_entity_id=p_entity and u.metadata->>'productionJob' in (select id::text from page_rows) and u.quantity>0),'[]'::jsonb),
  'products',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'title',p.title,'metadata',p.metadata)) from products p where p.business_group_id=p_group and p.id::text in (select item->>'productId' from page_rows j cross join lateral jsonb_array_elements(coalesce(j.workspace->'inputs','[]')||coalesce(j.workspace->'outputs','[]')) item)),'[]'::jsonb),
  'moves',coalesce((select jsonb_agg(response_snapshot) from moves),'[]'::jsonb),
  'counts',(select jsonb_build_object('Active',active,'Overdue',overdue,'Completed',completed) from totals),
  'total',(select value from selected_total),
  'nextCursor',(select case when value>greatest(p_offset,0)+least(greatest(p_limit,1),50) then (greatest(p_offset,0)+least(greatest(p_limit,1),50))::text else null end from selected_total),
  'pageSize',least(greatest(p_limit,1),50)
);
$function$
;
CREATE OR REPLACE FUNCTION public.production_home_page_for_actor(p_actor uuid, p_group uuid, p_business uuid, p_entity uuid, p_filter text DEFAULT 'Active'::text, p_query text DEFAULT ''::text, p_offset integer DEFAULT 0, p_limit integer DEFAULT 20, p_read_jobs boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
with matching as (
  select id,workspace,status,due_date,created_at,workspace_search
  from production_jobs
  where p_read_jobs and business_group_id=p_group and company_entity_id=p_entity
    and workspace is not null and status not in('draft','discarded')
    and (p_query='' or workspace_search like '%'||lower(p_query)||'%' or exists (select 1 from external_parties w where w.id::text=workspace->>'worker' and w.business_group_id=p_group and lower(w.name) like '%'||lower(p_query)||'%'))
), selected as (
  select * from matching where
    p_filter='All' or (p_filter='Completed' and status='completed')
    or (p_filter='Overdue' and status<>'completed' and due_date<current_date)
    or (p_filter not in('Completed','Overdue') and status<>'completed')
  order by created_at desc,id desc
), page_rows as (
  select * from selected offset greatest(p_offset,0) limit least(greatest(p_limit,1),50)
), drafts as (
  select workspace from production_jobs
  where p_read_jobs and business_group_id=p_group and company_entity_id=p_entity
    and workspace is not null and status='draft' and created_by=p_actor
  order by created_at desc,id desc limit 20
), legacy_rows as (
  select id,stage,status,product_id from production_jobs
  where p_read_jobs and business_group_id=p_group and workspace is null and status not in ('draft','discarded')
    and (company_entity_id=p_entity or company_entity_id is null)
  order by created_at desc,id desc limit 20
), totals as (
  select count(*) filter(where status<>'completed')::integer active,
    count(*) filter(where status<>'completed' and due_date<current_date)::integer overdue,
    count(*) filter(where status='completed')::integer completed
  from matching
), selected_total as (select count(*)::integer value from selected), relevant_workers as (
  select distinct nullif(workspace->>'worker','')::uuid id from page_rows
  union select distinct nullif(workspace->>'worker','')::uuid from drafts
), workers as (
  select e.id,e.name,e.phone,e.party_type,e.metadata from external_parties e
  join relevant_workers r on r.id=e.id where e.business_group_id=p_group
), moves as (
  select response_snapshot from operational_idempotency_keys
  where business_id=p_business and operation='production_workspace' and status='committed'
    and response_snapshot->>'action'='move' and response_snapshot->>'entity'=p_entity::text
  order by created_at desc limit 20
)
select jsonb_build_object(
  'jobs',coalesce((select jsonb_agg(workspace order by created_at desc,id desc) from page_rows),'[]'::jsonb),
  'drafts',coalesce((select jsonb_agg(workspace) from drafts),'[]'::jsonb),
  'legacy',coalesce((select jsonb_agg(to_jsonb(l)) from legacy_rows l),'[]'::jsonb),
  'workers',coalesce((select jsonb_agg(to_jsonb(w)) from workers w),'[]'::jsonb),
  'stocks',coalesce((select jsonb_agg(to_jsonb(u)) from inventory_units u where u.company_entity_id=p_entity and u.metadata->>'productionJob' in (select id::text from page_rows) and u.quantity>0),'[]'::jsonb),
  'products',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'title',p.title,'metadata',p.metadata)) from products p where p.business_group_id=p_group and p.id::text in (select item->>'productId' from page_rows j cross join lateral jsonb_array_elements(coalesce(j.workspace->'inputs','[]')||coalesce(j.workspace->'outputs','[]')) item)),'[]'::jsonb),
  'moves',coalesce((select jsonb_agg(response_snapshot) from moves),'[]'::jsonb),
  'counts',(select jsonb_build_object('Active',active,'Overdue',overdue,'Completed',completed) from totals),
  'total',(select value from selected_total),
  'nextCursor',(select case when value>greatest(p_offset,0)+least(greatest(p_limit,1),50) then (greatest(p_offset,0)+least(greatest(p_limit,1),50))::text else null end from selected_total),
  'pageSize',least(greatest(p_limit,1),50)
);
$function$
;
CREATE OR REPLACE FUNCTION public.commit_production_worker_account(p_business uuid, p_group uuid, p_actor uuid, p_entity uuid, p_id uuid, p_revision integer, p_operation uuid, p_hash text, p_effect jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare original operational_idempotency_keys; source production_worker_advances; allocation numeric;
 prior_job jsonb; applied numeric; recognised numeric; approved numeric;
 result jsonb; total_used numeric; account jsonb; worker uuid:=(p_effect#>>'{job,worker}')::uuid;
 action text:=p_effect#>>'{event,action}';
begin
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,33));
 select * into original from operational_idempotency_keys where business_id=p_business and operation='production_workspace' and idempotency_key=p_operation::text;
 if found then
  if original.request_hash is distinct from p_hash then raise exception 'Operation identity reused with different inputs' using errcode='40001'; end if;
  return original.response_snapshot;
 end if;
 if action='allocate_worker_advance' then
  allocation := (p_effect#>>'{event,payload,amount}')::numeric;
  select * into source from production_worker_advances where id=(p_effect#>>'{event,payload,advanceId}')::uuid
   and worker_id=worker and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity;
  if not found then raise exception 'Advance is unavailable for this worker and branch'; end if;
  -- Serialize every allocation against the same original issuance operation.
  -- A new MVCC version of its idempotency row also makes a stale repeatable-read
  -- transaction retry. The issued advance, receipt and recorded time stay intact.
  update operational_idempotency_keys k set updated_at=k.updated_at
   where k.business_id=p_business and k.operation='production_workspace' and k.idempotency_key=source.id::text
    and k.status='committed' and k.response_snapshot->>'action'='worker_advance'
    and k.response_snapshot->>'entity'=p_entity::text and k.response_snapshot->>'workerId'=worker::text;
  if not found then raise exception 'Original advance payment could not be confirmed'; end if;
  select coalesce(sum(amount),0) into total_used from production_worker_advance_allocations where advance_id=source.id;
  if allocation is null or allocation<=0 or allocation<>round(allocation,2) or allocation>source.amount-total_used then
   raise exception 'Amount exceeds the remaining worker advance'; end if;
  -- Lock in the same order as the production workspace write. Never acquire
  -- a job FK key-share lock before upgrading to the job's write lock.
  perform pg_advisory_xact_lock(hashtextextended(p_id::text,33));
  select j.workspace into prior_job from production_jobs j where j.id=p_id and j.business_group_id=p_group
   and j.company_entity_id=p_entity and j.assigned_party_id=worker and j.status in ('active','completed')
   and j.workspace_revision=p_revision for update;
  if not found then raise exception 'Job changed before advance allocation' using errcode='40001'; end if;
  applied:=coalesce((prior_job->>'advanceApplied')::numeric,0);
  if applied<>(select coalesce(sum(l.amount),0) from production_worker_advance_allocations l where l.job_id=p_id)
   or p_effect->'job' is distinct from (prior_job||jsonb_build_object('revision',p_revision+1,'advanceApplied',applied+allocation))
   or (p_effect-'job'-'event') is distinct from '{"stocks":[],"movements":[]}'::jsonb
   or (p_effect#>>'{event,id}') is distinct from p_operation::text or (p_effect#>>'{event,actor}') is distinct from p_actor::text
  then raise exception 'Invalid worker advance projection'; end if;
  recognised:=round(case when prior_job#>>'{rate,status}'<>'agreed'
     or (prior_job->>'receiptMode'='single' and coalesce(prior_job->>'finalizedAt','')='') then null
    when prior_job#>>'{rate,basis}'='accepted' then coalesce((select sum((o->>'accepted')::numeric)
      from jsonb_array_elements(prior_job->'outputs') o),0)*(prior_job#>>'{rate,rate}')::numeric
    when prior_job->>'status'='completed' then (prior_job#>>'{rate,rate}')::numeric else 0 end,2);
  approved:=case when prior_job#>>'{rate,due}'='approval' then least(recognised,(prior_job#>>'{rate,approved}')::numeric)
    when prior_job#>>'{rate,due}'='completion' and prior_job->>'status'<>'completed' then 0 else recognised end;
  if recognised is null or allocation>approved-coalesce((prior_job->>'paid')::numeric,0)-applied then
   raise exception 'Amount exceeds this job''s approved balance'; end if;
  insert into production_worker_advance_allocations(id,advance_id,job_id,actor_id,amount)
   values(p_operation,source.id,p_id,p_actor,allocation);
 elsif action='payment' then
  account:=production_worker_page_for_actor(p_actor,p_group,p_business,p_entity,worker,'All','Completed','',0,1,current_date)->'account';
  p_effect:=jsonb_set(p_effect,'{event,payload,pendingApproval}',account->'pendingApproval');
 else raise exception 'Unsupported worker account action';
 end if;
 result:=commit_production_workspace(p_business,p_group,p_actor,p_entity,p_id,p_revision,p_operation,p_hash,p_effect);
 return result;
end $function$
;
CREATE OR REPLACE FUNCTION public.bridge_record_supplier_payment(p_business uuid, p_actor uuid, p_purchase uuid, p_event uuid, p_amount numeric, p_mode text, p_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare p purchase_entries%rowtype; prior purchase_payments%rowtype; balance numeric;
begin
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin')) then raise exception 'not_authorised';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_event::text,74));
 select * into p from purchase_entries where id=p_purchase and status='confirmed' and business_group_id in(select id from business_groups where auth_business_id=p_business or id=p_business) for update;
 if not found or p.supplier_id is null or p.invoice_date is null or p.total is null or p.total<0 then raise exception 'posted_purchase_required';end if;
 select * into prior from purchase_payments where id=p_event;
 if found then
 if prior.business_id<>p_business or prior.purchase_id<>p_purchase or prior.amount<>p_amount or prior.mode<>p_mode or prior.accounting_date<>p_date then raise exception 'payment_replay_conflict';end if;
 return jsonb_build_object('id',prior.id,'duplicate',true);end if;
 if p_amount is null or p_amount<=0 or p_amount<>round(p_amount,2) or p_mode is null or p_mode not in ('Cash','UPI','Card','Bank transfer') or p_date is null or p_date<p.invoice_date or p_date>current_date then raise exception 'invalid_payment';end if;
 select p.total+coalesce((select sum(total_delta) from purchase_amount_adjustments where purchase_id=p.id),0)-coalesce((select sum(total_amount) from purchase_returns where purchase_entry_id=p.id and status='posted'),0)-coalesce((select sum(amount) from purchase_payments where purchase_id=p.id),0) into balance;
 if p_amount>balance then raise exception 'payment_exceeds_balance';end if;
 insert into purchase_payments(id,business_id,purchase_id,company_entity_id,supplier_id,amount,mode,accounting_date,actor_id)
 values(p_event,p_business,p.id,p.company_entity_id,p.supplier_id,p_amount,p_mode,p_date,p_actor);
 if not exists(select 1 from business_groups where id=p.business_group_id and is_demo) then
 insert into accounting_transactions(business_group_id,company_entity_id,transaction_type,related_entity_type,related_entity_id,transaction_date,amount,export_status,gst_fields)
 values(p.business_group_id,p.company_entity_id,'payment','purchase_payment',p_event,p_date,p_amount,'not_exported',jsonb_build_object('purchaseId',p.id,'verification','staff_recorded'));
 end if;
 return jsonb_build_object('id',p_event,'remaining',balance-p_amount,'duplicate',false);
end $function$
;
CREATE OR REPLACE FUNCTION public.purchase_amount_correct(p_business uuid, p_group uuid, p_actor uuid, p_purchase uuid, p_event uuid, p_revision integer, p_source jsonb, p_request jsonb, p_value jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare p purchase_entries%rowtype;prior purchase_amount_adjustments%rowtype;doc jsonb;v_date date;delta numeric;next_revision integer;target text;
begin
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin','manager')) or not exists(select 1 from business_groups where id=p_group and (id=p_business or auth_business_id=p_business)) then raise exception 'not_authorised';end if;
 perform pg_advisory_xact_lock(hashtextextended('purchase-financial:'||p_event::text,2387));
 if exists(select 1 from purchase_financial_cancellations where id=p_event) then raise exception 'financial_request_cancelled_review_again';end if;
 select * into p from purchase_entries where id=p_purchase and business_group_id=p_group and status='confirmed' for update;
 if not found or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p.company_entity_id and (permissions->>'view'='false' or permissions->>'purchase_entry'='false')) then raise exception 'purchase_scope_denied';end if;
 select * into prior from purchase_amount_adjustments where id=p_event;
 if found then if prior.business_id<>p_business or prior.purchase_id<>p_purchase or prior.request<>p_request then raise exception 'adjustment_replay_conflict';end if;return to_jsonb(prior);end if;
 select document into doc from purchase_invoice_receipts where business_id=p_business and purchase_id=p.id;
 if doc is null or doc<>p_source then raise exception 'adjustment_source_changed';end if;
 select count(*)+1 into next_revision from purchase_amount_adjustments where purchase_id=p.id;
 if p_revision is distinct from next_revision-1 then raise exception 'adjustment_revision_conflict';end if;
 -- Mixed physical/financial corrections require an explicit source reconciliation,
 -- not a guessed reduction after goods have already been credited.
 
 if p_value->>'financialVersion' is distinct from (purchase_financial_state(p_business,p_group,p_actor,p.id)->>'version') then raise exception 'adjustment_financial_basis_changed' using errcode='40001';end if;
 if jsonb_typeof(p_value->'lineDeltas') is distinct from 'array' or (select round(sum((x->>'total')::numeric),2) from jsonb_array_elements(p_value->'lineDeltas')x) is distinct from (p_value->>'total')::numeric then raise exception 'invalid_adjustment_line_basis';end if;
 if jsonb_array_length(p_value->'lineDeltas')<>jsonb_array_length(doc->'lines') or (select count(*)<>count(distinct x->>'documentLineId') from jsonb_array_elements(p_value->'lineDeltas')x)
  or exists(select 1 from jsonb_array_elements(doc->'lines') with ordinality l(item,n)
    left join lateral (select x from jsonb_array_elements(p_value->'lineDeltas')x where x->>'documentLineId'=item->>'id') d on true
    where d.x is null or (d.x->>'quantity')::numeric is distinct from (item->>'qty')::numeric-coalesce((select sum(r.quantity) from purchase_returns r where r.purchase_entry_id=p.id and r.status='posted' and (r.metadata->>'sourceLine'=(select line_ids->>(l.n::int-1) from purchase_invoice_receipts where business_id=p_business and purchase_id=p.id) or (not r.metadata?'sourceLine' and r.product_id=(item->>'pid')::uuid))),0))
 then raise exception 'invalid_adjustment_kept_quantities';end if;
 
 v_date:=(p_request->>'date')::date;target:=p_request->>'target';delta:=(p_value->>'total')::numeric;
 if v_date is null or v_date<p.invoice_date or v_date>current_date or length(trim(coalesce(p_request->>'reason','')))=0 or length(p_request->>'reason')>1000
  or target is distinct from p_value->>'target' or delta is null or delta=0 or delta<>round(delta,2)
  or delta<>((p_value->>'base')::numeric+(p_value->>'cgst')::numeric+(p_value->>'sgst')::numeric+(p_value->>'igst')::numeric+(p_value->>'other')::numeric)
  or (p_value->>'correctedValue')::numeric<0 or (p_value->>'correctedValue')::numeric is distinct from (p_request->>'value')::numeric then raise exception 'invalid_adjustment';end if;
 insert into purchase_amount_adjustments(id,business_id,purchase_id,actor_id,revision,target,original_value,corrected_value,total_delta,tax_snapshot,reason,accounting_date,source_document,request)
 values(p_event,p_business,p.id,p_actor,next_revision,target,(p_value->>'originalValue')::numeric,(p_value->>'correctedValue')::numeric,delta,p_value,p_request->>'reason',v_date,doc,p_request) returning * into prior;
 if not coalesce((select is_demo from business_groups where id=p_group),false) then
 insert into accounting_transactions(business_group_id,company_entity_id,transaction_type,related_entity_type,related_entity_id,transaction_date,amount,export_status,gst_fields)
 values(p_group,p.company_entity_id,case when delta<0 then 'debit_note' else 'credit_note' end,'purchase_amount_adjustment',p_event,v_date,abs(delta),'needs_attention',p_value);
 end if;
 return to_jsonb(prior);
end $function$
;
CREATE OR REPLACE FUNCTION public.purchase_supplier_credit_link(p_business uuid, p_group uuid, p_actor uuid, p_purchase uuid, p_batch uuid, p_event uuid, p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare p purchase_entries%rowtype;prior purchase_supplier_credit_notes%rowtype;expected numeric;v_date date;amount numeric;attachment uuid;adjustment uuid;
begin
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin','manager','purchase')) or not exists(select 1 from business_groups where id=p_group and (id=p_business or auth_business_id=p_business)) then raise exception 'not_authorised';end if;
 adjustment:=nullif(p_request->>'adjustmentId','')::uuid;
 if p_event is null or (p_batch is not null and adjustment is not null)
  or (p_request ? 'batchId' and nullif(p_request->>'batchId','')::uuid is distinct from p_batch)
  or (p_request ? 'purchaseId' and (p_request->>'purchaseId')::uuid is distinct from p_purchase)
  or (p_request ? 'id' and (p_request->>'id')::uuid is distinct from p_event)
 then raise exception 'credit_target_unavailable';end if;
 perform pg_advisory_xact_lock(hashtextextended('purchase-financial:'||p_event::text,2387));
 if exists(select 1 from purchase_financial_cancellations where id=p_event) then raise exception 'financial_request_cancelled_review_again';end if;
 select * into p from purchase_entries where id=p_purchase and business_group_id=p_group and status='confirmed' for update;
 if not found or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p.company_entity_id and (permissions->>'view'='false' or permissions->>'purchase_entry'='false')) then raise exception 'purchase_scope_denied';end if;
 select * into prior from purchase_supplier_credit_notes where id=p_event;
 if found then
  if prior.business_id<>p_business or prior.purchase_id<>p_purchase or prior.return_batch_id is distinct from p_batch or prior.adjustment_id is distinct from adjustment or prior.request<>p_request then raise exception 'credit_note_already_linked';end if;
  return to_jsonb(prior);
 end if;
 if p_batch is not null then
  if exists(select 1 from purchase_supplier_credit_notes where return_batch_id=p_batch) then raise exception 'credit_note_already_linked';end if;
  if not exists(select 1 from purchase_return_batches where id=p_batch and business_id=p_business and purchase_id=p.id) then raise exception 'return_batch_unavailable';end if;
  select sum(total_amount) into expected from purchase_returns where purchase_entry_id=p.id and metadata->>'batchId'=p_batch::text and status='posted';
  if expected is null then raise exception 'credit_note_needs_review';end if;
 elsif adjustment is not null and not exists(select 1 from purchase_amount_adjustments where id=adjustment and business_id=p_business and purchase_id=p.id) then
  raise exception 'credit_target_unavailable';
 end if;
 amount:=(p_request->>'amount')::numeric;v_date:=(p_request->>'date')::date;attachment:=nullif(p_request->>'attachmentId','')::uuid;
 if amount is null or amount::text in ('NaN','Infinity','-Infinity') or amount<=0 or amount<>round(amount,2) or (p_batch is not null and abs(amount-expected)>0.01)
  or length(trim(coalesce(p_request->>'reference','')))=0 or length(p_request->>'reference')>100 or v_date is null or v_date<p.invoice_date or v_date>current_date then raise exception 'credit_note_needs_review';end if;
 if attachment is not null and not exists(select 1 from purchase_supplier_credit_files where id=attachment and business_id=p_business and purchase_id=p.id and return_batch_id is not distinct from p_batch and adjustment_id is not distinct from adjustment) then raise exception 'credit_document_unavailable';end if;
 insert into purchase_supplier_credit_notes(id,business_id,purchase_id,return_batch_id,adjustment_id,supplier_id,actor_id,reference,accounting_date,amount,attachment_id,request)
 values(p_event,p_business,p.id,p_batch,adjustment,p.supplier_id,p_actor,trim(p_request->>'reference'),v_date,amount,attachment,p_request) returning * into prior;
 -- No accounting entry, refund, settlement, inventory change or acknowledgment.
 return to_jsonb(prior);
end $function$
;
CREATE OR REPLACE FUNCTION public.bridge_purchase_return_date()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
 new.accounting_date:=coalesce(nullif(current_setting('threadflo.return_date',true),'')::date,new.accounting_date,current_date);return new;
end $function$
;
alter table public.sale_entries alter column sale_date set default current_date;
alter table public.job_issue_slips alter column issue_date set default current_date;
alter table public.job_receive_records alter column received_date set default current_date;
drop function if exists public.business_today(uuid);
drop function if exists public.business_timezone(uuid);
notify pgrst, 'reload schema';
commit;
