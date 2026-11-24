begin;
-- Classify only units evidenced by the order/purchase controls, tax piece
-- aliases and typed clothing measurement schema. Different measures retain
-- different identities; this does not convert kg to g or yards to metres.
create or replace function public.sales_v2_unit_family(p_unit text) returns text
language sql immutable security invoker set search_path='' as $$
 select case lower(btrim(p_unit))
  when 'pc' then 'pcs' when 'piece' then 'pcs' when 'pieces' then 'pcs'
  when 'no' then 'pcs' when 'nos' then 'pcs' when 'nos.' then 'pcs'
  when 'mtr' then 'm' when 'metre' then 'm' when 'meter' then 'm'
  else nullif(lower(btrim(p_unit)),'') end;
$$;
create function public.sales_v2_unit_kind(p_unit text) returns text
language sql immutable security invoker set search_path='' as $$
 select case
  when public.sales_v2_unit_family(p_unit) in ('pcs','set','sets','service') then 'discrete'
  when public.sales_v2_unit_family(p_unit) in ('m','kg','g','l','litre','mm','cm','inch','yard') then 'continuous'
  else null end;
$$;
create or replace function public.sales_v2_order_invoice_whole_pieces() returns trigger
language plpgsql security invoker set search_path='' as $$
declare kind text:=public.sales_v2_unit_kind(new.source_snapshot->>'unit');
begin
 if kind is null then raise exception 'order_unit_unclassified';end if;
 if kind='discrete' and trunc(new.quantity)<>new.quantity then raise exception 'whole_order_pieces_required';end if;
 return new;
end $$;
create or replace function public.sales_v2_source_match_unit() returns trigger
language plpgsql security invoker set search_path='' as $$
declare actual_unit text;
begin
 select l.unit into actual_unit from public.purchase_line_items l where l.id=new.purchase_line_id;
 if public.sales_v2_unit_kind(new.source_snapshot->>'unit') is null or public.sales_v2_unit_kind(actual_unit) is null
 then raise exception 'order_unit_unclassified';end if;
 if public.sales_v2_unit_family(new.source_snapshot->>'unit') is distinct from public.sales_v2_unit_family(actual_unit)
 then raise exception 'order_match_unit_changed';end if;
 return new;
end $$;
-- Keep the original command and all wrappers/locks. Replace its single unit
-- validation clause, asserting the expected historical anchor before changing it.
do $$declare definition text; anchor text:='if lower(item->>''unit'') not in (''m'',''mtr'',''metre'',''meter'',''kg'',''g'',''l'',''litre'') and trunc(qty)<>qty then raise exception ''whole_order_pieces_required'';end if;';begin
 select pg_get_functiondef('public.sales_order_before_v2_fulfilment(uuid,uuid,uuid,uuid,uuid,text,jsonb)'::regprocedure) into definition;
 if position(anchor in definition)=0 then raise exception 'sales_v2_unit_validation_anchor_missing';end if;
 execute replace(definition,anchor,'if public.sales_v2_unit_kind(item->>''unit'') is null then raise exception ''order_unit_unclassified'';end if; if public.sales_v2_unit_kind(item->>''unit'')=''discrete'' and trunc(qty)<>qty then raise exception ''whole_order_pieces_required'';end if;');
end $$;
revoke all on function public.sales_v2_unit_kind(text) from public,anon,authenticated;
grant execute on function public.sales_v2_unit_kind(text),public.sales_v2_unit_family(text) to service_role;
commit;
