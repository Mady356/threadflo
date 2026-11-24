begin;
-- SO demand is unchanged until an explicit operation. No historical orders,
-- reservations, invoices or receipt lineage are inferred/backfilled.
alter table public.sales_orders add column delivery_preference text not null default 'together' check(delivery_preference in ('together','partial'));
alter table public.sales_orders add column fulfilment_revision integer not null default 0;
create table public.sales_order_fulfilment_operations(
 id uuid primary key,business_id uuid not null references public.businesses(id),order_id uuid not null references public.sales_orders(id),
 actor_id uuid not null,request jsonb not null,result jsonb not null,created_at timestamptz not null default now()
);
create table public.sales_order_reservations(
 id uuid primary key,business_id uuid not null references public.businesses(id),company_entity_id uuid not null references public.company_entities(id),
 order_id uuid not null references public.sales_orders(id),line_id uuid not null,stock_id uuid not null references public.inventory_units(id),
 quantity numeric not null check(quantity>0),source_snapshot jsonb not null,created_by uuid not null,created_at timestamptz not null default now(),
 status text not null default 'held' check(status in ('held','released','invoiced')),settled_event uuid
);
create unique index sales_order_reserved_piece on public.sales_order_reservations(stock_id) where status='held';
create index sales_order_reservation_source on public.sales_order_reservations(order_id,line_id,status);
create table public.sales_order_source_matches(
 id uuid primary key references public.sales_order_fulfilment_operations(id) deferrable initially deferred,
 business_id uuid not null references public.businesses(id),company_entity_id uuid not null references public.company_entities(id),
 order_id uuid not null references public.sales_orders(id),line_id uuid not null,order_revision integer not null,
 stock_id uuid not null references public.inventory_units(id),purchase_id uuid not null references public.purchase_entries(id),
 purchase_line_id uuid not null references public.purchase_line_items(id),source_snapshot jsonb not null,actual_snapshot jsonb not null,
 created_by uuid not null,created_at timestamptz not null default now(),unique(order_id,line_id,stock_id)
);
create index sales_order_source_actual on public.sales_order_source_matches(stock_id,order_id,line_id);
create table public.sales_order_invoice_allocations(
 invoice_line_id uuid primary key references public.sales_visit_lines(id),event_id uuid not null references public.sales_visit_events(id),
 business_id uuid not null references public.businesses(id),company_entity_id uuid not null references public.company_entities(id),
 order_id uuid not null references public.sales_orders(id),line_id uuid not null,order_revision integer not null,
 visit_id uuid not null references public.sales_visits(id),quantity numeric not null check(quantity>0),source_snapshot jsonb not null,
 actual_snapshot jsonb not null,created_at timestamptz not null default now()
);
create index sales_order_invoice_source on public.sales_order_invoice_allocations(order_id,line_id);
create table public.sales_order_advances(
 id uuid primary key references public.sales_order_fulfilment_operations(id) deferrable initially deferred,
 business_id uuid not null references public.businesses(id),company_entity_id uuid not null references public.company_entities(id),
 order_id uuid not null references public.sales_orders(id),customer_id uuid not null references public.customers(id),
 amount numeric(14,2) not null check(amount>0),method text not null check(method in ('Cash','UPI','Bank transfer','Card')),
 payment_reference text not null,accounting_date date not null,created_by uuid not null,created_at timestamptz not null default now()
);
create table public.sales_order_advance_allocations(
 id uuid primary key,advance_id uuid not null references public.sales_order_advances(id),visit_id uuid not null references public.sales_visits(id),
 event_id uuid not null references public.sales_visit_events(id),amount numeric(14,2) not null check(amount>0),created_at timestamptz not null default now(),unique(advance_id,event_id)
);
create index sales_order_advance_source on public.sales_order_advances(order_id);
create index sales_order_advance_used on public.sales_order_advance_allocations(advance_id);
alter table public.sales_receipts drop constraint sales_receipts_mode_check;
alter table public.sales_receipts add constraint sales_receipts_mode_check check(mode in ('Cash','UPI','Card','Bank transfer','Return credit','Refund','Advance applied'));
do $$declare t text;begin foreach t in array array['sales_order_fulfilment_operations','sales_order_reservations','sales_order_invoice_allocations','sales_order_source_matches'] loop
 execute format('alter table public.%I enable row level security',t);execute format('revoke all on public.%I from public,anon,authenticated',t);
 execute format('grant select,insert on public.%I to service_role',t);
end loop;end $$;
grant update(status,settled_event) on public.sales_order_reservations to service_role;

create function public.sales_v2_order_fulfilment(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_order uuid)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare source sales_orders;reservations jsonb;invoices jsonb;pieces jsonb;advances jsonb;advance_usage jsonb;
begin
 perform customer_master_scope(p_business,p_group,p_entity,p_actor);
 select * into source from sales_orders where id=p_order and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity;
 if not found then raise exception 'order_scope_denied';end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'line_id',r.line_id,'stock_id',r.stock_id,'quantity',r.quantity,'status',r.status)),'[]') into reservations from sales_order_reservations r where r.order_id=p_order and r.status='held';
 select coalesce(jsonb_agg(jsonb_build_object('visitId',a.visit_id,'lineId',a.line_id,'quantity',a.quantity,'invoiceLineId',a.invoice_line_id,'actual',a.actual_snapshot,'reference',s.invoice_number)),'[]') into invoices
 from sales_order_invoice_allocations a join sales_visits v on v.id=a.visit_id join sale_entries s on s.id=v.sale_id where a.order_id=p_order;
 -- Strict Sales DTO: no stock cost, private worker rates or internal metadata.
 select coalesce(jsonb_agg(to_jsonb(row) order by row.id),'[]') into pieces from (
  select u.id,u.product_id,u.location_id,u.barcode,u.quantity,u.status,coalesce(u.metadata->>'pieceColour','') colour,
   coalesce((u.metadata->>'pieceRevision')::integer,0) revision,coalesce(u.metadata->>'pieceSize',u.metadata->>'size','') size,
   coalesce(u.metadata->>'salesOrderLine',(select m.line_id::text from sales_order_source_matches m where m.order_id=p_order and m.stock_id=u.id order by m.created_at desc limit 1)) allocated_line,
   p.title name,coalesce(p.internal_code,p.sku,'') code
  from inventory_units u join products p on p.id=u.product_id and p.business_group_id=p_group
  where u.company_entity_id=p_entity and u.quantity>0 and coalesce(u.metadata->>'condition','')=''
   and coalesce(u.metadata->>'inventoryStage','')<>'wip' and coalesce(u.metadata->>'ownership','')<>'customer'
   and ((u.status='in_stock' and coalesce(u.metadata->>'reservation','')='') or (u.status='reserved' and u.metadata->>'salesOrder'=p_order::text))
   and (u.metadata->>'salesOrder'=p_order::text or exists(select 1 from sales_order_source_matches m where m.order_id=p_order and m.stock_id=u.id)
    or exists(select 1 from jsonb_array_elements(source.document->'lines') l where l->>'productId'=u.product_id::text))
  order by u.id limit 201
 ) row;
 select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'amount',a.amount,'remaining',a.amount-coalesce((select sum(x.amount) from sales_order_advance_allocations x where x.advance_id=a.id),0),'method',a.method,'reference',a.payment_reference,'date',a.accounting_date)),'[]') into advances from sales_order_advances a where a.order_id=p_order;
 select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'advanceId',x.advance_id,'visitId',x.visit_id,'amount',x.amount,'reference',s.invoice_number,'date',v.document#>>'{document,h,date}') order by x.created_at,x.id),'[]') into advance_usage
 from sales_order_advance_allocations x join sales_order_advances a on a.id=x.advance_id join sales_visits v on v.id=x.visit_id join sale_entries s on s.id=v.sale_id where a.order_id=p_order;
 return jsonb_build_object('version',1,'order',source.document,'preference',source.delivery_preference,'revision',source.fulfilment_revision,'reservations',reservations,'invoices',invoices,'pieces',pieces,'hasMore',jsonb_array_length(pieces)>200,'advances',advances,'advanceUsage',advance_usage);
end $$;

create function public.sales_v2_purchase_candidates(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_order uuid,p_line uuid)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare source sales_orders;items jsonb;
begin
 perform customer_master_scope(p_business,p_group,p_entity,p_actor);
 select * into source from sales_orders where id=p_order and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity and status='open';
 if not found or not exists(select 1 from jsonb_array_elements(source.document->'lines') l where l->>'id'=p_line::text and l->>'kind'='custom' and l->>'fulfilment'='Source') then raise exception 'source_demand_required';end if;
 select coalesce(jsonb_agg(to_jsonb(row) order by row.id),'[]') into items from (
  select u.id,u.product_id,u.location_id,u.barcode,u.quantity,coalesce(u.metadata->>'pieceColour','') colour,
   coalesce((u.metadata->>'pieceRevision')::integer,0) revision,p.title name,coalesce(p.internal_code,p.sku,'') code
  from inventory_units u join products p on p.id=u.product_id and p.business_group_id=p_group
  join purchase_line_items l on l.id::text=u.metadata->>'purchaseLineId' and l.product_id=u.product_id
  join purchase_entries e on e.id=l.purchase_entry_id and e.id::text=u.metadata->>'purchaseId' and e.company_entity_id=p_entity and e.business_group_id=p_group
  join purchase_invoice_receipts r on r.purchase_id=e.id and r.business_id=p_business and r.stage in ('received','posted')
  where u.company_entity_id=p_entity and u.status='in_stock' and u.quantity>0 and coalesce(u.metadata->>'condition','')=''
   and coalesce(u.metadata->>'reservation','')='' and coalesce(u.metadata->>'ownership','')<>'customer' and coalesce(u.metadata->>'inventoryStage','')<>'wip'
   and not exists(select 1 from sales_order_source_matches m join sales_orders o on o.id=m.order_id where m.stock_id=u.id and o.status='open')
  order by u.id limit 101
 ) row;
 return jsonb_build_object('version',1,'pieces',items,'hasMore',jsonb_array_length(items)>100);
end $$;

create function public.sales_v2_fulfilment_command(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_order uuid,p_operation uuid,p_request jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare source sales_orders;previous sales_order_fulfilment_operations;request jsonb;choice jsonb;line jsonb;stock inventory_units;reservation sales_order_reservations;open_qty numeric;held numeric;result jsonb;
begin
 perform customer_master_scope(p_business,p_group,p_entity,p_actor);
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin','manager','sales')) then raise exception 'sales_scope_denied';end if;
 if p_operation is null then raise exception 'operation_identity_required';end if;
 request:=jsonb_build_object('entity',p_entity,'order',p_order,'request',p_request);
 perform pg_advisory_xact_lock(hashtextextended(p_operation::text,89));
 select * into previous from sales_order_fulfilment_operations where id=p_operation;
 if found then
  if previous.business_id<>p_business or previous.actor_id<>p_actor or previous.request is distinct from request then raise exception 'operation_payload_changed';end if;return previous.result;
 end if;
 select * into source from sales_orders where id=p_order and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity and status='open' for update;
 if not found then raise exception 'order_not_open';end if;
 if source.revision is distinct from (p_request->>'orderRevision')::integer or source.fulfilment_revision is distinct from (p_request->>'revision')::integer then raise exception 'order_revision_changed';end if;
 if p_request->>'action'='preference' then
  if p_request->>'preference' is null or p_request->>'preference' not in ('together','partial') then raise exception 'invalid_delivery_preference';end if;
  update sales_orders set delivery_preference=p_request->>'preference',fulfilment_revision=fulfilment_revision+1 where id=p_order;
 elsif p_request->>'action'='reserve' then
  if jsonb_typeof(p_request->'pieces') is distinct from 'array' or jsonb_array_length(p_request->'pieces') not between 1 and 100
   or (select count(distinct value->>'stockId') from jsonb_array_elements(p_request->'pieces'))<>jsonb_array_length(p_request->'pieces') then raise exception 'exact_reservation_pieces_required';end if;
  for choice in select value from jsonb_array_elements(p_request->'pieces') order by value->>'stockId' loop
   select value into line from jsonb_array_elements(source.document->'lines') l where l->>'id'=choice->>'lineId';
   if not found then raise exception 'wrong_order_line';end if;
   select * into stock from inventory_units where id=(choice->>'stockId')::uuid and company_entity_id=p_entity for update;
   if not found or stock.quantity<=0 or stock.quantity is distinct from (choice->>'quantity')::numeric
    or stock.metadata->>'ownership'='customer' or stock.metadata->>'inventoryStage'='wip' or coalesce(stock.metadata->>'condition','')<>''
    or stock.barcode is distinct from nullif(choice->>'barcode','') or coalesce((stock.metadata->>'pieceRevision')::integer,0) is distinct from (choice->>'revision')::integer
    or not ((stock.status='in_stock' and coalesce(stock.metadata->>'reservation','')='') or (stock.status='reserved' and stock.metadata->>'salesOrder'=p_order::text and stock.metadata->>'salesOrderLine'=line->>'id')) then raise exception 'exact_piece_changed_or_reserved';end if;
   if line->>'kind'='ready' and line->>'productId' is distinct from stock.product_id::text then raise exception 'wrong_order_article';end if;
   if line->>'kind'='ready' and ((nullif(btrim(line->>'colour'),'') is not null and lower(btrim(line->>'colour'))<>lower(btrim(coalesce(stock.metadata->>'pieceColour',''))))
    or (nullif(btrim(line->>'size'),'') is not null and lower(btrim(line->>'size'))<>lower(btrim(coalesce(stock.metadata->>'pieceSize',stock.metadata->>'size',''))))) then raise exception 'wrong_order_variant';end if;
   if line->>'kind'='custom' and not (coalesce((stock.metadata->>'salesOrder'=p_order::text and stock.metadata->>'salesOrderLine'=line->>'id'),false)
    or exists(select 1 from sales_order_source_matches m where m.order_id=p_order and m.line_id=(line->>'id')::uuid and m.stock_id=stock.id)) then raise exception 'custom_source_match_required';end if;
   open_qty:=(line->>'quantity')::numeric-(line->>'invoiced')::numeric-(line->>'cancelled')::numeric;
   select coalesce(sum(quantity),0) into held from sales_order_reservations where order_id=p_order and line_id=(line->>'id')::uuid and status='held';
   if stock.quantity+held>open_qty then raise exception 'order_quantity_already_held';end if;
   insert into sales_order_reservations(id,business_id,company_entity_id,order_id,line_id,stock_id,quantity,source_snapshot,created_by)
   values(md5(p_operation::text||stock.id::text)::uuid,p_business,p_entity,p_order,(line->>'id')::uuid,stock.id,stock.quantity,to_jsonb(stock)-'cost_price',p_actor);
   update inventory_units set status='reserved',metadata=coalesce(metadata,'{}')||jsonb_build_object('reservation','SO:'||p_order::text,'salesOrder',p_order,'salesOrderLine',line->>'id'),updated_at=now() where id=stock.id;
  end loop;
  update sales_orders set fulfilment_revision=fulfilment_revision+1 where id=p_order;
 elsif p_request->>'action'='matchPurchase' then
  select value into line from jsonb_array_elements(source.document->'lines') l where l->>'id'=p_request->>'lineId';
  if not found or line->>'kind'<>'custom' or line->>'fulfilment'<>'Source' or (line->>'quantity')::numeric<=(line->>'invoiced')::numeric+(line->>'cancelled')::numeric then raise exception 'source_demand_required';end if;
  if p_request->>'acknowledged' is distinct from 'true' then raise exception 'confirm_reference_to_actual_article';end if;
  select * into stock from inventory_units where id=(p_request->>'stockId')::uuid and company_entity_id=p_entity for update;
  if not found or stock.quantity<=0 or stock.status<>'in_stock' or coalesce(stock.metadata->>'reservation','')<>'' or coalesce(stock.metadata->>'condition','')<>''
   or stock.metadata->>'ownership'='customer' or stock.metadata->>'inventoryStage'='wip' or stock.barcode is distinct from nullif(p_request->>'barcode','')
   or coalesce((stock.metadata->>'pieceRevision')::integer,0) is distinct from (p_request->>'stockRevision')::integer then raise exception 'exact_source_piece_changed';end if;
  if not exists(select 1 from purchase_entries p join purchase_line_items l on l.purchase_entry_id=p.id
   join purchase_invoice_receipts r on r.purchase_id=p.id and r.business_id=p_business
   where p.id::text=stock.metadata->>'purchaseId' and l.id::text=stock.metadata->>'purchaseLineId' and l.product_id=stock.product_id
    and p.company_entity_id=p_entity and p.business_group_id=p_group and r.stage in ('received','posted')) then raise exception 'physical_purchase_receipt_required';end if;
  if exists(select 1 from sales_order_source_matches m join sales_orders o on o.id=m.order_id where m.stock_id=stock.id and o.status='open') then raise exception 'source_piece_already_matched';end if;
  insert into sales_order_source_matches(id,business_id,company_entity_id,order_id,line_id,order_revision,stock_id,purchase_id,purchase_line_id,source_snapshot,actual_snapshot,created_by)
  values(p_operation,p_business,p_entity,p_order,(line->>'id')::uuid,source.revision,stock.id,(stock.metadata->>'purchaseId')::uuid,(stock.metadata->>'purchaseLineId')::uuid,line,
   jsonb_build_object('stockId',stock.id,'productId',stock.product_id,'barcode',stock.barcode,'location',stock.location_id,'colour',stock.metadata->>'pieceColour','revision',stock.metadata->>'pieceRevision'),p_actor);
  update sales_orders set fulfilment_revision=fulfilment_revision+1 where id=p_order;
 elsif p_request->>'action'='release' then
  for reservation in select r.* from sales_order_reservations r where r.order_id=p_order and r.status='held' order by r.stock_id for update loop
   perform 1 from inventory_units where id=reservation.stock_id for update;
   update inventory_units set status=reservation.source_snapshot->>'status',metadata=reservation.source_snapshot->'metadata',updated_at=now() where id=reservation.stock_id and status='reserved' and metadata->>'reservation'='SO:'||p_order::text;
   update sales_order_reservations set status='released',settled_event=p_operation where id=reservation.id;
  end loop;
  update sales_orders set fulfilment_revision=fulfilment_revision+1 where id=p_order;
 elsif p_request->>'action'='advance' then
  if p_request->>'received' is distinct from 'true' or coalesce(p_request->>'amount','')!~'^[0-9]+(\.[0-9]{1,2})?$' or (p_request->>'amount')::numeric<=0 or (p_request->>'amount')::numeric>9999999999.99
   or p_request->>'method' is null or p_request->>'method' not in ('Cash','UPI','Bank transfer','Card') or length(trim(coalesce(p_request->>'reference',''))) not between 1 and 200
   or (p_request->>'date')::date is null or (p_request->>'date')::date>(now() at time zone 'Asia/Kolkata')::date
   or (p_request->>'date')::date<source.created_at::date then raise exception 'verify_actual_advance_receipt';end if;
  insert into sales_order_advances(id,business_id,company_entity_id,order_id,customer_id,amount,method,payment_reference,accounting_date,created_by)
  values(p_operation,p_business,p_entity,p_order,source.customer_id,(p_request->>'amount')::numeric,p_request->>'method',trim(p_request->>'reference'),(p_request->>'date')::date,p_actor);
  insert into accounting_transactions(business_group_id,company_entity_id,transaction_type,related_entity_type,related_entity_id,transaction_date,amount,export_status,gst_fields)
  values(p_group,p_entity,'customer_advance','sales_order_advance',p_operation,(p_request->>'date')::date,(p_request->>'amount')::numeric,'not_exported',jsonb_build_object('order',p_order,'customer',source.customer_id,'method',p_request->>'method','reference',p_request->>'reference','verification','staff_recorded'));
  update sales_orders set fulfilment_revision=fulfilment_revision+1 where id=p_order;
 else raise exception 'invalid_fulfilment_action';end if;
 result:=sales_v2_order_fulfilment(p_business,p_group,p_entity,p_actor,p_order);
 insert into sales_order_fulfilment_operations values(p_operation,p_business,p_order,p_actor,request,result,now());return result;
end $$;

-- Order -> exact stock -> invoice allocation are one transaction, never UI
-- counters. Preserve original source/spec snapshot and actual article identity.
alter function public.sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean) rename to sales_visit_before_v2_fulfilment;
create function public.sales_visit_command(p_business uuid,p_group uuid,p_actor uuid,p_id uuid,p_revision integer,p_event uuid,p_action text,p_document jsonb,p_payload jsonb,p_financial jsonb,p_demo boolean)
returns jsonb language plpgsql security definer set search_path=public as $$
declare entity uuid;source sales_orders;selected_order uuid;previous sales_visit_events;item jsonb;demand jsonb;actual inventory_units;chosen numeric;remaining numeric;result jsonb;new_lines jsonb;advance sales_order_advances;claim jsonb;advance_total numeric:=0;
begin
 entity:=coalesce(nullif(p_document#>>'{document,h,company_entity_id}','')::uuid,(select company_entity_id from sales_visits where id=p_id and business_id=p_business));
 perform customer_master_scope(p_business,p_group,entity,p_actor);
 if p_action<>'confirm' then return sales_visit_before_v2_fulfilment(p_business,p_group,p_actor,p_id,p_revision,p_event,p_action,p_document,p_payload,p_financial,p_demo);end if;
 perform pg_advisory_xact_lock(hashtextextended(p_event::text,34));
 select * into previous from sales_visit_events where id=p_event;
 if found then
  if previous.business_id<>p_business or previous.visit_id<>p_id or previous.actor_id<>p_actor or previous.request_hash is distinct from p_payload->>'requestHash' then raise exception 'operation_payload_changed';end if;return previous.result_snapshot;
 end if;
 p_payload:=p_payload-'advanceAmount';
 if jsonb_array_length(coalesce(p_document->'advanceAllocations','[]'))>0 then
  if jsonb_array_length(p_document->'advanceAllocations')>100 or (select count(distinct value->>'id') from jsonb_array_elements(p_document->'advanceAllocations'))<>jsonb_array_length(p_document->'advanceAllocations') then raise exception 'duplicate_advance_allocation';end if;
  for claim in select value from jsonb_array_elements(p_document->'advanceAllocations') order by value->>'id' loop
   select * into advance from sales_order_advances where id=(claim->>'id')::uuid and business_id=p_business and company_entity_id=entity and customer_id::text=p_document#>>'{document,h,party}' for update;
   if not found or advance.accounting_date>(p_document#>>'{document,h,date}')::date or not exists(select 1 from jsonb_array_elements(p_document#>'{document,lines}') l where l->>'sourceSalesOrderId'=advance.order_id::text) then raise exception 'advance_source_customer_mismatch';end if;
   chosen:=(claim->>'amount')::numeric;select advance.amount-coalesce(sum(amount),0) into remaining from sales_order_advance_allocations where advance_id=advance.id;
   if chosen is null or chosen<=0 or chosen<>round(chosen,2) or chosen>remaining then raise exception 'advance_already_applied';end if;advance_total:=advance_total+chosen;
  end loop;
  if advance_total>(p_financial->>'net')::numeric then raise exception 'advance_exceeds_invoice';end if;
  p_payload:=p_payload||jsonb_build_object('advanceAmount',advance_total);
 end if;
 for selected_order in select distinct (value->>'sourceSalesOrderId')::uuid from jsonb_array_elements(p_document#>'{document,lines}') where nullif(value->>'sourceSalesOrderId','') is not null order by 1 loop
  select * into source from sales_orders where id=selected_order and business_id=p_business and business_group_id=p_group and company_entity_id=entity and status='open' for update;
  if not found or source.customer_id::text is distinct from p_document#>>'{document,h,party}' then raise exception 'order_customer_or_scope_changed';end if;
  if exists(select 1 from jsonb_array_elements(p_document#>'{document,lines}') l where l->>'sourceSalesOrderId'=selected_order::text and (l->>'sourceSalesOrderRevision')::integer is distinct from source.revision) then raise exception 'order_revision_changed';end if;
  for demand in select value from jsonb_array_elements(source.document->'lines') loop
   select coalesce(sum((l->>'qty')::numeric),0) into chosen from jsonb_array_elements(p_document#>'{document,lines}') l where l->>'sourceSalesOrderId'=selected_order::text and l->>'sourceSalesOrderLineId'=demand->>'id';
   remaining:=(demand->>'quantity')::numeric-(demand->>'invoiced')::numeric-(demand->>'cancelled')::numeric;
   if chosen>remaining or (source.delivery_preference='together' and chosen<>remaining) then raise exception 'order_delivery_or_quantity_changed';end if;
  end loop;
 end loop;
 for item in select value from jsonb_array_elements(p_document#>'{document,lines}') where nullif(value->>'sourceSalesOrderId','') is not null order by value->>'stockId' loop
  select * into source from sales_orders where id=(item->>'sourceSalesOrderId')::uuid;
  select value into demand from jsonb_array_elements(source.document->'lines') where value->>'id'=item->>'sourceSalesOrderLineId';
  if not found or (item->>'qty')::numeric<=0 or demand->>'unit' is distinct from item->>'unit' then raise exception 'wrong_order_line';end if;
  select * into actual from inventory_units where id=(item->>'stockId')::uuid and product_id=(item->>'pid')::uuid and company_entity_id=entity and location_id=(p_document#>>'{document,h,godown}')::uuid for update;
  if not found or actual.quantity<(item->>'qty')::numeric or coalesce(actual.metadata->>'condition','')<>'' or actual.metadata->>'ownership'='customer' or actual.metadata->>'inventoryStage'='wip'
   or actual.barcode is distinct from nullif(item->>'stockBarcode','') then raise exception 'exact_order_piece_changed';end if;
  if demand->>'kind'='ready' and demand->>'productId' is distinct from item->>'pid' then raise exception 'wrong_order_article';end if;
  if demand->>'kind'='ready' and ((nullif(btrim(demand->>'colour'),'') is not null and lower(btrim(demand->>'colour'))<>lower(btrim(coalesce(actual.metadata->>'pieceColour',''))))
   or (nullif(btrim(demand->>'size'),'') is not null and lower(btrim(demand->>'size'))<>lower(btrim(coalesce(actual.metadata->>'pieceSize',actual.metadata->>'size',''))))) then raise exception 'wrong_order_variant';end if;
  if demand->>'kind'='custom' and demand->>'fulfilment'='Make' and (actual.metadata->>'salesOrder' is distinct from source.id::text or actual.metadata->>'salesOrderLine' is distinct from demand->>'id' or actual.metadata->>'receiptId' is null) then raise exception 'custom_physical_receipt_match_required';end if;
  if demand->>'kind'='custom' and demand->>'fulfilment'='Source' and not exists(select 1 from sales_order_source_matches m
   join purchase_invoice_receipts r on r.purchase_id=m.purchase_id and r.business_id=p_business
   join purchase_line_items l on l.id=m.purchase_line_id and l.purchase_entry_id=m.purchase_id and l.product_id=actual.product_id
   where m.order_id=source.id and m.line_id=(demand->>'id')::uuid and m.stock_id=actual.id and m.company_entity_id=entity and r.stage in ('received','posted')) then raise exception 'purchase_source_match_required';end if;
  if demand->>'kind'='custom' and demand->>'fulfilment'='Later' then raise exception 'choose_make_or_source_before_invoice';end if;
  if demand->>'kind'='custom' and demand->>'fulfilment'='Make' and not exists(
   select 1 from job_receive_records r join production_jobs j on j.id=r.job_id
   join production_plan_allocations a on a.production_order_id::text=actual.metadata->>'productionOrder' and a.production_item_id::text=actual.metadata->>'productionOrderItem'
   where r.id::text=actual.metadata->>'receiptId' and j.id::text=actual.metadata->>'productionJob' and j.company_entity_id=entity
    and a.sales_order_id=source.id and a.sales_order_line_id=(demand->>'id')::uuid
    and exists(select 1 from jsonb_array_elements(r.workspace_lines) o where o->>'id'=actual.metadata->>'outputId' and o->>'productId'=actual.product_id::text and o->>'orderItemId'=a.production_item_id::text)
  ) then raise exception 'production_receipt_lineage_required';end if;
  if demand->>'kind'='custom' and item->>'sourceMatchAcknowledged' is distinct from 'true' then raise exception 'confirm_reference_to_actual_article';end if;
  if actual.status='reserved' and actual.metadata->>'salesOrder'=source.id::text and actual.metadata->>'salesOrderLine'=demand->>'id' then
   update inventory_units set status='in_stock',metadata=metadata-'reservation' where id=actual.id;
  elsif actual.status<>'in_stock' or coalesce(actual.metadata->>'reservation','')<>'' then raise exception 'order_piece_reserved_elsewhere';end if;
  if item->>'handover'='Take now' then raise exception 'order_handover_must_be_separate';end if;
 end loop;
 result:=sales_visit_before_v2_fulfilment(p_business,p_group,p_actor,p_id,p_revision,p_event,p_action,p_document,p_payload,p_financial,p_demo);
 if advance_total>0 then
  for claim in select value from jsonb_array_elements(p_document->'advanceAllocations') loop
   insert into sales_order_advance_allocations(id,advance_id,visit_id,event_id,amount) values(md5(p_event::text||':'||(claim->>'id'))::uuid,(claim->>'id')::uuid,p_id,p_event,(claim->>'amount')::numeric);
  end loop;
  insert into sales_receipts(visit_id,event_id,amount,mode,status) values(p_id,p_event,advance_total,'Advance applied','allocated');
 end if;
 for selected_order in select distinct (value->>'sourceSalesOrderId')::uuid from jsonb_array_elements(p_document#>'{document,lines}') where nullif(value->>'sourceSalesOrderId','') is not null order by 1 loop
  select * into source from sales_orders where id=selected_order;
  for item in select value from jsonb_array_elements(p_document#>'{document,lines}') where value->>'sourceSalesOrderId'=selected_order::text loop
   select value into demand from jsonb_array_elements(source.document->'lines') where value->>'id'=item->>'sourceSalesOrderLineId';
   insert into sales_order_invoice_allocations(invoice_line_id,event_id,business_id,company_entity_id,order_id,line_id,order_revision,visit_id,quantity,source_snapshot,actual_snapshot)
   values((item->>'id')::uuid,p_event,p_business,entity,selected_order,(demand->>'id')::uuid,source.revision,p_id,(item->>'qty')::numeric,demand,item);
   update sales_order_reservations set status='invoiced',settled_event=p_event where order_id=source.id and stock_id=(item->>'stockId')::uuid and status='held';
  end loop;
  select jsonb_agg(l||jsonb_build_object('invoiced',coalesce((l->>'invoiced')::numeric,0)+coalesce((select sum(a.quantity) from sales_order_invoice_allocations a where a.order_id=source.id and a.event_id=p_event and a.line_id=(l->>'id')::uuid),0))) into new_lines from jsonb_array_elements(source.document->'lines') l;
  update sales_orders set revision=revision+1,document=document||jsonb_build_object('revision',revision+1,'lines',new_lines),updated_at=now() where id=selected_order returning * into source;
  insert into sales_order_revisions(order_id,revision,operation_id,actor_id,action,document) values(selected_order,source.revision,p_event,p_actor,'invoice',source.document);
 end loop;
 return result;
end $$;
-- The trusted outer command derives advanceAmount from locked source receipts.
-- A legacy/private implementation cannot be called through PostgREST.
do $$declare definition text;begin
 select pg_get_functiondef('public.sales_visit_before_v2_finance(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) into definition;
 if position('paid_now:=paid_now+credit_now;' in definition)=0 or position('paid=credit_now where id=p_id' in definition)=0 then raise exception 'sales_v2_advance_settlement_anchor_missing';end if;
 definition:=replace(definition,'paid_now:=paid_now+credit_now;','paid_now:=paid_now+credit_now+coalesce((p_payload->>''advanceAmount'')::numeric,0);');
 definition:=replace(definition,'paid=credit_now where id=p_id','paid=credit_now+coalesce((p_payload->>''advanceAmount'')::numeric,0) where id=p_id');execute definition;
end $$;
do $$declare t text;begin foreach t in array array['sales_order_advances','sales_order_advance_allocations'] loop
 execute format('alter table public.%I enable row level security',t);execute format('revoke all on public.%I from public,anon,authenticated',t);execute format('grant select,insert on public.%I to service_role',t);
end loop;end $$;
alter function public.sales_order_command(uuid,uuid,uuid,uuid,uuid,text,jsonb) rename to sales_order_before_v2_fulfilment;
create function public.sales_order_command(p_business uuid,p_group uuid,p_actor uuid,p_entity uuid,p_operation uuid,p_action text,p_document jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare source sales_orders;previous sales_order_operations;reservation sales_order_reservations;item jsonb;held numeric;result jsonb;
begin
 perform customer_master_scope(p_business,p_group,p_entity,p_actor);
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,89));
 select * into previous from sales_order_operations where business_id=p_business and operation_id=p_operation;
 if found then return sales_order_before_v2_fulfilment(p_business,p_group,p_actor,p_entity,p_operation,p_action,p_document);end if;
 perform pg_advisory_xact_lock(hashtextextended(p_document->>'id',89));
 select * into source from sales_orders where id=(p_document->>'id')::uuid and business_id=p_business and company_entity_id=p_entity for update;
 if found and p_action='save' then
  if source.customer_id::text is distinct from p_document#>>'{customer,id}' and (exists(select 1 from sales_order_reservations where order_id=source.id and status='held') or exists(select 1 from sales_order_invoice_allocations where order_id=source.id)) then raise exception 'allocated_order_customer_immutable';end if;
  for item in select value from jsonb_array_elements(p_document->'lines') loop
   select coalesce(sum(quantity),0) into held from sales_order_reservations where order_id=source.id and line_id=(item->>'id')::uuid and status='held';
   if (item->>'quantity')::numeric<held+coalesce((item->>'invoiced')::numeric,0) then raise exception 'release_held_pieces_before_reducing_demand';end if;
  end loop;
 end if;
 result:=sales_order_before_v2_fulfilment(p_business,p_group,p_actor,p_entity,p_operation,p_action,p_document);
 if p_action='cancel' then
  for reservation in select * from sales_order_reservations where order_id=source.id and status='held' order by stock_id for update loop
   perform 1 from inventory_units where id=reservation.stock_id for update;
   update inventory_units set status=reservation.source_snapshot->>'status',metadata=reservation.source_snapshot->'metadata',updated_at=now() where id=reservation.stock_id and status='reserved' and metadata->>'reservation'='SO:'||source.id::text;
   update sales_order_reservations set status='released',settled_event=p_operation where id=reservation.id;
  end loop;
 end if;
 return result;
end $$;
revoke all on function public.sales_order_before_v2_fulfilment(uuid,uuid,uuid,uuid,uuid,text,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.sales_order_command(uuid,uuid,uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.sales_order_command(uuid,uuid,uuid,uuid,uuid,text,jsonb) to service_role;
alter function public.party_account_read(uuid,uuid,uuid,uuid,uuid,text,integer) rename to party_account_before_v2_advances;
create function public.party_account_read(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_party uuid,p_kind text,p_offset integer)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare result jsonb;received numeric;unapplied numeric;advances jsonb;
begin
 result:=party_account_before_v2_advances(p_business,p_group,p_entity,p_actor,p_party,p_kind,p_offset);
 if p_kind<>'customer' then return result;end if;
 select coalesce(sum(a.amount),0),coalesce(sum(a.amount-coalesce((select sum(x.amount) from sales_order_advance_allocations x where x.advance_id=a.id),0)),0) into received,unapplied
 from sales_order_advances a where a.business_id=p_business and a.company_entity_id=p_entity and a.customer_id=p_party;
 result:=jsonb_set(result,'{summary,actualCollected}',to_jsonb(coalesce((result#>>'{summary,actualCollected}')::numeric,0)+received));
 result:=jsonb_set(result,'{summary,unappliedAdvance}',to_jsonb(unapplied));
 select coalesce(jsonb_agg(to_jsonb(row)),'[]') into advances from (
  select a.id,a.order_id,o.reference,a.amount,a.method,a.payment_reference,a.accounting_date,a.amount-coalesce((select sum(x.amount) from sales_order_advance_allocations x where x.advance_id=a.id),0) remaining
  from sales_order_advances a join sales_orders o on o.id=a.order_id where a.business_id=p_business and a.company_entity_id=p_entity and a.customer_id=p_party
  order by a.created_at desc,a.id limit 31 offset p_offset
 ) row;
 return result||jsonb_build_object('advances',advances,'advanceNext',case when jsonb_array_length(advances)=31 then p_offset+30 else null end);
end $$;
revoke all on function public.party_account_read(uuid,uuid,uuid,uuid,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.party_account_read(uuid,uuid,uuid,uuid,uuid,text,integer) to service_role;
do $$declare definition text;anchor text;begin
 select pg_get_functiondef('public.party_account_before_refund_payables(uuid,uuid,uuid,uuid,uuid,text,integer)'::regprocedure) into definition;
 anchor:='when r.mode=''Return credit'' then ''credit_applied''';
 if position(anchor in definition)=0 then raise exception 'advance_account_projection_anchor_missing';end if;
 execute replace(definition,anchor,'when r.mode=''Advance applied'' then ''advance_applied'' '||anchor);
end $$;
create function public.sales_v2_fulfilment_version() returns integer language sql stable as $$select 1$$;
revoke all on function public.sales_visit_before_v2_fulfilment(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean) from public,anon,authenticated,service_role;
do $$declare signature text;begin foreach signature in array array[
 'sales_v2_order_fulfilment(uuid,uuid,uuid,uuid,uuid)','sales_v2_fulfilment_command(uuid,uuid,uuid,uuid,uuid,uuid,jsonb)',
 'sales_v2_purchase_candidates(uuid,uuid,uuid,uuid,uuid,uuid)',
 'sales_v2_fulfilment_version()','sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'] loop
 execute 'revoke all on function public.'||signature||' from public,anon,authenticated';execute 'grant execute on function public.'||signature||' to service_role';
end loop;end $$;
notify pgrst,'reload schema';
commit;
