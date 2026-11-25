-- T01/T02: expose an actual immutable ADJ reference in the existing bounded
-- invoice projection. No new event, historical backfill, money or stock write.
begin;
alter function public.sales_v2_invoice_index(uuid,uuid,uuid,uuid,text,text,integer,integer)
 rename to sales_v2_invoice_index_before_adjustment_source;
revoke all on function public.sales_v2_invoice_index_before_adjustment_source(uuid,uuid,uuid,uuid,text,text,integer,integer)
 from public,anon,authenticated,service_role;
create function public.sales_v2_invoice_index(
 p_actor uuid,p_business uuid,p_group uuid,p_entity uuid,
 p_filter text default 'All',p_query text default '',p_offset integer default 0,p_limit integer default 20
) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;rows_now jsonb;
begin
 -- The original function enforces actor/business/entity and confirmed sources
 -- before paging. Do not broaden that scope while adding display metadata.
 result:=public.sales_v2_invoice_index_before_adjustment_source(p_actor,p_business,p_group,p_entity,p_filter,p_query,p_offset,p_limit);
 select coalesce(jsonb_agg(r.value||jsonb_build_object('adjustment_reference',a.reference) order by r.ordinality),'[]'::jsonb)
 into rows_now
 from jsonb_array_elements(result->'invoices') with ordinality r(value,ordinality)
 left join lateral (
  select adjustment.reference
  from public.sales_amount_adjustments adjustment
  where adjustment.business_id=p_business and adjustment.business_group_id=p_group
   and adjustment.company_entity_id=p_entity and adjustment.visit_id=(r.value->>'id')::uuid
  order by adjustment.source_revision desc,adjustment.created_at desc,adjustment.id desc limit 1
 ) a on true;
 return jsonb_set(result,'{invoices}',rows_now);
end $$;
-- Retain the same service-only read boundary as the original RPC. The prior
-- helper remains service-executable because this security-invoker wrapper
-- calls it; it is still never executable by browser roles.
grant execute on function public.sales_v2_invoice_index_before_adjustment_source(uuid,uuid,uuid,uuid,text,text,integer,integer) to service_role;
revoke all on function public.sales_v2_invoice_index(uuid,uuid,uuid,uuid,text,text,integer,integer) from public,anon,authenticated;
grant execute on function public.sales_v2_invoice_index(uuid,uuid,uuid,uuid,text,text,integer,integer) to service_role;
notify pgrst,'reload schema';
commit;
