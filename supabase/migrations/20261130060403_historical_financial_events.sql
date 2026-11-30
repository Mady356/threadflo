begin;
create table bridge_historical_events (
 id uuid primary key,business_id uuid not null,company_id uuid not null,review_id uuid not null,
 actor_id uuid not null references auth.users(id),kind text not null check(kind in ('receipt','supplier_payment')),
 accounting_date date not null,mode text not null,amount_minor bigint not null check(amount_minor>0),
 request jsonb not null,snapshot jsonb not null,status text not null default 'pending' check(status in ('pending','queued','uncertain','blocked','verified')),
 sync_job_id uuid references sync_jobs(id),check_job_id uuid references sync_jobs(id),remote_id text,evidence jsonb,error text,
 claim_token uuid,lease_until timestamptz,created_at timestamptz not null default now(),verified_at timestamptz,
 foreign key(business_id,company_id,review_id) references bridge_opening_reviews(business_id,company_id,id),unique(business_id,company_id,id)
);
create index bridge_historical_pending on bridge_historical_events(business_id,company_id,status,created_at);
create table bridge_historical_allocations (
 business_id uuid not null,company_id uuid not null,event_id uuid not null,line_id uuid not null,amount_minor bigint not null check(amount_minor>0),
 primary key(event_id,line_id),
 foreign key(business_id,company_id,event_id) references bridge_historical_events(business_id,company_id,id),
 foreign key(business_id,company_id,line_id) references bridge_opening_bill_balances(business_id,company_id,line_id)
);
create table bridge_historical_operations (
 business_id uuid not null,company_id uuid not null,event_id uuid not null,operation_key text not null,request_hash text not null,
 status text not null check(status in ('submitting','completed')),remote_id text,evidence jsonb,created_at timestamptz not null default now(),
 primary key(event_id,operation_key),foreign key(business_id,company_id,event_id) references bridge_historical_events(business_id,company_id,id)
);

create function bridge_historical_payment(p_business uuid,p_actor uuid,p_company uuid,p_event uuid,p_kind text,p_date date,p_mode text,p_allocations jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare m bridge_migration_companies%rowtype;r bridge_opening_reviews%rowtype;prior bridge_historical_events%rowtype;a jsonb;b bridge_opening_bill_balances%rowtype;
 d bridge_history_documents%rowtype;l bridge_opening_lines%rowtype;party text;name text;total bigint:=0;minor bigint;snaps jsonb:='[]';request jsonb;
begin
 perform public.bridge_require_migration(p_business);
 perform bridge_migration_owner(p_business,p_actor);m:=bridge_migration_scope(p_business,p_company);
 perform pg_advisory_xact_lock(hashtextextended('bridge-payment:'||p_event::text,0));
 request:=jsonb_build_object('companyId',p_company,'kind',p_kind,'date',p_date,'mode',p_mode,'allocations',p_allocations);
 select * into prior from bridge_historical_events where id=p_event;
 if found then
  if prior.business_id<>p_business or prior.actor_id<>p_actor or prior.request<>request then raise exception 'historical_payment_identity_reused';end if;
  return jsonb_build_object('id',prior.id,'status',prior.status,'replayed',true);
 end if;
 select * into r from bridge_opening_reviews where company_id=m.id and status='active';
 if r.id is null or p_kind not in ('receipt','supplier_payment') or p_kind is null or p_date is null or p_date<(r.cutover_at at time zone 'Asia/Kolkata')::date or p_date>(now() at time zone 'Asia/Kolkata')::date
  or length(trim(coalesce(p_mode,''))) not between 1 and 80 or (p_allocations is null or jsonb_typeof(p_allocations)<>'array') or jsonb_array_length(p_allocations) not between 1 and 100 then raise exception 'historical_payment_invalid';end if;
 if (select count(distinct alloc->>'lineId') from jsonb_array_elements(p_allocations) alloc)<>jsonb_array_length(p_allocations) then raise exception 'historical_duplicate_allocation';end if;
 -- A deterministic lock order serializes split payments without deadlock or overspending.
 for a in select value from jsonb_array_elements(p_allocations) order by value->>'lineId' loop
  select * into b from bridge_opening_bill_balances where line_id=(a->>'lineId')::uuid and business_id=p_business and company_id=m.id for update;
  minor:=(a->>'amountMinor')::bigint;
  if b.line_id is null or b.side<>(case when p_kind='receipt' then 'receivable' else 'payable' end) or minor is null or minor<=0
   or b.revision is distinct from (a->>'revision')::int or b.verified_due_minor-b.reserved_minor-b.credit_reserved_minor<minor then raise exception 'historical_bill_balance_changed';end if;
  select * into l from bridge_opening_lines where id=b.line_id;
  select * into d from bridge_history_documents where id=b.document_id and company_id=m.id;
  if d.current_capture is distinct from m.head_capture or d.review_state<>'reference' or d.content_hash<>l.document_hash or coalesce((d.record->>'cancelled')::boolean,false) then raise exception 'historical_original_needs_reconciliation';end if;
  if m.provider='tally' and not bridge_tally_bill_reference_unique(m.id,b.party_source_id,b.bill_reference,d.id) then raise exception 'historical_original_bill_ambiguous';end if;
  if party is not null and (party<>b.party_source_id or name<>b.party_name) then raise exception 'historical_payment_one_party_required';end if;
  party:=b.party_source_id;name:=b.party_name;total:=total+minor;
  snaps:=snaps||jsonb_build_array(jsonb_build_object('lineId',b.line_id,'amountMinor',minor,'billReference',b.bill_reference,'documentId',d.id,
   'sourceId',d.source_id,'nativeType',d.native_type,'documentHash',d.content_hash,'source',d.record,'partySourceId',party,'partyName',name));
 end loop;
 if total>9007199254740991 then raise exception 'historical_payment_amount_too_large';end if;
 insert into bridge_historical_events(id,business_id,company_id,review_id,actor_id,kind,accounting_date,mode,amount_minor,request,snapshot)
 values(p_event,p_business,m.id,r.id,p_actor,p_kind,p_date,p_mode,total,request,jsonb_build_object('partySourceId',party,'partyName',name,'allocations',snaps,'companyKey',m.native_company_id,'connectionId',m.connection_id,'connectionScope',m.connection_scope));
 for a in select value from jsonb_array_elements(p_allocations) loop
  insert into bridge_historical_allocations values(p_business,m.id,p_event,(a->>'lineId')::uuid,(a->>'amountMinor')::bigint);
  update bridge_opening_bill_balances set reserved_minor=reserved_minor+(a->>'amountMinor')::bigint where line_id=(a->>'lineId')::uuid;
 end loop;
 return jsonb_build_object('id',p_event,'status','pending','amountMinor',total,'replayed',false);
end $$;

create function bridge_historical_claim(p_business uuid,p_company uuid) returns setof bridge_historical_events
language plpgsql security definer set search_path=public as $$
declare e bridge_historical_events%rowtype;m bridge_migration_companies%rowtype;
begin
 perform public.bridge_require_migration(p_business);
 select * into m from bridge_migration_companies where business_id=p_business and id=p_company for update skip locked;
 if not found then return;end if;
 perform bridge_migration_scope(p_business,m.id);
 if exists(select 1 from bridge_historical_events where company_id=m.id and lease_until>now()) then return;end if;
 select * into e from bridge_historical_events where company_id=m.id and status in ('pending','queued','uncertain')
  and (lease_until is null or lease_until<now()) order by created_at,id limit 1 for update skip locked;
 if e.id is null then return;end if;
 perform bridge_migration_owner(p_business,e.actor_id);
 if not bridge_migration_request_scope(p_business,e.company_id,e.snapshot) then update bridge_historical_events set status='blocked',error='Saved company scope changed. Verify the original outcome before any further dispatch.',claim_token=null,lease_until=null where id=e.id;return;end if;
 update bridge_historical_events set claim_token=gen_random_uuid(),lease_until=now()+interval '5 minutes' where id=e.id returning * into e;
 return next e;
end $$;
create function bridge_historical_begin_write(p_business uuid,p_event uuid,p_claim uuid,p_key text,p_hash text) returns boolean
language plpgsql security definer set search_path=public as $$
declare e bridge_historical_events%rowtype;counted int;
begin
 perform public.bridge_require_migration(p_business);
 select * into e from bridge_historical_events where id=p_event and business_id=p_business for update;
 if e.id is null or p_claim is null or e.claim_token is null or e.lease_until is null or e.claim_token is distinct from p_claim or e.lease_until<=now() or e.status not in ('pending','queued','uncertain') then raise exception 'historical_claim_changed';end if;
 perform bridge_migration_owner(p_business,e.actor_id);perform bridge_migration_scope(p_business,e.company_id);
 if not bridge_migration_request_scope(p_business,e.company_id,e.snapshot) then raise exception 'historical_company_scope_changed';end if;
 if p_hash!~'^[a-f0-9]{64}$' or length(p_key) not between 1 and 200 then raise exception 'historical_write_invalid';end if;
 insert into bridge_historical_operations(business_id,company_id,event_id,operation_key,request_hash,status)
  values(p_business,e.company_id,e.id,p_key,p_hash,'submitting') on conflict do nothing;
 get diagnostics counted=row_count;return counted=1;
end $$;
create function bridge_historical_verified(p_business uuid,p_event uuid,p_claim uuid,p_remote text,p_evidence jsonb) returns jsonb
language plpgsql security definer set search_path=public as $$
declare e bridge_historical_events%rowtype;a bridge_historical_allocations%rowtype;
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
 for a in select * from bridge_historical_allocations where event_id=e.id order by line_id loop
  perform 1 from bridge_opening_bill_balances where line_id=a.line_id for update;
  update bridge_opening_bill_balances set verified_due_minor=verified_due_minor-a.amount_minor,reserved_minor=reserved_minor-a.amount_minor,revision=revision+1 where line_id=a.line_id;
 end loop;
 update bridge_historical_events set status='verified',remote_id=p_remote,evidence=p_evidence,verified_at=now(),claim_token=null,lease_until=null,error=null where id=e.id;
 return jsonb_build_object('id',e.id,'replayed',false);
end $$;

-- A reviewed source-only payment/credit changes the financial view, never creates a money event/postback or goods return.
create function bridge_reconcile_opening_bill(p_business uuid,p_actor uuid,p_line uuid,p_capture uuid,p_document_hash text,p_due bigint,p_note text)
returns void language plpgsql security definer set search_path=public as $$
declare b bridge_opening_bill_balances%rowtype;m bridge_migration_companies%rowtype;d bridge_history_documents%rowtype;
begin
 perform public.bridge_require_migration(p_business);
 perform bridge_migration_owner(p_business,p_actor);
 select * into b from bridge_opening_bill_balances where line_id=p_line and business_id=p_business for update;
 if b.line_id is null then raise exception 'historical_bill_missing';end if;
 m:=bridge_migration_scope(p_business,b.company_id);
 select * into d from bridge_history_documents where id=b.document_id;
 if m.head_capture is distinct from p_capture or d.content_hash is distinct from p_document_hash or p_due is null or p_due<0 or p_due<b.reserved_minor
  or length(trim(coalesce(p_note,'')))<3 or coalesce((d.record->>'cancelled')::boolean,false) then raise exception 'historical_reconciliation_not_verified';end if;
 insert into bridge_opening_operations(id,business_id,company_id,review_id,actor_id,kind,request,result)
 select gen_random_uuid(),p_business,b.company_id,l.review_id,p_actor,'reconcile_bill',jsonb_build_object('lineId',p_line,'captureId',p_capture,'note',p_note,'priorDueMinor',b.verified_due_minor),jsonb_build_object('dueMinor',p_due) from bridge_opening_lines l where l.id=p_line;
 update bridge_opening_bill_balances set verified_due_minor=p_due,revision=revision+1 where line_id=b.line_id;
 update bridge_opening_lines set document_hash=d.content_hash where id=b.line_id;
 -- Only the selected financial original is reconciled. Operational divergence remains review-gated.
 update bridge_history_changes set state='resolved',resolution=p_note,resolved_by=p_actor,resolved_at=now() where document_id=d.id and state='needs_review' and kind='accounting_change';
 update bridge_history_documents set review_state=case when exists(select 1 from bridge_history_changes where document_id=d.id and state='needs_review') then 'needs_review' else 'reference' end where id=d.id;
end $$;

do $$ declare t text;f record;begin
 foreach t in array array['bridge_historical_events','bridge_historical_allocations','bridge_historical_operations'] loop
  execute format('alter table %I enable row level security',t);execute format('revoke all on %I from public,anon,authenticated',t);execute format('grant all on %I to service_role',t);
 end loop;
 for f in select oid::regprocedure signature from pg_proc where pronamespace='public'::regnamespace and proname in ('bridge_historical_payment','bridge_historical_claim','bridge_historical_begin_write','bridge_historical_verified','bridge_reconcile_opening_bill') loop
  execute format('revoke all on function %s from public,anon,authenticated',f.signature);execute format('grant execute on function %s to service_role',f.signature);
 end loop;
end $$;
commit;
