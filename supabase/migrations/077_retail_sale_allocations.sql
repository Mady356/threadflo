begin;
create function public.retail_sales_version() returns integer language sql stable security definer set search_path=public as $$select 1$$;
revoke all on function retail_sales_version() from public,anon,authenticated;
grant execute on function retail_sales_version() to service_role;
-- Filter availability before applying the bounded page limit. Held rows must
-- never hide later eligible pieces or make the picker disagree with checkout.
create function public.retail_stock_rows(p_group uuid,p_entity uuid,p_location uuid,p_product uuid,p_barcode text)
returns jsonb language sql stable security definer set search_path=public as $$
 select jsonb_build_object('rows',coalesce(jsonb_agg(to_jsonb(u)),'[]'::jsonb),'hasMore',count(*)>100)
 from (select s.id,s.product_id,s.barcode,s.quantity,s.status,s.metadata from inventory_units s
  join products p on p.id=s.product_id and p.business_group_id=p_group
  join company_entities e on e.id=s.company_entity_id and e.business_group_id=p_group
  join inventory_locations l on l.id=s.location_id and l.company_entity_id=e.id
  where s.company_entity_id=p_entity and s.location_id=p_location and s.quantity>0 and s.status='in_stock'
   and coalesce(s.metadata->>'reservation','')='' and coalesce(s.metadata->>'condition','')=''
   and (p_product is null or s.product_id=p_product) and (p_barcode is null or s.barcode=p_barcode)
  order by s.id limit 101)u;
$$;
revoke all on function retail_stock_rows(uuid,uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function retail_stock_rows(uuid,uuid,uuid,uuid,text) to service_role;

-- Colour catalogue edits reuse the existing audited catalogue operation identity.
create function public.retail_colour_command(p_business uuid,p_group uuid,p_actor uuid,p_entity uuid,p_operation uuid,p_request jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare prior catalogue_operations%rowtype;product uuid:=(p_request->>'productId')::uuid;asset uuid:=nullif(p_request->>'assetId','')::uuid;colour item_design_colours%rowtype;stock inventory_units%rowtype;result jsonb;chosen_name text:=trim(p_request->>'name');
begin
 p_request:=p_request||jsonb_build_object('_entity',p_entity);
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin','manager','purchase','inventory')) then raise exception 'catalogue_permission_required';end if;
 if not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business))
  or not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group)
  or not exists(select 1 from products where id=product and business_group_id=p_group and status<>'archived')
  or (not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin','manager')) and not exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and permissions->>'view'='true'))
  or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and (permissions->>'view'='false' or permissions->>'item_master_edit'='false')) then raise exception 'catalogue_scope_denied';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_operation::text,77));
 select * into prior from catalogue_operations where business_id=p_business and operation_id=p_operation;
 if found then
  if prior.actor_id<>p_actor or prior.request<>p_request then raise exception 'catalogue_operation_changed';end if;return prior.result;
 end if;
 if length(coalesce(chosen_name,'')) not between 1 and 80 then raise exception 'colour_name_required';end if;
 if asset is not null and not exists(select 1 from capture_assets where id=asset and business_id=p_business and user_id=p_actor and entity_id=p_entity and status='stored' and target_type='product' and target_id=product::text) then raise exception 'colour_photo_scope_denied';end if;
 if p_request->>'action'='catalogue_colour' then
  insert into item_design_colours(business_id,product_id,name,asset_id,created_by) values(p_business,product,chosen_name,asset,p_actor)
   on conflict(business_id,product_id,(lower(trim(name)))) do nothing;
  select * into colour from item_design_colours where business_id=p_business and product_id=product and lower(trim(chosen_name))=lower(trim(item_design_colours.name));
  result:=to_jsonb(colour);
 elsif p_request->>'action'='piece_colour' then
  select * into stock from inventory_units where id=(p_request->>'stockId')::uuid and product_id=product and company_entity_id=p_entity for update;
  if not found or stock.metadata->>'physicalIdentityVersion' is distinct from '1' or stock.quantity<>1 or stock.status<>'in_stock' or coalesce(stock.metadata->>'reservation','')<>'' or coalesce(stock.metadata->>'condition','')<>'' then raise exception 'exact_available_piece_required';end if;
  if coalesce((stock.metadata->>'pieceRevision')::integer,0)<>(p_request->>'revision')::integer then raise exception 'piece_revision_changed';end if;
  insert into retail_piece_events(id,business_id,product_id,entity_id,stock_id,barcode,actor_id,kind,from_colour,to_colour,revision)
   values(p_operation,p_business,product,p_entity,stock.id,stock.barcode,p_actor,'correction',coalesce(stock.metadata->>'pieceColour',''),chosen_name,coalesce((stock.metadata->>'pieceRevision')::integer,0)+1);
  update inventory_units set metadata=metadata||jsonb_build_object('pieceColour',chosen_name,'pieceRevision',coalesce((metadata->>'pieceRevision')::integer,0)+1),updated_at=now() where id=stock.id;
  result:=jsonb_build_object('barcode',stock.barcode,'colour',chosen_name,'revision',coalesce((stock.metadata->>'pieceRevision')::integer,0)+1);
 else raise exception 'invalid_colour_operation';end if;
 insert into catalogue_operations values(p_business,p_operation,p_actor,product,p_request,result,now());return result;
end $$;
revoke all on function retail_colour_command(uuid,uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function retail_colour_command(uuid,uuid,uuid,uuid,uuid,jsonb) to service_role;

-- Patch only the installed allocation points; retain financial/return amendments from later migrations.
do $migration$
declare definition text;anchor text;
begin
 select pg_get_functiondef('public.sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) into definition;
 anchor:='  if v.id is null then';
 if position(anchor in definition)=0 then raise exception 'Review installed visit identity before retail migration';end if;
 definition:=replace(definition,anchor,$body$
  if v.id is not null and v.document#>>'{document,h,retail_workflow_version}'='1' and h->>'retail_workflow_version' is distinct from '1' then raise exception 'retail_visit_version_cannot_downgrade';end if;
  if h->>'retail_workflow_version'='1' and v.id is not null then
   if v.company_entity_id is distinct from entity or v.location_id is distinct from loc then raise exception 'open_new_visit_for_store';end if;
   if v.customer_id is not null and v.customer_id is distinct from customer then raise exception 'open_new_visit_for_customer';end if;
  end if;
$body$||anchor);
 anchor:='   line_amount:=(p_financial->''lines''->i->>''settledAmount'')::numeric;';
 if position(anchor in definition)=0 then raise exception 'Review installed sales allocation before retail migration';end if;
 definition:=replace(definition,anchor,anchor||$body$
   if product is not null and (h->>'retail_workflow_version'='1' or exists(select 1 from inventory_units where product_id=product and quantity>0 and metadata->>'physicalIdentityVersion'='1')) then
    if nullif(l->>'stockId','') is null then raise exception 'select_exact_piece_or_lot';end if;
    select * into stock_row from inventory_units where id=(l->>'stockId')::uuid and product_id=product and company_entity_id=entity and location_id=loc
      and status='in_stock' and quantity>=qty and coalesce(metadata->>'reservation','')='' and coalesce(metadata->>'condition','')='' for update;
    if not found then raise exception 'selected_piece_unavailable';end if;
    if nullif(l->>'stockBarcode','') is not null and stock_row.barcode is distinct from l->>'stockBarcode' then raise exception 'piece_barcode_changed';end if;
    if stock_row.metadata->>'physicalIdentityVersion'='1' then
     if qty<>1 or coalesce((stock_row.metadata->>'pieceRevision')::integer,0)<>coalesce((l->>'stockRevision')::integer,-1) then raise exception 'piece_revision_changed';end if;
     if coalesce(stock_row.metadata->>'pieceColour','')<>'' and stock_row.metadata->>'pieceColour' is distinct from l->>'pieceColour' then raise exception 'known_colour_requires_explicit_correction';end if;
     if coalesce(stock_row.metadata->>'pieceColour','')='' then
      if not exists(select 1 from item_design_colours where business_id=p_business and product_id=product and name=l->>'pieceColour') then raise exception 'choose_catalogue_colour';end if;
      insert into retail_piece_events(id,business_id,product_id,entity_id,stock_id,barcode,actor_id,kind,from_colour,to_colour,revision)
       values(md5(p_event::text||stock_row.barcode)::uuid,p_business,product,entity,stock_row.id,stock_row.barcode,p_actor,'sale_colour','',l->>'pieceColour',coalesce((stock_row.metadata->>'pieceRevision')::integer,0)+1);
      update inventory_units set metadata=metadata||jsonb_build_object('pieceColour',l->>'pieceColour','pieceRevision',coalesce((metadata->>'pieceRevision')::integer,0)+1) where id=stock_row.id;
     end if;
    end if;
   end if;
$body$);
 anchor:='and coalesce(metadata->>''reservation'','''')='''' and coalesce(metadata->>''condition'','''')='''' order by id for update loop';
 if position(anchor in definition)=0 then raise exception 'Review installed stock query before retail migration';end if;
 definition:=replace(definition,anchor,'and coalesce(metadata->>''reservation'','''')='''' and coalesce(metadata->>''condition'','''')='''' and (nullif(l->>''stockId'','''') is null or id=(l->>''stockId'')::uuid) order by id for update loop');
 anchor:='select * into allocated from inventory_units where metadata->>''salesLine''=ln.id::text and status=''sold'' order by id limit 1;';
 if position(anchor in definition)=0 then raise exception 'Review installed return identity before retail migration';end if;
 definition:=replace(definition,anchor,'select * into allocated from inventory_units where metadata->>''salesLine''=ln.id::text and status=''sold'' and quantity>0 and (nullif(ln.snapshot->>''stockBarcode'','''') is null or barcode=ln.snapshot->>''stockBarcode'') order by id limit 1 for update;');
 anchor:='    allocated.id:=gen_random_uuid();allocated.quantity:=qty;allocated.location_id:=loc;';
 if position(anchor in definition)=0 then raise exception 'Review installed returned-stock copy before retail migration';end if;
 definition:=replace(definition,anchor,$body$
    if allocated.metadata->>'physicalIdentityVersion'='1' then
     if qty<>1 or allocated.quantity<>1 then raise exception 'exact_return_piece_required';end if;
     update inventory_units set quantity=0,status='archived' where id=allocated.id;
    end if;
$body$||anchor);
 execute definition;
end $migration$;
notify pgrst,'reload schema';
commit;
