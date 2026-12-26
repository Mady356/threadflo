begin;
-- 1. A new item keeps its other colours beside the work, fabric and pattern it already keeps.
-- 2. Item search also looks through these saved details, so an item is found by "zari" or "gold".
-- Only what staff tapped or typed is ever saved here. No saved item, price or stock is changed.
do $migration$
declare definition text; anchor text; part record; words text;
begin
 select pg_get_functiondef('public.share_post_purchase_legacy(uuid,uuid,uuid,jsonb,jsonb,boolean)'::regprocedure) into definition;
 anchor:=$sql$'collection',nullif(left(trim(item->>'collection'),160),'')$sql$;
 if position('otherColours' in definition)>0 or (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'Review the saved purchase details before adding other colours';end if;
 execute replace(definition,anchor,anchor||$sql$,'otherColours',nullif(left(trim(item->>'otherColours'),160),'')$sql$);

 for part in select * from (values
   ('public.item_master_directory(uuid,uuid,text,text,integer)','p',$sql$p.metadata->>'supplier_item_code'$sql$),
   ('public.item_design_directory(uuid,uuid,text,text,integer)','item',$sql$item.metadata->>'size'$sql$),
   ('public.item_design_directory_after(uuid,uuid,text,text,timestamptz,uuid)','item',$sql$item.metadata->>'size'$sql$)
  ) as directory(signature,row_name,search_end) loop
  select pg_get_functiondef(part.signature::regprocedure) into definition;
  anchor:=part.search_end;
  if position('purchase_attributes' in definition)>0 or (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'Review item search before adding saved details: %',part.signature;end if;
  select string_agg(format(', %s.metadata#>>''{purchase_attributes,%s}''',part.row_name,detail),'' order by place) into words
   from unnest(array['work','otherColours','fabric','pattern','fit','productState','collection']) with ordinality as details(detail,place);
  execute replace(definition,anchor,anchor||words);
 end loop;
end $migration$;
notify pgrst,'reload schema';
commit;
