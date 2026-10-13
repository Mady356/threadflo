begin;
-- A resolved photo may refer to an already-known identity. Keep its product ID,
-- stock, jobs, transactions and photo bindings intact; only the identity links.
alter table public.item_colour_identities add column canonical_product_id uuid references public.item_colour_identities(product_id);
alter table public.item_colour_identities add constraint colour_identity_link
 check(canonical_product_id is null or (canonical_product_id<>product_id and colour_key=''));
create index item_colour_identity_members on public.item_colour_identities(business_id,canonical_product_id) where canonical_product_id is not null;
create table public.item_colour_code_aliases(
 business_id uuid not null,product_id uuid not null references public.products(id),code text not null,
 created_at timestamptz not null default now(),primary key(business_id,product_id,code)
);
alter table public.item_colour_code_aliases enable row level security;
revoke all on public.item_colour_code_aliases from public,anon,authenticated;
grant all on public.item_colour_code_aliases to service_role;
create index item_colour_old_code on public.item_colour_code_aliases(business_id,lower(code));

create function public.colour_identity_root(p_business uuid,p_product uuid) returns uuid
language sql stable security definer set search_path=public as $$
 select coalesce((select coalesce(canonical_product_id,product_id) from item_colour_identities where business_id=p_business and product_id=p_product),p_product)
$$;
create function public.colour_identity_members(p_business uuid,p_product uuid) returns setof uuid
language sql stable security definer set search_path=public as $$
 select colour_identity_root(p_business,p_product)
 union select product_id from item_colour_identities where business_id=p_business and canonical_product_id=colour_identity_root(p_business,p_product)
$$;

-- Preview and mutation share the same authorisation, source and naming checks.
create function public.preview_item_colour_resolution(p_business uuid,p_group uuid,p_actor uuid,p_entity uuid,p_product uuid,p_colour text)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare p products%rowtype; identity_row item_colour_identities%rowtype; target products%rowtype;
 rule jsonb:=item_naming_rule(p_business); naming jsonb; parts jsonb; code text; colour text:=item_identity_key(p_colour); target_id uuid;
begin
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin')) then raise exception 'colour_owner_required';end if;
 if not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business))
  or not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group) then raise exception 'colour_scope';end if;
 select * into p from products where id=p_product and business_group_id=p_group and status<>'archived';
 if not found then raise exception 'colour_not_found';end if;
 if p.current_entity_id is distinct from p_entity and not exists(select 1 from inventory_units where product_id=p_product and company_entity_id=p_entity) then raise exception 'colour_scope';end if;
 select * into identity_row from item_colour_identities where business_id=p_business and product_id=p_product;
 if not found or p.metadata->>'identity_version' is distinct from '2' then raise exception 'colour_legacy_unchanged';end if;
 if identity_row.colour_key<>'' or identity_row.canonical_product_id is not null or p.metadata->>'colour_pending' is distinct from 'true' then raise exception 'colour_already_resolved';end if;
 if exists(select 1 from entity_access a where a.user_id=p_actor and a.company_entity_id in (p_entity,p.current_entity_id)
   and (a.permissions->>'view'='false' or a.permissions->>'view_product_passport'='false' or a.permissions->>'item_master_edit'='false')) then raise exception 'colour_permission_denied';end if;
 if colour='' then return jsonb_build_object('productId',p.id,'code',p.metadata->>'business_product_code','choices',rule->'colourLabels','revision',coalesce((p.metadata->>'colour_resolution_revision')::integer,0));end if;
 if not (rule->'colourLabels' ? colour) then raise exception 'colour_not_configured';end if;
 select product_id into target_id from item_colour_identities where business_id=p_business and who_id=identity_row.who_id and kind=identity_row.kind
  and product_key=identity_row.product_key and design_key=identity_row.design_key and colour_key=colour;
 if target_id is not null then
  select * into target from products where id=target_id and business_group_id=p_group and status<>'archived';
  if not found then raise exception 'colour_target_archived';end if;
  -- No conversion or transfer is implied by resolving a colour.
  if item_identity_key(p.metadata->>'unit')<>item_identity_key(target.metadata->>'unit') then raise exception 'colour_unit_mismatch';end if;
  if exists(select 1 from entity_access a where a.user_id=p_actor and a.company_entity_id=target.current_entity_id
   and (a.permissions->>'view'='false' or a.permissions->>'view_product_passport'='false' or a.permissions->>'item_master_edit'='false')) then raise exception 'colour_permission_denied';end if;
  code:=target.metadata->>'business_product_code';
 else
  target_id:=p_product;
  naming:=coalesce(p.metadata->'item_naming_rule',rule);
  parts:=coalesce(p.metadata->'item_naming_parts',item_naming_parts(naming,identity_row.who_id,p.category,
    coalesce(p.metadata->>'supplier_item_code',p.metadata->>'design_number'),''));
  parts:=jsonb_set(parts,'{colour}',rule->'colourLabels'->colour);
  code:=item_business_code(naming,parts);
 end if;
 return jsonb_build_object('productId',p.id,'code',p.metadata->>'business_product_code','colour',colour,
  'colourLabel',rule->'colourLabels'->colour,'nextCode',code,'canonicalProductId',target_id,'linksExisting',target_id<>p_product,
  'revision',coalesce((p.metadata->>'colour_resolution_revision')::integer,0));
end $$;

create function public.resolve_item_colour(p_business uuid,p_group uuid,p_actor uuid,p_entity uuid,p_operation uuid,p_request jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare prior catalogue_operations%rowtype; preview jsonb; result jsonb; product uuid:=(p_request->>'productId')::uuid;
 target uuid; code text; colour text:=item_identity_key(p_request->>'colour');
begin
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin')) then raise exception 'colour_owner_required';end if;
 if not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business)) then raise exception 'colour_scope';end if;
 -- Same lock as purchase posting/manual creation: no duplicate identity or lost stock on races.
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||':purchase-share-post',0));
 select * into prior from catalogue_operations where business_id=p_business and operation_id=p_operation;
 if found then
  if prior.actor_id<>p_actor or prior.request<>(p_request||jsonb_build_object('entity',p_entity)) then raise exception 'colour_request_changed';end if;
  if exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and (permissions->>'view'='false' or permissions->>'view_product_passport'='false' or permissions->>'item_master_edit'='false')) then raise exception 'colour_permission_denied';end if;
  return prior.result;
 end if;
 if p_request->>'action' is distinct from 'resolve_colour' or colour='' then raise exception 'colour_not_configured';end if;
 perform 1 from products where id=product for update;
 preview:=preview_item_colour_resolution(p_business,p_group,p_actor,p_entity,product,colour);
 if (p_request->>'revision')::integer is distinct from (preview->>'revision')::integer
  or p_request->>'expectedCode' is distinct from preview->>'nextCode'
  or p_request->>'expectedTarget' is distinct from preview->>'canonicalProductId' then raise exception 'colour_preview_changed';end if;
 target:=(preview->>'canonicalProductId')::uuid;code:=preview->>'nextCode';
 insert into item_colour_code_aliases(business_id,product_id,code) values(p_business,product,preview->>'code') on conflict do nothing;
 update item_colour_identities set colour_key=case when target=product then colour else '' end,
  canonical_product_id=case when target=product then null else target end where business_id=p_business and product_id=product;
 update products set metadata=metadata||jsonb_build_object('colour',colour,'colour_pending',false,'colourSource','owner',
  'business_product_code',code,'canonical_product_id',target,'colour_resolution_revision',(preview->>'revision')::integer+1,
  'colour_resolved_by',p_actor,'colour_resolved_at',now()),updated_at=now() where id=product;
 -- Update only the new workflow's display labels, never quantities, amounts,
 -- supplier codes or historical product references. Original labels remain in the audit.
 update purchase_line_items set internal_code=code where product_id=product and exists(
  select 1 from purchase_entries e where e.id=purchase_entry_id and e.business_group_id=p_group);
 update purchase_invoice_receipts r set document=jsonb_set(r.document,'{lines}',(
  select jsonb_agg(case when l->>'pid'=product::text then l||jsonb_build_object('code',code,'colour',colour,'colourSource','owner') else l end order by n)
  from jsonb_array_elements(r.document->'lines') with ordinality x(l,n)))
 where r.business_id=p_business and r.stage='posted' and r.document#>>'{h,item_identity_version}'='2' and exists(
  select 1 from jsonb_array_elements(r.document->'lines') l where l->>'pid'=product::text);
 result:=preview||jsonb_build_object('resolved',true,'before',jsonb_build_object('code',preview->>'code','colour',''),
  'after',jsonb_build_object('code',code,'colour',colour,'canonicalProductId',target),'at',now());
 insert into catalogue_operations(business_id,operation_id,actor_id,product_id,request,result)
 values(p_business,p_operation,p_actor,product,p_request||jsonb_build_object('entity',p_entity),result);
 return result;
end $$;

create function public.colour_inventory_group(p_business uuid,p_group uuid,p_entity uuid,p_product uuid)
returns jsonb language sql stable security definer set search_path=public as $$
 with members as (
  select p.* from products p where p.id in (select colour_identity_members(p_business,p_product)) and p.business_group_id=p_group and p.status<>'archived'
   and (p.current_entity_id=p_entity or exists(select 1 from inventory_units u where u.product_id=p.id and u.company_entity_id=p_entity))
 ) select case when exists(select 1 from members) then jsonb_build_object(
  'canonicalProductId',colour_identity_root(p_business,p_product),
  'members',(select jsonb_agg(jsonb_build_object('id',m.id,'code',m.metadata->>'business_product_code','photo',m.image_url,'entity',m.current_entity_id) order by m.created_at,m.id) from members m),
  'available',(select coalesce(sum(u.quantity),0) from inventory_units u where u.product_id in (select id from members) and u.company_entity_id=p_entity and u.status='in_stock')
 ) else null end
$$;

create or replace function public.colour_inventory_directory(p_business uuid,p_group uuid,p_entity uuid,p_query text,p_purchase uuid,p_offset integer)
returns jsonb language sql stable security definer set search_path=public as $$
 with scoped as (
  select p.*,colour_identity_root(p_business,p.id) root_id from products p where p.business_group_id=p_group and p.status<>'archived'
   and (p.current_entity_id=p_entity or exists(select 1 from inventory_units u where u.product_id=p.id and u.company_entity_id=p_entity))
 ), groups as (
  select s.root_id,max(s.created_at) newest,
   bool_or(lower(p_query)=lower(coalesce(s.metadata->>'business_product_code',s.internal_code,s.barcode,''))
    or exists(select 1 from item_colour_code_aliases a where a.business_id=p_business and a.product_id=s.id and lower(a.code)=lower(p_query))) exact_match
  from scoped s where
   (p_query='' or position(lower(p_query) in lower(concat_ws(' ',s.title,s.internal_code,s.barcode,s.legacy_code,s.metadata->>'business_product_code',s.metadata->>'supplier_item_code')))>0
    or exists(select 1 from item_colour_code_aliases a where a.business_id=p_business and a.product_id=s.id and position(lower(p_query) in lower(a.code))>0))
   and (p_purchase is null or exists(select 1 from purchase_line_items l join purchase_entries e on e.id=l.purchase_entry_id
    where l.product_id=s.id and e.id=p_purchase and e.business_group_id=p_group and e.company_entity_id=p_entity))
  group by s.root_id
 ), chosen as (
  select p.*,g.newest,g.exact_match from groups g join products p on p.id=g.root_id and p.business_group_id=p_group and p.status<>'archived'
  order by g.newest desc,p.id limit 41 offset greatest(0,least(p_offset,100000))
 ), page as (select * from chosen order by newest desc,id limit 40)
 select jsonb_build_object('rows',coalesce((select jsonb_agg(jsonb_build_object(
  'id',p.id,'title',p.title,'category',p.category,'code',coalesce(p.metadata->>'business_product_code',p.internal_code,p.barcode,''),
  'photo',coalesce(p.image_url,(select image_url from scoped s where s.root_id=p.id and image_url is not null order by created_at desc limit 1)),
  'unit',coalesce(p.metadata->>'unit','pcs'),'colour',p.metadata->>'colour','exactMatch',p.exact_match,
  'price',(item_master_context(p_business,p_group,p.current_entity_id,p.id)->'price'->'amount'),
  'available',(select coalesce(sum(u.quantity),0) from inventory_units u where u.product_id in (select id from scoped s where s.root_id=p.id) and u.company_entity_id=p_entity and u.status='in_stock')
 ) order by p.newest desc,p.id) from page p),'[]'::jsonb),
 'next',case when (select count(*) from chosen)>40 then p_offset+40 else null end,'at',now());
$$;

create or replace function public.colour_inventory_purchases(p_group uuid,p_entity uuid,p_product uuid)
returns jsonb language sql stable security definer set search_path=public as $$
 with business as (select coalesce(auth_business_id,id) id from business_groups where id=p_group),
 members as (select colour_identity_members((select id from business),p_product) id)
 select coalesce(jsonb_agg(to_jsonb(history) order by history.date desc,history.id),'[]'::jsonb) from (
  select e.id,e.invoice_number as invoice,e.invoice_date as date,l.quantity as qty,l.rate,l.product_id as "productId"
  from purchase_line_items l join purchase_entries e on e.id=l.purchase_entry_id
  where l.product_id in (select id from members) and e.business_group_id=p_group and e.company_entity_id=p_entity
   and e.status not in ('draft','cancelled')
  order by e.invoice_date desc,e.id,l.id limit 50
 ) history
$$;

revoke all on function colour_identity_root(uuid,uuid),colour_identity_members(uuid,uuid),
 preview_item_colour_resolution(uuid,uuid,uuid,uuid,uuid,text),resolve_item_colour(uuid,uuid,uuid,uuid,uuid,jsonb),
 colour_inventory_group(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function colour_identity_root(uuid,uuid),colour_identity_members(uuid,uuid),
 preview_item_colour_resolution(uuid,uuid,uuid,uuid,uuid,text),resolve_item_colour(uuid,uuid,uuid,uuid,uuid,jsonb),
 colour_inventory_group(uuid,uuid,uuid,uuid) to service_role;
notify pgrst,'reload schema';
commit;
