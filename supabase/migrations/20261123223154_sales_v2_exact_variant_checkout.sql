begin;
-- A requested colour/size is a checkout constraint, never an invented physical
-- fact. Validate after the existing command, while its stock locks are still
-- held; a failure rolls back the entire invoice/stock/receipt transaction.
-- This preserves the established order/credit/stock lock order and every
-- existing return, custody, finance, replay and numbering rule.
alter function public.sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean) rename to sales_visit_before_v2_variants;
create function public.sales_visit_command(p_business uuid,p_group uuid,p_actor uuid,p_id uuid,p_revision integer,p_event uuid,p_action text,p_document jsonb,p_payload jsonb,p_financial jsonb,p_demo boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;l jsonb;stock public.inventory_units;product public.products;master jsonb;
 colour text;size text;stock_unit text;
begin
 if p_action<>'confirm' then
  return public.sales_visit_before_v2_variants(p_business,p_group,p_actor,p_id,p_revision,p_event,p_action,p_document,p_payload,p_financial,p_demo);
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_event::text,34));
 if exists(select 1 from public.sales_visit_events where id=p_event) then
  -- Do not revalidate mutable catalogue facts on a committed event replay.
  -- The private command checks the original actor, scope and request identity.
  return public.sales_visit_before_v2_variants(p_business,p_group,p_actor,p_id,p_revision,p_event,p_action,p_document,p_payload,p_financial,p_demo);
 end if;
 result:=public.sales_visit_before_v2_variants(p_business,p_group,p_actor,p_id,p_revision,p_event,p_action,p_document,p_payload,p_financial,p_demo);
 for l in select value from jsonb_array_elements(p_document#>'{document,lines}') loop
  if coalesce((l->>'serviceOnly')::boolean,false) or (coalesce(l->>'requestedColour','')='' and coalesce(l->>'requestedSize','')='') then continue;end if;
  select * into stock from public.inventory_units where id=nullif(l->>'stockId','')::uuid
   and product_id=nullif(l->>'pid','')::uuid and company_entity_id=(p_document#>>'{document,h,company_entity_id}')::uuid
   and location_id=(p_document#>>'{document,h,godown}')::uuid;
  if not found then raise exception 'select_exact_variant_stock';end if;
  select * into product from public.products where id=stock.product_id and business_group_id=p_group;
  if not found then raise exception 'product_outside_sales_scope';end if;
  master:=null;
  if product.item_master_id is not null and to_regclass('public.item_masters') is not null then
   execute 'select to_jsonb(m) from public.item_masters m where id=$1 and business_group_id=$2' into master using product.item_master_id,p_group;
  end if;
  colour:=coalesce(nullif(stock.metadata->>'pieceColour',''),nullif(to_jsonb(product)->>'colour',''),nullif(to_jsonb(product)->>'color',''),nullif(product.metadata->>'colour',''),nullif(product.metadata->>'color',''),master->>'colour','');
  size:=coalesce(nullif(stock.metadata->>'pieceSize',''),nullif(stock.metadata->>'size',''),nullif(to_jsonb(product)->>'size',''),nullif(product.metadata->>'size',''),master->>'size','');
  stock_unit:=coalesce(nullif(stock.metadata->>'unit',''),nullif(master->>'default_unit',''),nullif(product.metadata->>'unit',''),'pcs');
  if (coalesce(l->>'requestedColour','')<>'' and l->>'requestedColour' is distinct from colour) or
     (coalesce(l->>'requestedSize','')<>'' and l->>'requestedSize' is distinct from size) then raise exception 'selected_stock_variant_changed';end if;
  if stock_unit is distinct from l->>'unit' then raise exception 'selected_stock_unit_changed';end if;
 end loop;
 return result;
end $$;
revoke all on function public.sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean) to service_role;
revoke all on function public.sales_visit_before_v2_variants(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean) from public,anon,authenticated,service_role;
create function public.sales_v2_variant_version() returns integer language sql immutable set search_path='' as $$select 1$$;
revoke all on function public.sales_v2_variant_version() from public,anon,authenticated;
grant execute on function public.sales_v2_variant_version() to service_role;
notify pgrst,'reload schema';
commit;
