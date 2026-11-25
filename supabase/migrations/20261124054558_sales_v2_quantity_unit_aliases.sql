begin;
-- Spelling aliases are not quantity conversions. Never treat missing units as
-- pcs, or interchange sets/metres/kilograms with individual pieces.
create function public.sales_v2_quantity_unit(p_unit text) returns text language sql immutable security invoker set search_path='' as $$
 select case when v=any(array['pc','pcs','piece','pieces']) then 'pcs'
  when v=any(array['m','mtr','metre','metres','meter','meters']) then 'm'
  when v=any(array['kg','kgs','kilogram','kilograms']) then 'kg'
  when v=any(array['l','lt','ltr','litre','litres','liter','liters']) then 'l'
  when v=any(array['set','sets']) then 'set' else v end
 from (select lower(btrim(coalesce(p_unit,''))) v)s
$$;
revoke all on function public.sales_v2_quantity_unit(text) from public,anon,authenticated;
grant execute on function public.sales_v2_quantity_unit(text) to service_role;
do $$declare definition text;anchor text;begin
 select pg_get_functiondef('public.sales_order_before_v2_fulfilment(uuid,uuid,uuid,uuid,uuid,text,jsonb)'::regprocedure) into definition;
 anchor:='lower(item->>''unit'') not in (''m'',''mtr'',''metre'',''meter'',''kg'',''g'',''l'',''litre'')';
 if position(anchor in definition)=0 then raise exception 'order_fractional_unit_anchor';end if;
 definition:=replace(definition,anchor,'public.sales_v2_quantity_unit(item->>''unit'') not in (''m'',''kg'',''g'',''l'')');execute definition;
 select pg_get_functiondef('public.production_plan_allocation_guard()'::regprocedure) into definition;
 anchor:='lower(requested->>''unit'') not in (''m'',''mtr'',''metre'',''meter'',''kg'',''g'',''l'',''litre'')';
 if position(anchor in definition)=0 then raise exception 'plan_fractional_unit_anchor';end if;
 definition:=replace(definition,anchor,'public.sales_v2_quantity_unit(requested->>''unit'') not in (''m'',''kg'',''g'',''l'')');execute definition;
 select pg_get_functiondef('public.plan_production_lines(uuid,uuid,uuid,uuid,uuid,text,text,text,jsonb)'::regprocedure) into definition;
 anchor:='unit not in (''m'',''mtr'',''metre'',''meter'',''kg'',''g'',''l'',''litre'')';
 if position(anchor in definition)=0 then raise exception 'planning_fractional_unit_anchor';end if;
 definition:=replace(definition,anchor,'public.sales_v2_quantity_unit(unit) not in (''m'',''kg'',''g'',''l'')');execute definition;
 select pg_get_functiondef('public.sales_visit_before_v2_custody(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) into definition;
 anchor:='demand->>''unit'' is distinct from item->>''unit''';
 if position(anchor in definition)=0 then raise exception 'order_quantity_unit_anchor';end if;
 definition:=replace(definition,anchor,'public.sales_v2_quantity_unit(demand->>''unit'') is distinct from public.sales_v2_quantity_unit(item->>''unit'')');
 anchor:='  if not found or actual.quantity<(item->>''qty'')::numeric';
 if position(anchor in definition)=0 then raise exception 'stock_quantity_unit_anchor';end if;
 definition:=replace(definition,anchor,anchor||' or (coalesce(nullif(btrim(actual.metadata->>''unit''),''''),(select nullif(btrim(p.metadata->>''unit''),'''') from public.products p where p.id=actual.product_id)) is not null and public.sales_v2_quantity_unit(coalesce(nullif(btrim(actual.metadata->>''unit''),''''),(select p.metadata->>''unit'' from public.products p where p.id=actual.product_id)))<>public.sales_v2_quantity_unit(item->>''unit''))');execute definition;
 select pg_get_functiondef('public.sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) into definition;
 anchor:='if stock_unit is distinct from l->>''unit'' then';
 if position(anchor in definition)=0 then raise exception 'retail_quantity_unit_anchor';end if;
 definition:=replace(definition,anchor,'if public.sales_v2_quantity_unit(stock_unit) is distinct from public.sales_v2_quantity_unit(l->>''unit'') then');execute definition;
 select pg_get_functiondef('public.sales_v2_fulfilment_command(uuid,uuid,uuid,uuid,uuid,uuid,jsonb)'::regprocedure) into definition;
 anchor:='   open_qty:=(line->>''quantity'')::numeric';
 if position(anchor in definition)=0 then raise exception 'reservation_quantity_unit_anchor';end if;
 definition:=replace(definition,anchor,$unit$
   if coalesce(nullif(btrim(stock.metadata->>'unit'),''),(select nullif(btrim(p.metadata->>'unit'),'') from public.products p where p.id=stock.product_id)) is not null and public.sales_v2_quantity_unit(coalesce(nullif(btrim(stock.metadata->>'unit'),''),(select p.metadata->>'unit' from public.products p where p.id=stock.product_id)))<>public.sales_v2_quantity_unit(line->>'unit') then raise exception 'wrong_order_unit';end if;
$unit$||anchor);
 anchor:='lower(btrim(coalesce(line->>''unit'',''''))) not in (''m'',''mtr'',''metre'',''meter'',''kg'',''g'',''l'',''litre'')';
 if position(anchor in definition)=0 then raise exception 'reservation_fractional_unit_anchor';end if;
 definition:=replace(definition,anchor,'public.sales_v2_quantity_unit(line->>''unit'') not in (''m'',''kg'',''g'',''l'')');execute definition;
 select pg_get_functiondef('public.sales_v2_order_fulfilment(uuid,uuid,uuid,uuid,uuid)'::regprocedure) into definition;
 anchor:='coalesce(nullif(u.metadata->>''unit'',''''),nullif(p.metadata->>''unit'','''')) as unit';
 if position(anchor in definition)=0 then raise exception 'fulfilment_actual_unit_anchor';end if;
 definition:=replace(definition,anchor,'coalesce(nullif(btrim(u.metadata->>''unit''),''''),nullif(btrim(p.metadata->>''unit''),'''')) as unit');
 anchor:='    and (nullif(u.metadata->>''salesOrder'','''') is null';
 if position(anchor in definition)=0 then raise exception 'fulfilment_quantity_unit_anchor';end if;
 definition:=replace(definition,anchor,$unit$
    and (coalesce(nullif(btrim(u.metadata->>'unit'),''),nullif(btrim(p.metadata->>'unit'),''),'')='' or public.sales_v2_quantity_unit(coalesce(nullif(btrim(u.metadata->>'unit'),''),p.metadata->>'unit'))=public.sales_v2_quantity_unit(demand->>'unit'))
$unit$||anchor);execute definition;
 select pg_get_functiondef('public.sales_v2_order_work_state(uuid,uuid,uuid,uuid,uuid)'::regprocedure) into definition;
 anchor:='lower(trim(coalesce(line->>''unit'',''pcs'')))=pool->>''unit''';
 if position(anchor in definition)=0 then raise exception 'worklist_quantity_unit_anchor';end if;
 definition:=replace(definition,anchor,'public.sales_v2_quantity_unit(line->>''unit'')=public.sales_v2_quantity_unit(pool->>''unit'')');
 definition:=replace(definition,'lower(trim(coalesce(u.metadata->>''unit'',''pcs''))) unit','lower(trim(coalesce(nullif(u.metadata->>''unit'',''''),nullif(p.metadata->>''unit'',''''),''''))) unit');execute definition;
end $$;
notify pgrst,'reload schema';
commit;
