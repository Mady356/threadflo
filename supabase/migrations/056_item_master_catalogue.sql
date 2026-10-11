-- Additive catalogue projection/commands. No inventory receipt, code allocator,
-- model pipeline or replacement attribute store. Service role only; API checks
-- authenticated actor + branch grants before invoking these functions.
create table if not exists public.catalogue_operations (
  business_id uuid not null, operation_id uuid not null,
  actor_id uuid not null, product_id uuid not null references public.products(id),
  request jsonb not null, result jsonb not null,
  created_at timestamptz not null default now(),
  primary key (business_id, operation_id)
);
alter table public.catalogue_operations enable row level security;
revoke all on public.catalogue_operations from public, anon, authenticated;
create index if not exists catalogue_operations_product_history
  on public.catalogue_operations (business_id, product_id, created_at desc);

create or replace function public.item_master_directory(p_group uuid, p_entity uuid, p_query text, p_category text, p_offset integer)
returns jsonb language sql stable security definer set search_path=public as $$
 with chosen as (
  select p.* from products p where p.business_group_id=p_group and p.current_entity_id=p_entity
  and p.status<>'archived'
  and (p_category='' or lower(p.category)=lower(p_category))
  and (p_query='' or position(lower(p_query) in lower(concat_ws(' ',p.title,p.category,p.internal_code,p.barcode,p.metadata->>'business_product_code',p.metadata->>'barcode_value',p.metadata->>'supplier_item_code')))>0)
  order by p.id limit 41 offset greatest(0,least(p_offset,100000))
 ), page as (select * from chosen order by id limit 40)
 select jsonb_build_object('rows',coalesce((select jsonb_agg(jsonb_build_object(
  'id',p.id,'title',p.title,'category',p.category,'status',p.status,
  'code',coalesce(nullif(p.metadata->>'business_product_code',''),p.internal_code,p.barcode,''),
  'available',(select coalesce(sum(greatest(0,u.quantity)),0) from inventory_units u
    join inventory_locations l on l.id=u.location_id and l.company_entity_id=p_entity
    where u.product_id=p.id and u.company_entity_id=p_entity and u.status='in_stock'
    and l.location_type not in ('external_party','transit')
    and not exists (select 1 from jsonb_each(coalesce(u.metadata,'{}')) flag
      where flag.key=any(array['reservation','salesLine','condition','rework','customerOwned','customer_owned'])
      and flag.value not in ('null'::jsonb,'false'::jsonb,'0'::jsonb,'""'::jsonb))),
  'unit',nullif(p.metadata->>'unit','')
 ) order by p.id) from page p),'[]'::jsonb),
 'next',case when (select count(*) from chosen)>40 then p_offset+40 else null end,'at',now());
$$;

create or replace function public.item_master_context(p_business uuid,p_group uuid,p_entity uuid,p_product uuid)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare p products%rowtype; m jsonb; amount numeric; reason text; source text; master jsonb;
begin
 select * into p from products where id=p_product and business_group_id=p_group and current_entity_id=p_entity;
 if not found then raise exception 'catalogue_not_found'; end if;
 m:=coalesce(p.metadata,'{}');
 -- Do not invent a new price-list policy. Existing Sale precedence wins. We
 -- expose a metadata retail rate only when no master/stock-specific override
 -- exists; those branches need their own established pricing editor.
 if nullif(to_jsonb(p)->>'item_master_id','') is not null then
  if to_regclass('public.item_masters') is not null then
   execute 'select gst_inclusive_retail_rate from public.item_masters where id=$1 and business_group_id=$2'
    into amount using (to_jsonb(p)->>'item_master_id')::uuid,p_group;
  end if;
  reason:='This product uses Item Master pricing. Edit through the authorised pricing workflow; this editor does not override it.';
  source:='Item Master pricing';
 elsif exists(select 1 from inventory_units where product_id=p.id and company_entity_id=p_entity and selling_price is not null and status in ('in_stock','reserved')) then
  select case when count(distinct selling_price)=1 then min(selling_price) else null end into amount
   from inventory_units where product_id=p.id and company_entity_id=p_entity and selling_price is not null and status in ('in_stock','reserved');
  reason:='Stock-specific selling rates apply. Select the stock/price scope in Sales; no branch-wide override is made here.';
  source:='Current stock selling rate';
 else
  amount:=case when jsonb_typeof(m->'gst_inclusive_retail_rate')='number' then (m->>'gst_inclusive_retail_rate')::numeric
    when jsonb_typeof(to_jsonb(p)->'price')='number' then (to_jsonb(p)->>'price')::numeric else null end;
  source:='Product retail rate (GST inclusive)';
 end if;
 return jsonb_build_object('id',p.id,'status',p.status,'code',coalesce(nullif(m->>'business_product_code',''),p.internal_code,p.barcode,''),
 'barcode',coalesce(nullif(m->>'barcode_value',''),p.barcode,nullif(m->>'business_product_code',''),p.internal_code),
 'unit',nullif(m->>'unit',''),'branch',(select name from company_entities where id=p_entity),
 'aliases',case when nullif(m->>'supplier_item_code','') is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('code',m->>'supplier_item_code','supplierId',p.supplier_id,'source','Product supplier reference')) end,
 'variants',coalesce((select jsonb_agg(jsonb_build_object('id',v.id,'title',v.title,'code',coalesce(nullif(v.metadata->>'business_product_code',''),v.internal_code,v.barcode,''),'selected',v.id=p.id) order by v.id)
 from products v where v.business_group_id=p_group and v.current_entity_id=p_entity and (
   coalesce(nullif(to_jsonb(v)->>'parent_product_id',''),v.id::text)=coalesce(nullif(to_jsonb(p)->>'parent_product_id',''),p.id::text)
   or (nullif(m->>'catalogue_family_id','') is not null and v.metadata->>'catalogue_family_id'=m->>'catalogue_family_id'))),'[]'::jsonb),
 'price',jsonb_build_object('amount',amount,'source',source,'editable',reason is null,'reason',reason,'revision',coalesce((m->>'catalogue_revision')::integer,0)),
 'history',coalesce((select jsonb_agg(h) from (select operation_id as id,created_at as at,actor_id as actor,request->>'action' as action,result->'before' as before,result->'after' as after from catalogue_operations where business_id=p_business and product_id=p.id order by created_at desc limit 50) h),'[]'::jsonb));
end $$;

create or replace function public.item_master_command(p_business uuid,p_group uuid,p_actor uuid,p_entity uuid,p_operation uuid,p_request jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare prior catalogue_operations%rowtype; product uuid; p products%rowtype; result jsonb; before_value jsonb; after_value jsonb; family text;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,0));
 select * into prior from catalogue_operations where business_id=p_business and operation_id=p_operation;
 if found then
  if prior.actor_id<>p_actor or prior.request<>p_request or not exists(select 1 from products where id=prior.product_id and business_group_id=p_group and current_entity_id=p_entity) then raise exception 'catalogue_operation_changed'; end if;
  return prior.result;
 end if;
 if not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group) then raise exception 'catalogue_not_found'; end if;
 if p_request->>'action'='create' then
  if length(trim(coalesce(p_request->>'title','')))=0 or length(p_request->>'title')>240 then raise exception 'catalogue_invalid'; end if;
  product:=gen_random_uuid(); family:=product::text;
  if nullif(p_request->>'parent','') is not null then
   select * into p from products where id=(p_request->>'parent')::uuid and business_group_id=p_group and current_entity_id=p_entity for update;
   if not found then raise exception 'catalogue_not_found'; end if;
   family:=coalesce(nullif(to_jsonb(p)->>'parent_product_id',''),p.id::text);
   if not exists(select 1 from products where id=family::uuid and business_group_id=p_group and current_entity_id=p_entity) then raise exception 'catalogue_not_found'; end if;
   update products set metadata=coalesce(metadata,'{}')||jsonb_build_object('catalogue_family_id',family) where id=p.id;
  end if;
  -- The required technical SKU is a UUID, never presented as an issued code.
  insert into products(id,business_group_id,sku,title,category,status,product_type,source_type,created_by,current_entity_id,parent_product_id,metadata)
   values(product,p_group,product::text,trim(p_request->>'title'),coalesce(nullif(p_request->>'category',''),'Uncategorised'),'active','item','other',p_actor,p_entity,case when nullif(p_request->>'parent','') is not null then family::uuid else null end,
    jsonb_build_object('catalogue_family_id',family,'catalogue_revision',0,'catalogue_code_pending',true,'unit',p_request->>'unit'));
  after_value:=jsonb_build_object('title',trim(p_request->>'title'),'code_status','pending');
 elsif p_request->>'action'='price' then
  product:=(p_request->>'product')::uuid;
  select * into p from products where id=product and business_group_id=p_group and current_entity_id=p_entity for update;
  if not found then raise exception 'catalogue_not_found'; end if;
  if coalesce((p.metadata->>'catalogue_revision')::integer,0)<>(p_request->>'revision')::integer then raise exception 'catalogue_conflict'; end if;
  if not (item_master_context(p_business,p_group,p_entity,product)->'price'->>'editable')::boolean then raise exception 'catalogue_price_scope'; end if;
  if jsonb_typeof(p_request->'amount')<>'number' or (p_request->>'amount')::numeric<0 or (p_request->>'amount')::numeric>100000000 then raise exception 'catalogue_invalid'; end if;
  before_value:=p.metadata->'gst_inclusive_retail_rate'; after_value:=p_request->'amount';
  update products set metadata=coalesce(metadata,'{}')||jsonb_build_object('gst_inclusive_retail_rate',after_value,'catalogue_revision',(p_request->>'revision')::integer+1),updated_at=now() where id=product;
 else raise exception 'catalogue_invalid'; end if;
 result:=jsonb_build_object('id',product,'before',before_value,'after',after_value);
 insert into catalogue_operations(business_id,operation_id,actor_id,product_id,request,result) values(p_business,p_operation,p_actor,product,p_request,result);
 return result;
end $$;
revoke all on function public.item_master_directory(uuid,uuid,text,text,integer) from public,anon,authenticated;
revoke all on function public.item_master_context(uuid,uuid,uuid,uuid) from public,anon,authenticated;
revoke all on function public.item_master_command(uuid,uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.item_master_directory(uuid,uuid,text,text,integer),public.item_master_context(uuid,uuid,uuid,uuid),public.item_master_command(uuid,uuid,uuid,uuid,uuid,jsonb) to service_role;
