begin;
-- Business-owned naming policy. Existing issued codes are never regenerated.
create table public.item_naming_defaults (
  singleton boolean primary key default true check(singleton), rule jsonb not null
);
insert into public.item_naming_defaults values(true,'{
 "version":2,"fields":["who","product","design","colour"],"separator":"/",
 "supplierLabels":{},"productLabels":{"saree":"Saree","kurta":"Kurta","kurta_set":"Kurta set","fabric":"Fabric","other":"Other","uncategorised":"Uncategorised"},
 "colourLabels":{"red":"Red","blue":"Blue","green":"Green","pink":"Pink","maroon":"Maroon","mustard":"Mustard","black":"Black","white":"White","ivory":"Ivory","beige":"Beige","brown":"Brown","grey":"Grey","peach":"Peach","orange":"Orange","yellow":"Yellow","teal":"Teal","navy":"Navy","purple":"Purple","lavender":"Lavender","gold_tone":"Gold","silver_tone":"Silver","copper_tone":"Copper","multicolour":"Multicolour","other":"Other"}
}');
create table public.item_naming_rules (
 business_id uuid primary key, rule jsonb not null, revision integer not null default 1,
 updated_by uuid not null, updated_at timestamptz not null default now()
);
create table public.item_colour_identities (
 business_id uuid not null, product_id uuid primary key references public.products(id),
 who_id uuid not null, kind text not null check(kind in ('supplier','designer')),
 product_key text not null, design_key text not null, colour_key text not null default '',
 created_at timestamptz not null default now()
);
-- NULL/unknown colour is deliberately not a reusable identity.
create unique index item_colour_identity_exact on public.item_colour_identities
 (business_id,who_id,kind,product_key,design_key,colour_key) where colour_key<>'';
create table public.item_design_sequences (business_id uuid not null,designer_id uuid not null,next_number bigint not null default 1,primary key(business_id,designer_id));
alter table public.item_naming_defaults enable row level security;
alter table public.item_naming_rules enable row level security;
alter table public.item_colour_identities enable row level security;
alter table public.item_design_sequences enable row level security;
revoke all on public.item_naming_defaults,public.item_naming_rules,public.item_colour_identities,public.item_design_sequences from public,anon,authenticated;
grant select on public.item_naming_defaults to service_role;
grant all on public.item_naming_rules,public.item_colour_identities,public.item_design_sequences to service_role;

create function public.item_identity_key(v text) returns text language sql immutable as $$
 select lower(regexp_replace(trim(coalesce(v,'')),'\s+',' ','g'))
$$;
create function public.item_naming_rule(p_business uuid) returns jsonb language sql stable security definer set search_path=public as $$
 select coalesce((select rule from item_naming_rules where business_id=p_business),(select rule from item_naming_defaults where singleton))
$$;
create function public.item_business_code(rule jsonb,parts jsonb) returns text language sql immutable as $$
 select string_agg(trim(parts->>f.value),rule->>'separator' order by f.n)
 from jsonb_array_elements_text(rule->'fields') with ordinality f(value,n) where nullif(trim(parts->>f.value),'') is not null
$$;
create function public.item_naming_parts(rule jsonb,who uuid,category text,design text,colour text)
returns jsonb language sql stable security definer set search_path=public as $$
 select jsonb_build_object(
  'who',coalesce(rule->'supplierLabels'->>who::text,(select coalesce(nullif(to_jsonb(p)->>'supplier_code',''),nullif(p.metadata->>'supplier_code',''),p.name) from external_parties p where p.id=who),''),
  'product',coalesce(rule->'productLabels'->>item_identity_key(category),category),
  'design',design,'colour',coalesce(rule->'colourLabels'->>item_identity_key(colour),colour,''))
$$;
create function public.purchase_colour_code(p_business uuid,p_supplier uuid,p_supplier_name text,item jsonb) returns text language sql stable security definer set search_path=public as $$
 select item_business_code(r,case when p_supplier is null then
   jsonb_set(item_naming_parts(r,p_supplier,item->>'category',item->>'supplierCode',item->>'colour'),'{who}',to_jsonb(coalesce(p_supplier_name,'')))
   else item_naming_parts(r,p_supplier,item->>'category',item->>'supplierCode',item->>'colour') end)
 from (select item_naming_rule(p_business) r) policy
$$;

alter function public.share_post_purchase(uuid,uuid,uuid,jsonb,jsonb,boolean) rename to share_post_purchase_legacy;

create or replace function public.share_post_purchase(
  p_business uuid,p_group uuid,p_actor uuid,p_document jsonb,p_financial jsonb,p_demo boolean
) returns jsonb language plpgsql security definer set search_path=public as $$
declare
  doc jsonb := p_document;
  draft uuid := coalesce(nullif(doc#>>'{h,purchase_draft_id}',''),doc->>'id')::uuid;
  supplier uuid := nullif(doc#>>'{h,party}','')::uuid;
  entity uuid := (doc#>>'{h,company_entity_id}')::uuid;
  item jsonb; mapped jsonb := '[]'; result jsonb; prior jsonb;
  code text; supplier_code text; product uuid; historical uuid[]; saved public.purchase_item_code_map%rowtype; identity_row public.item_colour_identities%rowtype; group_row record;
begin
  if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin','manager')) then raise exception 'posting_permission_denied'; end if;
  if not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business)) then raise exception 'business_mismatch'; end if;
  if not exists(select 1 from company_entities where id=entity and business_group_id=p_group) then raise exception 'entity_outside_business'; end if;
  if exists(select 1 from entity_access where user_id=p_actor and company_entity_id=entity and (permissions->>'view'='false' or permissions->>'purchase_entry'='false')) then raise exception 'branch_permission_denied'; end if;
  if coalesce(doc#>>'{h,item_identity_version}','')<>'2' then
    return share_post_purchase_legacy(p_business,p_group,p_actor,p_document,p_financial,p_demo);
  end if;
  -- Serialises code reservations and makes duplicate clicks/reconnects idempotent.
  perform pg_advisory_xact_lock(hashtextextended(p_business::text||':purchase-share-post',0));
  select document into prior from purchase_invoice_receipts where business_id=p_business and draft_id=draft and stage='posted';
  if found then
    if prior#>>'{h,company_entity_id}' is distinct from entity::text then raise exception 'branch_permission_denied'; end if;
    return jsonb_build_object('document',prior,'stage','posted','purchaseId',prior->>'recordId');
  end if;
  -- A colour is optional; quantities, photo slots and original invoice totals are not.
  if jsonb_array_length(doc->'lines') not between 1 and 150 then raise exception 'invalid_quantity'; end if;
  for item in select value from jsonb_array_elements(doc->'lines') loop
    if coalesce(nullif(item->>'photoUploadId',''),nullif(item->>'photo','')) is null then raise exception 'colour_photo_required';end if;
    if nullif(item->>'colourGroupId','') is null or coalesce(nullif(item->>'qty','')::numeric,0)<=0
      or coalesce(nullif(item->>'invoiceQty','')::numeric,0)<=0 or nullif(trim(item->>'supplierCode'),'') is null
      or nullif(trim(item->>'category'),'') is null or nullif(trim(item->>'unit'),'') is null then raise exception 'colour_quantities_required'; end if;
    if lower(coalesce(item->>'unit','pcs')) in ('pc','pcs','piece','pieces','set','sets') and (item->>'qty')::numeric<>trunc((item->>'qty')::numeric) then raise exception 'invalid_quantity'; end if;
  end loop;
  for group_row in select value->>'colourGroupId' group_id,count(*) n,
    min((value->>'colourCount')::integer) expected_count,max((value->>'colourCount')::integer) max_count,
    min((value->>'invoiceQty')::numeric) expected,max((value->>'invoiceQty')::numeric) max_expected,
    count(distinct value->>'unit') units,count(distinct value->>'colourIndex') slots,
    min((value->>'colourIndex')::integer) first_slot,max((value->>'colourIndex')::integer) last_slot,sum((value->>'qty')::numeric) actual
    from jsonb_array_elements(doc->'lines') group by value->>'colourGroupId'
  loop
    if group_row.expected_count is null or group_row.first_slot is null or group_row.first_slot<>1 or group_row.last_slot<>group_row.n or group_row.n<>group_row.expected_count or group_row.n<>group_row.max_count or group_row.slots<>group_row.n
      or group_row.expected<>group_row.max_expected or group_row.units<>1 or abs(group_row.actual-group_row.expected)>0.000001
      then raise exception 'colour_quantity_mismatch'; end if;
  end loop;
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
    supplier_code:=item->>'supplierCode';
    product:=null; identity_row:=null;
    if nullif(trim(item->>'colour'),'') is not null then
      select * into identity_row from item_colour_identities where business_id=p_business and who_id=supplier and kind='supplier'
        and product_key=item_identity_key(item->>'category') and design_key=item_identity_key(supplier_code) and colour_key=item_identity_key(item->>'colour');
      product:=identity_row.product_id;
    end if;
    code:=purchase_colour_code(p_business,supplier,doc#>>'{h,supplier_name}',item);
    if product is not null then
      select metadata->>'business_product_code' into code from products where id=product and business_group_id=p_group and status<>'archived';
      if not found then raise exception 'mapping_changed_review_again'; end if;
    else
      product:=gen_random_uuid();
      insert into products(id,business_group_id,sku,title,category,status,product_type,supplier_id,source_type,created_by,metadata,current_entity_id)
      values(product,p_group,'PI-'||product::text,item->>'name',item->>'category','active','item',supplier,'external_purchase',p_actor,
        jsonb_build_object('business_product_code',code,'supplier_item_code',supplier_code,'identity_version',2,
          'item_naming_rule',item_naming_rule(p_business),'item_naming_parts',item_naming_parts(item_naming_rule(p_business),supplier,item->>'category',supplier_code,item->>'colour'),
          'colour',coalesce(item->>'colour',''),'colour_pending',nullif(trim(item->>'colour'),'') is null,'unit',item->>'unit'),entity);
      insert into item_colour_identities(business_id,product_id,who_id,kind,product_key,design_key,colour_key)
        values(p_business,product,supplier,'supplier',item_identity_key(item->>'category'),item_identity_key(supplier_code),item_identity_key(item->>'colour'));
    end if;
    item:=item||jsonb_build_object('pid',product,'code',code,'needsSetup',false);
    item:=item-'itemMasterId';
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
    product:=(item->>'pid')::uuid;
    update products set metadata=coalesce(metadata,'{}')||jsonb_build_object(
        'last_purchase_rate',case when coalesce(metadata->>'last_purchase_date','')<=doc#>>'{h,date}' then (item->>'rate')::numeric else (metadata->>'last_purchase_rate')::numeric end,
        'last_purchase_date',greatest(coalesce(metadata->>'last_purchase_date',''),doc#>>'{h,date}'),
        'hsn',item->>'hsn','gst',item->>'gst','unit',item->>'unit','supplier_description',item->>'name'),
      image_url=coalesce(nullif(item->>'photo',''),image_url),updated_at=now()
      where id=product and business_group_id=p_group;
  end loop;
  return result;
end $$;
revoke all on function public.share_post_purchase(uuid,uuid,uuid,jsonb,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.share_post_purchase(uuid,uuid,uuid,jsonb,jsonb,boolean) to service_role;
revoke all on function item_identity_key(text),item_naming_rule(uuid),item_business_code(jsonb,jsonb),item_naming_parts(jsonb,uuid,text,text,text),purchase_colour_code(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function item_identity_key(text),item_naming_rule(uuid),item_business_code(jsonb,jsonb),item_naming_parts(jsonb,uuid,text,text,text),purchase_colour_code(uuid,uuid,text,jsonb) to service_role;
create function public.preview_colour_purchase(p_business uuid,p_group uuid,p_document jsonb) returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare item jsonb; mapped jsonb:='[]'; supplier uuid:=nullif(p_document#>>'{h,party}','')::uuid; product uuid; code text; supplier_name text;
begin
 if not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business)) then raise exception 'business_mismatch';end if;
 if supplier is not null then
   select name into supplier_name from external_parties where id=supplier and business_group_id=p_group and party_type in ('supplier','manufacturer');
   if not found then raise exception 'supplier_outside_business';end if;
 else supplier_name:=p_document#>>'{h,supplier_name}';end if;
 for item in select value from jsonb_array_elements(p_document->'lines') loop
   product:=null;code:=null;
   if nullif(item->>'colour','') is not null and supplier is not null then
     select p.id,p.metadata->>'business_product_code' into product,code from item_colour_identities i join products p on p.id=i.product_id
      where i.business_id=p_business and i.who_id=supplier and i.kind='supplier' and p.business_group_id=p_group and p.status<>'archived'
       and i.product_key=item_identity_key(item->>'category') and i.design_key=item_identity_key(item->>'supplierCode') and i.colour_key=item_identity_key(item->>'colour');
   end if;
   code:=coalesce(code,purchase_colour_code(p_business,supplier,supplier_name,item));
   mapped:=mapped||jsonb_build_array((item-'itemMasterId')||jsonb_build_object('pid',coalesce(product::text,''),'code',code,'purchaseNewItem',product is null,'needsSetup',false));
 end loop;
 return jsonb_build_object('lines',mapped,'rule',item_naming_rule(p_business));
end $$;
create function public.save_item_naming_rule(p_business uuid,p_actor uuid,p_rule jsonb,p_revision integer) returns integer
language plpgsql security definer set search_path=public as $$
declare rev integer;
begin
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin')) then raise exception 'permission_denied';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||':item-naming',0));
 select revision into rev from item_naming_rules where business_id=p_business;
 if coalesce(rev,0)<>p_revision then raise exception 'naming_revision_changed';end if;
 if p_rule->>'version'<>'2' or jsonb_array_length(p_rule->'fields')<>4 or not p_rule->'fields' @> '["who","product","design","colour"]'::jsonb
  or p_rule->>'separator' not in ('/','-',' · ') or jsonb_typeof(p_rule->'supplierLabels')<>'object'
  or jsonb_typeof(p_rule->'productLabels')<>'object' or jsonb_typeof(p_rule->'colourLabels')<>'object' then raise exception 'invalid_rule';end if;
 insert into item_naming_rules(business_id,rule,revision,updated_by) values(p_business,p_rule,p_revision+1,p_actor)
 on conflict(business_id) do update set rule=excluded.rule,revision=excluded.revision,updated_by=excluded.updated_by,updated_at=now();
 return p_revision+1;
end $$;
revoke all on function preview_colour_purchase(uuid,uuid,jsonb),save_item_naming_rule(uuid,uuid,jsonb,integer) from public,anon,authenticated;
grant execute on function preview_colour_purchase(uuid,uuid,jsonb),save_item_naming_rule(uuid,uuid,jsonb,integer) to service_role;
notify pgrst,'reload schema';
commit;
