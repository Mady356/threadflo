begin;
create function bridge_history_search(p_business uuid,p_actor uuid,p_company uuid,p_search text,p_after uuid default null)
returns setof bridge_history_documents language plpgsql stable security definer set search_path=public as $$
begin
 perform public.bridge_require_migration(p_business);
 perform bridge_migration_owner(p_business,p_actor);
 if not exists(select 1 from bridge_migration_companies where id=p_company and business_id=p_business) then raise exception 'migration_company_missing';end if;
 return query select d.* from bridge_history_documents d where d.business_id=p_business and d.company_id=p_company
 and (p_after is null or d.id>p_after) and (coalesce(trim(p_search),'')='' or position(lower(left(trim(p_search),100)) in lower(d.name||' '||array_to_string(d.aliases,' ')||' '||d.source_id))>0)
 order by d.id limit 101;
end $$;

create function bridge_review_history_change(p_business uuid,p_actor uuid,p_change uuid,p_hash text,p_note text)
returns void language plpgsql security definer set search_path=public as $$
declare ch bridge_history_changes%rowtype;d bridge_history_documents%rowtype;
begin
 perform public.bridge_require_migration(p_business);
 perform bridge_migration_owner(p_business,p_actor);
 select * into ch from bridge_history_changes where id=p_change and business_id=p_business for update;
 select * into d from bridge_history_documents where id=ch.document_id for update;
 if ch.id is null or d.content_hash is distinct from p_hash or length(trim(coalesce(p_note,'')))<8 then raise exception 'history_current_resolution_required';end if;
 perform bridge_migration_scope(p_business,ch.company_id);
 -- Acknowledgement records the conflict as historical evidence only; it never applies operational effects.
 update bridge_history_changes set state='resolved',resolution='Reference only: '||p_note,resolved_by=p_actor,resolved_at=now() where id=ch.id;
 update bridge_history_documents set review_state=case when exists(select 1 from bridge_history_changes where document_id=d.id and state='needs_review') then 'needs_review' else 'reference' end where id=d.id;
end $$;

create function bridge_reconcile_source_bill(p_business uuid,p_actor uuid,p_line uuid,p_capture uuid,p_note text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare b bridge_opening_bill_balances%rowtype;m bridge_migration_companies%rowtype;d bridge_history_documents%rowtype;due numeric;n int;proof jsonb;party_amount numeric;current_party text;
begin
 perform public.bridge_require_migration(p_business);
 perform bridge_migration_owner(p_business,p_actor);
 select * into b from bridge_opening_bill_balances where line_id=p_line and business_id=p_business for update;
 if b.line_id is null then raise exception 'historical_bill_missing';end if;
 m:=bridge_migration_scope(p_business,b.company_id);
 select * into d from bridge_history_documents where id=b.document_id;
 if m.head_capture is distinct from p_capture or b.reserved_minor<>0 or b.credit_reserved_minor<>0 then raise exception 'source_bill_stale_or_local_post_pending';end if;
 if m.provider='zoho_books' then
  if d.current_capture<>p_capture or d.record#>>'{payload,currency_code}' is distinct from 'INR' then raise exception 'source_bill_currency_or_snapshot_unavailable';end if;
  if d.record#>>array['payload',case when b.side='receivable' then 'customer_id' else 'vendor_id' end] is distinct from b.party_source_id then raise exception 'source_original_party_changed';end if;
  if coalesce(d.record#>>'{payload,status}','') not in ('sent','open','paid','partially_paid','overdue','unpaid','approved','posted') then raise exception 'source_original_posted_bill_required';end if;
  current_party:=coalesce(nullif(d.record#>>array['payload',case when b.side='receivable' then 'customer_name' else 'vendor_name' end],''),b.party_name);
  due:=(d.record#>>'{payload,balance}')::numeric;
 else
  if not bridge_tally_bill_reference_unique(m.id,b.party_source_id,b.bill_reference,d.id) then raise exception 'source_original_bill_ambiguous';end if;
  select count(*),min(name) into n,current_party from bridge_history_documents where company_id=m.id and business_id=p_business and dataset='ledgers' and source_id=b.party_source_id and current_capture=p_capture;
  if n<>1 or d.current_capture is distinct from p_capture or bridge_shop_text(d.record->'payload','PARTYLEDGERNAME') is distinct from current_party then raise exception 'source_original_party_changed';end if;
  select count(*),min((substring(replace(bridge_shop_text(obs.record->'payload','CLOSINGBALANCE'),',','') from '^\s*(-?[0-9]+(?:\.[0-9]+)?)'))::numeric),jsonb_agg(obs.record)
   into n,due,proof from bridge_history_capture_rows obs where obs.capture_id=p_capture and obs.dataset='bills'
   and left(obs.source_id,length(b.party_source_id)+1)=b.party_source_id||':' and obs.record->>'name'=b.bill_reference;
  if n<>1 then raise exception 'source_bill_outstanding_unavailable_or_ambiguous';end if;
  select count(*),min((substring(replace(bridge_shop_text(x,'AMOUNT'),',','') from '^\s*(-?[0-9]+(?:\.[0-9]+)?)'))::numeric) into n,party_amount
   from jsonb_path_query(coalesce(d.record#>'{payload,ALLLEDGERENTRIES.LIST}',d.record#>'{payload,LEDGERENTRIES.LIST}','[]'),'$[*]') x
   where bridge_shop_text(x,'LEDGERNAME')=current_party;
  if n<>1 or party_amount is null or party_amount=0 then raise exception 'source_original_party_sign_unavailable';end if;
  due:=greatest(0,due*sign(party_amount));
 end if;
 if due is null or due::text in ('NaN','Infinity','-Infinity') or due<0 or round(due,2)<>due then raise exception 'source_bill_amount_unavailable';end if;
 perform bridge_reconcile_opening_bill(p_business,p_actor,p_line,p_capture,d.content_hash,(due*100)::bigint,p_note);
 update bridge_opening_bill_balances set party_name=current_party where line_id=b.line_id;
 return jsonb_build_object('lineId',p_line,'dueMinor',(due*100)::bigint,'sourceOnly',true);
end $$;

-- Preserve source evidence even against accidental service-layer UPDATE/DELETE.
create function bridge_guard_evidence() returns trigger language plpgsql set search_path=public as $$
begin
 if tg_table_name='bridge_history_versions' then raise exception 'immutable_source_version';end if;
 if exists(select 1 from bridge_history_captures where id=old.capture_id and status<>'reading') then raise exception 'immutable_published_capture';end if;
 if tg_op='DELETE' then return old;end if;return new;
end $$;
create trigger bridge_immutable_source_versions before update or delete on bridge_history_versions for each row execute function bridge_guard_evidence();
create trigger bridge_immutable_capture_rows before update or delete on bridge_history_capture_rows for each row execute function bridge_guard_evidence();
create function bridge_guard_opening_line() returns trigger language plpgsql set search_path=public as $$
begin
 if exists(select 1 from bridge_opening_reviews where id=old.review_id and status='active') then
  if tg_op='DELETE' or (to_jsonb(old)-'document_hash') is distinct from (to_jsonb(new)-'document_hash') then raise exception 'immutable_verified_opening';end if;
 end if;
 if tg_op='DELETE' then return old;end if;return new;
end $$;
create function bridge_guard_opening_review() returns trigger language plpgsql set search_path=public as $$
begin
 if old.status='active' and (tg_op='DELETE' or new is distinct from old) then raise exception 'immutable_verified_opening';end if;
 if tg_op='DELETE' then return old;end if;return new;
end $$;
create trigger bridge_immutable_opening_review before update or delete on bridge_opening_reviews for each row execute function bridge_guard_opening_review();
create trigger bridge_immutable_opening_lines before update or delete on bridge_opening_lines for each row execute function bridge_guard_opening_line();
create function bridge_guard_historical_event() returns trigger language plpgsql set search_path=public as $$
begin
 if new.request is distinct from old.request or new.snapshot is distinct from old.snapshot or new.amount_minor<>old.amount_minor
  or new.accounting_date<>old.accounting_date or new.mode<>old.mode or new.company_id<>old.company_id or new.business_id<>old.business_id or new.kind<>old.kind
  or new.actor_id<>old.actor_id or new.review_id<>old.review_id or new.id<>old.id then raise exception 'immutable_historical_payment';end if;
 return new;
end $$;
create trigger bridge_immutable_historical_payment before update on bridge_historical_events for each row execute function bridge_guard_historical_event();

create function bridge_historical_recheck(p_business uuid,p_actor uuid,p_event uuid) returns void language plpgsql security definer set search_path=public as $$
declare e bridge_historical_events%rowtype;
begin
 perform public.bridge_require_migration(p_business);
 perform bridge_migration_owner(p_business,p_actor);
 select * into e from bridge_historical_events where id=p_event and business_id=p_business for update;
 if e.id is null or e.status='verified' or e.lease_until>now() then raise exception 'historical_event_not_recheckable';end if;
 perform bridge_migration_scope(p_business,e.company_id);
 -- Retain the durable write fence. Recheck can read/recover, never clear evidence to force another POST.
 update bridge_historical_events set status=case when exists(select 1 from bridge_historical_operations where event_id=e.id) then 'uncertain' else 'pending' end,error=null,claim_token=null,lease_until=null where id=e.id;
end $$;

-- Return complete prices with the exact piece; a first/FIFO catalogue cohort cannot price a different piece.
create or replace function retail_stock_rows(p_group uuid,p_entity uuid,p_location uuid,p_product uuid,p_barcode text)
returns jsonb language sql stable security definer set search_path=public as $$
 select jsonb_build_object('rows',coalesce(jsonb_agg(to_jsonb(u)),'[]'::jsonb),'hasMore',count(*)>100)
 from (select s.id,s.product_id,s.barcode,s.quantity,s.status,s.metadata,s.selling_price,s.cost_price from inventory_units s
 join products p on p.id=s.product_id and p.business_group_id=p_group join company_entities e on e.id=s.company_entity_id and e.business_group_id=p_group
 join inventory_locations l on l.id=s.location_id and l.company_entity_id=e.id
 where s.company_entity_id=p_entity and s.location_id=p_location and s.quantity>0 and s.status='in_stock'
 and coalesce(s.metadata->>'reservation','')='' and coalesce(s.metadata->>'condition','')='' and coalesce(s.metadata->>'inventoryStage','')<>'wip' and coalesce(s.metadata->>'ownership','business')='business'
 and (p_product is null or s.product_id=p_product) and (p_barcode is null or s.barcode=p_barcode) order by s.id limit 101) u;
$$;
create function bridge_set_cohort_price(p_business uuid,p_actor uuid,p_entity uuid,p_product uuid,p_operation uuid,p_scope text,p_stock_ids uuid[],p_price numeric)
returns jsonb language plpgsql security definer set search_path=public as $$
declare g uuid;prior catalogue_operations%rowtype;req jsonb;result jsonb;changed int;
begin
 perform public.bridge_require_migration(p_business);
 perform bridge_migration_owner(p_business,p_actor);
 select business_group_id into g from company_entities where id=p_entity;
 if not exists(select 1 from business_groups where id=g and (auth_business_id=p_business or id=p_business))
  or not exists(select 1 from products where id=p_product and business_group_id=g) then raise exception 'cohort_price_scope_denied';end if;
 if p_scope not in ('selected_unsold','all_unsold') or p_scope is null or p_price is null or p_price::text in ('NaN','Infinity','-Infinity') or p_price<0 or p_price>100000000 or round(p_price,2)<>p_price then raise exception 'cohort_price_invalid';end if;
 req:=jsonb_build_object('entity',p_entity,'product',p_product,'scope',p_scope,'stockIds',p_stock_ids,'price',p_price);
 perform pg_advisory_xact_lock(hashtextextended(p_operation::text,77));
 select * into prior from catalogue_operations where business_id=p_business and operation_id=p_operation;
 if found then if prior.actor_id<>p_actor or prior.request<>req then raise exception 'cohort_price_operation_changed';end if;return prior.result;end if;
 if p_scope='selected_unsold' and (coalesce(cardinality(p_stock_ids),0)=0 or exists(select 1 from unnest(p_stock_ids) chosen(stock_id) where not exists(select 1 from inventory_units s where s.id=chosen.stock_id and s.product_id=p_product and s.company_entity_id=p_entity and s.status='in_stock' and s.quantity>0 and coalesce(s.metadata->>'ownership','business')='business' and coalesce(s.metadata->>'reservation','')=''))) then raise exception 'cohort_selection_changed';end if;
 perform 1 from inventory_units where product_id=p_product and company_entity_id=p_entity and status='in_stock' and quantity>0 order by id for update;
 update inventory_units set selling_price=p_price,updated_at=now() where product_id=p_product and company_entity_id=p_entity and status='in_stock' and quantity>0
 and coalesce(metadata->>'ownership','business')='business' and coalesce(metadata->>'reservation','')='' and coalesce(metadata->>'condition','')=''
 and (p_scope='all_unsold' or id=any(p_stock_ids));
 get diagnostics changed=row_count;
 result:=jsonb_build_object('updated',changed,'price',p_price,'scope',p_scope);
 insert into catalogue_operations(business_id,operation_id,actor_id,product_id,request,result) values(p_business,p_operation,p_actor,p_product,req,result);
 return result;
end $$;

-- A lean opening-custody continuation is a NEW final receive, never a reconstructed historical JI/JR.
create function bridge_complete_opening_custody(p_business uuid,p_actor uuid,p_line uuid,p_operation uuid,p_unchanged numeric,p_outputs jsonb,p_confirm boolean)
returns jsonb language plpgsql security definer set search_path=public as $$
declare l bridge_opening_lines%rowtype;r bridge_opening_reviews%rowtype;u inventory_units%rowtype;prior bridge_opening_operations%rowtype;
 v jsonb;p products%rowtype;qty numeric;out_id uuid;output_location uuid;g uuid;req jsonb;result jsonb;ids jsonb:='[]';i int;reuse_piece boolean:=false;
begin
 perform public.bridge_require_migration(p_business);
 perform bridge_migration_owner(p_business,p_actor);
 select * into l from bridge_opening_lines where id=p_line and business_id=p_business;
 select * into r from bridge_opening_reviews where id=l.review_id and business_id=p_business;
 perform bridge_migration_scope(p_business,l.company_id);
 req:=jsonb_build_object('line',p_line,'cameBack',p_unchanged,'outputs',p_outputs,'confirmed',p_confirm);
 select * into u from inventory_units where id=l.stock_id for update;
 select * into prior from bridge_opening_operations where id=p_operation;
 if found then if prior.business_id<>p_business or prior.actor_id<>p_actor or prior.request<>req then raise exception 'opening_operation_identity_reused';end if;return prior.result;end if;
 if r.status is distinct from 'active' or l.kind<>'custody' or u.id is null or u.status<>'in_production' or u.quantity<=0 or coalesce(u.metadata->>'ownership','business')<>'business'
  or p_confirm is distinct from true or p_unchanged is null or p_unchanged::text in ('NaN','Infinity','-Infinity') or p_unchanged<0 or p_unchanged>u.quantity
  or (p_outputs is null or jsonb_typeof(p_outputs)<>'array') or jsonb_array_length(p_outputs)>100 then raise exception 'opening_final_custody_review_required';end if;
 if exists(select 1 from bridge_opening_operations where company_id=l.company_id and kind='final_custody_receive' and request->>'line'=p_line::text) then raise exception 'opening_custody_already_received';end if;
 select business_group_id into g from company_entities where id=r.company_entity_id;
 if u.metadata->>'physicalIdentityVersion'='1' and jsonb_array_length(p_outputs)>0 then
  if p_unchanged<>0 or jsonb_array_length(p_outputs)<>1 or p_outputs#>>'{0,existingStockId}' is distinct from u.id::text or p_outputs#>>'{0,productId}' is distinct from u.product_id::text or (p_outputs#>>'{0,quantity}')::numeric is distinct from 1 or lower(p_outputs#>>'{0,unit}') is distinct from lower(u.metadata->>'unit') then raise exception 'opening_serialized_output_requires_same_verified_piece';end if;
  reuse_piece:=true;
 end if;
 if p_unchanged>0 and u.metadata->>'physicalIdentityVersion'='1' then
  if p_unchanged<>1 then raise exception 'opening_exact_piece_return_required';end if;
  ids:=ids||jsonb_build_array(u.id);
 elsif p_unchanged>0 then
  out_id:=gen_random_uuid();
  insert into inventory_units(id,product_id,company_entity_id,location_id,sku,quantity,status,cost_price,selling_price,metadata)
   values(out_id,u.product_id,u.company_entity_id,u.location_id,u.sku,p_unchanged,'in_stock',u.cost_price,u.selling_price,
   (u.metadata-'inventoryStage')||jsonb_build_object('openingContinuation',p_operation,'sourceOpeningCustodyId',p_line));
  ids:=ids||jsonb_build_array(out_id);
 end if;
 for v in select value from jsonb_array_elements(p_outputs) loop
  select * into p from products where id=(v->>'productId')::uuid and business_group_id=g and status='active';
  output_location:=(v->>'locationId')::uuid;qty:=(v->>'quantity')::numeric;
  if p.id is null or not exists(select 1 from inventory_locations where id=output_location and business_group_id=g and company_entity_id=r.company_entity_id)
   or qty is null or qty::text in ('NaN','Infinity','-Infinity') or qty<=0 or qty>10000 or coalesce(trim(v->>'unit'),'')='' or v->>'physicallyReceived' is distinct from 'true' then raise exception 'opening_actual_output_required';end if;
  if reuse_piece then
   update inventory_units set location_id=output_location where id=u.id;ids:=ids||jsonb_build_array(u.id);
  elsif p.product_type='garment' and lower(v->>'unit') in ('pc','pcs','piece','pieces') then
   if qty<>trunc(qty) then raise exception 'opening_whole_garments_required';end if;
   for i in 1..qty::int loop
    out_id:=gen_random_uuid();
    insert into inventory_units(id,product_id,company_entity_id,location_id,sku,barcode,quantity,status,metadata)
     values(out_id,p.id,r.company_entity_id,output_location,p.sku,'UF-'||out_id::text,1,'in_stock',jsonb_build_object('physicalIdentityVersion','1','unit',v->>'unit','ownership','business','openingContinuation',p_operation,'sourceOpeningCustodyId',p_line,'costAllocation','unknown'));
    ids:=ids||jsonb_build_array(out_id);
   end loop;
  else
   out_id:=gen_random_uuid();insert into inventory_units(id,product_id,company_entity_id,location_id,sku,quantity,status,metadata)
    values(out_id,p.id,r.company_entity_id,output_location,p.sku,qty,'in_stock',jsonb_build_object('unit',v->>'unit','ownership','business','openingContinuation',p_operation,'sourceOpeningCustodyId',p_line,'costAllocation','unknown'));ids:=ids||jsonb_build_array(out_id);
  end if;
  insert into inventory_movements(product_id,business_group_id,to_entity_id,to_location_id,movement_type,quantity,reason,related_entity_type,related_entity_id,created_by)
   values(p.id,g,r.company_entity_id,output_location,'job_receive',qty,'New final receipt from verified opening custody','bridge_opening_continuation',p_operation,p_actor);
 end loop;
 if u.quantity-p_unchanged>0 then
  insert into inventory_movements(product_id,business_group_id,from_entity_id,from_location_id,movement_type,quantity,reason,related_entity_type,related_entity_id,created_by)
   values(u.product_id,g,r.company_entity_id,u.location_id,'job_issue',u.quantity-p_unchanged,'Final opening custody: only remaining recorded consumption','bridge_opening_continuation',p_operation,p_actor);
 end if;
 if p_unchanged>0 then
  insert into inventory_movements(product_id,business_group_id,from_entity_id,from_location_id,to_entity_id,to_location_id,movement_type,quantity,reason,related_entity_type,related_entity_id,created_by)
   values(u.product_id,g,r.company_entity_id,u.location_id,r.company_entity_id,u.location_id,'job_receive',p_unchanged,'Unchanged goods returned from opening custody','bridge_opening_continuation',p_operation,p_actor);
 end if;
 result:=jsonb_build_object('openingLineId' ,p_line,'givenRemaining',u.quantity,'cameBack',p_unchanged,'recordedConsumed',u.quantity-p_unchanged,'alreadyConsumed',l.facts->'alreadyConsumed','outputStockIds',ids);
 update inventory_units set quantity=case when reuse_piece or metadata->>'physicalIdentityVersion'='1' and p_unchanged=1 then 1 else 0 end,
  status=case when reuse_piece or metadata->>'physicalIdentityVersion'='1' and p_unchanged=1 then 'in_stock' else 'archived' end,updated_at=now(),
  metadata=(metadata-'inventoryStage')||jsonb_build_object('openingFinalReceive',p_operation) where id=u.id;
 insert into bridge_opening_operations(id,business_id,company_id,review_id,actor_id,kind,request,result) values(p_operation,p_business,l.company_id,r.id,p_actor,'final_custody_receive',req,result);
 return result;
end $$;

do $$ declare f record;begin
 for f in select oid::regprocedure signature from pg_proc where pronamespace='public'::regnamespace and proname in ('bridge_history_search','bridge_review_history_change','bridge_reconcile_source_bill','bridge_guard_evidence','bridge_guard_opening_line','bridge_guard_historical_event','bridge_historical_recheck','bridge_set_cohort_price','bridge_complete_opening_custody') loop
  execute format('revoke all on function %s from public,anon,authenticated',f.signature);execute format('grant execute on function %s to service_role',f.signature);
 end loop;
end $$;
commit;
