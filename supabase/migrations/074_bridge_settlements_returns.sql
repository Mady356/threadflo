begin;
-- Capture canonical records in their posting transaction. No historical backfill.
alter table erp_mappings drop constraint erp_mappings_kind_check;
alter table erp_mappings add constraint erp_mappings_kind_check check(kind in ('sales_ledger','purchase_ledger','gst_ledger','customer_account','supplier_account','inventory_location','payment_ledger'));
create table bridge_financial_outbox (
 id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses(id),
 connection_id uuid not null references erp_connections(id), connection_scope text not null,
 kind text not null check(kind in ('receipt','refund','supplier_payment','sales_return','purchase_return')),
 record_id uuid not null,snapshot jsonb not null,
 status text not null default 'pending' check(status in ('pending','checking','queued','blocked','linked')),
 check_job_id uuid references sync_jobs(id),sync_job_id uuid references sync_jobs(id),
 error text,created_at timestamptz not null default now(),unique(connection_id,kind,record_id)
);
create index bridge_financial_pending on bridge_financial_outbox(business_id,connection_id,created_at) where status in ('pending','checking');
create index bridge_financial_record on bridge_financial_outbox(record_id);
create table bridge_return_commands(event_id uuid primary key,business_id uuid not null references businesses(id),request_hash text not null,request jsonb not null,result jsonb not null,created_at timestamptz not null default now());
create index bridge_return_commands_business on bridge_return_commands(business_id,created_at);
create table purchase_payments (
 id uuid primary key, business_id uuid not null references businesses(id),purchase_id uuid not null references purchase_entries(id),
 company_entity_id uuid not null references company_entities(id),supplier_id uuid not null references external_parties(id),
 amount numeric(14,2) not null check(amount>0),mode text not null check(mode in ('Cash','UPI','Card','Bank transfer')),
 accounting_date date not null,actor_id uuid not null references auth.users(id),created_at timestamptz not null default now()
);
create index purchase_payments_purchase on purchase_payments(purchase_id);
create index purchase_payments_business on purchase_payments(business_id,company_entity_id,created_at);
do $$ declare t text;begin
 foreach t in array array['bridge_financial_outbox','purchase_payments','bridge_return_commands'] loop
 execute format('alter table %I enable row level security',t);
 execute format('revoke all on %I from public,anon,authenticated',t);
 execute format('grant all on %I to service_role',t);
 end loop;
end $$;

create function bridge_capture_financial(p_business uuid,p_entity uuid,p_kind text,p_record uuid,p_snapshot jsonb)
returns void language sql security definer set search_path=public as $$
 insert into bridge_financial_outbox(business_id,connection_id,connection_scope,kind,record_id,snapshot)
 select p_business,c.id,a.connection_scope,p_kind,p_record,p_snapshot
 from bridge_automation a join erp_connections c on c.id=a.connection_id and c.business_id=a.business_id
 where a.business_id=p_business and a.company_entity_id=p_entity and a.enabled
 and exists(select 1 from company_entities e join business_groups g on g.id=e.business_group_id where e.id=p_entity and (g.auth_business_id=p_business or g.id=p_business) and not coalesce(g.is_demo,false))
 and c.provider='tally' and c.device_id is not null and c.disconnected_at is null
 and a.connection_scope::jsonb=bridge_connection_scope(c)
 and exists(select 1 from bridge_reconciliation_baselines b where b.business_id=p_business and b.connection_id=c.id and b.connection_scope=a.connection_scope)
 and exists(select 1 from user_profiles u where u.business_id=p_business and u.user_id=a.approved_by and u.role in ('owner','admin'))
 on conflict(connection_id,kind,record_id) do nothing;
$$;
create function bridge_capture_receipt() returns trigger language plpgsql security definer set search_path=public as $$
declare v sales_visits%rowtype;e sales_visit_events%rowtype;
begin
 select * into v from sales_visits where id=new.visit_id;
 select * into e from sales_visit_events where id=new.event_id and visit_id=v.id and business_id=v.business_id;
 if v.id is null or e.id is null or new.status<>'staff_recorded' or new.mode='Return credit' or e.payload->>'source'='Tally' then return new;end if;
 perform bridge_capture_financial(v.business_id,v.company_entity_id,case when new.mode='Refund' then 'refund' else 'receipt' end,new.id,
 jsonb_build_object('record',to_jsonb(new),'mode',case when new.mode='Refund' then e.payload->>'refundMethod' else new.mode end,'date',coalesce(nullif(e.payload->>'accountingDate','')::date,new.created_at::date)));
 return new;
end $$;
create trigger bridge_receipt_posted after insert on sales_receipts for each row execute function bridge_capture_receipt();
create function bridge_capture_sales_return() returns trigger language plpgsql security definer set search_path=public as $$
declare v sales_visits%rowtype;e sales_visit_events%rowtype;
begin
 select * into v from sales_visits where id=new.visit_id;
 select * into e from sales_visit_events where id=new.event_id and visit_id=v.id and business_id=v.business_id;
 if v.id is null or e.id is null or new.return_id is null then return new;end if;
 perform bridge_capture_financial(v.business_id,v.company_entity_id,'sales_return',new.return_id,
 jsonb_build_object('resolution',to_jsonb(new),'date',coalesce(nullif(e.payload->>'accountingDate','')::date,new.created_at::date)));
 return new;
end $$;
create trigger bridge_sales_return_posted after insert on sales_return_resolutions for each row execute function bridge_capture_sales_return();
create function bridge_capture_purchase_return() returns trigger language plpgsql security definer set search_path=public as $$
declare p purchase_entries%rowtype;b uuid;
begin
 if new.status<>'posted' then return new;end if;
 select * into p from purchase_entries where id=new.purchase_entry_id;
 select coalesce(auth_business_id,id) into b from business_groups where id=p.business_group_id;
 if p.id is not null and b is not null then
 perform bridge_capture_financial(b,p.company_entity_id,'purchase_return',new.id,jsonb_build_object('record',to_jsonb(new),'date',coalesce(new.accounting_date,new.created_at::date)));end if;
 return new;
end $$;
create trigger bridge_purchase_return_posted after insert on purchase_returns for each row execute function bridge_capture_purchase_return();
create function bridge_capture_supplier_payment() returns trigger language plpgsql security definer set search_path=public as $$
begin
 perform bridge_capture_financial(new.business_id,new.company_entity_id,'supplier_payment',new.id,jsonb_build_object('record',to_jsonb(new),'date',new.accounting_date));return new;
end $$;
create trigger bridge_supplier_payment_posted after insert on purchase_payments for each row execute function bridge_capture_supplier_payment();

-- Records an already made supplier payment, never transfers money. One event,
-- one canonical payment, one accounting row; concurrent/replayed calls serialize.
create function bridge_record_supplier_payment(p_business uuid,p_actor uuid,p_purchase uuid,p_event uuid,p_amount numeric,p_mode text,p_date date)
returns jsonb language plpgsql security definer set search_path=public as $$
declare p purchase_entries%rowtype; prior purchase_payments%rowtype; balance numeric;
begin
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin')) then raise exception 'not_authorised';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_event::text,74));
 select * into p from purchase_entries where id=p_purchase and status='confirmed' and business_group_id in(select id from business_groups where auth_business_id=p_business or id=p_business) for update;
 if not found or p.supplier_id is null or p.invoice_date is null or p.total is null or p.total<0 then raise exception 'posted_purchase_required';end if;
 select * into prior from purchase_payments where id=p_event;
 if found then
 if prior.business_id<>p_business or prior.purchase_id<>p_purchase or prior.amount<>p_amount or prior.mode<>p_mode or prior.accounting_date<>p_date then raise exception 'payment_replay_conflict';end if;
 return jsonb_build_object('id',prior.id,'duplicate',true);end if;
 if p_amount is null or p_amount<=0 or p_amount<>round(p_amount,2) or p_mode is null or p_mode not in ('Cash','UPI','Card','Bank transfer') or p_date is null or p_date<p.invoice_date or p_date>current_date then raise exception 'invalid_payment';end if;
 select p.total-coalesce((select sum(total_amount) from purchase_returns where purchase_entry_id=p.id and status='posted'),0)-coalesce((select sum(amount) from purchase_payments where purchase_id=p.id),0) into balance;
 if p_amount>balance then raise exception 'payment_exceeds_balance';end if;
 insert into purchase_payments(id,business_id,purchase_id,company_entity_id,supplier_id,amount,mode,accounting_date,actor_id)
 values(p_event,p_business,p.id,p.company_entity_id,p.supplier_id,p_amount,p_mode,p_date,p_actor);
 if not exists(select 1 from business_groups where id=p.business_group_id and is_demo) then
 insert into accounting_transactions(business_group_id,company_entity_id,transaction_type,related_entity_type,related_entity_id,transaction_date,amount,export_status,gst_fields)
 values(p.business_group_id,p.company_entity_id,'payment','purchase_payment',p_event,p_date,p_amount,'not_exported',jsonb_build_object('purchaseId',p.id,'verification','staff_recorded'));
 end if;
 return jsonb_build_object('id',p_event,'remaining',balance-p_amount,'duplicate',false);
end $$;

create function bridge_fence_financial_automation() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if not new.enabled then
 update sync_jobs set status='paused',error_code='automation_paused',error_message='Automatic sync is paused.' where business_id=new.business_id and connection_id=new.connection_id and entity_type='automatic_financial' and status='queued';
 else
 update sync_jobs set status='queued',error_code=null,error_message=null where business_id=new.business_id and connection_id=new.connection_id and entity_type='automatic_financial' and connection_scope=new.connection_scope and status='paused' and error_code='automation_paused';
 end if;return new;
end $$;
create trigger bridge_financial_automation_fence after insert or update of enabled on bridge_automation for each row execute function bridge_fence_financial_automation();

alter table sales_receipts drop constraint if exists sales_receipts_mode_check;
alter table sales_receipts add constraint sales_receipts_mode_check check(mode in ('Cash','UPI','Card','Bank transfer','Return credit','Refund'));
-- Explicit accounting dates retain canonical transaction and replay rules.
do $migration$
declare definition text;anchor text;guard text;
begin
 select pg_get_functiondef('sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) into definition;
 anchor:='perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));';
 if position(anchor in definition)=0 then raise exception 'Review Sales command before migration 074';end if;
 guard:=$body$
 if p_payload ? 'accountingDate' then
  if p_action not in ('confirm','payment','return') or p_payload->>'accountingDate' is null or (p_payload->>'accountingDate') !~ '^\d{4}-\d{2}-\d{2}$' or (p_payload->>'accountingDate')::date>current_date then raise exception 'invalid_accounting_date';end if;
  if (p_payload->>'accountingDate')::date<current_date and not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin')) then raise exception 'backdate_not_authorised';end if;
  if exists(select 1 from sales_visits where id=p_id and (p_payload->>'accountingDate')::date<(document#>>'{document,h,date}')::date) then raise exception 'accounting_date_before_invoice';end if;
 end if;
$body$;
 definition:=replace(definition,'(''Cash'',''UPI'',''Card'')','(''Cash'',''UPI'',''Card'',''Bank transfer'')');
 definition:=replace(definition,'current_date','coalesce(nullif(p_payload->>''accountingDate'','''')::date,current_date)');
 execute replace(definition,anchor,guard||anchor);
end $migration$;
alter table purchase_returns add column accounting_date date;
create function bridge_purchase_return_date() returns trigger language plpgsql security definer set search_path=public as $$
begin
 new.accounting_date:=coalesce(nullif(current_setting('threadflo.return_date',true),'')::date,new.accounting_date,current_date);return new;
end $$;
create trigger bridge_purchase_return_date before insert on purchase_returns for each row execute function bridge_purchase_return_date();
create function bridge_commit_purchase_return(
 p_business uuid,p_business_group_id uuid,p_actor uuid,p_product_id uuid,p_location_id uuid,p_company_entity_id uuid,p_quantity numeric,p_purchase_entry_id uuid,p_supplier_id uuid,p_reason text,p_total_amount numeric,p_is_demo boolean,p_accounting_date date,p_event uuid,p_request_hash text
) returns jsonb language plpgsql security definer set search_path=public as $$
declare result jsonb;p purchase_entries%rowtype;previous text;prior bridge_return_commands%rowtype;request jsonb;
begin
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin','manager','purchase')) or not exists(select 1 from business_groups where id=p_business_group_id and (auth_business_id=p_business or id=p_business)) then raise exception 'not_authorised';end if;
 perform pg_advisory_xact_lock(hashtextextended('purchase-return:'||p_event::text,74));
 request:=jsonb_build_array(p_business_group_id,p_product_id,p_location_id,p_company_entity_id,p_quantity,p_purchase_entry_id,p_supplier_id,p_reason,p_total_amount,p_is_demo,p_accounting_date);
 select * into prior from bridge_return_commands where event_id=p_event;
 if found then
 if prior.business_id<>p_business or prior.request is distinct from request or prior.request_hash is distinct from p_request_hash then raise exception 'return_replay_conflict';end if;
 return prior.result;end if;
 select * into p from purchase_entries where id=p_purchase_entry_id and business_group_id=p_business_group_id;
 if p.id is null or p_accounting_date is null or p_accounting_date<p.invoice_date or p_accounting_date>current_date then raise exception 'invalid_accounting_date';end if;
 if p_accounting_date<current_date and not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin')) then raise exception 'backdate_not_authorised';end if;
 previous:=current_setting('threadflo.return_date',true);perform set_config('threadflo.return_date',p_accounting_date::text,true);
 result:=commit_safe_purchase_return(p_business_group_id,p_actor,p_product_id,p_location_id,p_company_entity_id,p_quantity,p_purchase_entry_id,p_supplier_id,p_reason,p_total_amount,p_is_demo);
 perform set_config('threadflo.return_date',coalesce(previous,''),true);
 update accounting_transactions set transaction_date=p_accounting_date where business_group_id=p_business_group_id and related_entity_type='purchase_return' and related_entity_id=(result->>'returnId')::uuid;
 insert into bridge_return_commands(event_id,business_id,request_hash,request,result) values(p_event,p_business,p_request_hash,request,result);
 return result;
end $$;
revoke all on function bridge_purchase_return_date(),bridge_commit_purchase_return(uuid,uuid,uuid,uuid,uuid,uuid,numeric,uuid,uuid,text,numeric,boolean,date,uuid,text) from public,anon,authenticated;
grant execute on function bridge_commit_purchase_return(uuid,uuid,uuid,uuid,uuid,uuid,numeric,uuid,uuid,text,numeric,boolean,date,uuid,text) to service_role;

-- Strengthen the installed receipt command without replacing its canonical
-- Sales payment transaction. Matching never uses amount or fuzzy party names.
alter function bridge_apply_receipt(uuid,uuid,uuid,integer,uuid,text) rename to bridge_apply_receipt_v1;
create function bridge_apply_receipt(p_business uuid,p_evidence uuid,p_visit uuid,p_revision integer,p_actor uuid,p_mode text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare e bridge_receipt_evidence%rowtype;c erp_connections%rowtype;v sales_visits%rowtype; r sales_receipts%rowtype; bill text; expected text; prior bridge_receipt_evidence%rowtype;
begin
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin')) then raise exception 'not_authorised';end if;
 select * into e from bridge_receipt_evidence where id=p_evidence and business_id=p_business;
 if not found then raise exception 'receipt_not_found';end if;
 select * into c from erp_connections where id=e.connection_id and business_id=p_business and disconnected_at is null for update;
 perform pg_advisory_xact_lock(hashtextextended(e.connection_id::text||e.company||e.voucher_id,57));
 if c.id is null or e.connection_scope is null or e.connection_scope::jsonb<>bridge_connection_scope(c) then raise exception 'company_scope_changed';end if;
 select * into v from sales_visits where id=p_visit and business_id=p_business;
 select invoice_number into bill from sale_entries where id=v.sale_id and business_group_id=v.business_group_id;
 if v.id is null or v.status<>'confirmed' or e.evidence->>'billReference' is distinct from bill
 or not exists(select 1 from bridge_automation where connection_id=c.id and business_id=p_business and connection_scope=e.connection_scope and company_entity_id=v.company_entity_id)
 or not exists(select 1 from bridge_current_source_records where business_id=p_business and connection_id=c.id and connection_scope=e.connection_scope and kind='customer' and decision='linked' and canonical_id=v.customer_id and evidence->>'name'=e.evidence->>'party') then raise exception 'receipt_identity_mismatch';end if;
 if p_mode not in ('Cash','UPI','Card','Bank transfer') then raise exception 'invalid_payment_mode';end if;
 if coalesce((e.evidence->>'cancelled')::boolean,true) then
  update bridge_receipt_evidence set status='conflict',auto_review_reason='Cancelled receipt requires review' where id=e.id;
  return jsonb_build_object('status','conflict','reason','Cancelled receipt requires review');end if;
 -- A Threadflo-created receipt returning from Tally acknowledges existing
 -- money. It must never create a second Sales payment or accounting row.
 expected:=e.evidence->>'remoteId';
 if expected ~ '^threadflo-[0-9a-fA-F-]{36}$' then
  select * into r from sales_receipts where id=substring(expected from 11)::uuid and visit_id=v.id;
  if r.id is not null and exists(select 1 from bridge_financial_outbox f join sync_jobs j on j.id=f.sync_job_id
    where f.business_id=p_business and f.connection_id=c.id and f.connection_scope=e.connection_scope and f.kind='receipt' and f.record_id=r.id
    and j.connection_scope=e.connection_scope and j.operation='create_settlement') then
   if r.amount<>(e.evidence->>'amount')::numeric or r.mode<>p_mode or not exists(select 1 from erp_mappings where business_id=p_business and connection_id=c.id and kind='payment_ledger' and local_key=r.mode and remote_value=e.evidence->>'paymentLedger') then
    update bridge_receipt_evidence set status='conflict',auto_review_reason='Exported receipt changed in Tally' where id=e.id;
    return jsonb_build_object('status','conflict','reason','Exported receipt changed in Tally');end if;
   update bridge_receipt_evidence set status='applied',visit_id=v.id,event_id=r.event_id,reviewed_by=p_actor,reviewed_at=now() where id=e.id;
   return jsonb_build_object('status','already_recorded','eventId',r.event_id);
  end if;
 end if;
 return bridge_apply_receipt_v1(p_business,p_evidence,p_visit,p_revision,p_actor,p_mode);
end $$;
-- Extend the existing money command's allowed mode, preserving transaction logic.
do $$ declare definition text;begin
 select pg_get_functiondef('bridge_apply_receipt_v1(uuid,uuid,uuid,integer,uuid,text)'::regprocedure) into definition;
 execute replace(definition,'(''Cash'',''UPI'',''Card'')','(''Cash'',''UPI'',''Card'',''Bank transfer'')');
end $$;

alter function bridge_link_receipt(uuid,uuid,uuid,uuid,text) rename to bridge_link_receipt_v1;
create function bridge_link_receipt(p_business uuid,p_evidence uuid,p_visit uuid,p_actor uuid,p_mode text)
returns void language plpgsql security definer set search_path=public as $$
declare e bridge_receipt_evidence%rowtype;v sales_visits%rowtype;
begin
 select * into e from bridge_receipt_evidence where id=p_evidence and business_id=p_business;
 select * into v from sales_visits where id=p_visit and business_id=p_business;
 if v.id is null or e.id is null or e.evidence->>'billReference' is distinct from (select invoice_number from sale_entries where id=v.sale_id)
 or not exists(select 1 from bridge_automation a where a.connection_id=e.connection_id and a.business_id=p_business and a.company_entity_id=v.company_entity_id and a.connection_scope=e.connection_scope)
 then raise exception 'receipt_identity_mismatch';end if;
 if p_mode not in ('Cash','UPI','Card','Bank transfer') then raise exception 'invalid_payment_mode';end if;
 perform pg_advisory_xact_lock(hashtextextended(e.connection_id::text||e.connection_scope||(e.evidence->>'party')||(e.evidence->>'billReference')||(e.evidence->>'paymentLedger'),74));
 if exists(select 1 from bridge_receipt_links where business_id=p_business and connection_id=e.connection_id and connection_scope=e.connection_scope and party=e.evidence->>'party' and bill_reference=e.evidence->>'billReference' and payment_ledger=e.evidence->>'paymentLedger' and visit_id=p_visit and mode=p_mode) then
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin')) then raise exception 'not_authorised';end if;
 return;end if;
 perform bridge_link_receipt_v1(p_business,p_evidence,p_visit,p_actor,p_mode);
end $$;
alter table bridge_receipt_links drop constraint bridge_receipt_links_mode_check;
alter table bridge_receipt_links add constraint bridge_receipt_links_mode_check check(mode in ('Cash','UPI','Card','Bank transfer'));

alter function bridge_auto_apply_receipt(uuid,uuid) rename to bridge_auto_apply_receipt_v1;
create function bridge_auto_apply_receipt(p_business uuid,p_evidence uuid) returns jsonb
language plpgsql security definer set search_path=public as $$
declare e bridge_receipt_evidence%rowtype;a bridge_automation%rowtype;v sales_visits%rowtype; candidates integer; modes integer; mode text;
begin
 select * into e from bridge_receipt_evidence where id=p_evidence and business_id=p_business;
 if not found then raise exception 'receipt_not_found';end if;
 select * into a from bridge_automation where connection_id=e.connection_id and business_id=p_business and enabled and connection_scope=e.connection_scope;
 if a.connection_id is null then return jsonb_build_object('status','review','reason','automation disabled');end if;
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=a.approved_by and role in ('owner','admin')) then return jsonb_build_object('status','review','reason','approver authority changed');end if;
 if not exists(select 1 from bridge_receipt_links where business_id=p_business and connection_id=e.connection_id and connection_scope=e.connection_scope and party=e.evidence->>'party' and bill_reference=e.evidence->>'billReference' and payment_ledger=e.evidence->>'paymentLedger') then
  select count(*),min(m.local_key) into modes,mode from erp_mappings m where m.business_id=p_business and m.connection_id=e.connection_id and m.kind='payment_ledger' and m.remote_value=e.evidence->>'paymentLedger' and m.local_key in ('Cash','UPI','Card','Bank transfer');
  select count(*) into candidates from sales_visits sv join sale_entries se on se.id=sv.sale_id
   where sv.business_id=p_business and sv.company_entity_id=a.company_entity_id and sv.status='confirmed' and se.invoice_number=e.evidence->>'billReference'
   and exists(select 1 from bridge_current_source_records r where r.business_id=p_business and r.connection_id=e.connection_id and r.connection_scope=e.connection_scope and r.kind='customer' and r.decision='linked' and r.canonical_id=sv.customer_id and r.evidence->>'name'=e.evidence->>'party');
  if modes=1 and candidates=1 then
   select sv.* into v from sales_visits sv join sale_entries se on se.id=sv.sale_id where sv.business_id=p_business and sv.company_entity_id=a.company_entity_id and sv.status='confirmed' and se.invoice_number=e.evidence->>'billReference'
    and exists(select 1 from bridge_current_source_records r where r.business_id=p_business and r.connection_id=e.connection_id and r.connection_scope=e.connection_scope and r.kind='customer' and r.decision='linked' and r.canonical_id=sv.customer_id and r.evidence->>'name'=e.evidence->>'party');
   perform bridge_link_receipt(p_business,e.id,v.id,a.approved_by,mode);
  end if;
 end if;
 return bridge_auto_apply_receipt_v1(p_business,p_evidence);
end $$;
revoke all on function bridge_apply_receipt(uuid,uuid,uuid,integer,uuid,text),bridge_link_receipt(uuid,uuid,uuid,uuid,text),bridge_auto_apply_receipt(uuid,uuid) from public,anon,authenticated;
grant execute on function bridge_apply_receipt(uuid,uuid,uuid,integer,uuid,text),bridge_link_receipt(uuid,uuid,uuid,uuid,text),bridge_auto_apply_receipt(uuid,uuid) to service_role;

revoke all on function bridge_capture_financial(uuid,uuid,text,uuid,jsonb),bridge_capture_receipt(),bridge_capture_sales_return(),bridge_capture_purchase_return(),bridge_capture_supplier_payment(),bridge_fence_financial_automation(),bridge_record_supplier_payment(uuid,uuid,uuid,uuid,numeric,text,date) from public,anon,authenticated;
grant execute on function bridge_record_supplier_payment(uuid,uuid,uuid,uuid,numeric,text,date) to service_role;
notify pgrst,'reload schema';
commit;
