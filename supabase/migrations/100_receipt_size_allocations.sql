begin;
-- Size is a physical receipt attribute, not a replacement product/barcode ID.
-- Historical receipts, unspecified balances and hold semantics are unchanged.
do $$ declare definition text;anchor text;begin
 select pg_get_functiondef('public.commit_purchase_inward(uuid,uuid,uuid,uuid,text,date,numeric,numeric,numeric,boolean,jsonb)'::regprocedure) into definition;
 anchor:='length(coalesce(part->>''colour'',''''))>80';
 if position(anchor in definition)=0 then raise exception 'receipt_partition_guard_missing';end if;
 definition:=replace(definition,anchor,anchor||' or length(coalesce(part->>''size'',''''))>80 or (part?''size'' and jsonb_typeof(part->''size'')<>''string'')');
 anchor:='''pieceColour'',colour,';
 if position(anchor in definition)=0 then raise exception 'receipt_partition_metadata_missing';end if;
 definition:=replace(definition,anchor,anchor||'''pieceSize'',trim(coalesce(part->>''size'','''')),');
 execute definition;
end $$;
notify pgrst,'reload schema';
commit;
