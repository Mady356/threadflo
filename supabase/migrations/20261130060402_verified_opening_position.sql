begin;
create table bridge_opening_reviews (
 id uuid primary key,business_id uuid not null,company_id uuid not null,company_entity_id uuid not null references company_entities(id),
 capture_id uuid not null,cutover_at timestamptz not null,revision integer not null default 1,request_hash text not null,
 status text not null default 'draft' check(status in ('draft','active')),created_by uuid not null references auth.users(id),
 approved_by uuid references auth.users(id),approved_at timestamptz,created_at timestamptz not null default now(),
 foreign key(business_id,company_id,capture_id) references bridge_history_captures(business_id,company_id,id),unique(business_id,company_id,id)
);
create unique index bridge_one_opening_cutover on bridge_opening_reviews(company_id) where status='active';
create unique index bridge_one_opening_branch_authority on bridge_opening_reviews(company_entity_id) where status='active';
create table bridge_opening_lines (
 id uuid primary key,business_id uuid not null,company_id uuid not null,review_id uuid not null,
 kind text not null check(kind in ('stock','custody','receivable','payable','advance','customer_commitment','wip','discrepancy')),
 state text not null check(state in ('verified','unavailable','conflict','unsupported','excluded')),facts jsonb not null,note text not null,
 document_id uuid,document_hash text,stock_id uuid references inventory_units(id),
 foreign key(business_id,company_id,review_id) references bridge_opening_reviews(business_id,company_id,id),
 foreign key(business_id,company_id,document_id) references bridge_history_documents(business_id,company_id,id),unique(business_id,company_id,id)
);
create index bridge_opening_review_lines on bridge_opening_lines(business_id,review_id,kind);
create table bridge_opening_operations (
 id uuid primary key,business_id uuid not null,company_id uuid not null,review_id uuid not null,actor_id uuid not null references auth.users(id),
 kind text not null,request jsonb not null,result jsonb not null,created_at timestamptz not null default now(),
 foreign key(business_id,company_id,review_id) references bridge_opening_reviews(business_id,company_id,id)
);
create table bridge_opening_bill_balances (
 line_id uuid primary key,business_id uuid not null,company_id uuid not null,document_id uuid not null,party_source_id text not null,
 party_name text not null,bill_reference text not null,side text not null check(side in ('receivable','payable')),
 opening_minor bigint not null check(opening_minor>=0),verified_due_minor bigint not null check(verified_due_minor>=0),
 reserved_minor bigint not null default 0 check(reserved_minor>=0 and reserved_minor<=verified_due_minor),revision int not null default 1,
 credit_reserved_minor bigint not null default 0 check(credit_reserved_minor>=0),credit_remaining_minor bigint not null default 0 check(credit_remaining_minor>=0),
 foreign key(business_id,company_id,line_id) references bridge_opening_lines(business_id,company_id,id),
 foreign key(business_id,company_id,document_id) references bridge_history_documents(business_id,company_id,id),
 unique(company_id,document_id,bill_reference),unique(business_id,company_id,line_id)
);

create table bridge_identification_plans (
 id uuid primary key,business_id uuid not null,company_id uuid not null,line_id uuid not null,actor_id uuid not null references auth.users(id),
 quantity int not null check(quantity between 1 and 500),pieces jsonb not null,status text not null default 'prepared' check(status in ('prepared','activated')),
 created_at timestamptz not null default now(),foreign key(business_id,company_id,line_id) references bridge_opening_lines(business_id,company_id,id)
);

-- Tally allocates against a party's native bill reference, so duplicated New Ref
-- evidence cannot be made unambiguous by choosing a displayed invoice number.
create function bridge_tally_bill_reference_unique(p_company uuid,p_party text,p_reference text,p_document uuid)
returns boolean language sql stable set search_path=public as $$
 with party as (select name from bridge_history_documents where company_id=p_company and dataset='ledgers' and source_id=p_party),
 originals as(select v.id from bridge_history_documents v where v.company_id=p_company and v.kind in ('invoice','purchase') and coalesce((v.record->>'cancelled')::boolean,false) is false
 and bridge_shop_text(v.record->'payload','PARTYLEDGERNAME')=(select min(name) from party having count(*)=1)
 and exists(select 1 from jsonb_path_query(v.record->'payload','$.**."BILLALLOCATIONS.LIST"[*]') x where bridge_shop_text(x,'NAME')=p_reference and bridge_shop_text(x,'BILLTYPE')='New Ref'))
 select count(*)=1 and coalesce(bool_and(id=p_document),false) from originals
$$;
create function bridge_opening_put(p_business uuid,p_actor uuid,p_company uuid,p_review uuid,p_entity uuid,p_capture uuid,p_revision int,p_cutover timestamptz,p_lines jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare m bridge_migration_companies%rowtype;r bridge_opening_reviews%rowtype;v jsonb;h text;d bridge_history_documents%rowtype;
begin
 perform public.bridge_require_migration(p_business);
 perform bridge_migration_owner(p_business,p_actor);m:=bridge_migration_scope(p_business,p_company);
 perform pg_advisory_xact_lock(hashtextextended('bridge-opening:'||p_company::text,0));
 if not exists(select 1 from company_entities e join business_groups g on g.id=e.business_group_id where e.id=p_entity and (g.auth_business_id=p_business or g.id=p_business)) then raise exception 'opening_branch_outside_business';end if;
 if p_revision is null or p_revision<0 then raise exception 'opening_stale_review';end if;
 if p_capture is distinct from m.head_capture or not exists(select 1 from bridge_history_captures where id=p_capture and status='published') then raise exception 'opening_latest_capture_required';end if;
 if (p_lines is null or jsonb_typeof(p_lines)<>'array') or jsonb_array_length(p_lines) not between 1 and 2000 or p_cutover is null or p_cutover>now()+interval '5 minutes'
  or p_cutover<(select created_at from bridge_history_captures where id=p_capture) then raise exception 'opening_current_verification_required';end if;
 h:=encode(sha256(convert_to(jsonb_build_array(p_entity,p_capture,p_cutover,p_lines)::text,'UTF8')),'hex');
 select * into r from bridge_opening_reviews where id=p_review for update;
 if found then
  if r.business_id<>p_business or r.company_id<>p_company then raise exception 'opening_identity_reused';end if;
  if r.request_hash=h then return jsonb_build_object('id',r.id,'revision',r.revision,'replayed',true);end if;
  if r.status<>'draft' or r.revision<>p_revision then raise exception 'opening_stale_review';end if;
  delete from bridge_opening_lines where review_id=r.id;
  update bridge_opening_reviews set company_entity_id=p_entity,capture_id=p_capture,cutover_at=p_cutover,revision=revision+1,request_hash=h where id=r.id returning * into r;
 else
  if p_revision<>0 then raise exception 'opening_stale_review';end if;
  insert into bridge_opening_reviews(id,business_id,company_id,company_entity_id,capture_id,cutover_at,request_hash,created_by)
   values(p_review,p_business,p_company,p_entity,p_capture,p_cutover,h,p_actor) returning * into r;
 end if;
 for v in select value from jsonb_array_elements(p_lines) loop
  if length(trim(coalesce(v->>'note','')))<3 or jsonb_typeof(v->'facts')<>'object' then raise exception 'opening_verification_note_required';end if;
  d:=null;
  if nullif(v->>'documentId','') is not null then
   select * into d from bridge_history_documents where id=(v->>'documentId')::uuid and company_id=m.id and business_id=p_business;
   if d.id is null then raise exception 'opening_source_outside_company';end if;
  end if;
  insert into bridge_opening_lines(id,business_id,company_id,review_id,kind,state,facts,note,document_id,document_hash)
   values((v->>'id')::uuid,p_business,m.id,r.id,v->>'kind',v->>'state',v->'facts',v->>'note',d.id,d.content_hash);
 end loop;
 return jsonb_build_object('id',r.id,'revision',r.revision,'replayed',false);
end $$;

create function bridge_opening_activate(p_business uuid,p_actor uuid,p_review uuid,p_revision int,p_hash text) returns jsonb
language plpgsql security definer set search_path=public as $$
declare r bridge_opening_reviews%rowtype;m bridge_migration_companies%rowtype;l bridge_opening_lines%rowtype;g uuid;f jsonb;
 p products%rowtype;loc inventory_locations%rowtype;u inventory_units%rowtype;d bridge_history_documents%rowtype;
 quantity numeric;owned text;unit text;inventory_status text;stock uuid;opening bigint;party text;bill text;native_original numeric;native_refs int;
begin
 perform public.bridge_require_migration(p_business);
 perform bridge_migration_owner(p_business,p_actor);
 select * into r from bridge_opening_reviews where id=p_review and business_id=p_business for update;
 if not found then raise exception 'opening_review_missing';end if;
 select * into m from bridge_migration_companies where id=r.company_id and business_id=p_business for update;
 perform bridge_migration_scope(p_business,m.id);
 if p_revision is null or p_hash is null or r.revision<>p_revision or r.request_hash<>p_hash then raise exception 'opening_stale_review';end if;
 if r.status='active' then return jsonb_build_object('id',r.id,'replayed',true);end if;
 perform pg_advisory_xact_lock(hashtextextended('bridge-opening-entity:'||r.company_entity_id::text,0));
 if exists(select 1 from bridge_opening_reviews where company_entity_id=r.company_entity_id and status='active') then raise exception 'opening_branch_authority_already_active';end if;
 if r.capture_id is distinct from m.head_capture or exists(select 1 from bridge_opening_reviews where company_id=m.id and status='active') then raise exception 'opening_cutover_already_active_or_stale';end if;
 if exists(select 1 from bridge_opening_lines where review_id=r.id and state not in ('verified','excluded')) then raise exception 'opening_unresolved_lines';end if;
 if exists(select 1 from bridge_history_changes where company_id=m.id and state='needs_review') then raise exception 'opening_source_changes_need_review';end if;
 select business_group_id into g from company_entities where id=r.company_entity_id;
 -- Serialize with the existing inventory mutation lock and refuse accidental additive opening stock.

 for l in select * from bridge_opening_lines where review_id=r.id and state='verified' order by id loop
  f:=l.facts;
  if nullif(f->>'canonicalPartyId','') is not null then
   if l.kind='receivable' or l.kind='advance' and f->>'side'='customer' then
    if not exists(select 1 from customers where id=(f->>'canonicalPartyId')::uuid and business_group_id=g) then raise exception 'opening_party_mapping_outside_business';end if;
   elsif l.kind='payable' or l.kind='advance' and f->>'side'='supplier' then
    if not exists(select 1 from external_parties where id=(f->>'canonicalPartyId')::uuid and business_group_id=g and party_type in ('supplier','manufacturer')) then raise exception 'opening_party_mapping_outside_business';end if;
   end if;
  end if;
  if l.document_id is not null then
   select * into d from bridge_history_documents where id=l.document_id and company_id=m.id;
   if d.current_capture is distinct from r.capture_id or d.content_hash is distinct from l.document_hash or d.review_state<>'reference' or coalesce((d.record->>'cancelled')::boolean,false) then raise exception 'opening_source_snapshot_changed';end if;
  end if;
  if l.kind in ('stock','custody') then
   select * into p from products where id=(f->>'productId')::uuid and business_group_id=g and status='active' for update;
   select * into loc from inventory_locations where id=(f->>'locationId')::uuid and company_entity_id=r.company_entity_id and business_group_id=g;
   quantity:=(f->>'quantity')::numeric;owned:=f->>'ownership';unit:=trim(f->>'unit');
   if p.id is null or loc.id is null or quantity is null or quantity<0 or quantity>1000000 or quantity::text in ('NaN','Infinity','-Infinity') or round(quantity,3)<>quantity or coalesce(unit,'')='' or coalesce(owned,'') not in ('business','customer','supplier')
    or coalesce(f->>'classification','') not in ('garment','fabric','raw_material','other') or f->>'classification' is distinct from p.product_type
    or coalesce(f->>'basis','')<>'verified_count' then raise exception 'opening_stock_verification_required';end if;
   if f->>'tracking' not in ('aggregate','individual','measured') or f->>'tracking' is null then raise exception 'opening_tracking_required';end if;
   if f->>'tracking'='individual' and (nullif(f->>'existingStockId','') is null or quantity<>1 or lower(unit) not in ('pc','pcs','piece','pieces') or p.product_type<>'garment' or coalesce((f->>'labelAttached')::boolean,false) is not true) then raise exception 'opening_physical_identity_unverified';end if;
   if f->>'tracking'='aggregate' and p.product_type='garment' and lower(unit) in ('pc','pcs','piece','pieces') and quantity<>trunc(quantity) then raise exception 'opening_whole_garments_required';end if;
   if f ? 'sourceQuantity' and (f->>'sourceQuantity')::numeric<>quantity and length(trim(coalesce(f->>'differenceReason','')))<3 then raise exception 'opening_count_difference_needs_review';end if;
   if nullif(f->>'costPrice','')::numeric<0 or nullif(f->>'sellingPrice','')::numeric<0 or nullif(f->>'costPrice','')::numeric::text in ('NaN','Infinity','-Infinity') or nullif(f->>'sellingPrice','')::numeric::text in ('NaN','Infinity','-Infinity') then raise exception 'opening_invalid_price';end if;
   inventory_status:=case when l.kind='custody' or owned<>'business' then 'in_production' else 'in_stock' end;
   if nullif(f->>'existingStockId','') is not null then
    select * into u from inventory_units where id=(f->>'existingStockId')::uuid for update;
    if u.id is null or u.product_id<>p.id or u.location_id<>loc.id or u.company_entity_id<>r.company_entity_id or u.quantity<>quantity or u.status<>inventory_status
     or coalesce(u.metadata->>'ownership','business')<>owned or coalesce(u.metadata->>'unit','pcs')<>unit then raise exception 'opening_existing_stock_mismatch';end if;
    if exists(select 1 from bridge_opening_lines other where other.id<>l.id and other.stock_id=u.id) then raise exception 'opening_stock_already_projected';end if;
    if (f->>'tracking'='individual') is distinct from (coalesce(u.metadata->>'physicalIdentityVersion','')='1') then raise exception 'opening_existing_identity_mismatch';end if;
    stock:=u.id;
   else
    if exists(select 1 from inventory_units existing where existing.product_id=p.id and existing.location_id=loc.id and existing.quantity>0 and coalesce(existing.metadata->>'openingReviewId','')<>r.id::text) then raise exception 'opening_existing_stock_must_be_reconciled';end if;
    if exists(select 1 from bridge_opening_lines prior where prior.review_id=r.id and prior.id<>l.id and prior.stock_id is not null and prior.kind=l.kind and prior.facts->>'productId'=f->>'productId' and prior.facts->>'locationId'=f->>'locationId' and prior.facts->>'unit'=unit and prior.facts->>'ownership'=owned) then raise exception 'opening_duplicate_count_dimension';end if;
    stock:=gen_random_uuid();
    insert into inventory_units(id,product_id,company_entity_id,location_id,sku,barcode,quantity,status,cost_price,selling_price,received_date,metadata)
     values(stock,p.id,r.company_entity_id,loc.id,p.sku,case when f->>'tracking'='individual' then 'UF-'||stock::text end,quantity,inventory_status,
     nullif(f->>'costPrice','')::numeric,nullif(f->>'sellingPrice','')::numeric,null,
     jsonb_strip_nulls(jsonb_build_object('openingReviewId',r.id,'openingLineId',l.id,'openingCompanyId',m.id,'physicalIdentityVersion',case when f->>'tracking'='individual' then '1' end,
      'unit',unit,'ownership',owned,'inventoryStage',case when l.kind='custody' then 'wip' end,'receiptLineage','unknown','sourceReceiptId',null,'classification',f->>'classification')));
    if quantity>0 then insert into inventory_movements(product_id,business_group_id,to_entity_id,to_location_id,movement_type,quantity,reason,related_entity_type,related_entity_id,created_by)
     values(p.id,g,r.company_entity_id,loc.id,'adjustment',quantity,'Verified opening count; historical receipts not replayed','bridge_opening',l.id,p_actor);end if;
   end if;
   update bridge_opening_lines set stock_id=stock where id=l.id;
  elsif l.kind in ('receivable','payable') then
   opening:=(f->>'openingMinor')::bigint;party:=f->>'partySourceId';bill:=f->>'billReference';
   if d.record->>'origin'='threadflo_verified' then raise exception 'opening_native_invoice_already_accounted';end if;
   if d.id is null or d.kind<>(case when l.kind='receivable' then 'invoice' else 'purchase' end) or d.record->>'identityQuality'<>'native'
    or opening is null or opening<0 or nullif(party,'') is null or nullif(bill,'') is null or nullif(f->>'partyName','') is null
    or (f->>'originalMinor')::bigint<opening or (f->>'previouslySettledMinor')::bigint<0
    or (f->>'originalMinor')::bigint is null or (f->>'previouslySettledMinor')::bigint is null
    or (f->>'originalMinor')::bigint<>(f->>'previouslySettledMinor')::bigint+opening+coalesce((f->>'adjustedMinor')::bigint,0) then raise exception 'opening_original_bill_required';end if;
   if m.provider='zoho_books' then
    if d.record#>>'{payload,currency_code}' is distinct from 'INR' then raise exception 'opening_source_currency_unsupported';end if;
    if coalesce(d.record#>>'{payload,status}','') not in ('sent','open','paid','partially_paid','overdue','unpaid','approved','posted') or d.record#>>array['payload',case when l.kind='receivable' then 'invoice_number' else 'bill_number' end] is distinct from bill then raise exception 'opening_original_posted_bill_required';end if;
    native_original:=(d.record#>>'{payload,total}')::numeric;
    if native_original is null or native_original::text in ('NaN','Infinity','-Infinity') or round(native_original*100)::bigint is distinct from (f->>'originalMinor')::bigint then raise exception 'opening_source_original_amount_mismatch';end if;
    if d.record#>>array['payload',case when l.kind='receivable' then 'customer_id' else 'vendor_id' end] is distinct from party then raise exception 'opening_bill_party_mismatch';end if;
   else
    select count(*),sum(abs((substring(replace(bridge_shop_text(alloc,'AMOUNT'),',','') from '^\s*(-?[0-9]+(?:\.[0-9]+)?)'))::numeric)) into native_refs,native_original
     from jsonb_path_query(coalesce(d.record#>'{payload,ALLLEDGERENTRIES.LIST}',d.record#>'{payload,LEDGERENTRIES.LIST}','[]'),'$[*]') entry
     cross join lateral jsonb_path_query(coalesce(entry->'BILLALLOCATIONS.LIST','[]'),'$[*]') alloc
     where bridge_shop_text(entry,'LEDGERNAME')=f->>'partyName' and bridge_shop_text(alloc,'NAME')=bill and bridge_shop_text(alloc,'BILLTYPE')='New Ref';
    if native_refs=0 or native_original is null or round(native_original*100)::bigint is distinct from (f->>'originalMinor')::bigint then raise exception 'opening_source_original_amount_mismatch';end if;
    if not bridge_tally_bill_reference_unique(m.id,party,bill,d.id) then raise exception 'opening_bill_reference_ambiguous';end if;
    if d.record#>>'{payload,PARTYLEDGERNAME}' is distinct from f->>'partyName'
     or not exists(select 1 from bridge_history_documents where company_id=m.id and dataset='ledgers' and source_id=party and name=f->>'partyName')
     or not exists(select 1 from jsonb_path_query(d.record->'payload','$.**."BILLALLOCATIONS.LIST"[*]') x where bridge_shop_text(x,'NAME')=bill and bridge_shop_text(x,'BILLTYPE')='New Ref') then raise exception 'opening_bill_reference_unverified';end if;
   end if;
   insert into bridge_opening_bill_balances(line_id,business_id,company_id,document_id,party_source_id,party_name,bill_reference,side,opening_minor,verified_due_minor)
    values(l.id,p_business,m.id,d.id,party,f->>'partyName',bill,l.kind,opening,opening);
  elsif l.kind='advance' then
   if coalesce((f->>'remainingMinor')::bigint,0)<=0 or nullif(f->>'partySourceId','') is null or coalesce(f->>'side','') not in ('customer','supplier') then raise exception 'opening_advance_allocation_required';end if;
  elsif l.kind in ('wip','customer_commitment') then
   if nullif(f->>'description','') is null or nullif(f->>'partySourceId','') is null or coalesce(f->>'progress','') not in ('verified_remaining','not_started') then raise exception 'opening_obligation_needs_review';end if;
   if f->>'partialLegacyState'='unsupported' then raise exception 'opening_legacy_partial_work_unsupported';end if;
  else raise exception 'opening_discrepancy_must_be_resolved_or_excluded';end if;
 end loop;
 update bridge_opening_reviews set status='active',approved_by=p_actor,approved_at=now() where id=r.id;
 update bridge_migration_companies set cutover_at=r.cutover_at where id=m.id;
 return jsonb_build_object('id',r.id,'replayed',false);
end $$;

-- Prepare permanent codes BEFORE attachment; this has no inventory effect.
create function bridge_prepare_opening_identification(p_business uuid,p_actor uuid,p_line uuid,p_operation uuid,p_quantity int)
returns jsonb language plpgsql security definer set search_path=public as $$
declare l bridge_opening_lines%rowtype;r bridge_opening_reviews%rowtype;u inventory_units%rowtype;plan bridge_identification_plans%rowtype;pieces jsonb:='[]';piece uuid;i int;
begin
 perform public.bridge_require_migration(p_business);
 perform bridge_migration_owner(p_business,p_actor);
 select * into l from bridge_opening_lines where id=p_line and business_id=p_business;
 select * into r from bridge_opening_reviews where id=l.review_id and business_id=p_business;
 perform bridge_migration_scope(p_business,l.company_id);
 if r.status is distinct from 'active' or l.kind<>'stock' or l.facts->>'tracking'<>'aggregate' or l.facts->>'classification'<>'garment'
  or lower(l.facts->>'unit') not in ('pc','pcs','piece','pieces') or p_quantity is null or p_quantity not between 1 and 500 then raise exception 'opening_identification_not_verified';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_operation::text,42));
 select * into plan from bridge_identification_plans where id=p_operation;
 if found then
  if plan.business_id<>p_business or plan.line_id<>p_line or plan.actor_id<>p_actor or plan.quantity<>p_quantity then raise exception 'opening_operation_identity_reused';end if;
  return jsonb_build_object('id',plan.id,'pieces',plan.pieces,'status',plan.status);
 end if;
 select * into u from inventory_units where id=l.stock_id;
 if u.id is null or u.quantity<p_quantity or u.status<>'in_stock' or u.metadata->>'physicalIdentityVersion'='1' or coalesce(u.metadata->>'ownership','business')<>'business' then raise exception 'opening_aggregate_insufficient';end if;
 for i in 1..p_quantity loop piece:=gen_random_uuid();pieces:=pieces||jsonb_build_array(jsonb_build_object('id',piece,'barcode','UF-'||piece::text));end loop;
 insert into bridge_identification_plans(id,business_id,company_id,line_id,actor_id,quantity,pieces) values(p_operation,p_business,l.company_id,p_line,p_actor,p_quantity,pieces);
 return jsonb_build_object('id',p_operation,'pieces',pieces,'status','prepared');
end $$;
create function bridge_identify_opening_stock(p_business uuid,p_actor uuid,p_line uuid,p_operation uuid,p_quantity int,p_attached boolean)
returns jsonb language plpgsql security definer set search_path=public as $$
declare l bridge_opening_lines%rowtype;r bridge_opening_reviews%rowtype;u inventory_units%rowtype;prior bridge_opening_operations%rowtype;plan bridge_identification_plans%rowtype;
 request jsonb:=jsonb_build_object('lineId',p_line,'quantity',p_quantity,'labelsAttached',p_attached);v jsonb;
begin
 perform public.bridge_require_migration(p_business);
 perform bridge_migration_owner(p_business,p_actor);
 select * into l from bridge_opening_lines where id=p_line and business_id=p_business;
 select * into r from bridge_opening_reviews where id=l.review_id and business_id=p_business;
 perform bridge_migration_scope(p_business,l.company_id);
 select * into plan from bridge_identification_plans where id=p_operation and business_id=p_business and line_id=p_line and actor_id=p_actor for update;
 if plan.id is null or plan.quantity is distinct from p_quantity or p_attached is distinct from true or r.status is distinct from 'active' then raise exception 'opening_prepared_labels_required';end if;
 select * into u from inventory_units where id=l.stock_id for update;
 select * into prior from bridge_opening_operations where id=p_operation;
 if found then if prior.business_id<>p_business or prior.request<>request or prior.actor_id<>p_actor then raise exception 'opening_operation_identity_reused';end if;return prior.result;end if;
 if u.id is null or u.quantity<p_quantity or u.status<>'in_stock' or u.metadata->>'physicalIdentityVersion'='1' or coalesce(u.metadata->>'ownership','business')<>'business' then raise exception 'opening_aggregate_insufficient';end if;
 update inventory_units set quantity=quantity-p_quantity,updated_at=now() where id=u.id;
 for v in select value from jsonb_array_elements(plan.pieces) loop
  insert into inventory_units(id,product_id,company_entity_id,location_id,sku,barcode,quantity,status,cost_price,selling_price,received_date,metadata)
   values((v->>'id')::uuid,u.product_id,u.company_entity_id,u.location_id,u.sku,v->>'barcode',1,u.status,u.cost_price,u.selling_price,u.received_date,
    u.metadata||jsonb_build_object('physicalIdentityVersion','1','identifiedFromAggregate',u.id,'identificationOperationId',p_operation));
 end loop;
 insert into bridge_opening_operations(id,business_id,company_id,review_id,actor_id,kind,request,result) values(p_operation,p_business,l.company_id,r.id,p_actor,'identify',request,plan.pieces);
 update bridge_identification_plans set status='activated' where id=plan.id;
 return plan.pieces;
end $$;

do $$ declare t text;f record;begin
 foreach t in array array['bridge_identification_plans','bridge_opening_reviews','bridge_opening_lines','bridge_opening_operations','bridge_opening_bill_balances'] loop
  execute format('alter table %I enable row level security',t);execute format('revoke all on %I from public,anon,authenticated',t);execute format('grant all on %I to service_role',t);
 end loop;
 for f in select oid::regprocedure signature from pg_proc where pronamespace='public'::regnamespace and proname in ('bridge_tally_bill_reference_unique','bridge_prepare_opening_identification','bridge_opening_put','bridge_opening_activate','bridge_identify_opening_stock') loop
  execute format('revoke all on function %s from public,anon,authenticated',f.signature);execute format('grant execute on function %s to service_role',f.signature);
 end loop;
end $$;
commit;
