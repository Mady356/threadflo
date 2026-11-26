-- Bounded, literal search before pagination. This is a server-only read API;
-- authorisation remains productionAccess, not caller-supplied JWT metadata.
create or replace function public.production_transfer_search(
  p_business uuid, p_entity uuid, p_actor uuid,
  p_query text default '', p_state text default 'active', p_offset integer default 0
) returns table(document jsonb)
language sql stable security invoker set search_path = '' as $$
  select t.document
  from public.godown_transfers t
  join public.inventory_locations src on src.id::text = t.document ->> 'from'
  join public.inventory_locations dst on dst.id::text = t.document ->> 'to'
  where t.business_id = p_business and t.company_entity_id = p_entity
    and src.company_entity_id = p_entity and dst.company_entity_id = p_entity
    and (t.status <> 'draft' or t.created_by = p_actor)
    and ((p_state = 'active' and t.status <> 'arrived')
      or (p_state = 'completed' and t.status = 'arrived'))
    and length(coalesce(p_query, '')) <= 200
    and (coalesce(p_query, '') = '' or strpos(lower(concat_ws(' ',
      t.document ->> 'reference', src.name, dst.name, t.document -> 'lines')), lower(p_query)) > 0
      or exists (
        select 1 from jsonb_array_elements(coalesce(t.document->'lines','[]'::jsonb)) line
        join public.inventory_units stock on stock.company_entity_id=p_entity
          and stock.id::text in (line->>'stockId',line->>'custodyId')
        where strpos(lower(coalesce(stock.barcode,'')),lower(p_query))>0
      ))
    and p_offset between 0 and 100000
  order by t.updated_at desc, t.id
  limit 26 offset greatest(0, least(p_offset, 100000));
$$;
revoke all on function public.production_transfer_search(uuid,uuid,uuid,text,text,integer) from public, anon, authenticated;
grant execute on function public.production_transfer_search(uuid,uuid,uuid,text,text,integer) to service_role;
