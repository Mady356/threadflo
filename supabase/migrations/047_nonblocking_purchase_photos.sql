begin;
-- Photos are optional operational evidence, never an accounting prerequisite.
create or replace function public.share_post_purchase(
  p_business uuid,p_group uuid,p_actor uuid,p_document jsonb,p_financial jsonb,p_demo boolean
) returns jsonb language plpgsql security definer set search_path=public as $$
declare
  doc jsonb := p_document;
  draft uuid := coalesce(nullif(doc#>>'{h,purchase_draft_id}',''),doc->>'id')::uuid;
  supplier uuid := nullif(doc#>>'{h,party}','')::uuid;
  entity uuid := (doc#>>'{h,company_entity_id}')::uuid;
  item jsonb; mapped jsonb := '[]'; result jsonb; prior jsonb;
  code text; supplier_code text; product uuid; historical uuid[]; saved public.purchase_item_code_map%rowtype;
begin
  if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin','manager')) then raise exception 'posting_permission_denied'; end if;
  if not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business)) then raise exception 'business_mismatch'; end if;
  if not exists(select 1 from company_entities where id=entity and business_group_id=p_group) then raise exception 'entity_outside_business'; end if;
  if exists(select 1 from entity_access where user_id=p_actor and company_entity_id=entity and (permissions->>'view'='false' or permissions->>'purchase_entry'='false')) then raise exception 'branch_permission_denied'; end if;
  -- Serialises code reservations and makes duplicate clicks/reconnects idempotent.
  perform pg_advisory_xact_lock(hashtextextended(p_business::text||':purchase-share-post',0));
  select document into prior from purchase_invoice_receipts where business_id=p_business and draft_id=draft and stage='posted';
  if found then
    if prior#>>'{h,company_entity_id}' is distinct from entity::text then raise exception 'branch_permission_denied'; end if;
    return jsonb_build_object('document',prior,'stage','posted','purchaseId',prior->>'recordId');
  end if;
  -- Keep an authenticated source identity even if the original photo has not
  -- reached Storage yet. Late finalization still performs all migration 040 checks.
  if (select count(*) from voucher_drafts where business_id=p_business and user_id=p_actor and document->>'id'=doc->>'id')>1 then
    raise exception 'photo_ambiguous_source';
  end if;
  insert into voucher_drafts(business_id,user_id,draft_key,saved_at,document)
  values(p_business,p_actor,coalesce(
    (select draft_key from voucher_drafts where business_id=p_business and user_id=p_actor and document->>'id'=doc->>'id'),
    'threadflo:draft:v1:'||p_group::text||':'||p_actor::text||':'||entity::text||':pe:'||(doc->>'id')),
    (extract(epoch from clock_timestamp())*1000)::bigint,p_document)
  on conflict(business_id,user_id,draft_key) do update set document=excluded.document,
    saved_at=greatest(voucher_drafts.saved_at,excluded.saved_at),updated_at=now();
  if doc#>>'{h,purchase_supplier_state}'='uncertain' then raise exception 'resolve_supplier'; end if;
  if supplier is null then
    if doc#>>'{h,purchase_supplier_state}' is distinct from 'new' or length(trim(coalesce(doc#>>'{h,supplier_name}','')))=0 then raise exception 'supplier_required'; end if;
    -- GSTIN is an exact identity. Never fuzzy-create/merge against a name.
    if nullif(trim(doc#>>'{h,supplier_gstin}'),'') is not null then
      select id into supplier from external_parties where business_group_id=p_group and upper(trim(gstin))=upper(trim(doc#>>'{h,supplier_gstin}')) limit 1;
    end if;
    if supplier is null then
      insert into external_parties(name,party_type,phone,gstin,location,business_group_id)
      values(doc#>>'{h,supplier_name}','supplier',doc#>>'{h,supplier_phone}',doc#>>'{h,supplier_gstin}',doc#>>'{h,supplier_address}',p_group) returning id into supplier;
    end if;
    doc:=jsonb_set(doc,'{h,party}',to_jsonb(supplier::text));
  end if;
  if not exists(select 1 from external_parties where id=supplier and business_group_id=p_group and party_type in ('supplier','manufacturer')) then raise exception 'supplier_outside_business'; end if;
  if exists(select 1 from external_parties where id=supplier and nullif(trim(gstin),'') is not null and nullif(trim(doc#>>'{h,supplier_gstin}'),'') is not null and upper(trim(gstin))<>upper(trim(doc#>>'{h,supplier_gstin}'))) then raise exception 'supplier_identity_changed_review_again'; end if;
  for item in select value from jsonb_array_elements(doc->'lines') loop
    supplier_code:=upper(regexp_replace(trim(coalesce(item->>'supplierCode','')),'\s+',' ','g'));
    code:=trim(coalesce(item->>'code','')); product:=nullif(item->>'pid','')::uuid;
    if code='' then raise exception 'code_required'; end if;
    select * into saved from purchase_item_code_map where business_id=p_business and supplier_id=supplier and supplier_item_code=supplier_code;
    if found then
      if code<>saved.business_code then raise exception 'mapping_changed_review_again'; end if;
      product:=saved.product_id;
    elsif supplier_code<>'' then
      select array_agg(p.id) into historical from products p
      where p.business_group_id=p_group and p.supplier_id=supplier
        and upper(regexp_replace(trim(p.metadata->>'supplier_item_code'),'\s+',' ','g'))=supplier_code;
      if cardinality(historical)>1 then raise exception 'mapping_changed_review_again'; end if;
      if cardinality(historical)=1 then
        if product is not null and product<>historical[1] then raise exception 'mapping_changed_review_again'; end if;
        product:=historical[1];
      end if;
    end if;
    if product is not null and not exists(select 1 from products where id=product and business_group_id=p_group and supplier_id=supplier) then raise exception 'product_supplier_mismatch'; end if;
    if product is not null and exists(select 1 from products where id=product and nullif(coalesce(metadata->>'business_product_code',internal_code),'') is not null and coalesce(metadata->>'business_product_code',internal_code)<>code) then raise exception 'mapping_changed_review_again'; end if;
    if product is null and supplier_code='' then raise exception 'supplier_item_code_required'; end if;
    if exists(select 1 from purchase_item_code_map where business_id=p_business and business_code=code and (supplier_id<>supplier or supplier_item_code<>supplier_code)) then raise exception 'business_code_in_use'; end if;
    if exists(select 1 from products where business_group_id=p_group and id is distinct from product and coalesce(metadata->>'business_product_code',internal_code)=code) then raise exception 'business_code_in_use'; end if;
    if product is null then
      product:=gen_random_uuid();
      insert into products(id,business_group_id,sku,title,category,status,product_type,supplier_id,source_type,created_by,metadata,current_entity_id)
      values(product,p_group,'PI-'||product::text,item->>'name',coalesce(nullif(item->>'category',''),'Uncategorised'),'active','item',supplier,'external_purchase',p_actor,
        jsonb_build_object('business_product_code',code,'supplier_item_code',supplier_code),entity);
    end if;
    if supplier_code<>'' then
      insert into purchase_item_code_map(business_id,supplier_id,supplier_item_code,business_code,product_id)
      values(p_business,supplier,supplier_code,code,product) on conflict(business_id,supplier_id,supplier_item_code) do nothing;
    end if;
    item:=jsonb_set(item,'{pid}',to_jsonb(product::text));
    item:=jsonb_set(item,'{needsSetup}','false');
    mapped:=mapped||jsonb_build_array(item);
  end loop;
  doc:=jsonb_set(doc,'{lines}',mapped);
  result:=transition_purchase_invoice(p_business,p_group,p_actor,draft,'receive',doc,p_financial,p_demo);
  doc:=jsonb_set(doc,'{recordId}',result->'document'->'recordId');
  doc:=jsonb_set(doc,'{h,purchase_draft_id}',to_jsonb(draft::text));
  -- Receive replay returns the locked stock identity. Retain submitted financial corrections.
  if result->>'stage'='received' then
    mapped:='[]';
    for item in select value from jsonb_array_elements(doc->'lines') with ordinality as x(value,n) order by n loop
      product:=((result->'document'->'lines')->jsonb_array_length(mapped)->>'pid')::uuid;
      item:=jsonb_set(item,'{pid}',to_jsonb(product::text)); mapped:=mapped||jsonb_build_array(item);
    end loop;
    doc:=jsonb_set(doc,'{lines}',mapped);
  end if;
  result:=transition_purchase_invoice(p_business,p_group,p_actor,draft,'post',doc,p_financial,p_demo);
  for item in select value from jsonb_array_elements(result->'document'->'lines') loop
    supplier_code:=upper(regexp_replace(trim(coalesce(item->>'supplierCode','')),'\s+',' ','g'));
    product:=(item->>'pid')::uuid; code:=item->>'code';
    if supplier_code<>'' then
      insert into purchase_item_code_map(business_id,supplier_id,supplier_item_code,business_code,product_id)
      values(p_business,supplier,supplier_code,code,product) on conflict(business_id,supplier_id,supplier_item_code) do nothing;
    end if;
    update products set metadata=coalesce(metadata,'{}')||jsonb_build_object('business_product_code',code,'supplier_item_code',supplier_code),
      image_url=coalesce(image_url,item->>'photo'),current_entity_id=coalesce(current_entity_id,entity)
      where id=product and business_group_id=p_group;
  end loop;
  return result;
end $$;
revoke all on function public.share_post_purchase(uuid,uuid,uuid,jsonb,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.share_post_purchase(uuid,uuid,uuid,jsonb,jsonb,boolean) to service_role;


-- Hydrate only the explicitly selected operation; never adopt another line's photo.
create or replace function public.finalize_product_photo(p_business uuid,p_actor uuid,p_operation uuid,p_asset uuid,
 p_payload jsonb,p_document jsonb,p_revision integer,p_run jsonb) returns jsonb
language plpgsql security invoker set search_path=public as $$
declare a capture_assets%rowtype; prior product_photo_finalizations%rowtype; p clothing_profiles%rowtype;
 receipt purchase_invoice_receipts%rowtype; source jsonb; mapped jsonb; v_run uuid; job_id uuid; v_profile uuid; product uuid;
begin
 select * into a from capture_assets where id=p_asset and business_id=p_business;
 if not found or a.mode<>'product' or a.status<>'stored' or a.user_id<>p_actor then raise exception 'photo_source_not_owned';end if;
 -- Same lock order as draft/receipt discard guards, then photo identity.
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||a.target_id,40));
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||':'||a.target_id,40));
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_actor::text||p_operation::text,41));
 select * into prior from product_photo_finalizations where business_id=p_business and actor_id=p_actor and operation_id=p_operation;
 if found then
  if prior.asset_id<>p_asset or prior.payload<>p_payload then raise exception 'photo_operation_conflict';end if;
  return jsonb_build_object('assetId',prior.asset_id,'profileId',prior.profile_id,'runId',prior.run_id,'status','attached','replay',true);
 end if;
 if exists(select 1 from product_photo_finalizations where asset_id=p_asset) then raise exception 'photo_operation_conflict';end if;
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin','manager','purchase','inventory','production')) then raise exception 'photo_creator_revoked';end if;
 if a.target_type='draft' and a.source_line_identity is distinct from '{"standaloneItem":true}'::jsonb then
  select l.value into source from voucher_drafts d cross join lateral jsonb_array_elements(d.document->'lines') l
   where d.business_id=p_business and d.user_id=p_actor and d.document->>'id'=a.target_id
    and d.document#>>'{h,company_entity_id}'=a.entity_id::text and l.value->>'id'=a.line_id order by d.saved_at desc limit 1;
  if source is null then raise exception 'photo_save_draft_before_finalizing';end if;
  if a.source_line_identity is not null and
   ((nullif(a.source_line_identity->>'pid','') is not null and a.source_line_identity->>'pid' is distinct from source->>'pid') or
    (nullif(a.source_line_identity->>'itemMasterId','') is not null and a.source_line_identity->>'itemMasterId' is distinct from source->>'itemMasterId')) then raise exception 'photo_line_removed_or_remapped';end if;
  if (select count(*) from voucher_drafts d cross join lateral jsonb_array_elements(d.document->'lines') l where d.business_id=p_business and d.user_id=p_actor and d.document->>'id'=a.target_id and l.value->>'id'=a.line_id)<>1 then raise exception 'photo_ambiguous_source';end if;
  if (select count(*) from purchase_invoice_receipts where business_id=p_business and document->>'id'=a.target_id and stage in ('received','posted'))>1 then raise exception 'photo_ambiguous_receipt';end if;
  select * into receipt from purchase_invoice_receipts where business_id=p_business and document->>'id'=a.target_id and stage in ('received','posted') limit 1;
  if found then
   if receipt.document#>>'{h,company_entity_id}' is distinct from a.entity_id::text then raise exception 'photo_branch_mismatch';end if;
   select value into mapped from jsonb_array_elements(receipt.document->'lines') where value->>'id'=a.line_id;
   if mapped is null or (nullif(source->>'pid','') is not null and source->>'pid'<>mapped->>'pid')
    or nullif(source->>'itemMasterId','') is distinct from nullif(mapped->>'itemMasterId','') then raise exception 'photo_line_removed_or_remapped';end if;
   product:=(mapped->>'pid')::uuid;
  end if;
 end if;
 v_profile:=(p_document->>'profile_id')::uuid;
 if p_document#>>'{subject,organisation_id}'<>p_business::text or
  not exists(select 1 from jsonb_array_elements(p_document->'assets') v where v->>'asset_id'=p_asset::text) or
  not p_run->'assetIds' @> jsonb_build_array(p_asset::text) or
  jsonb_array_length(p_run->'assetIds') not between 1 and 8 then raise exception 'photo_invalid_attachment';end if;
 select * into p from clothing_profiles where id=v_profile and business_id=p_business for update;
 if not found then
  if p_revision<>0 then raise exception 'photo_revision_conflict';end if;
  insert into clothing_profiles(id,business_id,user_id,entity_id,target_type,target_id,line_id,revision,document)
   values(v_profile,p_business,p_actor,a.entity_id,a.target_type,a.target_id,a.line_id,(p_document->>'revision')::integer,p_document);
 else
  if p.entity_id<>a.entity_id or p.line_id<>a.line_id or
   not ((p.target_type=a.target_type and p.target_id=a.target_id and (a.target_type<>'draft' or p.user_id=p_actor)) or
    exists(select 1 from product_profile_bindings where profile_id=p.id and business_id=p_business and draft_id=a.target_id and line_id=a.line_id)) then raise exception 'photo_target_conflict';end if;
  if not save_clothing_profile(p_business,v_profile,p_revision,p_document) then raise exception 'photo_revision_conflict';end if;
 end if;
 if product is not null then
  if not exists(select 1 from products where id=product and business_group_id=receipt.business_group_id) then raise exception 'photo_product_outside_business';end if;
  insert into product_profile_bindings(profile_id,business_id,product_id,entity_id,draft_id,line_id,bound_by)
   values(v_profile,p_business,product,a.entity_id,a.target_id,a.line_id,receipt.received_by) on conflict do nothing;
  if not exists(select 1 from product_profile_bindings where profile_id=v_profile and product_id=product) then raise exception 'photo_binding_conflict';end if;
  update clothing_profiles set target_type='product',target_id=product::text,
   document=jsonb_set(document,'{subject,item_id}',to_jsonb(product::text)) where id=v_profile;
 end if;
 select * into p from clothing_profiles where id=v_profile;
 v_run:=(p_run->>'id')::uuid;
 insert into capture_runs(id,business_id,user_id,entity_id,mode,asset_ids,profile_id,profile_revision,input_key,profile_shape,asset_manifest)
  values(v_run,p_business,p_actor,a.entity_id,'product',array(select jsonb_array_elements_text(p_run->'assetIds')::uuid),v_profile,p.revision,
   p_run->>'inputKey',p_run->'profileShape',p_run->'manifest');
 job_id:=enqueue_garment_job(gen_random_uuid(),p_business,null,v_run,p_run->>'inputKey',
  jsonb_build_object('kind','capture','businessId',p_business,'userId',p_actor,'captureId',v_run,'profileId',v_profile,
   'assetIds',p_run->'assetIds','profileAssets',p.document->'assets','components',p.document->'components','category',p.document->>'catalogue_kind'));
 insert into product_photo_finalizations values(p_business,p_actor,p_operation,p_asset,p_payload,v_profile,v_run,source,now());
 return jsonb_build_object('assetId',p_asset,'profileId',v_profile,'runId',v_run,'jobId',job_id,'status','attached','replay',false);
end $$;

create function public.hydrate_pending_purchase_photos() returns trigger
language plpgsql security definer set search_path=public as $$
declare item jsonb; items jsonb:='[]'; f record;
begin
 for item in select value from jsonb_array_elements(new.document->'lines') loop
  select a.id as asset_id,p.profile_id into f
   from product_photo_finalizations p join capture_assets a on a.id=p.asset_id
   where p.business_id=new.business_id and p.operation_id::text=item->>'photoUploadId'
     and a.entity_id::text=new.document#>>'{h,company_entity_id}' and a.status='stored'
     and ((a.target_type='draft' and a.target_id=new.document->>'id' and a.line_id=item->>'id')
       or (a.target_type='product' and a.target_id=item->>'pid'));
  if found then
   item:=item||jsonb_build_object('photo','/api/capture/assets/'||f.asset_id::text,
     'visualImageId',f.asset_id::text,'clothingProfileId',f.profile_id::text,'visualUploadStatus','stored');
  end if;
  items:=items||jsonb_build_array(item);
 end loop;
 new.document:=jsonb_set(new.document,'{lines}',items);
 return new;
end $$;
-- Runs after the existing identity-lock trigger, before profile binding.
create trigger zz_hydrate_pending_purchase_photos before insert or update on purchase_invoice_receipts
 for each row execute function hydrate_pending_purchase_photos();

create function public.attach_late_purchase_photo() returns trigger
language plpgsql security definer set search_path=public as $$
declare a capture_assets%rowtype;
begin
 select * into a from capture_assets where id=new.asset_id;
 if a.target_type='draft' and a.source_line_identity is distinct from '{"standaloneItem":true}'::jsonb then
  -- Re-run the narrow metadata hydration trigger, not stock/accounting posting.
  update purchase_invoice_receipts set document=document
   where business_id=new.business_id and document->>'id'=a.target_id and stage in ('received','posted')
    and exists(select 1 from jsonb_array_elements(document->'lines') l
      where l->>'id'=a.line_id and l->>'photoUploadId'=new.operation_id::text);
 end if;
 return new;
end $$;
create trigger attach_late_purchase_photo after insert on product_photo_finalizations
 for each row execute function attach_late_purchase_photo();
revoke all on function hydrate_pending_purchase_photos(),attach_late_purchase_photo() from public,anon,authenticated;
revoke all on function finalize_product_photo(uuid,uuid,uuid,uuid,jsonb,jsonb,integer,jsonb) from public,anon,authenticated;
grant execute on function finalize_product_photo(uuid,uuid,uuid,uuid,jsonb,jsonb,integer,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
