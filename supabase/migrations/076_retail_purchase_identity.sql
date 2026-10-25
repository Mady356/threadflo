begin;
-- Additive cutover: no historical stock, colours, labels, allocations or invoices are rewritten.
create function public.retail_workflow_version() returns integer language sql stable set search_path=public as $$select 1$$;
revoke all on function retail_workflow_version() from public,anon,authenticated;
grant execute on function retail_workflow_version() to service_role;
create table public.item_design_colours(
 id uuid primary key default gen_random_uuid(),business_id uuid not null references businesses(id),product_id uuid not null references products(id),
 name text not null check(length(trim(name)) between 1 and 80),asset_id uuid references capture_assets(id),
 created_by uuid not null,created_at timestamptz not null default now()
);
create unique index item_design_colour_name on item_design_colours(business_id,product_id,lower(trim(name)));
create table public.retail_piece_events(
 id uuid primary key,business_id uuid not null references businesses(id),product_id uuid not null references products(id),
 entity_id uuid not null references company_entities(id),
 stock_id uuid not null references inventory_units(id),barcode text not null,actor_id uuid not null,
 kind text not null check(kind in ('sale_colour','correction')),from_colour text not null,to_colour text not null,
 revision integer not null,created_at timestamptz not null default now()
);
create index retail_piece_history on retail_piece_events(business_id,barcode,created_at);
alter table item_design_colours enable row level security;
alter table retail_piece_events enable row level security;
revoke all on item_design_colours,retail_piece_events from public,anon,authenticated;
grant all on item_design_colours,retail_piece_events to service_role;
create unique index retail_live_piece_barcode on inventory_units(barcode) where quantity>0 and metadata->>'physicalIdentityVersion'='1';
create function public.guard_retail_piece() returns trigger language plpgsql set search_path=public as $$
begin
 if old.metadata->>'physicalIdentityVersion'='1' and (new.barcode is distinct from old.barcode or new.product_id is distinct from old.product_id
   or new.metadata->>'physicalIdentityVersion' is distinct from '1') then raise exception 'immutable_piece_identity';end if;
 if new.metadata->>'physicalIdentityVersion'='1' and (new.barcode is null or new.quantity not in (0,1)) then raise exception 'invalid_physical_piece';end if;
 return new;
end $$;
create trigger guard_retail_piece before insert or update on inventory_units for each row execute function guard_retail_piece();
revoke all on function guard_retail_piece() from public,anon,authenticated;

create function public.preview_retail_purchase(p_business uuid,p_group uuid,p_document jsonb) returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare supplier uuid:=nullif(p_document#>>'{h,party}','')::uuid;item jsonb;mapped jsonb:='[]';candidates jsonb;product uuid;code text;counted integer;
begin
 if not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business)) then raise exception 'business_mismatch';end if;
 if supplier is not null and not exists(select 1 from external_parties where id=supplier and business_group_id=p_group and party_type in ('supplier','manufacturer')) then raise exception 'supplier_outside_business';end if;
 if jsonb_array_length(p_document->'lines') not between 1 and 150 then raise exception 'invalid_invoice_lines';end if;
 for item in select value from jsonb_array_elements(p_document->'lines') loop
  product:=null;code:=null;candidates:='[]';
  if supplier is not null and nullif(trim(item->>'supplierCode'),'') is not null then
   select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.title,'code',coalesce(p.metadata->>'business_product_code',p.internal_code),'photo',p.image_url) order by p.id),'[]') into candidates
   from products p where p.business_group_id=p_group and p.status<>'archived' and p.supplier_id=supplier
   and (item_identity_key(p.metadata->>'supplier_item_code')=item_identity_key(item->>'supplierCode')
     or exists(select 1 from purchase_item_code_map m where m.business_id=p_business and m.supplier_id=supplier and item_identity_key(m.supplier_item_code)=item_identity_key(item->>'supplierCode') and m.product_id=p.id));
  end if;
  -- An explicit prior design mapping outranks ambiguous old supplier labels.
  if exists(select 1 from purchase_item_code_map m where m.business_id=p_business and m.supplier_id=supplier and item_identity_key(m.supplier_item_code)=item_identity_key(item->>'supplierCode')) then
   select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.title,'code',m.business_code,'photo',p.image_url)),'[]') into candidates from purchase_item_code_map m join products p on p.id=m.product_id and p.business_group_id=p_group and p.status<>'archived' where m.business_id=p_business and m.supplier_id=supplier and item_identity_key(m.supplier_item_code)=item_identity_key(item->>'supplierCode');
   if jsonb_array_length(candidates)=0 then raise exception 'mapped_design_unavailable';end if;
  end if;
  counted:=jsonb_array_length(candidates);
  if counted>100 then raise exception 'supplier_design_needs_catalogue_review';end if;
  if nullif(item->>'selectedProductId','') is not null and not exists(select 1 from jsonb_array_elements(candidates)c where c->>'id'=item->>'selectedProductId') then raise exception 'selected_design_changed';end if;
  if counted=1 then product:=(candidates->0->>'id')::uuid;code:=candidates->0->>'code';
  elsif nullif(item->>'selectedProductId','') is not null then
   select (c->>'id')::uuid,c->>'code' into product,code from jsonb_array_elements(candidates)c where c->>'id'=item->>'selectedProductId';
   if product is null then raise exception 'selected_design_changed';end if;
  end if;
  if code is null then code:=purchase_colour_code(p_business,supplier,p_document#>>'{h,supplier_name}',item-'colour');end if;
  mapped:=mapped||jsonb_build_array((item-'itemMasterId')||jsonb_build_object('pid',coalesce(product::text,''),'code',code,
   'purchaseNewItem',product is null,'purchaseMatch',case when product is not null then 'exact' when counted>1 then 'ambiguous' else 'new' end,
   'needsSetup',counted>1 and product is null,'matchCandidates',candidates::text));
 end loop;
 return jsonb_build_object('lines',mapped,'rule',item_naming_rule(p_business));
end $$;
revoke all on function preview_retail_purchase(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function preview_retail_purchase(uuid,uuid,jsonb) to service_role;
-- Legacy product-level decrement cannot consume an arbitrary serialized piece.
-- Positive legacy lot receipts stay aggregate and never increase a piece above one.
do $guard$
declare definition text;anchor text;
begin
 select pg_get_functiondef('public.apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric)'::regprocedure) into definition;
 anchor:=E'begin\n  if p_delta = 0 then';
 if position(anchor in definition)=0 then raise exception 'Review installed legacy stock mutation before retail cutover';end if;
 definition:=replace(definition,anchor,$body$begin
  if p_delta<0 and exists(select 1 from inventory_units where product_id=p_product_id and location_id=p_location_id and quantity>0 and status=any(p_allowed_statuses) and metadata->>'physicalIdentityVersion'='1') then raise exception 'retail_exact_stock_transition_required';end if;
  if p_delta = 0 then$body$);
 anchor:=$anchor$      and status = 'in_stock'
    order by created_at$anchor$;
 definition:=replace(definition,anchor,$replacement$      and status = 'in_stock' and coalesce(metadata->>'physicalIdentityVersion','')<>'1'
    order by created_at$replacement$);
 execute definition;
end $guard$;

create or replace function public.commit_purchase_inward(
  p_business_group_id uuid,
  p_actor uuid,
  p_company_entity_id uuid,
  p_supplier_id uuid,
  p_invoice_number text,
  p_invoice_date date,
  p_subtotal numeric,
  p_tax_total numeric,
  p_total numeric,
  p_is_demo boolean,
  p_lines jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  purchase_id uuid;
  line record;
  line_id uuid;
  line_ids jsonb := '[]'::jsonb;
  qty_sum numeric := 0;
  first_product uuid; received numeric; held numeric; amount numeric; countable boolean; piece uuid; n integer;
begin
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'purchase_requires_lines';
  end if;
  if not exists (
    select 1 from company_entities
    where id = p_company_entity_id and business_group_id = p_business_group_id
  ) then
    raise exception 'entity_outside_business';
  end if;

  insert into purchase_entries (
    business_group_id, company_entity_id, supplier_id, invoice_number, invoice_date,
    status, subtotal, tax_total, total, created_by
  ) values (
    p_business_group_id, p_company_entity_id, p_supplier_id, p_invoice_number, coalesce(p_invoice_date, current_date),
    'confirmed', p_subtotal, coalesce(p_tax_total, 0), p_total, p_actor
  ) returning id into purchase_id;

  for line in
    select * from jsonb_to_recordset(p_lines) as x(
      product_id uuid, location_id uuid, quantity numeric, rate numeric, sku text, barcode text,
      unit text, hsn_code text, gst_rate numeric, line_total numeric, raw_description text,
      internal_code text, item_master_id text, pending_details boolean, received_quantity numeric, held_quantity numeric, physical_identity boolean
    )
  loop
    if line.quantity is null or line.quantity <= 0 or line.location_id is null then
      raise exception 'invalid_purchase_line';
    end if;
    if not exists (
      select 1 from products
      where id = line.product_id and business_group_id = p_business_group_id
    ) then
      raise exception 'product_outside_business';
    end if;
    if first_product is null then
      first_product := line.product_id;
    end if;
    qty_sum := qty_sum + line.quantity;

    insert into purchase_line_items (
      purchase_entry_id, product_id, raw_description, internal_code, quantity, unit, rate,
      hsn_code, gst_rate, line_total, metadata
    ) values (
      purchase_id, line.product_id, line.raw_description, line.internal_code, line.quantity,
      coalesce(line.unit, 'pcs'), coalesce(line.rate, 0), line.hsn_code, line.gst_rate,
      coalesce(line.line_total, line.quantity * coalesce(line.rate, 0)),
      jsonb_build_object('location_id', line.location_id, 'item_master_id', line.item_master_id)
    ) returning id into line_id;
    line_ids := line_ids || to_jsonb(line_id);

    received:=coalesce(line.received_quantity,line.quantity);held:=coalesce(line.held_quantity,0);
    if received<0 or received>line.quantity or held<0 or held>received then raise exception 'invalid_received_quantity';end if;
    countable:=coalesce(line.physical_identity,false) and lower(coalesce(line.unit,'pcs')) in ('pc','pcs','piece','pieces');
    if countable and (received<>trunc(received) or held<>trunc(held) or received>10000) then raise exception 'invalid_piece_quantity';end if;
    -- New garment receipts are serialized. Existing lots, sets and measured units stay on their old model.
    if countable then
      for n in 1..received::integer loop
        piece:=gen_random_uuid();
        insert into inventory_units(id,product_id,location_id,company_entity_id,sku,barcode,quantity,status,cost_price,metadata)
        values(piece,line.product_id,line.location_id,p_company_entity_id,coalesce(line.sku,line.product_id::text),'UF-'||piece::text,1,
          case when n>received-held then 'damaged' else 'in_stock' end,line.rate,
          jsonb_build_object('unit',coalesce(line.unit,'pcs'),'purchaseId',purchase_id,'purchaseLineId',line_id,'physicalIdentityVersion',1,'pieceColour','','pieceRevision',0)
          ||case when n>received-held then '{"condition":"held"}'::jsonb when coalesce(line.pending_details,false) then '{"condition":"awaiting_details"}'::jsonb else '{}'::jsonb end);
      end loop;
    else
      for n in 1..2 loop
        amount:=case when n=1 then received-held else held end;
        if amount>0 then
          insert into inventory_units(product_id,location_id,company_entity_id,sku,barcode,quantity,status,cost_price,metadata)
          values(line.product_id,line.location_id,p_company_entity_id,coalesce(line.sku,line.product_id::text),line.barcode,amount,
            case when n=2 then 'damaged' else 'in_stock' end,line.rate,
            jsonb_build_object('unit',coalesce(line.unit,'pcs'),'purchaseId',purchase_id,'purchaseLineId',line_id)
            ||case when n=2 then '{"condition":"held"}'::jsonb when coalesce(line.pending_details,false) then '{"condition":"awaiting_details"}'::jsonb else '{}'::jsonb end);
        end if;
      end loop;
    end if;
    if received>0 then
      insert into inventory_movements(business_group_id,product_id,to_entity_id,to_location_id,movement_type,quantity,reason,related_entity_type,related_entity_id,authorized_by,created_by)
      values(p_business_group_id,line.product_id,p_company_entity_id,line.location_id,'inward',received,'Purchase '||coalesce(p_invoice_number,purchase_id::text),'purchase_entry',purchase_id,p_actor,p_actor);
    end if;
  end loop;

  if not coalesce(p_is_demo, false) then
    insert into accounting_transactions (
      business_group_id, company_entity_id, transaction_type, related_entity_type, related_entity_id,
      transaction_date, amount, export_status
    ) values (
      p_business_group_id, p_company_entity_id, 'purchase', 'purchase_entry', purchase_id,
      coalesce(p_invoice_date, current_date), p_total, 'not_exported'
    );
  end if;

  return jsonb_build_object(
    'purchaseId', purchase_id,
    'lineIds', line_ids,
    'lineCount', jsonb_array_length(p_lines),
    'productId', first_product,
    'quantity', qty_sum,
    'accountingBlocked', coalesce(p_is_demo, false)
  );
end;
$$;


do $migration$
declare definition text; anchor text;
begin
 select pg_get_functiondef('public.transition_purchase_invoice(uuid,uuid,uuid,uuid,text,jsonb,jsonb,boolean)'::regprocedure) into definition;
 anchor:='''pending_details'',true';
 if position(anchor in definition)=0 then raise exception 'Review installed purchase valuation mapping before applying retail migration';end if;
 definition:=replace(definition,anchor,anchor||',
        ''received_quantity'',case when header->>''item_identity_version''=''3'' then coalesce(nullif(line->>''receivedQty'','''')::numeric,(line->>''qty'')::numeric) else (line->>''qty'')::numeric end,
        ''held_quantity'',case when header->>''item_identity_version''=''3'' then coalesce(nullif(line->>''heldQty'','''')::numeric,0) else 0 end,
        ''physical_identity'',header->>''item_identity_version''=''3''');
 execute definition;
end $migration$;
create or replace function public.share_post_purchase_legacy(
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
  if exists(select 1 from purchase_invoice_receipts where business_id=p_business and draft_id=draft and document#>>'{h,item_identity_version}'='3') and doc#>>'{h,item_identity_version}' is distinct from '3' then raise exception 'retail_receipt_version_cannot_downgrade';end if;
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
      if cardinality(historical)>1 and not (doc#>>'{h,item_identity_version}'='3' and product=any(historical)) then raise exception 'mapping_changed_review_again'; end if;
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
  if doc#>>'{h,item_identity_version}'='3' and exists(select 1 from jsonb_array_elements(doc->'lines') l
    where coalesce(nullif(l->>'receivedQty','')::numeric,(l->>'qty')::numeric)<>(l->>'qty')::numeric or coalesce(nullif(l->>'heldQty','')::numeric,0)>0) then
    return result; -- Invoice quantity/payable unchanged; accounting discrepancy needs explicit resolution.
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
revoke all on function public.share_post_purchase_legacy(uuid,uuid,uuid,jsonb,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.share_post_purchase_legacy(uuid,uuid,uuid,jsonb,jsonb,boolean) to service_role;



-- Preserve v2 naming and posting exactly for historical drafts/receipts.
alter function public.share_post_purchase(uuid,uuid,uuid,jsonb,jsonb,boolean) rename to share_post_purchase_colour_v2;
create function public.share_post_purchase(p_business uuid,p_group uuid,p_actor uuid,p_document jsonb,p_financial jsonb,p_demo boolean)
returns jsonb language plpgsql security definer set search_path=public as $$
declare doc jsonb:=p_document;line jsonb;prior purchase_invoice_receipts%rowtype;preview jsonb;result jsonb;
begin
 if doc#>>'{h,item_identity_version}' is distinct from '3' then return share_post_purchase_colour_v2(p_business,p_group,p_actor,doc,p_financial,p_demo);end if;
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin','manager')) then raise exception 'posting_permission_denied';end if;
 if not exists(select 1 from company_entities where id=(doc#>>'{h,company_entity_id}')::uuid and business_group_id=p_group) or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=(doc#>>'{h,company_entity_id}')::uuid and (permissions->>'view'='false' or permissions->>'purchase_entry'='false')) then raise exception 'branch_permission_denied';end if;
 if doc#>>'{h,physical_receipt_confirmed}' is distinct from 'true' or coalesce(doc#>>'{h,retailRequestHash}','')='' then raise exception 'physical_receipt_required';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||':purchase-share-post',0));
 select * into prior from purchase_invoice_receipts where business_id=p_business and draft_id=coalesce(nullif(doc#>>'{h,purchase_draft_id}',''),doc->>'id')::uuid;
 if found then
  if prior.document#>>'{h,company_entity_id}' is distinct from doc#>>'{h,company_entity_id}' then raise exception 'branch_permission_denied';end if;
  if prior.document#>>'{h,retailRequestHash}' is distinct from doc#>>'{h,retailRequestHash}' then raise exception 'operation_payload_changed';end if;
  return jsonb_build_object('document',prior.document,'stage',prior.stage,'purchaseId',prior.purchase_id);
 end if;
 for line in select value from jsonb_array_elements(doc->'lines') loop
  if coalesce(nullif(line->>'qty','')::numeric,0)<=0 or coalesce(nullif(line->>'receivedQty','')::numeric,(line->>'qty')::numeric)<0
   or coalesce(nullif(line->>'receivedQty','')::numeric,(line->>'qty')::numeric)>(line->>'qty')::numeric
   or coalesce(nullif(line->>'heldQty','')::numeric,0)<0 or coalesce(nullif(line->>'heldQty','')::numeric,0)>coalesce(nullif(line->>'receivedQty','')::numeric,(line->>'qty')::numeric) then raise exception 'invalid_received_quantity';end if;
 end loop;
 if (select coalesce(sum(coalesce(nullif(l->>'receivedQty','')::numeric,(l->>'qty')::numeric)),0) from jsonb_array_elements(doc->'lines')l where lower(coalesce(l->>'unit','pcs')) in ('pc','pcs','piece','pieces'))>20000 then raise exception 'split_large_receipt';end if;
 preview:=preview_retail_purchase(p_business,p_group,doc);
 if exists(select 1 from jsonb_array_elements(preview->'lines')l where l->>'purchaseMatch'='ambiguous') then raise exception 'ambiguous_design_requires_review';end if;
 for line in select value from jsonb_array_elements(preview->'lines') loop
  if nullif(line->>'pid','') is not null and exists(select 1 from products where id=(line->>'pid')::uuid and nullif(metadata->>'unit','') is not null and lower(metadata->>'unit')<>lower(line->>'unit') and not(lower(metadata->>'unit') in ('pc','pcs','piece','pieces') and lower(line->>'unit') in ('pc','pcs','piece','pieces'))) then raise exception 'item_unit_changed_review_again';end if;
 end loop;
 doc:=jsonb_set(doc,'{lines}',preview->'lines');
 result:=share_post_purchase_legacy(p_business,p_group,p_actor,doc,p_financial,p_demo);
 -- Catalogue metadata never turns a representative photo into a piece colour.
 for line in select value from jsonb_array_elements(result->'document'->'lines') loop
  update products set metadata=coalesce(metadata,'{}')||jsonb_build_object('retail_design',true,'unit',line->>'unit','gst',line->>'gst','last_purchase_rate',line->>'rate'),updated_at=now()
   where id=(line->>'pid')::uuid and business_group_id=p_group and coalesce(metadata->>'identity_version','')<>'2';
 end loop;
 return result;
end $$;
revoke all on function share_post_purchase(uuid,uuid,uuid,jsonb,jsonb,boolean) from public,anon,authenticated;
grant execute on function share_post_purchase(uuid,uuid,uuid,jsonb,jsonb,boolean) to service_role;
notify pgrst,'reload schema';
commit;
