begin;
create function public.colour_inventory_directory(p_business uuid,p_group uuid,p_entity uuid,p_query text,p_purchase uuid,p_offset integer)
returns jsonb language sql stable security definer set search_path=public as $$
 with chosen as (
 select p.* from products p where p.business_group_id=p_group and p.status<>'archived'
 and (p.current_entity_id=p_entity or exists(select 1 from inventory_units u where u.product_id=p.id and u.company_entity_id=p_entity))
 and (p_query='' or position(lower(p_query) in lower(concat_ws(' ',p.title,p.internal_code,p.barcode,p.legacy_code,p.metadata->>'business_product_code',p.metadata->>'supplier_item_code')))>0)
 and (p_purchase is null or exists(select 1 from purchase_line_items l join purchase_entries e on e.id=l.purchase_entry_id
   where l.product_id=p.id and e.id=p_purchase and e.business_group_id=p_group and e.company_entity_id=p_entity))
 order by p.created_at desc,p.id limit 41 offset p_offset
 ), page as (select * from chosen order by created_at desc,id limit 40)
 select jsonb_build_object('rows',coalesce((select jsonb_agg(jsonb_build_object(
   'id',p.id,'title',p.title,'category',p.category,'code',coalesce(p.metadata->>'business_product_code',p.internal_code,p.barcode,''),
   'photo',p.image_url,'unit',coalesce(p.metadata->>'unit','pcs'),'colour',p.metadata->>'colour',
   'price',(item_master_context(p_business,p_group,p.current_entity_id,p.id)->'price'->'amount'),
   'available',(select coalesce(sum(u.quantity),0) from inventory_units u where u.product_id=p.id and u.company_entity_id=p_entity and u.status='in_stock')
 ) order by p.created_at desc,p.id) from page p),'[]'::jsonb),
 'next',case when (select count(*) from chosen)>40 then p_offset+40 else null end,'at',now());
$$;

create function public.create_colour_inventory_item(p_business uuid,p_group uuid,p_actor uuid,p_entity uuid,p_operation uuid,p_request jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare prior catalogue_operations%rowtype; who uuid; product uuid; design text; item_kind text:=p_request->>'kind';
 rule jsonb:=item_naming_rule(p_business); code text; who_name text; result jsonb; photo capture_assets%rowtype;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||':purchase-share-post',0));
 select * into prior from catalogue_operations where business_id=p_business and operation_id=p_operation;
 if found then
  if prior.actor_id<>p_actor or prior.request<>p_request then raise exception 'catalogue_operation_changed';end if;
  return prior.result;
 end if;
 if not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business))
  or not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group) then raise exception 'business_mismatch';end if;
 if item_kind not in ('supplier','designer') or nullif(trim(p_request->>'who'),'') is null or nullif(trim(p_request->>'category'),'') is null then raise exception 'catalogue_invalid';end if;
 select * into photo from capture_assets where id=(p_request->>'asset')::uuid and business_id=p_business and user_id=p_actor and entity_id=p_entity and status='stored';
 if not found or photo.target_type<>'draft' or photo.source_line_identity is distinct from '{"standaloneItem":true}'::jsonb then raise exception 'photo_source_not_owned';end if;
 who:=nullif(p_request->>'whoId','')::uuid;
 if who is not null then
  select name into who_name from external_parties where id=who and business_group_id=p_group and
    (item_kind='supplier' and party_type in ('supplier','manufacturer') or item_kind='designer' and party_type='designer');
  if not found then raise exception 'supplier_outside_business';end if;
 else
  select id,name into who,who_name from external_parties where business_group_id=p_group and item_identity_key(name)=item_identity_key(p_request->>'who')
   and (item_kind='supplier' and party_type in ('supplier','manufacturer') or item_kind='designer' and party_type='designer') order by id limit 1;
  if who is null then
   who:=gen_random_uuid();who_name:=trim(p_request->>'who');
   insert into external_parties(id,name,party_type,business_group_id) values(who,who_name,item_kind,p_group);
  end if;
 end if;
 if item_kind='designer' then
   insert into item_design_sequences(business_id,designer_id,next_number) values(p_business,who,2)
   on conflict(business_id,designer_id) do update set next_number=item_design_sequences.next_number+1 returning (next_number-1)::text into design;
 else design:=trim(p_request->>'design');if nullif(design,'') is null then raise exception 'catalogue_invalid';end if;
 end if;
 if nullif(p_request->>'colour','') is not null then
   select product_id into product from item_colour_identities where business_id=p_business and who_id=who and kind=item_kind
    and product_key=item_identity_key(p_request->>'category') and design_key=item_identity_key(design) and colour_key=item_identity_key(p_request->>'colour');
 end if;
 if product is null then
  if exists(select 1 from product_profile_bindings b join product_photo_finalizations f on f.profile_id=b.profile_id where f.asset_id=photo.id) then raise exception 'photo_already_linked';end if;
  product:=gen_random_uuid();
  code:=item_business_code(rule,item_naming_parts(rule,who,p_request->>'category',design,p_request->>'colour'));
  insert into products(id,business_group_id,sku,title,category,status,product_type,supplier_id,source_type,created_by,current_entity_id,image_url,metadata)
   values(product,p_group,product::text,coalesce(nullif(p_request->>'title',''),code),p_request->>'category','active','item',case when item_kind='supplier' then who else null end,
    'other',p_actor,p_entity,'/api/capture/assets/'||photo.id::text,jsonb_build_object('business_product_code',code,'identity_version',2,'unit',p_request->>'unit',
     'supplier_item_code',case when item_kind='supplier' then design else null end,'designer_id',case when item_kind='designer' then who else null end,'design_number',design,
     'item_naming_rule',rule,'item_naming_parts',item_naming_parts(rule,who,p_request->>'category',design,p_request->>'colour'),
     'colour',coalesce(p_request->>'colour',''),'colour_pending',nullif(p_request->>'colour','') is null,'last_purchase_rate',p_request->'cost','gst_inclusive_retail_rate',p_request->'price','catalogue_revision',0));
  insert into item_colour_identities(business_id,product_id,who_id,kind,product_key,design_key,colour_key)
   values(p_business,product,who,item_kind,item_identity_key(p_request->>'category'),item_identity_key(design),item_identity_key(p_request->>'colour'));
  -- A photo-only draft is explicitly bound at save. No purchase receipt or stock delta is created.
  insert into product_profile_bindings(profile_id,business_id,product_id,entity_id,draft_id,line_id,bound_by)
   select f.profile_id,p_business,product,p_entity,photo.target_id,photo.line_id,p_actor from product_photo_finalizations f where f.asset_id=photo.id;
  update clothing_profiles set target_type='product',target_id=product::text,document=jsonb_set(document,'{subject,item_id}',to_jsonb(product::text))
   where id in (select profile_id from product_photo_finalizations where asset_id=photo.id);
 end if;
 result:=jsonb_build_object('id',product,'code',(select metadata->>'business_product_code' from products where id=product));
 insert into catalogue_operations values(p_business,p_operation,p_actor,product,p_request,result,now());
 return result;
end $$;
revoke all on function colour_inventory_directory(uuid,uuid,uuid,text,uuid,integer),create_colour_inventory_item(uuid,uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function colour_inventory_directory(uuid,uuid,uuid,text,uuid,integer),create_colour_inventory_item(uuid,uuid,uuid,uuid,uuid,jsonb) to service_role;

-- Relational history includes purchases made before the colour workflow existed.
create function public.colour_inventory_purchases(p_group uuid,p_entity uuid,p_product uuid)
returns jsonb language sql stable security definer set search_path=public as $$
 select coalesce(jsonb_agg(to_jsonb(history) order by history.date desc,history.id),'[]'::jsonb) from (
  select e.id,e.invoice_number as invoice,e.invoice_date as date,l.quantity as qty,l.rate
  from purchase_line_items l join purchase_entries e on e.id=l.purchase_entry_id
  where l.product_id=p_product and e.business_group_id=p_group and e.company_entity_id=p_entity
    and e.status not in ('draft','cancelled')
  order by e.invoice_date desc,e.id,l.id limit 50
 ) history
$$;
revoke all on function colour_inventory_purchases(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function colour_inventory_purchases(uuid,uuid,uuid) to service_role;

-- Read only the colour measurements from the fenced worker output, never its
-- image vectors, model tokens or lease data. Caller supplies scoped photo/profile IDs.
create function public.purchase_photo_colour_reads(p_business uuid,p_actor uuid,p_entity uuid,p_photos jsonb)
returns jsonb language sql stable security definer set search_path=public as $$
 select coalesce(jsonb_object_agg(photo->>'asset',jsonb_build_object(
   'quality',view->'quality',
   'surfaces',coalesce((select jsonb_agg(jsonb_build_object(
     'family',surface#>>'{observedPhotoColor,dominantVisualFamily}',
     'coverage',surface->'coverage','quality',surface->'quality'))
     from jsonb_array_elements(coalesce(view#>'{surfaceAnalysis,surfaces}','[]')) surface),'[]'::jsonb)
 )),'{}'::jsonb)
 from jsonb_array_elements(p_photos) photo
 join clothing_profiles cp on cp.id::text=photo->>'profile' and cp.business_id=p_business and cp.user_id=p_actor and cp.entity_id=p_entity
 cross join lateral (
   select v.output#>array['views',photo->>'asset'] as view,v.status
   from visual_pipeline_runs v where v.business_id=p_business and v.lease_protocol=1
    and v.job_input->>'profileId'=cp.id::text and v.job_input->'assetIds' ? (photo->>'asset')
   order by v.created_at desc limit 1
 ) latest where latest.status='needs_review' and view is not null
$$;
revoke all on function purchase_photo_colour_reads(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function purchase_photo_colour_reads(uuid,uuid,uuid,jsonb) to service_role;

notify pgrst,'reload schema';
commit;
