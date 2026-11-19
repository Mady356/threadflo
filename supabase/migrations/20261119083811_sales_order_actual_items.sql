begin;
-- An explicit link from requested design to actual received stock. This is
-- neither a reservation nor a stock receipt. Original request codes survive.
create table public.sales_order_item_matches (
 id uuid primary key,
 order_id uuid not null references public.sales_orders(id),
 order_line_id uuid not null,
 business_id uuid not null references public.businesses(id),
 company_entity_id uuid not null references public.company_entities(id),
 product_id uuid not null references public.products(id),
 stock_id uuid not null references public.inventory_units(id),
 location_id uuid not null references public.inventory_locations(id),
 quantity numeric not null check(quantity>0),
 status text not null check(status in ('active','removed')),
 snapshot jsonb not null,
 created_by uuid not null, created_at timestamptz not null default now()
);
create index sales_order_matches_source on public.sales_order_item_matches(order_id,order_line_id,status,id);
create table public.sales_order_invoice_links (
 event_id uuid primary key,
 order_id uuid not null references public.sales_orders(id),
 visit_id uuid not null unique references public.sales_visits(id),
 business_id uuid not null references public.businesses(id),
 actor_id uuid not null, request jsonb not null, result jsonb not null,
 created_at timestamptz not null default now()
);
create table public.sales_order_invoice_lines (
 visit_id uuid not null references public.sales_visits(id),
 invoice_line_id uuid not null,
 order_id uuid not null references public.sales_orders(id),
 order_line_id uuid not null,
 match_id uuid not null references public.sales_order_item_matches(id),
 quantity numeric not null check(quantity>0),
 snapshot jsonb not null,
 primary key(visit_id,invoice_line_id)
);
create index sales_order_invoice_line_match on public.sales_order_invoice_lines(match_id);
do $$declare t text;begin
 foreach t in array array['sales_order_item_matches','sales_order_invoice_links','sales_order_invoice_lines'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant all on public.%I to service_role',t);
 end loop;
end $$;
create function public.sales_order_fulfilment_version() returns integer
language sql stable security invoker set search_path=public as $$select 1$$;
revoke all on function public.sales_order_fulfilment_version() from public,anon,authenticated;
grant execute on function public.sales_order_fulfilment_version() to service_role;
create function public.sales_order_same_unit(reference_unit text,actual_unit text) returns boolean
language sql immutable security invoker set search_path=public as $$
 select case when lower(reference_unit) in ('pcs','pc','piece','pieces') then lower(actual_unit) in ('pcs','pc','piece','pieces')
 when lower(reference_unit) in ('m','mtr','metre','meter') then lower(actual_unit) in ('m','mtr','metre','meter')
 else lower(reference_unit)=lower(actual_unit) end;
$$;
revoke all on function public.sales_order_same_unit(text,text) from public,anon,authenticated;
grant execute on function public.sales_order_same_unit(text,text) to service_role;

create function public.protect_invoiced_order_reference()
returns trigger language plpgsql security invoker set search_path=public as $$
declare original jsonb; changed jsonb;
begin
 if exists(select 1 from sales_order_invoice_links where order_id=old.id) then
  if new.customer_id is distinct from old.customer_id then raise exception 'invoiced_order_customer_locked';end if;
  for original in select value from jsonb_array_elements(old.document->'lines') where (value->>'invoiced')::numeric>0 loop
   select value into changed from jsonb_array_elements(new.document->'lines') where value->>'id'=original->>'id';
   if changed is null or changed->>'code' is distinct from original->>'code' then raise exception 'invoiced_order_reference_locked';end if;
  end loop;
 end if;
 return new;
end $$;
revoke all on function public.protect_invoiced_order_reference() from public,anon,authenticated;
create trigger protect_invoiced_order_reference before update on public.sales_orders for each row execute function public.protect_invoiced_order_reference();

-- A checkout draft may not silently become an unrelated sale to bypass its
-- remaining-demand transaction. This guard also runs under the visit row lock.
create function public.protect_sales_order_invoice_source()
returns trigger language plpgsql security invoker set search_path=public as $$
begin
 if tg_op='UPDATE' and nullif(old.document#>>'{document,h,sourceOrderId}','') is not null
  and new.document#>>'{document,h,sourceOrderId}' is distinct from old.document#>>'{document,h,sourceOrderId}'
 then raise exception 'order_invoice_source_changed';end if;
 if nullif(new.document#>>'{document,h,sourceOrderId}','') is null and exists(
  select 1 from jsonb_array_elements(coalesce(new.document#>'{document,lines}','[]')) l
  where nullif(l->>'orderMatchId','') is not null or nullif(l->>'sourceOrderLineId','') is not null)
 then raise exception 'order_invoice_source_missing';end if;
 return new;
end $$;
revoke all on function public.protect_sales_order_invoice_source() from public,anon,authenticated;
create trigger protect_sales_order_invoice_source before insert or update on public.sales_visits for each row execute function public.protect_sales_order_invoice_source();

create function public.assert_sales_order_scope(p_business uuid,p_group uuid,p_actor uuid,p_entity uuid)
returns void language plpgsql stable security invoker set search_path=public as $$
declare actor_role text;
begin
 select role into actor_role from user_profiles where user_id=p_actor and business_id=p_business;
 if actor_role is null or actor_role not in ('owner','admin','manager','sales')
  or not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business))
  or not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group)
  or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and
   (permissions->>'view'='false' or permissions->>'sales_entry'='false' or permissions->>'browse_sale_products'='false'))
  or (actor_role='sales' and not exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and permissions->>'view'='true'))
 then raise exception 'order_scope_denied' using errcode='42501';end if;
end $$;
revoke all on function public.assert_sales_order_scope(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.assert_sales_order_scope(uuid,uuid,uuid,uuid) to service_role;

create function public.sales_order_match_command(p_business uuid,p_group uuid,p_actor uuid,p_entity uuid,p_operation uuid,p_order uuid,p_revision integer,p_request jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare source sales_orders; prior sales_order_operations; matched sales_order_item_matches;
 stock inventory_units; product products; line jsonb; req jsonb; result jsonb; doc jsonb;
 qty numeric; allocated numeric; action text:=p_request->>'action';
begin
 perform assert_sales_order_scope(p_business,p_group,p_actor,p_entity);
 if p_operation is null or p_order is null or p_revision is null or p_request is null
  or action is null or action not in ('match','remove') then raise exception 'invalid_order_match';end if;
 req:=jsonb_build_object('entity',p_entity,'order',p_order,'revision',p_revision,'matching',p_request);
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,89));
 select * into prior from sales_order_operations where business_id=p_business and operation_id=p_operation;
 if found then
  if prior.actor_id<>p_actor or prior.request<>req then raise exception 'order_operation_changed';end if;
  return prior.result;
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_order::text,89));
 select * into source from sales_orders where id=p_order for update;
 if not found or source.business_id<>p_business or source.company_entity_id<>p_entity then raise exception 'order_scope_denied';end if;
 if source.status<>'open' then raise exception 'order_not_open';end if;
 if source.revision<>p_revision then raise exception 'order_revision_changed';end if;
 if action='remove' then
  select * into matched from sales_order_item_matches where id=(p_request->>'matchId')::uuid and order_id=p_order and status='active';
  if not found then raise exception 'order_match_missing';end if;
  if exists(select 1 from sales_order_invoice_lines where match_id=matched.id) then raise exception 'invoiced_order_match_locked';end if;
  update sales_order_item_matches set status='removed' where id=matched.id;
 else
  select value into line from jsonb_array_elements(source.document->'lines') where value->>'id'=p_request->>'lineId';
  if line is null then raise exception 'order_line_missing';end if;
  qty:=(p_request->>'quantity')::numeric;
  if qty is null or qty::text in ('NaN','Infinity','-Infinity') or qty<=0 or round(qty,3)<>qty then raise exception 'invalid_order_match_quantity';end if;
  if lower(line->>'unit') not in ('m','mtr','metre','meter','kg','g','l','litre') and trunc(qty)<>qty then raise exception 'whole_order_pieces_required';end if;
  select * into stock from inventory_units where id=(p_request->>'stockId')::uuid and company_entity_id=p_entity for share;
  if not found or stock.quantity<qty or stock.status is distinct from 'in_stock'
   or coalesce(stock.metadata->>'reservation','')<>'' or coalesce(stock.metadata->>'condition','')<>''
   or coalesce(stock.metadata->>'inventoryStage','')='wip' or coalesce(stock.metadata->>'ownership','')='customer'
   or not exists(select 1 from inventory_locations where id=stock.location_id and company_entity_id=p_entity)
  then raise exception 'order_match_stock_unavailable';end if;
  select * into product from products where id=stock.product_id and business_group_id=p_group and status is distinct from 'archived';
  if not found then raise exception 'order_product_outside_business';end if;
  if line->>'kind'='ready' and line->>'productId' is distinct from stock.product_id::text then raise exception 'ready_order_variant_changed';end if;
  if not sales_order_same_unit(line->>'unit',coalesce(nullif(stock.metadata->>'unit',''),nullif(product.metadata->>'unit',''),'pcs'))
  then raise exception 'order_match_unit_changed';end if;
  select coalesce(sum(quantity),0) into allocated from sales_order_item_matches where order_id=p_order and order_line_id=(line->>'id')::uuid and status='active';
  if allocated+qty>(line->>'quantity')::numeric-(line->>'cancelled')::numeric then raise exception 'order_match_exceeds_demand';end if;
  insert into sales_order_item_matches values(p_operation,p_order,(line->>'id')::uuid,p_business,p_entity,stock.product_id,stock.id,stock.location_id,qty,'active',
   jsonb_build_object('reference',line,'actual',jsonb_build_object('productId',product.id,'name',product.title,'code',coalesce((select trim(candidate) from unnest(array[product.metadata->>'business_product_code',product.internal_code,product.sku]) with ordinality codes(candidate,ordinal) where trim(coalesce(candidate,''))<>'' and trim(candidate)!~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' order by ordinal limit 1),'Code not set'),
    'stockId',stock.id,'barcode',stock.barcode,'locationId',stock.location_id,'pieceColour',coalesce(stock.metadata->>'pieceColour',p_request->>'pieceColour',''),'metadata',stock.metadata)),p_actor,now());
 end if;
 doc:=source.document||jsonb_build_object('revision',source.revision+1);
 update sales_orders set revision=source.revision+1,document=doc,updated_at=clock_timestamp() where id=p_order;
 insert into sales_order_revisions values(p_order,source.revision+1,p_operation,p_actor,action,doc,now());
 result:=jsonb_build_object('order',doc,'operation',p_operation);
 insert into sales_order_operations values(p_business,p_operation,p_actor,req,result,now());
 return result;
end $$;
revoke all on function public.sales_order_match_command(uuid,uuid,uuid,uuid,uuid,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.sales_order_match_command(uuid,uuid,uuid,uuid,uuid,uuid,integer,jsonb) to service_role;

create function public.sales_order_fulfilment_state(p_business uuid,p_group uuid,p_actor uuid,p_entity uuid,p_order uuid)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare source sales_orders; matches jsonb; invoices jsonb;
begin
 perform assert_sales_order_scope(p_business,p_group,p_actor,p_entity);
 select * into source from sales_orders where id=p_order and business_id=p_business and company_entity_id=p_entity;
 if not found then raise exception 'order_scope_denied';end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'lineId',m.order_line_id,'productId',m.product_id,
  'stockId',m.stock_id,'locationId',m.location_id,'location',coalesce(to_jsonb(loc)->>'name','Godown'),
  'quantity',m.quantity,'invoiced',coalesce(used.quantity,0),'snapshot',m.snapshot,
  'available',least(greatest(0,m.quantity-coalesce(used.quantity,0)),greatest(0,(requested.line->>'quantity')::numeric-(requested.line->>'invoiced')::numeric-(requested.line->>'cancelled')::numeric),case when source.status='open' and s.company_entity_id=p_entity and s.location_id=m.location_id and s.status='in_stock'
   and coalesce(s.metadata->>'reservation','')='' and coalesce(s.metadata->>'condition','')=''
   and coalesce(s.metadata->>'inventoryStage','')<>'wip' and coalesce(s.metadata->>'ownership','')<>'customer'
   then greatest(0,s.quantity) else 0 end)) order by m.created_at,m.id),'[]') into matches
 from sales_order_item_matches m join inventory_units s on s.id=m.stock_id join inventory_locations loc on loc.id=m.location_id
 left join lateral(select value line from jsonb_array_elements(source.document->'lines') where value->>'id'=m.order_line_id::text) requested on true
 left join lateral(select sum(quantity) quantity from sales_order_invoice_lines where match_id=m.id) used on true
 where m.order_id=p_order and m.status='active';
 select coalesce(jsonb_agg(jsonb_build_object('id',v.id,'reference',coalesce(nullif(v.document#>>'{document,h,issued_invoice_number}',''),'Invoice'),
  'total',v.total,'paid',v.paid,'createdAt',x.created_at,
  'items',coalesce((select jsonb_agg(jsonb_build_object('id',l.invoice_line_id,'lineId',l.order_line_id,'quantity',l.quantity,
   'unit',l.snapshot#>>'{reference,unit}','name',l.snapshot#>>'{reference,name}','code',l.snapshot#>>'{actual,code}',
   'kind',l.snapshot#>>'{reference,kind}') order by l.invoice_line_id) from sales_order_invoice_lines l where l.visit_id=x.visit_id),'[]')) order by x.created_at),'[]') into invoices
 from sales_order_invoice_links x join sales_visits v on v.id=x.visit_id where x.order_id=p_order;
 return jsonb_build_object('version',1,'matches',matches,'invoices',invoices);
end $$;
revoke all on function public.sales_order_fulfilment_state(uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.sales_order_fulfilment_state(uuid,uuid,uuid,uuid,uuid) to service_role;

-- Keep the installed tax/numbering/payment/allocation implementation intact.
-- The wrapper makes invoice issue and remaining demand one atomic operation.
alter function public.sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean) rename to sales_visit_command_before_order_fulfilment;
create function public.sales_visit_command(p_business uuid,p_group uuid,p_actor uuid,p_id uuid,p_revision integer,p_event uuid,p_action text,p_document jsonb,p_payload jsonb,p_financial jsonb,p_demo boolean)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare source_id uuid:=nullif(p_document#>>'{document,h,sourceOrderId}','')::uuid;
 source sales_orders; prior sales_order_invoice_links; matched sales_order_item_matches;
 line jsonb; requested jsonb; updated_lines jsonb:='[]'; doc jsonb; result jsonb; req jsonb;
 qty numeric; committed numeric; remaining numeric; linked integer:=0; status_now text;
begin
 if p_action is distinct from 'confirm' or source_id is null then
  return sales_visit_command_before_order_fulfilment(p_business,p_group,p_actor,p_id,p_revision,p_event,p_action,p_document,p_payload,p_financial,p_demo);
 end if;
 perform assert_sales_order_scope(p_business,p_group,p_actor,(p_document#>>'{document,h,company_entity_id}')::uuid);
 req:=jsonb_build_object('document',p_document,'payload',p_payload,'financial',p_financial,'revision',p_revision,'demo',p_demo);
 perform pg_advisory_xact_lock(hashtextextended(source_id::text,89));
 select * into prior from sales_order_invoice_links where event_id=p_event;
 if found then
  if prior.business_id<>p_business or prior.actor_id<>p_actor or prior.order_id<>source_id or prior.visit_id<>p_id or prior.request<>req then raise exception 'order_operation_changed';end if;
  return prior.result;
 end if;
 select * into source from sales_orders where id=source_id for update;
 if not found or source.business_id<>p_business or source.company_entity_id::text is distinct from p_document#>>'{document,h,company_entity_id}'
  or source.customer_id::text is distinct from p_document#>>'{document,h,party}' then raise exception 'order_scope_denied';end if;
 if source.status<>'open' then raise exception 'order_not_open';end if;
 if source.revision is distinct from (p_document#>>'{document,h,sourceOrderRevision}')::integer then raise exception 'order_revision_changed';end if;
 for line in select value from jsonb_array_elements(p_document#>'{document,lines}') loop
  if nullif(line->>'sourceOrderLineId','') is null and nullif(line->>'orderMatchId','') is null then continue;end if;
  linked:=linked+1;
  select * into matched from sales_order_item_matches where id=(line->>'orderMatchId')::uuid and order_id=source_id and status='active';
  if not found or matched.order_line_id::text is distinct from line->>'sourceOrderLineId'
   or matched.product_id::text is distinct from line->>'pid' or matched.stock_id::text is distinct from line->>'stockId'
   or matched.location_id::text is distinct from p_document#>>'{document,h,godown}' then raise exception 'order_invoice_match_changed';end if;
  select value into requested from jsonb_array_elements(source.document->'lines') where value->>'id'=matched.order_line_id::text;
  if requested is null or not sales_order_same_unit(requested->>'unit',line->>'unit') then raise exception 'order_invoice_unit_changed';end if;
  qty:=(line->>'qty')::numeric;
  if qty is null or qty<=0 or qty::text in ('NaN','Infinity','-Infinity') or round(qty,3)<>qty then raise exception 'invalid_order_invoice_quantity';end if;
  if lower(requested->>'unit') not in ('m','mtr','metre','meter','kg','g','l','litre') and trunc(qty)<>qty then raise exception 'whole_order_pieces_required';end if;
  select coalesce(sum(quantity),0) into committed from sales_order_invoice_lines where match_id=matched.id;
  select sum((l->>'qty')::numeric) into qty from jsonb_array_elements(p_document#>'{document,lines}') l where l->>'orderMatchId'=matched.id::text;
  if qty+committed>matched.quantity then raise exception 'order_invoice_exceeds_match';end if;
  select sum((l->>'qty')::numeric) into qty from jsonb_array_elements(p_document#>'{document,lines}') l where l->>'sourceOrderLineId'=matched.order_line_id::text;
  if qty>(requested->>'quantity')::numeric-(requested->>'invoiced')::numeric-(requested->>'cancelled')::numeric then raise exception 'order_invoice_exceeds_remaining';end if;
 end loop;
 if linked=0 then raise exception 'select_order_invoice_items';end if;
 result:=sales_visit_command_before_order_fulfilment(p_business,p_group,p_actor,p_id,p_revision,p_event,p_action,p_document,p_payload,p_financial,p_demo);
 for line in select value from jsonb_array_elements(p_document#>'{document,lines}') where nullif(value->>'sourceOrderLineId','') is not null loop
  select * into matched from sales_order_item_matches where id=(line->>'orderMatchId')::uuid;
  insert into sales_order_invoice_lines values(p_id,(line->>'id')::uuid,source_id,(line->>'sourceOrderLineId')::uuid,matched.id,(line->>'qty')::numeric,matched.snapshot);
 end loop;
 for requested in select value from jsonb_array_elements(source.document->'lines') loop
  select coalesce(sum((l->>'qty')::numeric),0) into qty from jsonb_array_elements(p_document#>'{document,lines}') l where l->>'sourceOrderLineId'=requested->>'id';
  updated_lines:=updated_lines||jsonb_build_array(requested||jsonb_build_object('invoiced',(requested->>'invoiced')::numeric+qty));
 end loop;
 select sum((l->>'quantity')::numeric-(l->>'invoiced')::numeric-(l->>'cancelled')::numeric) into remaining from jsonb_array_elements(updated_lines) l;
 status_now:=case when remaining=0 then 'completed' else 'open' end;
 doc:=source.document||jsonb_build_object('revision',source.revision+1,'status',status_now,'lines',updated_lines);
 update sales_orders set revision=source.revision+1,status=status_now,document=doc,updated_at=clock_timestamp() where id=source_id;
 insert into sales_order_revisions values(source_id,source.revision+1,p_event,p_actor,'invoice',doc,now());
 insert into sales_order_invoice_links values(p_event,source_id,p_id,p_business,p_actor,req,result,now());
 return result;
end $$;
revoke all on function public.sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean) to service_role;
notify pgrst,'reload schema';
commit;
