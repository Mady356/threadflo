-- Effective body from a fresh install of supabase/migrations (reference only, never applied).
CREATE OR REPLACE FUNCTION public.retail_stock_rows(p_group uuid, p_entity uuid, p_location uuid, p_product uuid, p_barcode text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 select jsonb_build_object('rows',coalesce(jsonb_agg(to_jsonb(u)),'[]'::jsonb),'hasMore',count(*)>100)
 from (select s.id,s.product_id,s.barcode,s.quantity,s.status,s.metadata from inventory_units s
  join products p on p.id=s.product_id and p.business_group_id=p_group
  join company_entities e on e.id=s.company_entity_id and e.business_group_id=p_group
  join inventory_locations l on l.id=s.location_id and l.company_entity_id=e.id
  where s.company_entity_id=p_entity and s.location_id=p_location and s.quantity>0 and s.status='in_stock' and coalesce(s.metadata->>'inventoryStage','')<>'wip' and coalesce(s.metadata->>'ownership','')<>'customer'
   and coalesce(s.metadata->>'reservation','')='' and coalesce(s.metadata->>'condition','')=''
   and (p_product is null or s.product_id=p_product) and (p_barcode is null or s.barcode=p_barcode)
  order by s.id limit 101)u;
$function$

