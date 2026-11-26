begin;
-- A selected portion of a legacy aggregate lot is still a lot, not a newly
-- serialized garment. Keep the original Purchase match/JR snapshot unchanged.
-- This append-only relation gives a split Source lot the original explicit
-- match; client metadata is never accepted as that proof. No backfill.
create table public.sales_order_source_lot_splits(
 stock_id uuid primary key references public.inventory_units(id),
 parent_stock_id uuid not null references public.inventory_units(id),
 match_id uuid not null references public.sales_order_source_matches(id),
 operation_id uuid not null references public.sales_order_fulfilment_operations(id) deferrable initially deferred,
 quantity numeric not null check(quantity>0),parent_snapshot jsonb not null,
 created_by uuid not null,created_at timestamptz not null default now(),
 check(stock_id<>parent_stock_id)
);
create index sales_order_source_lot_match on public.sales_order_source_lot_splits(match_id,stock_id);
alter table public.sales_order_source_lot_splits enable row level security;
revoke all on public.sales_order_source_lot_splits from public,anon,authenticated,service_role;
grant select on public.sales_order_source_lot_splits to service_role;
create function public.sales_v2_source_lot_immutable() returns trigger
language plpgsql security invoker set search_path='' as $$begin raise exception 'source_lot_history_immutable';end$$;
create trigger sales_v2_source_lot_immutable before update or delete on public.sales_order_source_lot_splits
 for each row execute function public.sales_v2_source_lot_immutable();
create function public.sales_v2_source_match_owns(p_match uuid,p_stock uuid) returns boolean
language sql stable security invoker set search_path='' as $$
 select exists(select 1 from public.sales_order_source_matches m where m.id=p_match and
  (m.stock_id=p_stock or exists(select 1 from public.sales_order_source_lot_splits s where s.match_id=m.id and s.stock_id=p_stock)))
$$;
revoke all on function public.sales_v2_source_lot_immutable(),public.sales_v2_source_match_owns(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.sales_v2_source_match_owns(uuid,uuid) to service_role;
do $$declare definition text;anchor text;signature text;begin
 -- Every existing Source read/write keeps its scope and Purchase receipt
 -- validation. Only the actual split identity test is extended.
 foreach signature in array array[
  'public.sales_v2_order_fulfilment(uuid,uuid,uuid,uuid,uuid)',
  'public.sales_v2_order_work_state(uuid,uuid,uuid,uuid,uuid)',
  'public.sales_v2_order_pieces_page(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,uuid,integer,integer,text)',
  'public.sales_v2_purchase_candidates(uuid,uuid,uuid,uuid,uuid,uuid)',
  'public.sales_v2_purchase_candidates_page(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text)',
  'public.sales_v2_fulfilment_command(uuid,uuid,uuid,uuid,uuid,uuid,jsonb)',
  'public.sales_visit_before_v2_custody(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'
 ] loop
  select pg_get_functiondef(signature::regprocedure) into definition;
  if position('m.stock_id=' in definition)=0 then raise exception 'source_lot_match_anchor:%',signature;end if;
  definition:=replace(definition,'m.stock_id=u.id','public.sales_v2_source_match_owns(m.id,u.id)');
  definition:=replace(definition,'m.stock_id=stock.id','public.sales_v2_source_match_owns(m.id,stock.id)');
  definition:=replace(definition,'m.stock_id=actual.id','public.sales_v2_source_match_owns(m.id,actual.id)');
  if position('sales_v2_fulfilment_command' in signature)>0 then
   anchor:='hold_qty numeric;';
   if position(anchor in definition)=0 then raise exception 'source_lot_declaration_anchor';end if;
   definition:=replace(definition,anchor,anchor||'source_match_id uuid;');
   anchor:='    if line->>''kind''<>''ready'' or stock.status<>''in_stock'' or coalesce(stock.metadata->>''reservation'','''')<>'''' then raise exception ''whole_source_lot_required'';end if;';
   if position(anchor in definition)=0 then raise exception 'source_lot_split_anchor';end if;
   definition:=replace(definition,anchor,$guard$
    if stock.status<>'in_stock' or coalesce(stock.metadata->>'reservation','')<>'' then raise exception 'whole_source_lot_required';end if;
$guard$);
   anchor:='   open_qty:=(line->>''quantity'')::numeric';
   if position(anchor in definition)=0 then raise exception 'source_lot_lineage_anchor';end if;
   definition:=replace(definition,anchor,$guard$
   source_match_id:=null;
   if exists(select 1 from public.sales_order_source_matches m join public.sales_orders o on o.id=m.order_id
    where public.sales_v2_source_match_owns(m.id,stock.id) and o.status='open' and (m.order_id<>p_order or m.line_id::text<>line->>'id'))
   then raise exception 'source_piece_matched_elsewhere';end if;
   if line->>'kind'='custom' and line->>'fulfilment'='Source' then
    select m.id into source_match_id from public.sales_order_source_matches m
     join public.purchase_invoice_receipts pr on pr.purchase_id=m.purchase_id and pr.business_id=p_business
     join public.purchase_line_items pl on pl.id=m.purchase_line_id and pl.purchase_entry_id=m.purchase_id and pl.product_id=stock.product_id
     where m.order_id=p_order and m.line_id::text=line->>'id' and public.sales_v2_source_match_owns(m.id,stock.id)
      and m.company_entity_id=p_entity and pr.stage in ('received','posted');
    if not found then raise exception 'purchase_source_match_required';end if;
   elsif line->>'kind'='custom' and line->>'fulfilment'='Make' then
    if not exists(select 1 from public.job_receive_records jr join public.production_jobs j on j.id=jr.job_id
     join public.production_plan_allocations pa on pa.production_order_id::text=stock.metadata->>'productionOrder' and pa.production_item_id::text=stock.metadata->>'productionOrderItem'
     where jr.id::text=stock.metadata->>'receiptId' and j.id::text=stock.metadata->>'productionJob' and j.company_entity_id=p_entity
      and pa.sales_order_id=p_order and pa.sales_order_line_id::text=line->>'id' and pa.business_id=p_business and pa.company_entity_id=p_entity
      and exists(select 1 from jsonb_array_elements(jr.workspace_lines) output where output->>'id'=stock.metadata->>'outputId' and output->>'productId'=stock.product_id::text and output->>'orderItemId'=pa.production_item_id::text))
    then raise exception 'production_receipt_lineage_required';end if;
   elsif line->>'kind'='custom' then raise exception 'choose_make_or_source_before_reserving';end if;
$guard$||anchor);
   anchor:='    stock:=held_stock;';
   if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'source_lot_copy_anchor';end if;
   definition:=replace(definition,anchor,$copy$
    if source_match_id is not null then
     insert into public.sales_order_source_lot_splits(stock_id,parent_stock_id,match_id,operation_id,quantity,parent_snapshot,created_by)
      values(held_stock.id,stock.id,source_match_id,p_operation,hold_qty,to_jsonb(stock)-'cost_price',p_actor);
    end if;
$copy$||anchor);
  elsif position('sales_v2_order_fulfilment' in signature)>0 then
   anchor:='''reservationBalanceVersion'',1,';
   if position(anchor in definition)=0 then raise exception 'source_lot_protocol_anchor';end if;
   definition:=replace(definition,anchor,'''reservationBalanceVersion'',2,');
  end if;
  if position('sales_v2_order_fulfilment' in signature)>0 or position('sales_v2_order_work_state' in signature)>0 or position('sales_v2_order_pieces_page' in signature)>0 then
   anchor:='where u.company_entity_id=p_entity and u.quantity>0';
   if position(anchor in definition)=0 then raise exception 'source_lot_pool_scope_anchor:%',signature;end if;
   definition:=replace(definition,anchor,anchor||$pool$
    and not exists(select 1 from public.sales_order_source_matches m join public.sales_orders o on o.id=m.order_id
     where public.sales_v2_source_match_owns(m.id,u.id) and o.status='open' and m.order_id<>p_order)
$pool$);
  end if;
  execute definition;
 end loop;
 -- The outer command validates after the allocator while its physical stock
 -- locks remain held, so even an unlinked retail/cart request cannot consume
 -- another open order's explicitly matched Source lot. Any refusal rolls back
 -- the entire SI/money/stock transaction; exact committed replays return first.
 select pg_get_functiondef('public.sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) into definition;
 anchor:=' for l in select value from jsonb_array_elements(p_document#>''{document,lines}'') loop';
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'source_lot_checkout_guard_anchor';end if;
 definition:=replace(definition,anchor,anchor||$guard$
  if not coalesce((l->>'serviceOnly')::boolean,false) and exists(
   select 1 from public.sales_order_source_matches m join public.sales_orders o on o.id=m.order_id
   where public.sales_v2_source_match_owns(m.id,nullif(l->>'stockId','')::uuid) and o.status='open'
    and (m.order_id::text is distinct from l->>'sourceSalesOrderId' or m.line_id::text is distinct from l->>'sourceSalesOrderLineId'))
  then raise exception 'source_piece_matched_elsewhere';end if;
$guard$);execute definition;
end $$;
notify pgrst,'reload schema';
commit;
