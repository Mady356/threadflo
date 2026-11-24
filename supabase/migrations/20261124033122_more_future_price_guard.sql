begin;
-- Preserve existing pricing and command receipts. Defaults cannot safely be
-- changed while legacy pieces still resolve their rate from that default.
-- No stock row, piece price, invoice or previously issued rate is rewritten.
do $migration$
declare definition text; anchor text;
begin
 select pg_get_functiondef('public.item_master_context(uuid,uuid,uuid,uuid)'::regprocedure) into definition;
 anchor := $anchor$source:='Product retail rate (GST inclusive)';$anchor$;
 if position(anchor in definition)=0 then raise exception 'Review catalogue pricing before More price guard';end if;
 definition := replace(definition,anchor,anchor||$guard$
  if exists(select 1 from inventory_units where product_id=p.id and company_entity_id=p_entity and quantity>0 and status in ('in_stock','reserved') and selling_price is null) then
   reason:='Existing pieces use this default rate. It cannot be changed here until their recorded price scope is resolved; issued and existing-piece rates stay unchanged.';
  end if;
$guard$);
 anchor := $anchor$'editable',nullif(to_jsonb(p)->>'item_master_id','') is null$anchor$;
 if position(anchor in definition)=0 then raise exception 'Review wholesale projection before More price guard';end if;
 definition := replace(definition,anchor,anchor||$guard$ and not exists(select 1 from inventory_units where product_id=p.id and company_entity_id=p_entity and quantity>0 and status in ('in_stock','reserved'))$guard$);
 execute definition;
 -- 098 retains this audited engine behind its code-creation wrapper.
 select pg_get_functiondef('public.item_master_command_before_code(uuid,uuid,uuid,uuid,uuid,jsonb)'::regprocedure) into definition;
 anchor := $anchor$before_value:=to_jsonb(p.wholesale_rate); after_value:=p_request->'amount';$anchor$;
 if position(anchor in definition)=0 then raise exception 'Review wholesale command before More price guard';end if;
 execute replace(definition,anchor,$guard$
  if exists(select 1 from inventory_units where product_id=p.id and company_entity_id=p_entity and quantity>0 and status in ('in_stock','reserved')) then raise exception 'catalogue_price_scope';end if;
$guard$||anchor);
end $migration$;
notify pgrst,'reload schema';
commit;
