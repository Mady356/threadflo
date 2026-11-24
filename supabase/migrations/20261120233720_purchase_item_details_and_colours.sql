begin;
-- Optional explicitly entered attributes belong to a newly created Item Master,
-- not just a transient purchase editor. Existing master metadata is never
-- overwritten by a later invoice or an unverified photo suggestion.
do $migration$ declare definition text;anchor text;begin
 select pg_get_functiondef('public.share_post_purchase_legacy(uuid,uuid,uuid,jsonb,jsonb,boolean)'::regprocedure) into definition;
 anchor:=$sql$jsonb_build_object('business_product_code',code,'supplier_item_code',supplier_code),entity);$sql$;
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'Review installed new Item Master creation before Purchase optional details';end if;
 execute replace(definition,anchor,$sql$jsonb_build_object('business_product_code',code,'supplier_item_code',supplier_code,'purchase_attributes',jsonb_strip_nulls(jsonb_build_object(
  'fabric',nullif(left(trim(item->>'fabric'),160),''),'work',nullif(left(trim(item->>'work'),160),''),
  'pattern',nullif(left(trim(item->>'pattern'),160),''),'fit',nullif(left(trim(item->>'fit'),160),''),
  'productState',nullif(left(trim(item->>'productState'),160),''),'collection',nullif(left(trim(item->>'collection'),160),'')))),entity);$sql$);
end $migration$;

create function public.purchase_item_colours(p_business uuid,p_group uuid,p_actor uuid,p_entity uuid,p_product uuid)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare result jsonb;
begin
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin','manager','purchase','inventory'))
  or not exists(select 1 from business_groups where id=p_group and (id=p_business or auth_business_id=p_business)) then raise exception 'not_authorised';end if;
 if not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group)
  or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and (permissions->>'view'='false' or permissions->>'purchase_entry'='false')) then raise exception 'branch_permission_denied';end if;
 if not exists(select 1 from products where id=p_product and business_group_id=p_group and status<>'archived') then raise exception 'product_unavailable';end if;
 select coalesce(jsonb_agg(name order by name),'[]') into result from (
  select min(name) name from (
   select trim(name) name from item_design_colours where business_id=p_business and product_id=p_product
   union all
   select trim(metadata->>'pieceColour') name from inventory_units where product_id=p_product and company_entity_id in(select id from company_entities where business_group_id=p_group)
  ) choices where nullif(name,'') is not null group by lower(name) order by min(name) limit 101
 ) unique_choices;
 return result;
end $$;
revoke all on function public.purchase_item_colours(uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.purchase_item_colours(uuid,uuid,uuid,uuid,uuid) to service_role;
notify pgrst,'reload schema';
commit;
