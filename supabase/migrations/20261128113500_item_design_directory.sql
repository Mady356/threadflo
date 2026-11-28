-- More lists each design once while retaining exact variant-code search.
-- The inventory directory still uses item_master_directory for stock-level rows.
create function public.item_design_directory(
  p_group uuid, p_entity uuid, p_query text, p_category text, p_offset integer
) returns jsonb language sql stable security invoker set search_path = public, pg_temp as $$
  with matched as (
    select distinct coalesce(parent.id, item.id) as design_id
    from products item
    left join products parent on parent.id = item.parent_product_id
      and parent.business_group_id = p_group and parent.current_entity_id = p_entity
      and parent.status <> 'archived'
    where item.business_group_id = p_group and item.current_entity_id = p_entity
      and item.status <> 'archived'
      and (p_category = '' or lower(item.category) = lower(p_category))
      and (p_query = '' or position(lower(p_query) in lower(concat_ws(' ',
        item.title, item.category, item.internal_code, item.barcode,
        item.metadata->>'business_product_code', item.metadata->>'barcode_value',
        item.metadata->>'supplier_item_code', item.metadata->>'colour', item.metadata->>'size'
      ))) > 0)
  ), page as (
    select p.id, p.title, p.category, p.status, p.created_at,
      coalesce(nullif(p.metadata->>'business_product_code', ''), p.internal_code, p.barcode, '') as code,
      nullif(p.metadata->>'unit', '') as unit
    from products p join matched on matched.design_id = p.id
    order by p.created_at desc nulls last, p.id
    limit 41 offset greatest(0, least(p_offset, 100000))
  )
  select jsonb_build_object(
    'rows', coalesce((select jsonb_agg((to_jsonb(r) - 'created_at') || jsonb_build_object('available', null)
        order by created_at desc nulls last, id)
      from (select * from page order by created_at desc nulls last, id limit 40) r), '[]'::jsonb),
    'next', case when (select count(*) from page) > 40 then p_offset + 40 end,
    'at', now()
  );
$$;
revoke all on function public.item_design_directory(uuid,uuid,text,text,integer) from public, anon, authenticated;
grant execute on function public.item_design_directory(uuid,uuid,text,text,integer) to service_role;
