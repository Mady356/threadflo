-- Scale: Sales catalogue browse read every stock row of the business (510,000
-- at 50,000 products) to filter, count and list facets before taking a page.
-- This returns the same stock rows grouped by exactly the fields the catalogue's
-- filter, price and facet rules read (lib/server/sales-catalogue.ts:
-- saleableUnit, receiptSellingPrice, variant colour/size, location and the
-- reservation count), with quantities summed. A group never mixes rows that
-- those rules could tell apart, so filtering and counting the groups gives the
-- same answer as the rows. Metadata values are compared as jsonb, so a key's
-- JSON type is kept and JavaScript truthiness applies to them unchanged.
-- The returned page is still built from its own rows. Read-only, service role.
begin;

create function public.sales_catalogue_stock_summary(p_group uuid, p_products uuid[])
returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
 select coalesce(jsonb_agg(jsonb_build_object(
   'product_id',g.product_id,'location_id',g.location_id,'status',g.status,'quantity',g.quantity,
   'selling_price',g.selling_price,'metadata',jsonb_build_object(
     'reservation',g.reservation,'condition',g.condition,'inventoryStage',g.inventory_stage,
     'ownership',g.ownership,'pieceColour',g.piece_colour,'pieceSize',g.piece_size,'size',g.size))
   order by g.product_id,g.location_id),'[]'::jsonb)
 from (
  select u.product_id,u.location_id,u.status,sum(u.quantity) quantity,u.selling_price,
   u.metadata->'reservation' reservation,u.metadata->'condition' condition,
   u.metadata->'inventoryStage' inventory_stage,u.metadata->'ownership' ownership,
   u.metadata->'pieceColour' piece_colour,u.metadata->'pieceSize' piece_size,u.metadata->'size' size
  -- Join the ids rather than test product_id=any(array): inside a function the
  -- array is a parameter, so that test is a linear search per stock row (9 s
  -- for 2,000 products locally). The join uses inventory_units_product_status_idx.
  from (select distinct id from unnest(p_products) id) wanted
  join products p on p.id=wanted.id and p.business_group_id=p_group
  join inventory_units u on u.product_id=p.id
  group by u.product_id,u.location_id,u.status,u.quantity>0,u.selling_price,
   u.metadata->'reservation',u.metadata->'condition',u.metadata->'inventoryStage',u.metadata->'ownership',
   u.metadata->'pieceColour',u.metadata->'pieceSize',u.metadata->'size'
 ) g
$$;

revoke all on function public.sales_catalogue_stock_summary(uuid,uuid[]) from public, anon, authenticated;
grant execute on function public.sales_catalogue_stock_summary(uuid,uuid[]) to service_role;

commit;
