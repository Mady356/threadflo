begin;
alter table bridge_opening_bill_balances add column if not exists credit_reserved_minor bigint not null default 0 check(credit_reserved_minor>=0);
alter table bridge_opening_bill_balances add column if not exists credit_remaining_minor bigint not null default 0 check(credit_remaining_minor>=0);
alter table bridge_historical_events drop constraint bridge_historical_events_kind_check;
alter table bridge_historical_events add constraint bridge_historical_events_kind_check check(kind in ('receipt','supplier_payment','sales_return','purchase_return','sales_adjustment','purchase_adjustment'));
create table bridge_source_return_baselines (
 business_id uuid not null,company_id uuid not null,document_id uuid not null,line_key text not null,original_quantity numeric not null,pre_cutover_returned numeric not null,
 note text not null,verified_by uuid not null references auth.users(id),created_at timestamptz not null default now(),
 primary key(company_id,document_id,line_key),foreign key(business_id,company_id,document_id) references bridge_history_documents(business_id,company_id,id)
);
create table bridge_historical_corrections (
 event_id uuid primary key,business_id uuid not null,company_id uuid not null,document_id uuid not null,line_key text not null,
 product_id uuid not null references products(id),quantity numeric not null check(quantity>=0),snapshot jsonb not null,
 foreign key(business_id,company_id,event_id) references bridge_historical_events(business_id,company_id,id),
 foreign key(business_id,company_id,document_id) references bridge_history_documents(business_id,company_id,id)
);
create index bridge_source_return_quantities on bridge_historical_corrections(company_id,document_id,line_key);

create function bridge_record_historical_correction(p_business uuid,p_actor uuid,p_event uuid,p_request jsonb,p_plan jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare b bridge_opening_bill_balances%rowtype;l bridge_opening_lines%rowtype;r bridge_opening_reviews%rowtype;m bridge_migration_companies%rowtype;d bridge_history_documents%rowtype;
 prior bridge_historical_events%rowtype;baseline bridge_source_return_baselines%rowtype;s inventory_units%rowtype;p products%rowtype;g uuid;
 qty numeric;returned numeric;credit bigint;record_kind text;stock uuid;v jsonb;take numeric;sum_taken numeric:=0;ids jsonb:='[]';i int;source_line_key text;
begin
 perform public.bridge_require_migration(p_business);
 perform bridge_migration_owner(p_business,p_actor);perform pg_advisory_xact_lock(hashtextextended(p_event::text,707));
 select * into prior from bridge_historical_events where id=p_event;
 if found then if prior.business_id<>p_business or prior.actor_id<>p_actor or prior.request<>p_request then raise exception 'historical_correction_identity_reused';end if;return jsonb_build_object('id',prior.id,'status',prior.status,'replayed',true);end if;
 select * into b from bridge_opening_bill_balances where line_id=(p_request->>'lineId')::uuid and business_id=p_business for update;
 if b.line_id is null or (b.reserved_minor<>0 or b.credit_reserved_minor<>0) then raise exception 'historical_correction_bill_missing_or_post_pending';end if;
 select * into l from bridge_opening_lines where id=b.line_id;
 select * into r from bridge_opening_reviews where id=l.review_id;
 m:=bridge_migration_scope(p_business,b.company_id);
 select * into d from bridge_history_documents where id=b.document_id and company_id=m.id for update;
 if d.current_capture is distinct from m.head_capture or r.status<>'active' or d.content_hash is distinct from p_plan->>'sourceHash' or d.review_state<>'reference' or coalesce((d.record->>'cancelled')::boolean,false)
  or nullif(p_request->>'date','') is null or (p_request->>'date')::date<(r.cutover_at at time zone 'Asia/Kolkata')::date or (p_request->>'date')::date>(now() at time zone 'Asia/Kolkata')::date
  or p_request->>'physicallyVerified' is distinct from 'true' or p_request->>'pastReturnsVerified' is distinct from 'true' or length(trim(coalesce(p_request->>'note','')))<8 then raise exception 'historical_correction_review_required';end if;
 qty:=(p_plan->>'quantity')::numeric;credit:=(p_plan#>>'{credit,totalMinor}')::bigint;source_line_key:=p_plan#>>'{basis,lineKey}';
 if qty is null or qty::text in ('NaN','Infinity','-Infinity') or qty<0 or qty>10000 or credit is null or credit<=0 or nullif(source_line_key,'') is null or p_plan->>'partySourceId' is distinct from b.party_source_id or p_plan->>'billReference' is distinct from b.bill_reference then raise exception 'historical_correction_plan_invalid';end if;
 if coalesce((p_request->>'preCutoverReturned')::numeric,0)<>0 then raise exception 'historical_prior_return_tax_evidence_unsupported';end if;
 select * into baseline from bridge_source_return_baselines original where original.company_id=m.id and original.document_id=d.id and original.line_key=source_line_key;
 if baseline.document_id is null then
  insert into bridge_source_return_baselines values(p_business,m.id,d.id,source_line_key,(p_plan#>>'{basis,quantity}')::numeric,0,p_request->>'note',p_actor,now());
 else
  if baseline.original_quantity is distinct from (p_plan#>>'{basis,quantity}')::numeric then raise exception 'historical_return_original_changed';end if;
 end if;
 select coalesce(sum(c.quantity),0) into returned from bridge_historical_corrections c where c.company_id=m.id and c.document_id=d.id and c.line_key=source_line_key;
 if coalesce((select sum((c.snapshot#>>'{credit,taxableMinor}')::bigint) from bridge_historical_corrections c where c.company_id=m.id and c.document_id=d.id and c.line_key=source_line_key),0)+(p_plan#>>'{credit,taxableMinor}')::bigint>(p_plan#>>'{basis,taxableMinor}')::bigint then raise exception 'historical_credit_exceeds_original';end if;
 if returned+qty>(p_plan#>>'{basis,quantity}')::numeric then raise exception 'historical_return_exceeds_original';end if;
 select business_group_id into g from company_entities where id=r.company_entity_id;
 select * into p from products where id=(p_request->>'productId')::uuid and business_group_id=g and status='active';
 if p.id is null or p.id::text is distinct from p_plan->>'productId' or not exists(select 1 from inventory_locations where id=(p_request->>'locationId')::uuid and business_group_id=g and company_entity_id=r.company_entity_id) then raise exception 'historical_return_stock_scope_mismatch';end if;
 record_kind:=case when b.side='receivable' then case when qty=0 then 'sales_adjustment' else 'sales_return' end else case when qty=0 then 'purchase_adjustment' else 'purchase_return' end end;
 insert into bridge_historical_events(id,business_id,company_id,review_id,actor_id,kind,accounting_date,mode,amount_minor,request,snapshot)
 values(p_event,p_business,m.id,r.id,p_actor,record_kind,(p_request->>'date')::date,'Source credit',credit,p_request,
 jsonb_build_object('companyKey',m.native_company_id,'connectionId',m.connection_id,'connectionScope',m.connection_scope,'partyName',b.party_name,'partySourceId',b.party_source_id,'correction',p_plan,
 'allocations',jsonb_build_array(jsonb_build_object('lineId',b.line_id,'amountMinor',credit,'billReference',b.bill_reference,'documentId',d.id,'sourceId',d.source_id,'nativeType',d.native_type,'documentHash',d.content_hash,'source',d.record,'partySourceId',b.party_source_id,'partyName',b.party_name))));
 insert into bridge_historical_allocations values(p_business,m.id,p_event,b.line_id,credit);
 if qty>0 then
  if exists(select 1 from jsonb_array_elements(coalesce(p_request->'stock','[]')) value group by value->>'stockId' having count(*)>1) then raise exception 'historical_return_duplicate_piece';end if;
  if b.side='receivable' then
   if p_request->>'condition' is distinct from 'saleable' then raise exception 'return_condition_requires_owner_policy';end if;
   if coalesce(jsonb_array_length(p_request->'stock'),0)>0 then
    for v in select value from jsonb_array_elements(p_request->'stock') order by value->>'stockId' loop
     select * into s from inventory_units where id=(v->>'stockId')::uuid and product_id=p.id and company_entity_id=r.company_entity_id for update;
     if s.id is null or s.status<>'sold' or s.metadata->>'physicalIdentityVersion'<>'1' or (v->>'quantity')::numeric<>1 or coalesce(s.metadata->>'ownership','business')<>'business' then raise exception 'historical_return_original_piece_unverified';end if;
     update inventory_units set status='in_stock',location_id=(p_request->>'locationId')::uuid,metadata=(metadata-'reservation')||jsonb_build_object('historicalReturnEvent',p_event,'externalOriginalDocument',d.id),updated_at=now() where id=s.id;
     sum_taken:=sum_taken+1;ids:=ids||jsonb_build_array(s.id);
    end loop;
    if sum_taken<>qty then raise exception 'historical_return_piece_quantity_mismatch';end if;
   elsif p.product_type='garment' and lower(p_plan#>>'{basis,unit}') in ('pc','pcs','piece','pieces') then
    if qty<>trunc(qty) then raise exception 'historical_return_whole_pieces_required';end if;
    for i in 1..qty::int loop
     stock:=gen_random_uuid();insert into inventory_units(id,product_id,company_entity_id,location_id,sku,barcode,quantity,status,cost_price,metadata)
      values(stock,p.id,r.company_entity_id,(p_request->>'locationId')::uuid,p.sku,'UF-'||stock::text,1,'in_stock',null,jsonb_build_object('physicalIdentityVersion','1','unit',p_plan#>>'{basis,unit}','ownership','business','historicalReturnEvent',p_event,'externalOriginalDocument',d.id,'receiptLineage','unknown'));
     ids:=ids||jsonb_build_array(stock);
    end loop;
   else
    stock:=gen_random_uuid();insert into inventory_units(id,product_id,company_entity_id,location_id,sku,quantity,status,cost_price,metadata)
     values(stock,p.id,r.company_entity_id,(p_request->>'locationId')::uuid,p.sku,qty,'in_stock',null,jsonb_build_object('unit',p_plan#>>'{basis,unit}','ownership','business','historicalReturnEvent',p_event,'externalOriginalDocument',d.id,'receiptLineage','unknown'));ids:=ids||jsonb_build_array(stock);
   end if;
  else
   if p_request->>'verifiedSourceReceipt' is distinct from 'true' or jsonb_array_length(p_request->'stock') is null or jsonb_array_length(p_request->'stock')=0 then raise exception 'historical_return_receipt_lineage_needs_verification';end if;
   for v in select value from jsonb_array_elements(p_request->'stock') order by value->>'stockId' loop
    select * into s from inventory_units where id=(v->>'stockId')::uuid and product_id=p.id and company_entity_id=r.company_entity_id and location_id=(p_request->>'locationId')::uuid for update;
    take:=(v->>'quantity')::numeric;
    if s.id is null or s.status<>'in_stock' or s.quantity<take or take is null or take::text in ('NaN','Infinity','-Infinity') or take<=0 or coalesce(s.metadata->>'ownership','business')<>'business' or coalesce(s.metadata->>'reservation','')<>'' or coalesce(s.metadata->>'condition','')<>'' or s.metadata->>'inventoryStage'='wip'
     or s.metadata->>'externalOriginalDocument' is not null and s.metadata->>'externalOriginalDocument'<>d.id::text then raise exception 'historical_return_exact_available_stock_required';end if;
    if s.metadata->>'physicalIdentityVersion'='1' then
     if take<>1 then raise exception 'historical_return_whole_pieces_required';end if;
     update inventory_units set status='returned',metadata=metadata||jsonb_build_object('historicalReturnEvent',p_event,'externalOriginalDocument',d.id),updated_at=now() where id=s.id;
    else
     update inventory_units set quantity=quantity-take,updated_at=now() where id=s.id;
    end if;
    sum_taken:=sum_taken+take;ids:=ids||jsonb_build_array(s.id);
   end loop;
   if sum_taken<>qty then raise exception 'historical_return_piece_quantity_mismatch';end if;
  end if;
  insert into inventory_movements(product_id,business_group_id,from_entity_id,to_entity_id,from_location_id,to_location_id,movement_type,quantity,reason,related_entity_type,related_entity_id,created_by)
  values(p.id,g,case when b.side='payable' then r.company_entity_id end,case when b.side='receivable' then r.company_entity_id end,case when b.side='payable' then (p_request->>'locationId')::uuid end,case when b.side='receivable' then (p_request->>'locationId')::uuid end,'return',qty,'New actual goods return against historical original','bridge_historical_correction',p_event,p_actor);
 end if;
 insert into bridge_historical_corrections values(p_event,p_business,m.id,d.id,source_line_key,p.id,qty,p_plan||jsonb_build_object('stockIds',ids));
 update bridge_opening_bill_balances set credit_reserved_minor=credit_reserved_minor+credit where line_id=b.line_id;
 return jsonb_build_object('id',p_event,'status','pending','stockIds',ids,'creditMinor',credit,'replayed',false);
end $$;

-- Complete a source credit separately from cash allocations, preserving any excess party credit.
create or replace function bridge_historical_verified(p_business uuid,p_event uuid,p_claim uuid,p_remote text,p_evidence jsonb) returns jsonb
language plpgsql security definer set search_path=public as $$
declare e bridge_historical_events%rowtype;a bridge_historical_allocations%rowtype;is_credit boolean;
begin
 perform public.bridge_require_migration(p_business);
 select * into e from bridge_historical_events where id=p_event and business_id=p_business for update;
 if not found then raise exception 'historical_event_missing';end if;
 if e.status='verified' then return jsonb_build_object('id',e.id,'replayed',true);end if;
 if p_claim is null or e.claim_token is null or e.lease_until is null or e.claim_token is distinct from p_claim or e.lease_until<=now() or nullif(p_remote,'') is null or (p_evidence is null or jsonb_typeof(p_evidence)<>'object')
  or p_evidence->>'companyKey' is distinct from e.snapshot->>'companyKey' or p_evidence->>'eventId' is distinct from e.id::text
  or coalesce((p_evidence->>'exactReadback')::boolean,false) is not true then raise exception 'historical_exact_readback_required';end if;
 perform bridge_migration_scope(p_business,e.company_id);
 if not bridge_migration_request_scope(p_business,e.company_id,e.snapshot) then raise exception 'historical_company_scope_changed';end if;
 is_credit:=e.kind not in ('receipt','supplier_payment');
 for a in select * from bridge_historical_allocations where event_id=e.id order by line_id loop
  perform 1 from bridge_opening_bill_balances where line_id=a.line_id for update;
  if is_credit then
   update bridge_opening_bill_balances set credit_remaining_minor=credit_remaining_minor+greatest(0,a.amount_minor-verified_due_minor),verified_due_minor=greatest(0,verified_due_minor-a.amount_minor),credit_reserved_minor=credit_reserved_minor-a.amount_minor,revision=revision+1 where line_id=a.line_id;
  else
   update bridge_opening_bill_balances set verified_due_minor=verified_due_minor-a.amount_minor,reserved_minor=reserved_minor-a.amount_minor,revision=revision+1 where line_id=a.line_id;
  end if;
 end loop;
 update bridge_historical_events set status='verified',remote_id=p_remote,evidence=p_evidence,verified_at=now(),claim_token=null,lease_until=null,error=null where id=e.id;
 return jsonb_build_object('id',e.id,'replayed',false);
end $$;
do $$ declare t text;begin
 foreach t in array array['bridge_source_return_baselines','bridge_historical_corrections'] loop
  execute format('alter table %I enable row level security',t);execute format('revoke all on %I from public,anon,authenticated',t);execute format('grant all on %I to service_role',t);
 end loop;
end $$;
revoke all on function bridge_record_historical_correction(uuid,uuid,uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function bridge_record_historical_correction(uuid,uuid,uuid,jsonb,jsonb) to service_role;
commit;
