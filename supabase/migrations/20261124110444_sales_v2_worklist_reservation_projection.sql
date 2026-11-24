begin;
-- The existing scoped worklist RPC already batches its authorized page. Add
-- the actual held balance to that projection, not another HTTP read per card.
-- No source, reservation, inventory or financial command is changed.
do $$
declare definition text; anchor text := '''needsProduction'',make_qty';
begin
 select pg_get_functiondef('public.sales_v2_order_work_state(uuid,uuid,uuid,uuid,uuid)'::regprocedure) into definition;
 if position(anchor in definition)=0 or
    (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then
   raise exception 'worklist_reservation_projection_anchor_missing';
 end if;
 definition:=replace(definition,anchor,$projection$
 'reserved',(select coalesce(sum(r.quantity),0) from public.sales_order_reservations r
   where r.order_id=p_order and r.business_id=p_business and r.company_entity_id=p_entity and r.status='held'),
 'needsProduction',make_qty$projection$);
 execute definition;
end $$;
notify pgrst,'reload schema';
commit;
