begin;
-- One financial invoice line; optional physical colour/location partitions.
-- Preserve historical serialized identities and every existing posting/replay guard.
do $migration$
declare definition text;start_at integer;end_at integer;anchor text;
begin
 select pg_get_functiondef('public.transition_purchase_invoice(uuid,uuid,uuid,uuid,text,jsonb,jsonb,boolean)'::regprocedure) into definition;
 anchor:='''product_id'',product,''location_id'',location,''quantity''';
 if position(anchor in definition)=0 then raise exception 'Review purchase location mapping before migration 084';end if;
 definition:=replace(definition,anchor,'''product_id'',product,''location_id'',coalesce(nullif(line->>''receivingLocation'','''')::uuid,location),''quantity''');
 anchor:='''physical_identity'',header->>''item_identity_version''=''3''';
 if position(anchor in definition)=0 then raise exception 'Retail mapping required before migration 084';end if;
 definition:=replace(definition,anchor,anchor||',''receipt_partitions'',case when header->>''item_identity_version''=''3'' then coalesce(nullif(line->>''receiptPartitions'','''')::jsonb,''[]''::jsonb) else ''[]''::jsonb end');execute definition;
 select pg_get_functiondef('public.commit_purchase_inward(uuid,uuid,uuid,uuid,text,date,numeric,numeric,numeric,boolean,jsonb)'::regprocedure) into definition;
 definition:=replace(definition,'first_product uuid; received numeric;','parts jsonb; part jsonb; part_qty numeric; assigned numeric; part_held numeric; part_location uuid; counter numeric; colour text; first_product uuid; received numeric;');
 definition:=replace(definition,'held_quantity numeric, physical_identity boolean','held_quantity numeric, physical_identity boolean, receipt_partitions jsonb');
 anchor:='    if first_product is null then';
 if position(anchor in definition)=0 then raise exception 'Review inward guard before migration 084';end if;
 definition:=replace(definition,anchor,$guard$
    if not exists(select 1 from inventory_locations where id=line.location_id and company_entity_id=p_company_entity_id) then raise exception 'return_location_mismatch';end if;
    $guard$||anchor);
 start_at:=position('    -- New garment receipts are serialized.' in definition);
 end_at:=position(E'  end loop;\n\n  if not coalesce(p_is_demo' in definition);
 if start_at=0 or end_at=0 or end_at<=start_at then raise exception 'Review inward physical effects before migration 084';end if;
 definition:=substring(definition from 1 for start_at-1)||$effects$
    parts:=coalesce(line.receipt_partitions,'[]'::jsonb);
    if jsonb_typeof(parts)<>'array' or jsonb_array_length(parts)>50 then raise exception 'invalid_receipt_partitions';end if;
    assigned:=0;counter:=0;
    if (select count(*)<>count(distinct value->>'id') from jsonb_array_elements(parts)) then raise exception 'duplicate_receipt_partition';end if;
    for part in select value from jsonb_array_elements(parts) loop
      part_qty:=(part->>'quantity')::numeric;
      if coalesce(part->>'id','')='' or part_qty is null or part_qty<0 or part_qty<>round(part_qty,3) or length(coalesce(part->>'colour',''))>80 or countable and part_qty<>trunc(part_qty) then raise exception 'invalid_receipt_partition';end if;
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
            jsonb_build_object('unit',coalesce(line.unit,'pcs'),'purchaseId',purchase_id,'purchaseLineId',line_id,'physicalIdentityVersion',1,'pieceColour',colour,'pieceRevision',0,'receiptPartition',part->>'id')
            ||case when n>part_qty-part_held then '{"condition":"held"}'::jsonb when coalesce(line.pending_details,false) then '{"condition":"awaiting_details"}'::jsonb else '{}'::jsonb end);
        end loop;
      else
        for n in 1..2 loop
          amount:=case when n=1 then part_qty-part_held else part_held end;if amount<=0 then continue;end if;
          insert into inventory_units(product_id,location_id,company_entity_id,sku,barcode,quantity,status,cost_price,metadata)
          values(line.product_id,part_location,p_company_entity_id,coalesce(line.sku,line.product_id::text),line.barcode,amount,case when n=2 then 'damaged' else 'in_stock' end,line.rate,
            jsonb_build_object('unit',coalesce(line.unit,'pcs'),'purchaseId',purchase_id,'purchaseLineId',line_id,'pieceColour',colour,'receiptPartition',part->>'id')
            ||case when n=2 then '{"condition":"held"}'::jsonb when coalesce(line.pending_details,false) then '{"condition":"awaiting_details"}'::jsonb else '{}'::jsonb end);
        end loop;
      end if;
      insert into inventory_movements(business_group_id,product_id,to_entity_id,to_location_id,movement_type,quantity,reason,related_entity_type,related_entity_id,authorized_by,created_by)
      values(p_business_group_id,line.product_id,p_company_entity_id,part_location,'inward',part_qty,'Purchase '||coalesce(p_invoice_number,purchase_id::text),'purchase_entry',purchase_id,p_actor,p_actor);
      counter:=counter+part_qty;
    end loop;
$effects$||substring(definition from end_at);
 execute definition;
end $migration$;
create function public.purchase_receipt_layout_version() returns integer language sql stable as $$select 1$$;
revoke all on function public.purchase_receipt_layout_version() from public,anon,authenticated;
grant execute on function public.purchase_receipt_layout_version() to service_role;
commit;
