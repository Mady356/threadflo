begin;

-- Service-only read model. Application checks actor/branch permission first;
-- exact product/group/entity binding is independently enforced here.
create or replace function public.passport_stock_summary(p_group uuid,p_product uuid,p_entity uuid)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_here uuid; v_result jsonb;
begin
  select current_location_id into v_here from products
    where id=p_product and business_group_id=p_group and current_entity_id=p_entity;
  if not found then raise exception 'Product not available in this branch' using errcode='42501'; end if;
  with locations as (
    select id,name,location_type from inventory_locations where company_entity_id=p_entity
  ), units as (
    select u.location_id,greatest(0,u.quantity) as quantity,u.status,u.metadata,
      (u.status::text='reserved' or coalesce(u.metadata->'reservation','null'::jsonb) not in ('null'::jsonb,'false'::jsonb,'0'::jsonb,'""'::jsonb)
        or coalesce(u.metadata->'salesLine','null'::jsonb) not in ('null'::jsonb,'false'::jsonb,'0'::jsonb,'""'::jsonb)) as reserved,
      coalesce(u.metadata->'condition','null'::jsonb) not in ('null'::jsonb,'false'::jsonb,'0'::jsonb,'""'::jsonb) as held,
      (coalesce(u.metadata->'rework','null'::jsonb) not in ('null'::jsonb,'false'::jsonb,'0'::jsonb,'""'::jsonb)
        or coalesce(u.metadata->'customerOwned','null'::jsonb) not in ('null'::jsonb,'false'::jsonb,'0'::jsonb,'""'::jsonb)
        or coalesce(u.metadata->'customer_owned','null'::jsonb) not in ('null'::jsonb,'false'::jsonb,'0'::jsonb,'""'::jsonb)) as unavailable
    from inventory_units u where product_id=p_product and company_entity_id=p_entity
      and status::text in ('in_stock','reserved','in_production')
  ), balances as (
    select location_id,sum(quantity) as on_hand,
      sum(quantity) filter(where not reserved and not held and not unavailable) as available,
      sum(quantity) filter(where reserved) as reserved,
      sum(quantity) filter(where held) as held,
      sum(quantity) filter(where held and reserved) as overlap,
      sum(quantity) filter(where not reserved and not held and unavailable) as unavailable
    from units where status::text in ('in_stock','reserved') group by location_id
  ), store_rows as (
    select l.id,l.name,jsonb_build_object(
      'id',l.id,'name',l.name,'here',coalesce(l.id=v_here,false),
      'onHand',coalesce(b.on_hand,0),'available',coalesce(b.available,0),
      'reserved',coalesce(b.reserved,0),'held',coalesce(b.held,0),
      'overlap',coalesce(b.overlap,0),'unavailable',coalesce(b.unavailable,0),
      'additive',coalesce(b.overlap,0)=0 and coalesce(b.unavailable,0)=0) as value
    from locations l left join balances b on b.location_id=l.id
    where l.location_type::text not in ('external_party','transit')
  ), custody_rows as (
    select l.name,l.id,case when jsonb_typeof(u.metadata->'productionJob')='string' then u.metadata->>'productionJob' end as job,
      coalesce(u.metadata->>'unit','pcs') as unit,sum(u.quantity) as quantity
    from units u join locations l on l.id=u.location_id
    where u.quantity>0 and (u.status::text='in_production' or l.location_type::text='external_party' and u.status::text in ('in_stock','reserved'))
    group by l.name,l.id,case when jsonb_typeof(u.metadata->'productionJob')='string' then u.metadata->>'productionJob' end,coalesce(u.metadata->>'unit','pcs')
  ) select jsonb_build_object('at',transaction_timestamp(),
      'locations',coalesce((select jsonb_agg(value order by name,id) from store_rows),'[]'::jsonb),
      'custody',coalesce((select jsonb_agg(jsonb_build_object('location',name,'quantity',quantity,'unit',unit,'jobId',job) order by name,id,job,unit) from custody_rows),'[]'::jsonb)) into v_result;
  return v_result;
end;
$$;
revoke all on function public.passport_stock_summary(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.passport_stock_summary(uuid,uuid,uuid) to service_role;
notify pgrst,'reload schema';
commit;
