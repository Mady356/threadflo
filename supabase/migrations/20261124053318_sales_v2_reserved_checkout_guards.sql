begin;
-- Read actual identity, not quantity/barcode heuristics. A split legacy lot
-- remains a lot; only an originally identified physical piece is serialized.
do $$declare definition text;anchor text;begin
 select pg_get_functiondef('public.sales_v2_order_fulfilment(uuid,uuid,uuid,uuid,uuid)'::regprocedure) into definition;
 anchor:='u.selling_price as "retailPreset",';
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'order_piece_identity_projection_anchor';end if;
 definition:=replace(definition,anchor,anchor||'(u.metadata->>''physicalIdentityVersion''=''1'') is true as serialized,');execute definition;
 select pg_get_functiondef('public.sales_visit_before_v2_custody(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) into definition;
 anchor:='remaining numeric;';
 if position(anchor in definition)=0 then raise exception 'reserved_invoice_declaration_anchor';end if;
 definition:=replace(definition,anchor,anchor||'source_held numeric;selected_held numeric;');
 anchor:='   if chosen>remaining or (source.delivery_preference=''together'' and chosen<>remaining) then raise exception ''order_delivery_or_quantity_changed'';end if;';
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'reserved_invoice_source_anchor';end if;
 definition:=replace(definition,anchor,anchor||$guard$
   select coalesce(sum(r.quantity-r.invoiced_quantity),0) into source_held from public.sales_order_reservations r
    where r.order_id=source.id and r.line_id=(demand->>'id')::uuid and r.status='held';
   select coalesce(sum((l->>'qty')::numeric),0) into selected_held from jsonb_array_elements(p_document#>'{document,lines}') l
    where l->>'sourceSalesOrderId'=source.id::text and l->>'sourceSalesOrderLineId'=demand->>'id'
     and exists(select 1 from public.sales_order_reservations r where r.order_id=source.id and r.line_id=(demand->>'id')::uuid and r.stock_id=(l->>'stockId')::uuid and r.status='held');
   -- Free stock may be explicitly invoiced while holds remain for quantities
   -- still due. Do not force FIFO across a customer's selected exact pieces.
   -- Only prohibit leaving more held stock than the remaining original demand.
   if source_held-selected_held>remaining-chosen then raise exception 'invoice_would_leave_excess_reservations';end if;
$guard$);execute definition;
end $$;
notify pgrst,'reload schema';
commit;
