begin;
-- The initial receipt is explicitly dated actual money received before the SO
-- is committed. Its calendar date is not the SO row's UTC creation date. A
-- verified initial receipt may therefore predate creation; later receipts keep
-- their existing bounds. No creation timestamp or earlier receipt is rewritten.
do $$declare definition text;anchor text;begin
 select pg_get_functiondef('public.sales_v2_order_with_initial_advance(uuid,uuid,uuid,uuid,uuid,jsonb)'::regprocedure) into definition;
 anchor:='jsonb_build_object(''action'',''advance'',''orderRevision'',source.revision,''revision'',source.fulfilment_revision)';
 if position(anchor in definition)=0 then raise exception 'initial_receipt_operation_anchor_missing';end if;
 definition:=replace(definition,anchor,'jsonb_build_object(''action'',''advance'',''orderRevision'',source.revision,''revision'',source.fulfilment_revision,''initialOrderOperation'',p_operation)');
 execute definition;
 select pg_get_functiondef('public.sales_v2_fulfilment_command(uuid,uuid,uuid,uuid,uuid,uuid,jsonb)'::regprocedure) into definition;
 anchor:='or (p_request->>''date'')::date<source.created_at::date';
 if position(anchor in definition)=0 then raise exception 'initial_receipt_date_anchor_missing';end if;
 definition:=replace(definition,anchor,$guard$
   or ((p_request->>'date')::date<source.created_at::date and not (
    source.revision=1 and source.created_at=transaction_timestamp() and source.created_by=p_actor
    and exists(select 1 from public.sales_order_operations op
     where op.business_id=p_business and op.actor_id=p_actor
      and op.operation_id=nullif(p_request->>'initialOrderOperation','')::uuid
      and op.created_at=transaction_timestamp() and op.result#>>'{order,id}'=source.id::text
      and op.request#>>'{document,revision}'='0' and op.request#>'{document,initialAdvance}' is not null)
   ))
$guard$);
 execute definition;
end $$;
notify pgrst,'reload schema';
commit;
