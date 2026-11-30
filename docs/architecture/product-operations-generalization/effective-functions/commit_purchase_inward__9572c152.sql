-- Effective body from a fresh install of supabase/migrations (reference only, never applied).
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
    update purchase_line_items set metadata=coalesce(metadata,'{}')||jsonb_build_object('receipt_partitions',parts) where id=line_id;
    for part in select value from jsonb_array_elements(parts) loop
      part_qty:=(part->>'quantity')::numeric;if part_qty=0 then continue;end if;
      part_location:=coalesce(nullif(part->>'location','')::uuid,line.location_id);colour:=trim(coalesce(part->>'colour',''));
      part_held:=greatest(0,part_qty-greatest(0,received-held-counter));
      if countable then
        for n in 1..part_qty::integer loop
          piece:=gen_random_uuid();
          insert into inventory_units(id,product_id,location_id,company_entity_id,sku,barcode,quantity,status,cost_price,metadata)
          values(piece,line.product_id,part_location,p_company_entity_id,coalesce(line.sku,line.product_id::text),'UF-'||piece::text,1,
            case when n>part_qty-part_held then 'damaged' else 'in_stock' end,line.rate,
            jsonb_build_object('unit',coalesce(line.unit,'pcs'),'purchaseId',purchase_id,'purchaseLineId',line_id,'physicalIdentityVersion',1,'pieceColour',colour,'pieceSize',trim(coalesce(part->>'size','')),'pieceRevision',0,'receiptPartition',part->>'id')
            ||case when n>part_qty-part_held then '{"condition":"held"}'::jsonb when coalesce(line.pending_details,false) then '{"condition":"awaiting_details"}'::jsonb else '{}'::jsonb end);
        end loop;
      else
        for n in 1..2 loop
          amount:=case when n=1 then part_qty-part_held else part_held end;if amount<=0 then continue;end if;
          insert into inventory_units(product_id,location_id,company_entity_id,sku,barcode,quantity,status,cost_price,metadata)
          values(line.product_id,part_location,p_company_entity_id,coalesce(line.sku,line.product_id::text),line.barcode,amount,case when n=2 then 'damaged' else 'in_stock' end,line.rate,
            jsonb_build_object('unit',coalesce(line.unit,'pcs'),'purchaseId',purchase_id,'purchaseLineId',line_id,'pieceColour',colour,'pieceSize',trim(coalesce(part->>'size','')),'receiptPartition',part->>'id')
            ||case when n=2 then '{"condition":"held"}'::jsonb when coalesce(line.pending_details,false) then '{"condition":"awaiting_details"}'::jsonb else '{}'::jsonb end);
        end loop;
      end if;
      insert into inventory_movements(business_group_id,product_id,to_entity_id,to_location_id,movement_type,quantity,reason,related_entity_type,related_entity_id,authorized_by,created_by)
      values(p_business_group_id,line.product_id,p_company_entity_id,part_location,'inward',part_qty,'Purchase '||coalesce(p_invoice_number,purchase_id::text),'purchase_entry',purchase_id,p_actor,p_actor);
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

