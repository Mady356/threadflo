begin;
-- Adapted Sales-only safeguards from PR35 5344381b8c976ce0765ae44dc52c4ae00e10fc2b.
-- Preserve the current spelling-only unit contract. Missing units are unknown,
-- never defaulted to pcs; no command, issued document or stock history is rewritten.
create function public.sales_v2_order_invoice_quantity_guard() returns trigger
language plpgsql security invoker set search_path='' as $$
declare unit text:=public.sales_v2_quantity_unit(new.source_snapshot->>'unit');
begin
 if unit='' then raise exception 'order_unit_unclassified';end if;
 if unit not in ('m','kg','g','l') and trunc(new.quantity)<>new.quantity
 then raise exception 'whole_order_pieces_required';end if;
 return new;
end $$;
create trigger sales_v2_order_invoice_quantity_guard before insert on public.sales_order_invoice_allocations
 for each row execute function public.sales_v2_order_invoice_quantity_guard();

create function public.sales_v2_source_match_quantity_unit_guard() returns trigger
language plpgsql security invoker set search_path='' as $$
declare actual_unit text;requested_unit text:=public.sales_v2_quantity_unit(new.source_snapshot->>'unit');
begin
 select public.sales_v2_quantity_unit(l.unit) into actual_unit from public.purchase_line_items l where l.id=new.purchase_line_id;
 if requested_unit='' or coalesce(actual_unit,'')='' then raise exception 'order_unit_unclassified';end if;
 if requested_unit is distinct from actual_unit then raise exception 'order_match_unit_changed';end if;
 return new;
end $$;
create trigger sales_v2_source_match_quantity_unit_guard before insert on public.sales_order_source_matches
 for each row execute function public.sales_v2_source_match_quantity_unit_guard();

create function public.sales_v2_order_link_immutable_guard() returns trigger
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
create trigger sales_v2_order_link_immutable_guard before insert or update of document on public.sales_visits
 for each row execute function public.sales_v2_order_link_immutable_guard();
revoke all on function public.sales_v2_order_invoice_quantity_guard(),public.sales_v2_source_match_quantity_unit_guard(),public.sales_v2_order_link_immutable_guard() from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
