begin;

-- The Purchase writer stores its display code on product metadata. The generated SKU
-- is still searchable. No inventory identifier, saved order or historical match changes.
do $$
declare
  routine regprocedure;
  definition text;
  old_code text := 'coalesce(p.internal_code,p.sku,'''')';
  display_code text := 'coalesce(nullif(btrim(p.metadata->>''business_product_code''),''''),p.internal_code,p.sku,'''')';
begin
  foreach routine in array array[
    'public.sales_v2_purchase_candidates(uuid,uuid,uuid,uuid,uuid,uuid)'::regprocedure,
    'public.sales_v2_purchase_candidates_page(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text)'::regprocedure,
    'public.sales_v2_purchase_unavailable_page(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text)'::regprocedure,
    'public.sales_v2_order_fulfilment(uuid,uuid,uuid,uuid,uuid)'::regprocedure,
    'public.sales_v2_order_pieces_page(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,uuid,integer,integer,text)'::regprocedure
  ] loop
    definition := pg_get_functiondef(routine);
    if position(old_code || ' code' in definition) = 0 then
      raise exception 'sales_received_code_projection_missing: %', routine;
    end if;
    definition := replace(definition, old_code || ' code', display_code || ' code');
    -- The two purchase candidate searches retain their previous lookup terms.
    definition := replace(definition, old_code || '||'' ''||coalesce(u.barcode,'''')',
      old_code || '||'' ''||' || display_code || '||'' ''||coalesce(u.barcode,'''')');
    execute definition;
  end loop;
end $$;
commit;
