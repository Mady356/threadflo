begin;
-- Validate new explicit custody metadata within the existing transaction and
-- replay boundary. Existing historical handovers are not backfilled or edited.
-- The existing command continues to lock/check exact original invoice lines,
-- readiness, remaining quantities and the inventory allocation once.
do $$declare definition text;anchor text;begin
 select pg_get_functiondef('public.sales_visit_before_v2_fulfilment(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) into definition;
 anchor:=' if p_action=''payment'' then';
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'handover_confirmation_anchor_missing_or_ambiguous';end if;
 definition:=replace(definition,anchor,$guard$
 if p_action='handover' and p_payload ? 'handover' then
  if jsonb_typeof(p_payload->'handover') is distinct from 'object'
   or p_payload#>>'{handover,version}' is distinct from '1'
   or jsonb_typeof(p_payload#>'{handover,version}') is distinct from 'number'
   or jsonb_typeof(p_payload#>'{handover,method}') is distinct from 'string'
   or length(p_payload#>>'{handover,method}')>100
   or length(btrim(p_payload#>>'{handover,method}')) not between 1 and 100
   or jsonb_typeof(p_payload#>'{handover,recipient}') is distinct from 'string'
   or length(p_payload#>>'{handover,recipient}')>200
   or length(btrim(p_payload#>>'{handover,recipient}')) not between 1 and 200
   or jsonb_typeof(p_payload->'lines') is distinct from 'array'
   or jsonb_array_length(p_payload->'lines') not between 1 and 150
   or (select count(distinct value->>'id') from jsonb_array_elements(p_payload->'lines'))<>jsonb_array_length(p_payload->'lines')
   or exists(select 1 from jsonb_array_elements(p_payload->'lines') line where jsonb_typeof(line->'quantity') is distinct from 'number' or (line->>'quantity')::numeric<=0 or (line->>'quantity')::numeric<>round((line->>'quantity')::numeric,3))
  then raise exception 'verify_physical_handover_details';end if;
  if p_payload->'handover' ? 'orderId' and (
    not exists(select 1 from public.sales_orders o where o.id::text=p_payload#>>'{handover,orderId}' and o.business_id=p_business and o.business_group_id=p_group and o.company_entity_id=entity)
    or exists(select 1 from jsonb_array_elements(p_payload->'lines') item where not exists(
      select 1 from public.sales_order_invoice_allocations a where a.invoice_line_id::text=item->>'id' and a.visit_id=p_id
       and a.order_id::text=p_payload#>>'{handover,orderId}' and a.business_id=p_business and a.company_entity_id=entity)))
   then raise exception 'handover_original_order_items_required';end if;
 end if;
$guard$||anchor);execute definition;
end $$;
create function public.sales_v2_handover_confirmation_version() returns integer language sql stable security invoker set search_path='' as $$select 1$$;
revoke all on function public.sales_v2_handover_confirmation_version() from public,anon,authenticated;
grant execute on function public.sales_v2_handover_confirmation_version() to service_role;
notify pgrst,'reload schema';
commit;
