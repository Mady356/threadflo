-- An item can be created with the barcode already printed on it, and the HSN code that goes with it.
-- Safe to apply before the app that uses it: a request without a barcode or HSN does exactly what it did.
-- No stock, piece label, price or GST record is made here. The HSN is a suggestion until someone confirms GST.
begin;
do $migration$
declare definition text; anchor text;
begin
 select pg_get_functiondef('public.item_master_command(uuid,uuid,uuid,uuid,uuid,jsonb)'::regprocedure) into definition;

 -- Runs under the same business-wide lock as the item code check, so two phones cannot add one barcode twice.
 anchor := ' result:=item_master_command_before_code(';
 if strpos(definition,anchor)=0 then raise exception 'Review the installed catalogue command before adding item barcodes'; end if;
 definition := replace(definition,anchor,$check$
 if coalesce(p_request->>'barcode','') !~ '^(\d{8}|\d{12,14})?$' or coalesce(p_request->>'hsn','') !~ '^(\d{4}|\d{6}|\d{8})?$' then raise exception 'catalogue_invalid';end if;
 -- 12 digits and the same 12 with a 0 in front are one barcode.
 if nullif(p_request->>'barcode','') is not null and (exists(select 1 from products where business_group_id=p_group
   and ((barcode ~ '^\d{8,14}$' and ltrim(barcode,'0')=ltrim(p_request->>'barcode','0')) or metadata->>'business_product_code'=p_request->>'barcode' or internal_code=p_request->>'barcode'))
  or exists(select 1 from item_colour_code_aliases a where a.business_id=p_business and a.code=p_request->>'barcode')) then raise exception 'catalogue_barcode_in_use';end if;
$check$||anchor);

 anchor := ' product:=(result->>''id'')::uuid;';
 if strpos(definition,anchor)=0 then raise exception 'Review the installed catalogue command before adding item barcodes'; end if;
 definition := replace(definition,anchor,anchor||$save$
 if nullif(p_request->>'barcode','') is not null then update products set barcode=p_request->>'barcode' where id=product;end if;
 if nullif(p_request->>'hsn','') is not null then update products set metadata=coalesce(metadata,'{}')||jsonb_build_object('hsn_sac',p_request->>'hsn') where id=product;end if;
$save$);
 execute definition;
end $migration$;
notify pgrst,'reload schema';
commit;
