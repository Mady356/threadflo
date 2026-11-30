begin;
-- A use of existing credit is an allocation, never another receipt or bank payment.
create table bridge_advance_applications (
 id uuid primary key,business_id uuid not null,company_id uuid not null,line_id uuid not null,target_id uuid not null,side text not null check(side in ('customer','supplier')),
 actor_id uuid not null references auth.users(id),amount_minor bigint not null check(amount_minor>0),request jsonb not null,snapshot jsonb not null,
 status text not null default 'pending' check(status in ('pending','queued','uncertain','blocked','verified')),
 write_started boolean not null default false,baseline_minor bigint,claim_token uuid,lease_until timestamptz,sync_job_id uuid references sync_jobs(id),
 evidence jsonb,error text,created_at timestamptz not null default now(),verified_at timestamptz,
 foreign key(business_id,company_id,line_id) references bridge_opening_lines(business_id,company_id,id)
);
create index bridge_advance_pending on bridge_advance_applications(business_id,company_id,status,created_at);
create index bridge_advance_invoice on bridge_advance_applications(business_id,target_id,side,status);
alter table bridge_advance_applications enable row level security;
revoke all on bridge_advance_applications from public,anon,authenticated;
grant all on bridge_advance_applications to service_role;

create function bridge_apply_opening_advance(p_business uuid,p_actor uuid,p_line uuid,p_target uuid,p_operation uuid,p_amount bigint)
returns jsonb language plpgsql security definer set search_path=public as $$
declare l bridge_opening_lines%rowtype;r bridge_opening_reviews%rowtype;m bridge_migration_companies%rowtype;d bridge_history_documents%rowtype;
 prior bridge_advance_applications%rowtype;v sales_visits%rowtype;p purchase_entries%rowtype;party uuid;allocated bigint;balance bigint;request jsonb;target_snapshot jsonb;party_name text;
begin
 perform public.bridge_require_migration(p_business);
 perform bridge_migration_owner(p_business,p_actor);
 perform pg_advisory_xact_lock(hashtextextended(p_operation::text,707));
 request:=jsonb_build_object('lineId',p_line,'targetId',p_target,'amountMinor',p_amount);
 select * into prior from bridge_advance_applications where id=p_operation;
 if found then if prior.business_id<>p_business or prior.actor_id<>p_actor or prior.request<>request then raise exception 'advance_operation_identity_reused';end if;return jsonb_build_object('id',prior.id,'status',prior.status,'replayed',true);end if;
 select * into l from bridge_opening_lines where id=p_line and business_id=p_business for update;
 select * into r from bridge_opening_reviews where id=l.review_id and business_id=p_business;
 if l.id is null or l.kind<>'advance' or r.status<>'active' or p_amount is null or p_amount<=0 then raise exception 'verified_opening_advance_required';end if;
 m:=bridge_migration_scope(p_business,l.company_id);
 select * into d from bridge_history_documents where id=l.document_id and company_id=m.id;
 if d.id is null or d.content_hash<>l.document_hash or d.review_state<>'reference' or coalesce((d.record->>'cancelled')::boolean,false)
  or d.kind<>(case when l.facts->>'side'='customer' then 'receipt' else 'payment' end) then raise exception 'advance_original_source_evidence_required';end if;
 party:=nullif(l.facts->>'canonicalPartyId','')::uuid;
 if party is null then raise exception 'advance_reviewed_party_mapping_required';end if;
 if m.provider='tally' then
  party_name:=bridge_shop_text(d.record->'payload','PARTYLEDGERNAME');
  if party_name is distinct from l.facts->>'partyName' or not exists(select 1 from jsonb_path_query(d.record->'payload','$.**."BILLALLOCATIONS.LIST"[*]') x where bridge_shop_text(x,'NAME')=l.facts->>'billReference' and bridge_shop_text(x,'BILLTYPE') in ('Advance','New Ref')) then raise exception 'advance_original_reference_unverified';end if;
 else
  if d.record#>>'{payload,currency_code}' is distinct from 'INR' then raise exception 'advance_source_currency_unsupported';end if;
  if d.record#>>array['payload',case when l.facts->>'side'='customer' then 'customer_id' else 'vendor_id' end] is distinct from l.facts->>'partySourceId' then raise exception 'advance_original_party_mismatch';end if;
 end if;
 select coalesce(sum(amount_minor),0) into allocated from bridge_advance_applications where line_id=l.id and status in ('pending','queued','uncertain','blocked','verified');
 if p_amount>(l.facts->>'remainingMinor')::bigint-allocated then raise exception 'advance_available_balance_changed';end if;
 if l.facts->>'side'='customer' then
  select * into v from sales_visits where id=p_target and business_id=p_business and company_entity_id=r.company_entity_id for update;
  if v.id is null or v.status<>'confirmed' or v.customer_id is distinct from party or v.created_at<r.cutover_at then raise exception 'advance_new_invoice_scope_mismatch';end if;
  balance:=round(public.sales_v2_due(v.id)*100)::bigint;target_snapshot:=to_jsonb(v);
 else
  select * into p from purchase_entries where id=p_target and company_entity_id=r.company_entity_id and status='confirmed' for update;
  if p.id is null or p.supplier_id is distinct from party or p.created_at<r.cutover_at or not exists(select 1 from business_groups where id=p.business_group_id and (auth_business_id=p_business or id=p_business)) then raise exception 'advance_new_invoice_scope_mismatch';end if;
  balance:=round((p.total+coalesce((select sum(total_delta) from purchase_amount_adjustments where purchase_id=p.id and business_id=p_business),0)-coalesce((select sum(amount) from purchase_payments where purchase_id=p.id),0)-coalesce((select sum(total_amount) from purchase_returns where purchase_entry_id=p.id and status='posted'),0))*100)::bigint;
  target_snapshot:=to_jsonb(p);
 end if;
 select coalesce(sum(amount_minor),0) into allocated from bridge_advance_applications where business_id=p_business and side=l.facts->>'side' and target_id=p_target and status in ('pending','queued','uncertain','blocked');
 if l.facts->>'side'='supplier' then allocated:=allocated+coalesce((select sum(amount_minor) from bridge_advance_applications where business_id=p_business and side=l.facts->>'side' and target_id=p_target and status='verified'),0);end if;
 if p_amount>balance-allocated then raise exception 'advance_target_balance_changed';end if;
 insert into bridge_advance_applications(id,business_id,company_id,line_id,target_id,side,actor_id,amount_minor,request,snapshot)
 values(p_operation,p_business,m.id,l.id,p_target,l.facts->>'side',p_actor,p_amount,request,jsonb_build_object('sourceDocument',d.record,'sourceId',d.source_id,'sourceHash',d.content_hash,'sourceReference',l.facts->>'billReference',
 'partySourceId',l.facts->>'partySourceId','partyName',l.facts->>'partyName','canonicalPartyId',party,'target',target_snapshot,'accountingDate',(now() at time zone 'Asia/Kolkata')::date,'companyKey',m.native_company_id,'connectionId',m.connection_id,'connectionScope',m.connection_scope));
 return jsonb_build_object('id',p_operation,'status','pending','replayed',false);
end $$;

create function bridge_advance_claim(p_business uuid,p_company uuid) returns setof bridge_advance_applications
language plpgsql security definer set search_path=public as $$
declare a bridge_advance_applications%rowtype;
begin
 perform public.bridge_require_migration(p_business);
 perform 1 from bridge_migration_companies where id=p_company and business_id=p_business for update skip locked;
 if not found then return;end if;perform bridge_migration_scope(p_business,p_company);
 if exists(select 1 from bridge_advance_applications where company_id=p_company and lease_until>now()) then return;end if;
 select * into a from bridge_advance_applications where business_id=p_business and company_id=p_company and status in ('pending','queued','uncertain') and (lease_until is null or lease_until<now()) order by created_at,id limit 1 for update skip locked;
 if a.id is null then return;end if;perform bridge_migration_owner(p_business,a.actor_id);
 if not bridge_migration_request_scope(p_business,a.company_id,a.snapshot) then update bridge_advance_applications set status='blocked',error='Saved company scope changed. Verify the original allocation before dispatch.',claim_token=null,lease_until=null where id=a.id;return;end if;
 update bridge_advance_applications set claim_token=gen_random_uuid(),lease_until=now()+interval '5 minutes' where id=a.id returning * into a;return next a;
end $$;
create function bridge_advance_begin(p_business uuid,p_operation uuid,p_claim uuid) returns boolean
language plpgsql security definer set search_path=public as $$
declare a bridge_advance_applications%rowtype;
begin
 perform public.bridge_require_migration(p_business);
 select * into a from bridge_advance_applications where id=p_operation and business_id=p_business for update;
 if a.id is null or p_claim is null or a.claim_token is null or a.lease_until is null or a.claim_token is distinct from p_claim or a.lease_until<=now() then raise exception 'advance_claim_changed';end if;
 perform bridge_migration_owner(p_business,a.actor_id);perform bridge_migration_scope(p_business,a.company_id);
 if not bridge_migration_request_scope(p_business,a.company_id,a.snapshot) then raise exception 'advance_company_scope_changed';end if;
 if a.write_started then return false;end if;
 update bridge_advance_applications set write_started=true where id=a.id;return true;
end $$;
create function bridge_advance_verified(p_business uuid,p_operation uuid,p_claim uuid,p_evidence jsonb) returns jsonb
language plpgsql security definer set search_path=public as $$
declare a bridge_advance_applications%rowtype;
begin
 perform public.bridge_require_migration(p_business);
 select * into a from bridge_advance_applications where id=p_operation and business_id=p_business for update;
 if a.id is null then raise exception 'advance_application_missing';end if;
 if a.status='verified' then return jsonb_build_object('id',a.id,'replayed',true);end if;
 if p_claim is null or a.claim_token is null or a.lease_until is null or a.claim_token is distinct from p_claim or a.lease_until<=now() or p_evidence->>'applicationId' is distinct from a.id::text
 or p_evidence->>'companyKey' is distinct from a.snapshot->>'companyKey' or p_evidence->>'exactReadback' is distinct from 'true' then raise exception 'advance_exact_readback_required';end if;
 perform bridge_migration_scope(p_business,a.company_id);
 if not bridge_migration_request_scope(p_business,a.company_id,a.snapshot) then raise exception 'advance_company_scope_changed';end if;
 -- The old money was already received. Record only its new verified allocation.
 update bridge_advance_applications set status='verified',evidence=p_evidence,verified_at=now(),claim_token=null,lease_until=null,error=null where id=a.id;
 if a.side='customer' then update sales_visits set paid=paid+a.amount_minor::numeric/100 where id=a.target_id and business_id=p_business and status='confirmed';end if;
 return jsonb_build_object('id',a.id,'replayed',false);
end $$;

-- Check the final native balance under the same invoice lock used to reserve an advance.
-- Invoice identifiers are scoped by side and business. Previously reserved amounts
-- remain protected if an administrator later removes migration enrollment.
create function public.bridge_advance_invoice_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare
 target uuid;
 tenant uuid;
 invoice_side text;
 held numeric;
 balance numeric;
begin
 if tg_table_name in ('sales_visits','sales_amount_adjustments') then
   invoice_side := 'customer';
   tenant := new.business_id;
   if tg_table_name='sales_visits' then target := new.id; else target := new.visit_id; end if;
 else
   invoice_side := 'supplier';
   if tg_table_name='purchase_entries' then target := new.id;
   elsif tg_table_name='purchase_returns' then target := new.purchase_entry_id;
   else target := new.purchase_id; end if;
   select coalesce(g.auth_business_id,g.id) into tenant
   from public.purchase_entries p join public.business_groups g on g.id=p.business_group_id where p.id=target;
 end if;
 if not public.bridge_migration_enabled(tenant) and not exists (
   select 1 from public.bridge_advance_applications where business_id=tenant and side=invoice_side and target_id=target
 ) then return new; end if;

 if invoice_side='customer' then
   perform 1 from public.sales_visits where business_id=tenant and id=target for update;
 else
   perform 1 from public.purchase_entries where id=target for update;
 end if;
 select coalesce(sum(amount_minor),0)::numeric/100 into held
 from public.bridge_advance_applications
 where business_id=tenant and side=invoice_side and target_id=target
 and (invoice_side='supplier' or status<>'verified');
 if held=0 then return new; end if;
 if invoice_side='customer' then
   balance := public.sales_v2_due(target);
 else
   select p.total
     + coalesce((select sum(total_delta) from public.purchase_amount_adjustments where purchase_id=target and business_id=tenant),0)
     - coalesce((select sum(amount) from public.purchase_payments where purchase_id=target and business_id=tenant),0)
     - coalesce((select sum(total_amount) from public.purchase_returns where purchase_entry_id=target and status='posted'),0)
   into balance from public.purchase_entries p where p.id=target;
 end if;
 if held>balance then raise exception 'invoice_balance_reserved_for_existing_advance'; end if;
 return new;
end $$;
create constraint trigger bridge_hold_invoice_advance after update of paid, returned, total on public.sales_visits
 deferrable initially immediate for each row execute function public.bridge_advance_invoice_guard();
create constraint trigger bridge_hold_sales_adjustment after insert or update on public.sales_amount_adjustments
 deferrable initially immediate for each row execute function public.bridge_advance_invoice_guard();
create constraint trigger bridge_hold_supplier_advance after insert or update on public.purchase_payments
 deferrable initially immediate for each row execute function public.bridge_advance_invoice_guard();
create constraint trigger bridge_hold_purchase_adjustment after insert or update on public.purchase_amount_adjustments
 deferrable initially immediate for each row execute function public.bridge_advance_invoice_guard();
create constraint trigger bridge_hold_purchase_return after insert or update on public.purchase_returns
 deferrable initially immediate for each row execute function public.bridge_advance_invoice_guard();
create constraint trigger bridge_hold_purchase_total after update of total on public.purchase_entries
 deferrable initially immediate for each row execute function public.bridge_advance_invoice_guard();

create function bridge_guard_advance() returns trigger language plpgsql set search_path=public as $$
begin
 if new.request is distinct from old.request or new.snapshot is distinct from old.snapshot or new.business_id<>old.business_id or new.company_id<>old.company_id or new.line_id<>old.line_id or new.target_id<>old.target_id or new.side<>old.side or new.actor_id<>old.actor_id or new.amount_minor<>old.amount_minor or new.id<>old.id or old.write_started and not new.write_started then raise exception 'immutable_opening_advance';end if;return new;
end $$;
create trigger bridge_immutable_advance before update on bridge_advance_applications for each row execute function bridge_guard_advance();
create function bridge_advance_recheck(p_business uuid,p_actor uuid,p_operation uuid) returns void language plpgsql security definer set search_path=public as $$
declare a bridge_advance_applications%rowtype;
begin
 perform public.bridge_require_migration(p_business);
 perform bridge_migration_owner(p_business,p_actor);select * into a from bridge_advance_applications where id=p_operation and business_id=p_business for update;
 if a.id is null or a.status='verified' or a.lease_until>now() then raise exception 'advance_not_recheckable';end if;
 perform bridge_migration_scope(p_business,a.company_id);
 update bridge_advance_applications set status=case when write_started then 'uncertain' else 'pending' end,error=null,claim_token=null,lease_until=null where id=a.id;
end $$;

do $$ declare f record;begin
 for f in select oid::regprocedure signature from pg_proc where pronamespace='public'::regnamespace and proname in ('bridge_guard_advance','bridge_advance_recheck','bridge_apply_opening_advance','bridge_advance_claim','bridge_advance_begin','bridge_advance_verified','bridge_advance_invoice_guard') loop
  execute format('revoke all on function %s from public,anon,authenticated',f.signature);execute format('grant execute on function %s to service_role',f.signature);
 end loop;
end $$;
commit;
