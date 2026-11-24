begin;
-- F30 is one reviewed command, not two requests which could partially commit.
-- Reuse the existing scoped order/stock locks and original operation fence.
do $$declare definition text;anchor text;begin
 select pg_get_functiondef('public.sales_v2_fulfilment_command(uuid,uuid,uuid,uuid,uuid,uuid,jsonb)'::regprocedure) into definition;
 anchor:='  update sales_orders set delivery_preference=p_request->>''preference'',fulfilment_revision=fulfilment_revision+1 where id=p_order;';
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'held_delivery_choice_anchor_missing_or_ambiguous';end if;
 definition:=replace(definition,anchor,$release$
  if p_request ? 'releaseHeld' then
   if jsonb_typeof(p_request->'releaseHeld') is distinct from 'boolean' then raise exception 'invalid_delivery_release_choice';end if;
   if p_request->>'releaseHeld'='true' then
    if p_request->>'preference'<>'partial' then raise exception 'invalid_delivery_release_choice';end if;
    for reservation in select r.* from public.sales_order_reservations r where r.order_id=p_order and r.status='held' order by r.stock_id for update loop
     perform 1 from public.inventory_units where id=reservation.stock_id for update;
     update public.inventory_units set status=reservation.source_snapshot->>'status',metadata=reservation.source_snapshot->'metadata',updated_at=now()
      where id=reservation.stock_id and status='reserved' and quantity=reservation.quantity and metadata->>'reservation'='SO:'||p_order::text;
     if not found then raise exception 'held_piece_changed';end if;
     update public.sales_order_reservations set status='released',settled_event=p_operation where id=reservation.id;
    end loop;
   end if;
  end if;
$release$||anchor);execute definition;
end $$;
create function public.sales_v2_held_delivery_choice_version() returns integer language sql stable security invoker set search_path='' as $$select 1$$;
revoke all on function public.sales_v2_held_delivery_choice_version() from public,anon,authenticated;
grant execute on function public.sales_v2_held_delivery_choice_version() to service_role;
notify pgrst,'reload schema';
commit;
