begin;
-- Ports the remaining Sales A (#16) guarantees onto Sales V2's own tables.
-- Additive triggers only: no command body is renamed, rewritten or patched.
create function public.sales_v2_unit_family(p_unit text) returns text
language sql immutable security invoker set search_path='' as $$
 select case when lower(btrim(coalesce(nullif(p_unit,''),'pcs'))) in ('pcs','pc','piece','pieces') then 'pcs'
  when lower(btrim(p_unit)) in ('m','mtr','metre','meter') then 'm'
  else lower(btrim(p_unit)) end;
$$;
revoke all on function public.sales_v2_unit_family(text) from public,anon,authenticated;

-- Order invoice quantities on piece-counted lines are whole pieces.
create function public.sales_v2_order_invoice_whole_pieces() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if public.sales_v2_unit_family(new.source_snapshot->>'unit') not in ('m','kg','g','l','litre') and trunc(new.quantity)<>new.quantity
 then raise exception 'whole_order_pieces_required';end if;
 return new;
end $$;
create trigger sales_v2_order_invoice_whole_pieces before insert on public.sales_order_invoice_allocations
 for each row execute function public.sales_v2_order_invoice_whole_pieces();

-- A received Purchase lot keeps the unit family of the order line it fulfils.
create function public.sales_v2_source_match_unit() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if public.sales_v2_unit_family(new.source_snapshot->>'unit') is distinct from
  public.sales_v2_unit_family((select l.unit from public.purchase_line_items l where l.id=new.purchase_line_id))
 then raise exception 'order_match_unit_changed';end if;
 return new;
end $$;
create trigger sales_v2_source_match_unit before insert on public.sales_order_source_matches
 for each row execute function public.sales_v2_source_match_unit();

-- A checkout line linked to an SO line cannot silently drop or move that link
-- and so bypass the order demand transaction. Removing the line stays explicit.
create function public.sales_v2_protect_order_link() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if exists(select 1 from jsonb_array_elements(coalesce(new.document#>'{document,lines}','[]')) l
  where nullif(l->>'sourceSalesOrderLineId','') is not null and nullif(l->>'sourceSalesOrderId','') is null)
 then raise exception 'order_invoice_source_missing';end if;
 if tg_op='UPDATE' and exists(select 1 from jsonb_array_elements(coalesce(old.document#>'{document,lines}','[]')) o
  join jsonb_array_elements(coalesce(new.document#>'{document,lines}','[]')) n on n->>'id'=o->>'id'
  where nullif(o->>'sourceSalesOrderId','') is not null
   and (n->>'sourceSalesOrderId' is distinct from o->>'sourceSalesOrderId' or n->>'sourceSalesOrderLineId' is distinct from o->>'sourceSalesOrderLineId'))
 then raise exception 'order_invoice_source_changed';end if;
 return new;
end $$;
create trigger sales_v2_protect_order_link before insert or update of document on public.sales_visits
 for each row execute function public.sales_v2_protect_order_link();
revoke all on function public.sales_v2_order_invoice_whole_pieces() from public,anon,authenticated;
revoke all on function public.sales_v2_source_match_unit() from public,anon,authenticated;
revoke all on function public.sales_v2_protect_order_link() from public,anon,authenticated;
commit;
