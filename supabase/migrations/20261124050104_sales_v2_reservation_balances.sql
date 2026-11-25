begin;
-- Preserve the originally reserved quantity and its source snapshot. A partial
-- invoice consumes only its explicit quantity, not the entire legacy lot.
-- No historical reservation/stock row is inferred, repaired or backfilled.
alter table public.sales_order_reservations add column invoiced_quantity numeric not null default 0
 check(invoiced_quantity>=0 and invoiced_quantity<=quantity);
alter table public.sales_order_reservations add constraint sales_order_held_positive_balance check(status<>'held' or invoiced_quantity<quantity);
grant update(invoiced_quantity) on public.sales_order_reservations to service_role;
do $$declare definition text;anchor text;signature text;begin
 -- This is the installed, private SO allocation hook, not a new public bypass.
 signature:='public.sales_visit_before_v2_custody(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)';
 select pg_get_functiondef(signature::regprocedure) into definition;
 anchor:='advance_total numeric:=0;';
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'reservation_balance_declaration_anchor';end if;
 definition:=replace(definition,anchor,anchor||'reserved_source public.sales_order_reservations;');
 anchor:='   update sales_order_reservations set status=''invoiced'',settled_event=p_event where order_id=source.id and stock_id=(item->>''stockId'')::uuid and status=''held'';';
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'reservation_balance_invoice_anchor';end if;
 definition:=replace(definition,anchor,$consume$
   update public.sales_order_reservations set invoiced_quantity=invoiced_quantity+(item->>'qty')::numeric,
    status=case when invoiced_quantity+(item->>'qty')::numeric=quantity then 'invoiced' else 'held' end,settled_event=p_event
    where order_id=source.id and line_id=(item->>'sourceSalesOrderLineId')::uuid and stock_id=(item->>'stockId')::uuid and status='held'
     and (item->>'qty')::numeric<=quantity-invoiced_quantity returning * into reserved_source;
   if found and reserved_source.invoiced_quantity<reserved_source.quantity then
    -- The existing allocator copied the invoiced portion into separate SI
    -- custody stock. Re-hold only the original unconsumed source remainder.
    update public.inventory_units set status='reserved',metadata=metadata||jsonb_build_object('reservation','SO:'||source.id::text),updated_at=now()
     where id=reserved_source.stock_id and company_entity_id=entity and quantity=reserved_source.quantity-reserved_source.invoiced_quantity
      and status='in_stock' and coalesce(metadata->>'reservation','')='' and coalesce(metadata->>'salesVisit','')='';
    if not found then raise exception 'held_lot_balance_changed';end if;
   elsif not found and exists(select 1 from public.sales_order_reservations r where r.order_id=source.id and r.stock_id=(item->>'stockId')::uuid and r.status='held') then
    raise exception 'held_lot_balance_changed';
   end if;
$consume$);execute definition;

 -- A customer-owned SI custody copy must never re-enter an SO stock picker or
 -- another invoice, even when it retains the original SO lineage metadata.
 anchor:='  if not found or actual.quantity<(item->>''qty'')::numeric or coalesce(actual.metadata->>''condition'','''')<>''''';
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'reservation_custody_invoice_anchor';end if;
 definition:=replace(definition,anchor,anchor||' or coalesce(actual.metadata->>''salesVisit'','''')<>'''' or coalesce(actual.metadata->>''salesLine'','''')<>''''');
 anchor:='  if not found or source.customer_id::text is distinct from p_document#>>''{document,h,party}'' then raise exception ''order_customer_or_scope_changed'';end if;';
 if position(anchor in definition)=0 then raise exception 'reservation_review_invoice_anchor';end if;
 definition:=replace(definition,anchor,anchor||$guard$
  if exists(select 1 from public.sales_order_reservations r join public.inventory_units s on s.id=r.stock_id where r.order_id=source.id and r.status='invoiced' and s.quantity>0 and s.status='reserved' and s.metadata->>'reservation'='SO:'||source.id::text and not exists(select 1 from public.sales_order_reservations active where active.stock_id=r.stock_id and active.status='held')) then raise exception 'reservation_reconciliation_required';end if;
$guard$);execute definition;

 foreach signature in array array['public.sales_v2_fulfilment_command(uuid,uuid,uuid,uuid,uuid,uuid,jsonb)',
  'public.sales_order_before_v2_references(uuid,uuid,uuid,uuid,uuid,text,jsonb)',
  'public.sales_v2_order_overview(uuid,uuid,uuid,uuid,uuid)'] loop
  select pg_get_functiondef(signature::regprocedure) into definition;
  if position('sum(quantity),0) into held from sales_order_reservations' in definition)=0 then raise exception 'reservation_balance_held_anchor:%',signature;end if;
  definition:=replace(definition,'sum(quantity),0) into held from sales_order_reservations','sum(quantity-invoiced_quantity),0) into held from sales_order_reservations');
  if position('sales_v2_fulfilment_command' in signature)>0 then
   anchor:='stock inventory_units;';
   if position(anchor in definition)=0 then raise exception 'reservation_split_declaration_anchor';end if;
   definition:=replace(definition,anchor,anchor||'held_stock public.inventory_units;hold_qty numeric;');
   anchor:='stock.quantity is distinct from (choice->>''quantity'')::numeric';
   if position(anchor in definition)=0 then raise exception 'reservation_split_quantity_anchor';end if;
   definition:=replace(definition,anchor,'((choice->>''quantity'')::numeric is null or (choice->>''quantity'')::numeric<=0 or (choice->>''quantity'')::numeric>stock.quantity or (choice->>''quantity'')::numeric<>round((choice->>''quantity'')::numeric,3))');
   anchor:='   if stock.quantity+held>open_qty then raise exception ''order_quantity_already_held'';end if;';
   if position(anchor in definition)=0 then raise exception 'reservation_split_capacity_anchor';end if;
   definition:=replace(definition,anchor,$split$
   hold_qty:=(choice->>'quantity')::numeric;
   if hold_qty+held>open_qty then raise exception 'order_quantity_already_held';end if;
   if coalesce(stock.metadata->>'salesVisit','')<>'' or coalesce(stock.metadata->>'salesLine','')<>'' then raise exception 'exact_piece_changed_or_reserved';end if;
   if stock.metadata->>'physicalIdentityVersion'='1' and (hold_qty<>1 or stock.quantity<>1) then raise exception 'exact_whole_piece_required';end if;
   if lower(btrim(coalesce(line->>'unit',''))) not in ('m','mtr','metre','meter','kg','g','l','litre') and hold_qty<>trunc(hold_qty) then raise exception 'exact_whole_piece_required';end if;
   if hold_qty<stock.quantity then
    -- Split an explicitly selected quantity from a legacy aggregate ready lot.
    -- This is not a fabricated individual piece or a physical stock movement.
    if line->>'kind'<>'ready' or stock.status<>'in_stock' or coalesce(stock.metadata->>'reservation','')<>'' then raise exception 'whole_source_lot_required';end if;
    held_stock:=stock;held_stock.id:=md5(p_operation::text||stock.id::text||':held-lot')::uuid;
    held_stock.quantity:=hold_qty;held_stock.created_at:=now();held_stock.updated_at:=now();
    held_stock.metadata:=stock.metadata||jsonb_build_object('lotSourceStockId',stock.id,'lotSplitOperation',p_operation);
    update public.inventory_units set quantity=quantity-hold_qty,updated_at=now() where id=stock.id;
    insert into public.inventory_units select held_stock.*;
    stock:=held_stock;
   end if;
$split$);
   anchor:=' if source.revision is distinct from (p_request->>''orderRevision'')::integer or source.fulfilment_revision is distinct from (p_request->>''revision'')::integer then raise exception ''order_revision_changed'';end if;';
   if position(anchor in definition)=0 then raise exception 'reservation_review_command_anchor';end if;
   definition:=replace(definition,anchor,anchor||$guard$
 if exists(select 1 from public.sales_order_reservations r join public.inventory_units s on s.id=r.stock_id where r.order_id=p_order and r.status='invoiced' and s.quantity>0 and s.status='reserved' and s.metadata->>'reservation'='SO:'||p_order::text and not exists(select 1 from public.sales_order_reservations active where active.stock_id=r.stock_id and active.status='held')) then raise exception 'reservation_reconciliation_required';end if;
$guard$);
   definition:=replace(definition,'quantity=reservation.quantity and metadata','quantity=reservation.quantity-reservation.invoiced_quantity and metadata');
   anchor:='where id=reservation.stock_id and status=''reserved'' and metadata->>''reservation''=''SO:''||p_order::text;';
   if position(anchor in definition)=0 then raise exception 'reservation_balance_release_anchor';end if;
   definition:=replace(definition,anchor,'where id=reservation.stock_id and quantity=reservation.quantity-reservation.invoiced_quantity and status=''reserved'' and metadata->>''reservation''=''SO:''||p_order::text; if not found then raise exception ''held_lot_balance_changed'';end if;');
  elsif position('sales_order_before_v2_references' in signature)>0 then
   anchor:=' if found and p_action=''save'' then';
   if position(anchor in definition)=0 then raise exception 'reservation_review_order_anchor';end if;
   definition:=replace(definition,anchor,$guard$
 if source.id is not null and exists(select 1 from public.sales_order_reservations r join public.inventory_units s on s.id=r.stock_id where r.order_id=source.id and r.status='invoiced' and s.quantity>0 and s.status='reserved' and s.metadata->>'reservation'='SO:'||source.id::text and not exists(select 1 from public.sales_order_reservations active where active.stock_id=r.stock_id and active.status='held')) then raise exception 'reservation_reconciliation_required';end if;
$guard$||anchor);
   anchor:='where id=reservation.stock_id and status=''reserved'' and metadata->>''reservation''=''SO:''||source.id::text;';
   if position(anchor in definition)=0 then raise exception 'reservation_balance_cancel_anchor';end if;
   definition:=replace(definition,anchor,'where id=reservation.stock_id and quantity=reservation.quantity-reservation.invoiced_quantity and status=''reserved'' and metadata->>''reservation''=''SO:''||source.id::text; if not found then raise exception ''held_lot_balance_changed'';end if;');
  end if;
  execute definition;
 end loop;
 foreach signature in array array['public.sales_v2_order_fulfilment(uuid,uuid,uuid,uuid,uuid)','public.sales_v2_order_work_state(uuid,uuid,uuid,uuid,uuid)'] loop
  select pg_get_functiondef(signature::regprocedure) into definition;
  anchor:='where u.company_entity_id=p_entity and u.quantity>0';
  if position(anchor in definition)=0 then raise exception 'reservation_custody_read_anchor:%',signature;end if;
  definition:=replace(definition,anchor,anchor||' and coalesce(u.metadata->>''salesVisit'','''')='''' and coalesce(u.metadata->>''salesLine'','''')=''''');
  if position('sales_v2_order_fulfilment' in signature)>0 then
   definition:=replace(definition,'''quantity'',r.quantity,''status''','''quantity'',r.quantity-r.invoiced_quantity,''status''');
   anchor:='''sourceProjectionVersion'',1,';
   if position(anchor in definition)=0 then raise exception 'reservation_balance_projection_anchor';end if;
   definition:=replace(definition,anchor,anchor||'''reservationBalanceVersion'',1,''reservationReviewRequired'',exists(select 1 from public.sales_order_reservations r join public.inventory_units s on s.id=r.stock_id where r.order_id=p_order and r.status=''invoiced'' and s.quantity>0 and s.status=''reserved'' and s.metadata->>''reservation''=''SO:''||p_order::text and not exists(select 1 from public.sales_order_reservations active where active.stock_id=r.stock_id and active.status=''held'')),');
  end if;
  execute definition;
 end loop;
end $$;
create function public.sales_v2_reservation_balance_version() returns integer language sql stable security invoker set search_path='' as $$select 1$$;
revoke all on function public.sales_v2_reservation_balance_version() from public,anon,authenticated;
grant execute on function public.sales_v2_reservation_balance_version() to service_role;
notify pgrst,'reload schema';
commit;
