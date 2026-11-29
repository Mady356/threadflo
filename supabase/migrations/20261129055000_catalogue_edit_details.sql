begin;
-- The public command already serializes catalogue/code changes, authorizes branch
-- access and checks replays. Extend its private audited command in place.
do $migration$
declare definition text; anchor text; addition text;
begin
 select pg_get_functiondef('public.item_master_command_before_code(uuid,uuid,uuid,uuid,uuid,jsonb)'::regprocedure) into definition;
 anchor := ' else raise exception ''catalogue_invalid''; end if;' || chr(10) || ' result:=jsonb_build_object';
 addition := $edit$
 elsif p_request->>'action' in ('edit_design','edit_variant') then
  product := (p_request->>'product')::uuid;
  select * into p from products where id=product and business_group_id=p_group and current_entity_id=p_entity for update;
  if not found then raise exception 'catalogue_not_found'; end if;
  if jsonb_typeof(p_request->'revision') is distinct from 'number' or
     coalesce((p.metadata->>'catalogue_revision')::integer,0) is distinct from (p_request->>'revision')::integer then
    raise exception 'catalogue_conflict';
  end if;
  family := coalesce(nullif(p.metadata->>'catalogue_family_id',''),p.parent_product_id::text,p.id::text);
  if p_request->>'action'='edit_design' then
   if family<>product::text or jsonb_typeof(p_request->'title') is distinct from 'string' or
      jsonb_typeof(p_request->'category') is distinct from 'string' or
      length(trim(p_request->>'title')) not between 1 and 240 or length(p_request->>'category')>80 or
      concat(p_request->>'title',p_request->>'category') ~ '[[:cntrl:]]' then raise exception 'catalogue_invalid'; end if;
   before_value := jsonb_build_object('title',p.title,'category',p.category);
   after_value := jsonb_build_object('title',trim(p_request->>'title'),'category',trim(p_request->>'category'));
   update products set title=after_value->>'title', category=after_value->>'category',
     metadata=coalesce(metadata,'{}') || jsonb_build_object('catalogue_revision',(p_request->>'revision')::integer+1),
     updated_at=now() where id=product;
  else
   if family=product::text or jsonb_typeof(p_request->'colour') is distinct from 'string' or
      jsonb_typeof(p_request->'size') is distinct from 'string' or
      length(p_request->>'colour')>80 or length(p_request->>'size')>80 or
      concat(p_request->>'colour',p_request->>'size') ~ '[[:cntrl:]]' then raise exception 'catalogue_invalid'; end if;
   before_value := jsonb_build_object('colour',coalesce(p.metadata->>'colour',''),'size',coalesce(p.metadata->>'size',''));
   after_value := jsonb_build_object('colour',trim(p_request->>'colour'),'size',trim(p_request->>'size'));
   if before_value<>after_value and exists(select 1 from products v where v.business_group_id=p_group and v.current_entity_id=p_entity
      and v.id<>product and v.id::text<>family and v.status<>'archived'
      and coalesce(nullif(v.metadata->>'catalogue_family_id',''),v.parent_product_id::text,v.id::text)=family
      and lower(trim(coalesce(v.metadata->>'colour','')))=lower(after_value->>'colour')
      and lower(trim(coalesce(v.metadata->>'size','')))=lower(after_value->>'size')) then raise exception 'catalogue_variant_in_use'; end if;
   if p_request ? 'amount' then
    if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin','manager')) then
      raise exception 'catalogue_permission_denied'; end if;
    if jsonb_typeof(p_request->'amount') is distinct from 'number' or round((p_request->>'amount')::numeric,2)<>(p_request->>'amount')::numeric then
      raise exception 'catalogue_invalid'; end if;
    -- Preserve the usual price eligibility checks, audit and history atomically.
    perform public.item_master_command(p_business,p_group,p_actor,p_entity,md5(p_operation::text || ':retail')::uuid,
      jsonb_build_object('action','price','product',product,'revision',p_request->'revision','amount',p_request->'amount'));
   end if;
   update products set metadata=coalesce(metadata,'{}') || after_value ||
     jsonb_build_object('catalogue_revision',(p_request->>'revision')::integer+1),updated_at=now() where id=product;
  end if;
$edit$;
 if strpos(definition,anchor)=0 then raise exception 'Review the installed catalogue command before adding detail edits'; end if;
 execute replace(definition,anchor,addition || anchor);
end $migration$;
commit;
