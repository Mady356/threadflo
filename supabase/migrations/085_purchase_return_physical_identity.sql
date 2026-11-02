begin;
-- Keep the existing return/credit transaction and its bridge idempotency. Select
-- only unallocated stock from the reviewed original purchase, not a newer receipt.
do $migration$
declare definition text;anchor text;
begin
 select pg_get_functiondef('public.commit_safe_purchase_return(uuid,uuid,uuid,uuid,uuid,numeric,uuid,uuid,text,numeric,boolean)'::regprocedure) into definition;
 definition:=replace(definition,'return_id uuid;','return_id uuid; stock record; remaining numeric; take numeric;');
 anchor:=$old$  perform public.apply_stock_delta(
    p_product_id, p_location_id, p_company_entity_id, -p_quantity,
    array['in_stock'], 'returned', null, null, null, null
  );$old$;
 if position(anchor in definition)=0 then raise exception 'Review purchase return stock effects before migration 085';end if;
 definition:=replace(definition,anchor,$new$
  remaining:=p_quantity;
  for stock in select * from inventory_units
    where product_id=p_product_id and location_id=p_location_id and company_entity_id=p_company_entity_id
      and status='in_stock' and quantity>0 and nullif(metadata->>'condition','') is null
      and metadata->>'purchaseId'=p_purchase_entry_id::text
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
  $new$);
 execute definition;
end $migration$;
commit;
