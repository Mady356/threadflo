begin;
-- Service-only bounded read. Each row is its own receipt-price cohort; never
-- publish cost_price, flatten one receipt into another, or skip an unpriced
-- older receipt when presenting the oldest eligible stock first.
create function public.retail_stock_rows_v2(p_group uuid,p_entity uuid,p_location uuid,p_product uuid,p_barcode text)
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('rows',coalesce(jsonb_agg(to_jsonb(u)),'[]'::jsonb),'hasMore',count(*)>100)
 from (select s.id,s.product_id,s.barcode,s.quantity,s.status,s.metadata,s.selling_price
  from public.inventory_units s
  join public.products p on p.id=s.product_id and p.business_group_id=p_group
  join public.company_entities e on e.id=s.company_entity_id and e.business_group_id=p_group
  join public.inventory_locations l on l.id=s.location_id and l.company_entity_id=e.id
  where s.company_entity_id=p_entity and s.location_id=p_location and s.quantity>0 and s.status='in_stock'
   and coalesce(s.metadata->>'reservation','')='' and coalesce(s.metadata->>'condition','')=''
   and coalesce(s.metadata->>'ownership','')<>'customer' and coalesce(s.metadata->>'inventoryStage','')<>'wip'
   and (p_product is null or s.product_id=p_product) and (p_barcode is null or s.barcode=p_barcode)
  order by coalesce((to_jsonb(s)->>'received_date')::date,s.created_at::date),s.created_at,s.id limit 101)u
$$;
revoke all on function public.retail_stock_rows_v2(uuid,uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.retail_stock_rows_v2(uuid,uuid,uuid,uuid,text) to service_role;

-- The original sale command has already locked and allocated the exact stock
-- when it inserts this immutable source line. An INVOKER trigger runs inside
-- that existing transaction; failure rolls back invoice, stock and receipts.
-- No additional public SECURITY DEFINER wrapper or bypass RPC is introduced.
create function public.sales_v2_check_receipt_price() returns trigger
language plpgsql security invoker set search_path='' as $$
declare visit public.sales_visits;stock public.inventory_units;actor uuid;manager boolean;line jsonb:=new.snapshot;
 product jsonb;master jsonb;wholesale boolean;wholesale_preset numeric;expected numeric;
begin
 if coalesce((line->>'serviceOnly')::boolean,false) or nullif(line->>'stockId','') is null then return new;end if;
 select * into visit from public.sales_visits where id=new.visit_id;
 select e.actor_id into actor from public.sales_visit_events e where e.visit_id=new.visit_id and e.kind='confirm' order by e.created_at desc,e.id desc limit 1;
 select exists(select 1 from public.user_profiles p where p.user_id=actor and p.business_id=visit.business_id and lower(p.role) in ('owner','admin','manager')) into manager;
 select * into stock from public.inventory_units where id=(line->>'stockId')::uuid and product_id=new.product_id
  and company_entity_id=visit.company_entity_id and location_id=visit.location_id for share;
 if not found then raise exception 'selected_price_receipt_missing';end if;
 if line->>'priceKnown'='false' then raise exception 'selected_receipt_price_pending';end if;
 if line->>'priceOverridden'='true' and not manager then raise exception 'invoice_price_override_permission_required';end if;
 wholesale:=coalesce(visit.document#>>'{document,h,sale_type}','Retail')='Wholesale';expected:=stock.selling_price;
 if wholesale then
  select to_jsonb(p) into product from public.products p where p.id=new.product_id and p.business_group_id=visit.business_group_id;
  if nullif(product->>'item_master_id','') is not null and to_regclass('public.item_masters') is not null then
   execute 'select to_jsonb(m) from public.item_masters m where id=$1 and business_group_id=$2' into master using (product->>'item_master_id')::uuid,visit.business_group_id;
  end if;
  wholesale_preset:=coalesce(nullif(master->>'wholesale_rate','')::numeric,nullif(product->>'wholesale_rate','')::numeric);
  expected:=coalesce(wholesale_preset,stock.selling_price);
 end if;
 if not manager and (expected is null or expected is distinct from (line->>'rate')::numeric or (wholesale and wholesale_preset is null)) then raise exception 'invoice_price_override_permission_required';end if;
 if line->>'priceBinding'='catalogue' and coalesce(line->>'priceOverridden','false')<>'true' and nullif(line->>'sourceSalesOrderId','') is null then
  if expected is null then raise exception 'selected_receipt_price_pending';end if;
  if expected is distinct from (line->>'rate')::numeric then raise exception 'selected_receipt_price_changed';end if;
 end if;
 return new;
end $$;
revoke all on function public.sales_v2_check_receipt_price() from public,anon,authenticated,service_role;
create trigger sales_v2_receipt_price_guard before insert on public.sales_visit_lines for each row execute function public.sales_v2_check_receipt_price();
notify pgrst,'reload schema';
commit;
