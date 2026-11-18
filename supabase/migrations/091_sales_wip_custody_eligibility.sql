begin;
-- WIP can be physically present and reissued, but cannot be sold. Customer
-- garments remain custody even when their physical status is otherwise clear.
do $migration$
declare definition text; anchor text;
begin
 select pg_get_functiondef('public.sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) into definition;
 anchor:='    if not found then raise exception ''selected_piece_unavailable'';end if;';
 if position(anchor in definition)=0 then raise exception 'Review exact stock predicate before migration 091';end if;
 definition:=replace(definition,anchor,anchor||$guard$
    if stock_row.metadata->>'inventoryStage'='wip' or stock_row.metadata->>'ownership'='customer' then raise exception 'selected_piece_not_saleable';end if;
 $guard$);
 anchor:='and coalesce(metadata->>''reservation'','''')='''' and coalesce(metadata->>''condition'','''')='''' and (nullif(l->>''stockId'','''') is null or id=(l->>''stockId'')::uuid) order by id for update loop';
 if position(anchor in definition)=0 then raise exception 'Review general stock predicate before migration 091';end if;
 definition:=replace(definition,anchor,'and coalesce(metadata->>''inventoryStage'','''')<>''wip'' and coalesce(metadata->>''ownership'','''')<>''customer'' '||anchor);
 execute definition;
 select pg_get_functiondef('public.retail_stock_rows(uuid,uuid,uuid,uuid,text)'::regprocedure) into definition;
 anchor:='s.status=''in_stock''';
 if position(anchor in definition)=0 then raise exception 'Review retail piece predicate before migration 091';end if;
 definition:=replace(definition,anchor,anchor||' and coalesce(s.metadata->>''inventoryStage'','''')<>''wip'' and coalesce(s.metadata->>''ownership'','''')<>''customer''');
 execute definition;
end $migration$;
notify pgrst,'reload schema';
commit;
