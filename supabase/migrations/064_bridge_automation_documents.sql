begin;
alter table print_jobs add column document_snapshot jsonb;
alter table bridge_receipt_evidence add column connection_scope text;
alter table bridge_receipt_evidence add column auto_checked_at timestamptz not null default '1970-01-01';
alter table bridge_receipt_evidence add column auto_review_reason text;

-- Explicit owner opt-in, bound to the exact company/computer and approved baseline.
create table bridge_automation (
 connection_id uuid primary key references erp_connections(id),
 business_id uuid not null references businesses(id),
 company_entity_id uuid not null references company_entities(id),
 connection_scope text not null,
 enabled boolean not null default false,
 approved_by uuid not null references auth.users(id),
 enabled_at timestamptz not null default now()
);
create table bridge_sale_outbox (
 id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses(id),
 connection_id uuid not null references erp_connections(id), connection_scope text not null,
 visit_id uuid not null references sales_visits(id), snapshot jsonb not null,
 status text not null default 'pending' check(status in ('pending','queued','blocked')),
 sync_job_id uuid references sync_jobs(id), error text, created_at timestamptz not null default now(),
 unique(connection_id,visit_id)
);
create index bridge_sale_outbox_pending on bridge_sale_outbox(business_id,connection_id,status,created_at);
create table bridge_receipt_links (
 id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses(id),
 connection_id uuid not null references erp_connections(id), connection_scope text not null,
 party text not null, bill_reference text not null, payment_ledger text not null,
 visit_id uuid not null references sales_visits(id), customer_id uuid not null references customers(id),
 mode text not null check(mode in ('Cash','UPI','Card')),
 approved_by uuid not null references auth.users(id), created_at timestamptz not null default now(),
 unique(connection_id,connection_scope,party,bill_reference,payment_ledger)
);
do $$ declare t text; begin
 foreach t in array array['bridge_automation','bridge_sale_outbox','bridge_receipt_links'] loop
  execute format('alter table %I enable row level security',t);
  execute format('revoke all on %I from public,anon,authenticated',t);
  execute format('grant all on %I to service_role',t);
 end loop;
end $$;

-- Transactional capture: no network calls in Sales, no best-effort HTTP hook.
-- Only newly confirmed sales after opt-in. Never backfill historical balances.
create function bridge_capture_confirmed_sale() returns trigger
language plpgsql security definer set search_path=public as $$
begin
 if new.status='confirmed' and old.status<>'confirmed' then
  insert into bridge_sale_outbox(business_id,connection_id,connection_scope,visit_id,snapshot)
  select new.business_id,c.id,a.connection_scope,new.id,to_jsonb(new)
  from bridge_automation a join erp_connections c on c.id=a.connection_id
  where a.business_id=new.business_id and a.company_entity_id=new.company_entity_id and a.enabled and c.disconnected_at is null
   and a.connection_scope::jsonb=bridge_connection_scope(c)
   and exists(select 1 from user_profiles u where u.business_id=new.business_id and u.user_id=a.approved_by and u.role in ('owner','admin'))
  on conflict(connection_id,visit_id) do nothing;
 end if;
 return new;
end $$;
create trigger bridge_sale_confirmed after update of status on sales_visits
 for each row execute function bridge_capture_confirmed_sale();

create function bridge_set_automation(p_business uuid,p_connection uuid,p_actor uuid,p_scope text,p_enabled boolean,p_entity uuid)
returns void language plpgsql security definer set search_path=public as $$
declare c erp_connections%rowtype;
begin
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin')) then raise exception 'not_authorised';end if;
 if not exists(select 1 from company_entities e join business_groups g on g.id=e.business_group_id where e.id=p_entity and (g.auth_business_id=p_business or g.id=p_business)) then raise exception 'branch_outside_business';end if;
 select * into c from erp_connections where id=p_connection and business_id=p_business and disconnected_at is null for update;
 if not found or c.provider<>'tally' or bridge_connection_scope(c)<>p_scope::jsonb then raise exception 'scope_changed';end if;
 if p_enabled and (coalesce(c.config->>'companyGuid','')='' or not exists(select 1 from bridge_reconciliation_baselines where business_id=p_business and connection_id=c.id and connection_scope=p_scope)) then raise exception 'approved_baseline_required';end if;
 if exists(select 1 from bridge_automation where connection_id=c.id and company_entity_id<>p_entity) then raise exception 'branch_binding_immutable_create_new_connection';end if;
 insert into bridge_automation(connection_id,business_id,company_entity_id,connection_scope,enabled,approved_by)
 values(c.id,p_business,p_entity,p_scope,p_enabled,p_actor)
 on conflict(connection_id) do update set connection_scope=excluded.connection_scope,enabled=excluded.enabled,approved_by=excluded.approved_by,enabled_at=now();
 -- Fenced queued writes cannot continue after opt-out. Running writes require reconciliation.
 if not p_enabled then update sync_jobs set status='paused',error_code='automation_paused' where business_id=p_business and connection_id=c.id and entity_type='automatic_sale' and status='queued';
 else update sync_jobs set status='queued',error_code=null,error_message=null where business_id=p_business and connection_id=c.id and entity_type='automatic_sale' and connection_scope=p_scope and status='paused' and error_code='automation_paused';end if;
end $$;

-- A reviewer explicitly supplies the exact sale, receipt bank/cash ledger and mode.
-- This creates a reusable bill identity; it does not apply or change money.
create function bridge_link_receipt(p_business uuid,p_evidence uuid,p_visit uuid,p_actor uuid,p_mode text)
returns void language plpgsql security definer set search_path=public as $$
declare e bridge_receipt_evidence%rowtype;v sales_visits%rowtype;c erp_connections%rowtype;
begin
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin')) then raise exception 'not_authorised';end if;
 select * into e from bridge_receipt_evidence where id=p_evidence and business_id=p_business;
 select * into c from erp_connections where id=e.connection_id and business_id=p_business and disconnected_at is null for update;
 if c.id is null or e.connection_scope is null or e.connection_scope::jsonb<>bridge_connection_scope(c) then raise exception 'scope_changed';end if;
 select * into v from sales_visits where id=p_visit and business_id=p_business and status='confirmed';
 if v.id is null or v.customer_id is null or coalesce(e.evidence->>'paymentLedger','')='' then raise exception 'identified_sale_and_payment_ledger_required';end if;
 if not exists(select 1 from bridge_current_source_records r where r.business_id=p_business and r.connection_id=c.id and r.connection_scope=e.connection_scope and r.kind='customer' and r.decision='linked' and r.canonical_id=v.customer_id and r.evidence->>'name'=e.evidence->>'party') then raise exception 'approved_party_identity_required';end if;
 insert into bridge_receipt_links(business_id,connection_id,connection_scope,party,bill_reference,payment_ledger,visit_id,customer_id,mode,approved_by)
 values(p_business,c.id,e.connection_scope,e.evidence->>'party',e.evidence->>'billReference',e.evidence->>'paymentLedger',v.id,v.customer_id,p_mode,p_actor);
end $$;

create function bridge_auto_apply_receipt(p_business uuid,p_evidence uuid) returns jsonb
language plpgsql security definer set search_path=public as $$
declare e bridge_receipt_evidence%rowtype;c erp_connections%rowtype;l bridge_receipt_links%rowtype;v sales_visits%rowtype; result jsonb;
begin
 select * into e from bridge_receipt_evidence where id=p_evidence and business_id=p_business;
 if e.id is null then raise exception 'receipt_not_found';end if;
 select * into c from erp_connections where id=e.connection_id and business_id=p_business and disconnected_at is null for update;
 if c.id is null or e.connection_scope is null or e.connection_scope::jsonb<>bridge_connection_scope(c) then return jsonb_build_object('status','review','reason','company changed');end if;
 if not exists(select 1 from bridge_automation a join user_profiles u on u.user_id=a.approved_by and u.business_id=a.business_id where a.connection_id=c.id and a.business_id=p_business and a.enabled and a.connection_scope=e.connection_scope and u.role in ('owner','admin')) then return jsonb_build_object('status','review','reason','automation disabled');end if;
 select * into l from bridge_receipt_links where business_id=p_business and connection_id=c.id and connection_scope=e.connection_scope and party=e.evidence->>'party' and bill_reference=e.evidence->>'billReference' and payment_ledger=e.evidence->>'paymentLedger';
 if l.id is null then return jsonb_build_object('status','review','reason','unmapped bill or payment ledger');end if;
 if not exists(select 1 from bridge_current_source_records r where r.business_id=p_business and r.connection_id=c.id and r.connection_scope=e.connection_scope and r.kind='customer' and r.decision='linked' and r.canonical_id=l.customer_id and r.evidence->>'name'=l.party) then return jsonb_build_object('status','review','reason','party identity changed');end if;
 -- Same lock order as canonical Sales; payment command will recheck the revision/balance.
 perform pg_advisory_xact_lock(hashtextextended(e.connection_id::text||e.company||e.voucher_id,57));
 perform pg_advisory_xact_lock(hashtextextended(l.visit_id::text,0));
 select * into v from sales_visits where id=l.visit_id and business_id=p_business for update;
 if not exists(select 1 from bridge_automation where connection_id=c.id and company_entity_id=v.company_entity_id) then return jsonb_build_object('status','review','reason','branch mismatch');end if;
 if v.customer_id is distinct from l.customer_id then return jsonb_build_object('status','review','reason','customer changed');end if;
 begin
  result:=bridge_apply_receipt(p_business,e.id,v.id,v.revision,l.approved_by,l.mode);
 exception when others then
  return jsonb_build_object('status','review','reason',SQLERRM);
 end;
 return result;
end $$;
revoke all on function bridge_capture_confirmed_sale(),bridge_set_automation(uuid,uuid,uuid,text,boolean,uuid),bridge_link_receipt(uuid,uuid,uuid,uuid,text),bridge_auto_apply_receipt(uuid,uuid) from public,anon,authenticated;
grant execute on function bridge_set_automation(uuid,uuid,uuid,text,boolean,uuid),bridge_link_receipt(uuid,uuid,uuid,uuid,text),bridge_auto_apply_receipt(uuid,uuid) to service_role;
commit;
