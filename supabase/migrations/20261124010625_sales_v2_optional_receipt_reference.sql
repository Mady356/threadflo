begin;
-- DF-099: record actual money, not a fabricated bank/reference number. Stable
-- operation IDs remain mandatory and independent of optional external text.
do $$declare definition text;anchor text;begin
 select pg_get_functiondef('public.sales_v2_fulfilment_command(uuid,uuid,uuid,uuid,uuid,uuid,jsonb)'::regprocedure) into definition;
 anchor:='length(trim(coalesce(p_request->>''reference'',''''))) not between 1 and 200';
 if position(anchor in definition)=0 then raise exception 'optional_receipt_reference_anchor_missing';end if;
 definition:=replace(definition,anchor,'length(coalesce(p_request->>''reference'',''''))>200');
 anchor:='trim(p_request->>''reference'')';
 if position(anchor in definition)=0 then raise exception 'optional_receipt_reference_insert_anchor_missing';end if;
 definition:=replace(definition,anchor,'trim(coalesce(p_request->>''reference'',''''))');
 execute definition;
end $$;
notify pgrst,'reload schema';
commit;
