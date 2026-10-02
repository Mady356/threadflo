begin;
-- Mapping is written only inside the explicitly approved posting transaction.
create table if not exists public.purchase_item_code_map (
  business_id uuid not null references public.businesses(id),
  supplier_id uuid not null references public.external_parties(id),
  supplier_item_code text not null,
  business_code text not null,
  product_id uuid not null references public.products(id),
  created_at timestamptz not null default now(),
  primary key (business_id,supplier_id,supplier_item_code),
  unique (business_id,business_code)
);
alter table public.purchase_item_code_map enable row level security;
revoke all on public.purchase_item_code_map from public,anon,authenticated;
grant all on public.purchase_item_code_map to service_role;

-- Resolve historical products too; never rely on a paginated client catalogue.
create or replace function public.purchase_code_matches(p_business uuid,p_group uuid,p_supplier uuid,p_codes text[])
returns table(supplier_item_code text,business_code text,product_id uuid)
language sql stable security definer set search_path=public as $$
  select m.supplier_item_code,m.business_code,m.product_id
  from purchase_item_code_map m where m.business_id=p_business and m.supplier_id=p_supplier and m.supplier_item_code=any(p_codes)
  union
  select upper(regexp_replace(trim(p.metadata->>'supplier_item_code'),'\s+',' ','g')),
    coalesce(nullif(p.metadata->>'business_product_code',''),p.internal_code),p.id
  from products p where p.business_group_id=p_group and p.supplier_id=p_supplier
    and upper(regexp_replace(trim(p.metadata->>'supplier_item_code'),'\s+',' ','g'))=any(p_codes)
    and nullif(coalesce(nullif(p.metadata->>'business_product_code',''),p.internal_code),'') is not null
    and not exists(select 1 from purchase_item_code_map m where m.business_id=p_business and m.supplier_id=p_supplier
      and m.supplier_item_code=upper(regexp_replace(trim(p.metadata->>'supplier_item_code'),'\s+',' ','g')))
$$;
revoke all on function public.purchase_code_matches(uuid,uuid,uuid,text[]) from public,anon,authenticated;
grant execute on function public.purchase_code_matches(uuid,uuid,uuid,text[]) to service_role;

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
    if code='' or nullif(item->>'photo','') is null then raise exception 'code_and_photo_required'; end if;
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
notify pgrst,'reload schema';
commit;
