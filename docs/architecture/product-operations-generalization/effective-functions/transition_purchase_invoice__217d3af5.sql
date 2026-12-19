-- Effective body from a fresh install of supabase/migrations (reference only, never applied).
CREATE OR REPLACE FUNCTION public.transition_purchase_invoice(p_business_id uuid, p_group_id uuid, p_actor uuid, p_draft_id uuid, p_action text, p_document jsonb, p_financial jsonb, p_is_demo boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  receipt public.purchase_invoice_receipts%rowtype;
  doc jsonb := p_document;
  header jsonb := p_document->'h';
  line jsonb; prior jsonb; lines jsonb := '[]'::jsonb; mapped jsonb := '[]'::jsonb;
  product uuid; entity uuid := (p_document->'h'->>'company_entity_id')::uuid;
  supplier uuid := (p_document->'h'->>'party')::uuid;
  location uuid := (p_document->'h'->>'godown')::uuid;
  result jsonb; idx integer := 0; line_id uuid;
begin
  if p_action not in ('receive','post') then raise exception 'invalid_action'; end if;
  if not exists(select 1 from business_groups where id=p_group_id and (auth_business_id=p_business_id or id=p_business_id)) then raise exception 'business_mismatch'; end if;
  perform assert_purchase_draft_access(p_business_id,p_group_id,p_actor,p_draft_id,entity);
  select * into receipt from purchase_invoice_receipts where business_id=p_business_id and draft_id=p_draft_id for update;
  if found and (p_action='receive' or receipt.stage='posted') then
    return jsonb_build_object('purchaseId',receipt.purchase_id,'document',receipt.document,'stage',receipt.stage);
  end if;
  if p_action='post' and receipt.purchase_id is null then raise exception 'receive_before_post'; end if;
  if not exists(select 1 from company_entities where id=entity and business_group_id=p_group_id)
    or not exists(select 1 from external_parties where id=supplier and business_group_id=p_group_id)
    or not exists(select 1 from inventory_locations where id=location and company_entity_id=entity) then raise exception 'reference_outside_business'; end if;
  if jsonb_typeof(doc->'lines')<>'array' or jsonb_array_length(doc->'lines')=0 then raise exception 'purchase_requires_lines'; end if;

  if p_action='receive' then
    perform pg_advisory_xact_lock(hashtextextended(p_group_id::text||supplier::text||lower(trim(header->>'bill_no')),0));
    if exists(select 1 from purchase_entries where business_group_id=p_group_id and supplier_id=supplier and lower(trim(invoice_number))=lower(trim(header->>'bill_no')) and status is distinct from 'cancelled') and not public.purchase_duplicate_approved(p_business_id,p_group_id,p_actor,supplier,header->>'bill_no',header) then raise exception 'duplicate_supplier_invoice'; end if;
    for line in select value from jsonb_array_elements(doc->'lines') loop
      if coalesce((line->>'qty')::numeric,0)<=0 then raise exception 'invalid_quantity'; end if;
      product := nullif(line->>'pid','')::uuid;
      if product is null then
        if coalesce((line->>'needsSetup')::boolean,false) or length(trim(coalesce(line->>'name','')))=0 then raise exception 'product_needs_confirmation'; end if;
        product:=gen_random_uuid();
        insert into products(id,business_group_id,sku,title,category,status,product_type,supplier_id,source_type,created_by)
          values(product,p_group_id,'PI-'||product::text,line->>'name',coalesce(nullif(line->>'category',''),'Uncategorised'),'active','item',supplier,'external_purchase',p_actor);
      elsif not exists(select 1 from products where id=product and business_group_id=p_group_id) then raise exception 'product_outside_business'; end if;
      line:=jsonb_set(line,'{pid}',to_jsonb(product::text));
      mapped:=mapped||jsonb_build_array(line);
      lines:=lines||jsonb_build_array(jsonb_build_object('product_id',product,'location_id',coalesce(nullif(line->>'receivingLocation','')::uuid,location),'quantity',(line->>'qty')::numeric,
        'rate',coalesce(nullif(line->>'rate','')::numeric,0)*(1-coalesce((line->>'disc')::numeric,0)/100),'unit',line->>'unit','hsn_code',line->>'hsn',
        'gst_rate',case when (header->>'reverse')::boolean then 0 else coalesce((line->>'gst')::numeric,0) end,
        'line_total',(p_financial->'lines'->idx->>'amount')::numeric,'raw_description',line->>'name',
        'internal_code',line->>'code','item_master_id',line->>'itemMasterId','sku',line->>'code','pending_details',true,
        'received_quantity',case when header->>'item_identity_version'='3' then coalesce(nullif(line->>'receivedQty','')::numeric,(line->>'qty')::numeric) else (line->>'qty')::numeric end,
        'held_quantity',case when header->>'item_identity_version'='3' then coalesce(nullif(line->>'heldQty','')::numeric,0) else 0 end,
        'physical_identity',header->>'item_identity_version'='3','receipt_partitions',case when header->>'item_identity_version'='3' then coalesce(nullif(line->>'receiptPartitions','')::jsonb,'[]'::jsonb) else '[]'::jsonb end));
      idx:=idx+1;
    end loop;
    -- Suppress accounting in the existing atomic stock operation. Actual demo status
    -- is applied only at final posting, never taken from the browser.
    result:=public.commit_purchase_inward(p_group_id,p_actor,entity,supplier,header->>'bill_no',(header->>'date')::date,
      (p_financial->>'taxable')::numeric,(p_financial->>'tax')::numeric,(p_financial->>'net')::numeric,true,lines);
    doc:=jsonb_set(doc,'{lines}',mapped);
    doc:=jsonb_set(doc,'{h,purchase_stage}','"received"');
    doc:=jsonb_set(doc,'{confirmed}','false');
    doc:=jsonb_set(doc,'{h,purchase_draft_id}',to_jsonb(p_draft_id::text));
    doc:=jsonb_set(doc,'{h,received_by}',to_jsonb(p_actor::text));
    doc:=jsonb_set(doc,'{recordId}',result->'purchaseId');
    insert into purchase_invoice_receipts(business_id,draft_id,business_group_id,purchase_id,document,line_ids,stage,received_by)
      values(p_business_id,p_draft_id,p_group_id,(result->>'purchaseId')::uuid,doc,result->'lineIds','received',p_actor);
    update purchase_entries set status='received',gstin_supplier=header->>'supplier_gstin',gstin_buyer=header->>'buyer_gstin',raw_ocr_payload=jsonb_build_object('voucher_document',doc)
      where id=(result->>'purchaseId')::uuid;
    return jsonb_build_object('purchaseId',result->>'purchaseId','document',doc,'stage','received');
  end if;

  -- Once stock exists, financial fields may be corrected, but not the stock identity.
  if header->>'party' is distinct from receipt.document->'h'->>'party'
    or header->>'company_entity_id' is distinct from receipt.document->'h'->>'company_entity_id'
    or header->>'godown' is distinct from receipt.document->'h'->>'godown'
    or header->>'bill_no' is distinct from receipt.document->'h'->>'bill_no'
    or jsonb_array_length(doc->'lines')<>jsonb_array_length(receipt.document->'lines') then raise exception 'received_stock_is_locked'; end if;
  if doc ? 'sourceTotal' and abs((doc->>'sourceTotal')::numeric-(p_financial->>'net')::numeric)>1 then raise exception 'supplier_total_mismatch'; end if;
  for line in select value from jsonb_array_elements(doc->'lines') loop
    prior:=receipt.document->'lines'->idx;
    if line->>'id' is distinct from prior->>'id' or line->>'pid' is distinct from prior->>'pid'
      or (line->>'qty')::numeric is distinct from (prior->>'qty')::numeric or line->>'unit' is distinct from prior->>'unit' then raise exception 'received_stock_is_locked'; end if;
    line_id:=(receipt.line_ids->>idx)::uuid;
    update purchase_line_items set rate=(line->>'rate')::numeric*(1-coalesce((line->>'disc')::numeric,0)/100),
      gst_rate=case when (header->>'reverse')::boolean then 0 else coalesce((line->>'gst')::numeric,0) end,
      hsn_code=line->>'hsn',line_total=(p_financial->'lines'->idx->>'amount')::numeric,raw_description=line->>'name'
      where id=line_id and purchase_entry_id=receipt.purchase_id;

    if not exists(select 1 from inventory_units where metadata->>'purchaseLineId'=line_id::text) and not (coalesce(doc#>>'{h,purchase_receiving_version}','0')='1' and coalesce(nullif(line->>'receivedQty','')::numeric,(line->>'qty')::numeric)=0) then
      raise exception 'legacy_receipt_requires_cost_review';
    end if;
    -- Lock receipt stock before valuation and release; the transaction rolls back together.
    perform 1 from inventory_units where metadata->>'purchaseLineId'=line_id::text order by id for update;
    if exists(select 1 from inventory_units where metadata->>'purchaseLineId'=line_id::text
       and quantity>0 and (status<>'in_stock' or coalesce(metadata->>'condition','')<>'awaiting_details')) then
      raise exception 'received_stock_changed_before_finalization';
    end if;
    if line->>'rate' is null or trim(line->>'rate')='' or (line->>'rate')::numeric<0 then raise exception 'final_rate_required';end if;
    insert into purchase_cost_finalizations(purchase_id,purchase_line_id,inventory_unit_id,old_cost,new_cost,actor_id)
      select receipt.purchase_id,line_id,id,cost_price,(line->>'rate')::numeric*(1-coalesce((line->>'disc')::numeric,0)/100),p_actor
      from inventory_units where metadata->>'purchaseLineId'=line_id::text;
    update inventory_units set cost_price=(line->>'rate')::numeric*(1-coalesce((line->>'disc')::numeric,0)/100),
      metadata=(metadata-'condition')||jsonb_build_object('finalizedAt',now()),updated_at=now()
      where metadata->>'purchaseLineId'=line_id::text;
    idx:=idx+1;
  end loop;
  doc:=jsonb_set(doc,'{h,purchase_stage}','"posted"');

  doc:=jsonb_set(doc,'{h,approved_by}',to_jsonb(p_actor::text));
  doc:=jsonb_set(doc,'{confirmed}','true');
  update purchase_entries set status='confirmed',invoice_date=(header->>'date')::date,
    subtotal=(p_financial->>'taxable')::numeric,tax_total=(p_financial->>'tax')::numeric,total=(p_financial->>'net')::numeric,
    gstin_supplier=header->>'supplier_gstin',gstin_buyer=header->>'buyer_gstin',raw_ocr_payload=jsonb_build_object('voucher_document',doc)
    where id=receipt.purchase_id;
  if not p_is_demo then
    insert into accounting_transactions(business_group_id,company_entity_id,transaction_type,related_entity_type,related_entity_id,transaction_date,amount,export_status,gst_fields)
      values(p_group_id,entity,'purchase','purchase_entry',receipt.purchase_id,(header->>'date')::date,(p_financial->>'net')::numeric,'not_exported',p_financial);
  end if;
  update purchase_invoice_receipts set document=doc,stage='posted',posted_by=p_actor,posted_at=now() where business_id=p_business_id and draft_id=p_draft_id;
  return jsonb_build_object('purchaseId',receipt.purchase_id,'document',doc,'stage','posted');
end;
$function$

