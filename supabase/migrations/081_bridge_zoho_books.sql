begin;
-- Cloud accounting is independent of shop computers. No historical backfill.
create table bridge_cloud_settings (
 connection_id uuid primary key references accounting_connections(id), business_id uuid not null references businesses(id),
 company_entity_id uuid not null references company_entities(id), organization_id text not null,
 enabled boolean not null default false, approved_by uuid not null references auth.users(id),
 reviewed_at timestamptz, updated_at timestamptz not null default now()
);
create table bridge_cloud_outbox (
 id uuid primary key default gen_random_uuid(),business_id uuid not null references businesses(id),
 connection_id uuid not null references accounting_connections(id),company_entity_id uuid not null references company_entities(id),organization_id text not null,
 kind text not null check(kind in ('sale','purchase','receipt','refund','supplier_payment','sales_return','purchase_return')),
 record_id uuid not null,snapshot jsonb not null,
 status text not null default 'pending' check(status in ('pending','processing','completed','blocked','uncertain')),
 claim_token uuid,claimed_at timestamptz,attempts integer not null default 0,error text,remote_id text,
 created_at timestamptz not null default now(),completed_at timestamptz,
 unique(connection_id,kind,record_id)
);
create index bridge_cloud_queue on bridge_cloud_outbox(created_at) where status='pending';
create index bridge_cloud_history on bridge_cloud_outbox(business_id,created_at desc);
create table bridge_cloud_operations (
 connection_id uuid not null references accounting_connections(id),operation_key text not null,
 business_id uuid not null references businesses(id),organization_id text not null,request_hash text not null,
 status text not null check(status in ('submitting','completed','uncertain')),remote_id text,evidence jsonb,
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),primary key(connection_id,operation_key)
);
do $$declare t text;begin foreach t in array array['bridge_cloud_settings','bridge_cloud_outbox','bridge_cloud_operations'] loop
 execute format('alter table %I enable row level security',t);
 execute format('revoke all on %I from public,anon,authenticated',t);
 execute format('grant all on %I to service_role',t);end loop;end$$;

create function bridge_cloud_capture(p_business uuid,p_entity uuid,p_kind text,p_record uuid,p_snapshot jsonb)
returns void language sql security definer set search_path=public as $$
 insert into bridge_cloud_outbox(business_id,connection_id,company_entity_id,organization_id,kind,record_id,snapshot)
 select p_business,c.id,s.company_entity_id,s.organization_id,p_kind,p_record,p_snapshot
 from bridge_cloud_settings s join accounting_connections c on c.id=s.connection_id and c.business_id=s.business_id
 join company_entities e on e.id=s.company_entity_id join business_groups g on g.id=e.business_group_id
 where s.business_id=p_business and s.company_entity_id=p_entity and s.enabled and s.reviewed_at is not null
 and c.provider='zoho_books' and c.status='connected' and c.provider_organization_id=s.organization_id
 and (g.auth_business_id=p_business or g.id=p_business) and not coalesce(g.is_demo,false)
 and exists(select 1 from user_profiles u where u.business_id=s.business_id and u.user_id=s.approved_by and u.role in ('owner','admin'))
 on conflict(connection_id,kind,record_id) do nothing;
$$;
create function bridge_cloud_sale_capture() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.status='confirmed' and (tg_op='INSERT' or old.status is distinct from 'confirmed') then
 perform bridge_cloud_capture(new.business_id,new.company_entity_id,'sale',new.id,to_jsonb(new));end if;return new;end$$;
create trigger bridge_cloud_sale_posted after insert or update of status on sales_visits for each row execute function bridge_cloud_sale_capture();
create function bridge_cloud_purchase_capture() returns trigger language plpgsql security definer set search_path=public as $$
declare p purchase_entries%rowtype;
begin
 if new.stage='posted' and (tg_op='INSERT' or old.stage is distinct from 'posted') then
 select * into p from purchase_entries where id=new.purchase_id and business_group_id=new.business_group_id and status='confirmed';
 if p.id is not null then perform bridge_cloud_capture(new.business_id,p.company_entity_id,'purchase',p.id,new.document);end if;end if;return new;end$$;
create trigger bridge_cloud_purchase_posted after insert or update of stage on purchase_invoice_receipts for each row execute function bridge_cloud_purchase_capture();
-- Preserve Tally's existing capture, then feed the cloud provider from the same
-- canonical receipt/payment/return commit. Imported receipts are not echoed.
alter function bridge_capture_financial(uuid,uuid,text,uuid,jsonb) rename to bridge_capture_financial_tally;
create function bridge_capture_financial(p_business uuid,p_entity uuid,p_kind text,p_record uuid,p_snapshot jsonb)
returns void language plpgsql security definer set search_path=public as $$
begin
 perform bridge_capture_financial_tally(p_business,p_entity,p_kind,p_record,p_snapshot);
 perform bridge_cloud_capture(p_business,p_entity,p_kind,p_record,p_snapshot);
end$$;

create function bridge_cloud_configure(p_business uuid,p_actor uuid,p_connection uuid,p_entity uuid,p_enabled boolean,p_reviewed boolean)
returns jsonb language plpgsql security definer set search_path=public as $$
declare c accounting_connections%rowtype;s bridge_cloud_settings%rowtype;
begin
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin')) then raise exception 'owner_required';end if;
 select * into c from accounting_connections where id=p_connection and business_id=p_business and provider='zoho_books' for update;
 if c.id is null or c.status<>'connected' or c.provider_organization_id is null then raise exception 'connect_zoho_first';end if;
 if not exists(select 1 from company_entities e join business_groups g on g.id=e.business_group_id where e.id=p_entity and (g.auth_business_id=p_business or g.id=p_business) and not coalesce(g.is_demo,false)) then raise exception 'branch_not_authorised';end if;
 select * into s from bridge_cloud_settings where connection_id=c.id;
 if s.connection_id is not null and (s.organization_id<>c.provider_organization_id or s.company_entity_id<>p_entity) and (exists(select 1 from bridge_cloud_outbox where connection_id=c.id) or exists(select 1 from accounting_entity_links where connection_id=c.id and local_entity_type in ('sales_invoice','purchase_entry'))) then raise exception 'connection_scope_locked';end if;
 if p_enabled and not p_reviewed then raise exception 'review_mappings_first';end if;
 insert into bridge_cloud_settings(connection_id,business_id,company_entity_id,organization_id,enabled,approved_by,reviewed_at)
 values(c.id,p_business,p_entity,c.provider_organization_id,p_enabled,p_actor,case when p_reviewed then now() end)
 on conflict(connection_id) do update set company_entity_id=excluded.company_entity_id,organization_id=excluded.organization_id,enabled=excluded.enabled,approved_by=excluded.approved_by,reviewed_at=excluded.reviewed_at,updated_at=now();
 return jsonb_build_object('enabled',p_enabled);
end$$;

create function bridge_cloud_claim(p_limit integer default 5,p_business uuid default null)
returns setof bridge_cloud_outbox language plpgsql security definer set search_path=public as $$
declare r bridge_cloud_outbox%rowtype; claimed integer:=0;
begin
 -- A crashed write is uncertain, never silently returned to a create queue.
 update bridge_cloud_outbox set status='uncertain',claim_token=null,error='Worker stopped before verification. Check the existing Zoho record before any retry.' where status='processing' and claimed_at<now()-interval '10 minutes' and (p_business is null or business_id=p_business);
 for r in select o.* from bridge_cloud_outbox o join bridge_cloud_settings s on s.connection_id=o.connection_id
 join accounting_connections c on c.id=o.connection_id and c.business_id=o.business_id
 where o.status='pending' and (p_business is null or o.business_id=p_business) and s.enabled and s.reviewed_at is not null
 and s.business_id=o.business_id and s.company_entity_id=o.company_entity_id and s.organization_id=o.organization_id
 and c.status='connected' and c.provider_organization_id=o.organization_id
 and exists(select 1 from user_profiles u where u.business_id=s.business_id and u.user_id=s.approved_by and u.role in ('owner','admin'))
 order by o.created_at,case when o.kind in ('sale','purchase') then 0 when o.kind in ('sales_return','purchase_return') then 1 else 2 end,o.id limit 100 for update of o skip locked loop
 if not pg_try_advisory_xact_lock(hashtextextended(r.connection_id::text,81)) then continue;end if;
 if exists(select 1 from bridge_cloud_outbox where connection_id=r.connection_id and status='processing') then continue;end if;
 update bridge_cloud_outbox set status='processing',claim_token=gen_random_uuid(),claimed_at=now(),attempts=attempts+1 where id=r.id and status='pending' returning * into r;
 if r.id is not null then return next r;claimed:=claimed+1;end if;
 exit when claimed>=least(greatest(p_limit,1),20);
 end loop;
end$$;
create function bridge_cloud_begin_write(p_business uuid,p_job uuid,p_claim uuid,p_key text,p_hash text)
returns boolean language plpgsql security definer set search_path=public as $$
declare o bridge_cloud_outbox%rowtype;n integer;
begin
 select o1.* into o from bridge_cloud_outbox o1 join bridge_cloud_settings s on s.connection_id=o1.connection_id
 join accounting_connections c on c.id=o1.connection_id where o1.id=p_job and o1.business_id=p_business and o1.claim_token=p_claim and o1.status='processing'
 and o1.claimed_at>now()-interval '10 minutes' and s.enabled and s.organization_id=o1.organization_id and c.status='connected' and c.provider_organization_id=o1.organization_id
 and exists(select 1 from user_profiles u where u.business_id=s.business_id and u.user_id=s.approved_by and u.role in ('owner','admin')) for update of o1;
 if o.id is null then raise exception 'cloud_lease_or_approval_expired';end if;
 if exists(select 1 from bridge_cloud_operations where connection_id=o.connection_id and operation_key=p_key and (request_hash<>p_hash or organization_id<>o.organization_id)) then raise exception 'cloud_operation_conflict';end if;
 insert into bridge_cloud_operations(connection_id,operation_key,business_id,organization_id,request_hash,status) values(o.connection_id,p_key,p_business,o.organization_id,p_hash,'submitting') on conflict do nothing;
 get diagnostics n=row_count;return n=1;
end$$;
create function bridge_cloud_retry(p_business uuid,p_actor uuid,p_job uuid) returns void language plpgsql security definer set search_path=public as $$
begin
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin')) then raise exception 'owner_required';end if;
 update bridge_cloud_outbox set status='pending',error=null,claim_token=null where business_id=p_business and id=p_job and status in ('blocked','uncertain');
 -- Any persisted submitting operation remains fenced. The worker may only read it.
end$$;
-- Lock a connection's organization once identities/history exist, including after disconnect.
create function bridge_cloud_organization_guard() returns trigger language plpgsql set search_path=public as $$
begin
 if old.provider_organization_id is not null and (new.provider_organization_id is distinct from old.provider_organization_id or new.api_domain is distinct from old.api_domain) and
 (exists(select 1 from accounting_entity_links where connection_id=old.id) or exists(select 1 from bridge_cloud_outbox where connection_id=old.id)) then raise exception 'accounting_organization_has_history';end if;return new;end$$;
create trigger bridge_cloud_organization_locked before update of provider_organization_id,api_domain on accounting_connections for each row execute function bridge_cloud_organization_guard();
revoke all on function bridge_cloud_capture(uuid,uuid,text,uuid,jsonb),bridge_cloud_sale_capture(),bridge_cloud_purchase_capture(),bridge_capture_financial(uuid,uuid,text,uuid,jsonb),bridge_cloud_configure(uuid,uuid,uuid,uuid,boolean,boolean),bridge_cloud_claim(integer,uuid),bridge_cloud_begin_write(uuid,uuid,uuid,text,text),bridge_cloud_retry(uuid,uuid,uuid),bridge_cloud_organization_guard() from public,anon,authenticated;
grant execute on function bridge_cloud_capture(uuid,uuid,text,uuid,jsonb),bridge_capture_financial(uuid,uuid,text,uuid,jsonb),bridge_cloud_configure(uuid,uuid,uuid,uuid,boolean,boolean),bridge_cloud_claim(integer,uuid),bridge_cloud_begin_write(uuid,uuid,uuid,text,text),bridge_cloud_retry(uuid,uuid,uuid) to service_role;
create table bridge_cloud_receipt_evidence (
 id uuid primary key default gen_random_uuid(),business_id uuid not null references businesses(id),connection_id uuid not null references accounting_connections(id),organization_id text not null,
 payment_id text not null,invoice_id text not null,customer_id text not null,account_id text not null,amount numeric(14,2) not null check(amount>0),payment_date date not null,
 source_hash text not null,evidence jsonb not null,visit_id uuid references sales_visits(id),
 status text not null default 'pending' check(status in ('pending','applied','echo','conflict')),error text,
 reviewed_by uuid references auth.users(id),reviewed_at timestamptz,created_at timestamptz not null default now(),unique(connection_id,payment_id)
);
alter table bridge_cloud_receipt_evidence enable row level security;
revoke all on bridge_cloud_receipt_evidence from public,anon,authenticated;
grant all on bridge_cloud_receipt_evidence to service_role;
-- Imported Zoho receipts must not echo to either provider's posting queue.
do $$declare definition text;begin
 select pg_get_functiondef('bridge_capture_receipt()'::regprocedure) into definition;
 if position('e.payload->>''source''=''Tally''' in definition)=0 then raise exception 'receipt_source_guard_missing';end if;
 execute replace(definition,'e.payload->>''source''=''Tally''','e.payload->>''source'' in (''Tally'',''Zoho Books'')');
end$$;
create function bridge_cloud_apply_receipt(p_business uuid,p_actor uuid,p_evidence uuid,p_mode text,p_revision integer)
returns jsonb language plpgsql security definer set search_path=public as $$
declare e bridge_cloud_receipt_evidence%rowtype;s bridge_cloud_settings%rowtype;v sales_visits%rowtype;ev uuid;result jsonb;local_sale uuid;
begin
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin')) then raise exception 'owner_required';end if;
 select * into e from bridge_cloud_receipt_evidence where id=p_evidence and business_id=p_business for update;
 if e.id is null then raise exception 'receipt_not_found';end if;
 if e.status in ('applied','echo') then return jsonb_build_object('status',e.status);end if;
 if e.status<>'pending' then raise exception 'receipt_conflict';end if;
 select s1.* into s from bridge_cloud_settings s1 join accounting_connections c on c.id=s1.connection_id and c.business_id=s1.business_id
 where s1.connection_id=e.connection_id and s1.business_id=p_business and s1.organization_id=e.organization_id and c.status='connected' and c.provider_organization_id=e.organization_id
 and exists(select 1 from company_entities ce join business_groups bg on bg.id=ce.business_group_id where ce.id=s1.company_entity_id and not coalesce(bg.is_demo,false) and (bg.auth_business_id=p_business or bg.id=p_business)) for update of s1;
 if s.connection_id is null then raise exception 'organization_scope_changed';end if;
 if p_mode not in ('Cash','UPI','Card','Bank transfer') or not exists(select 1 from accounting_field_mappings where connection_id=e.connection_id and business_id=p_business and mapping_kind='account' and local_key='payment:'||p_mode and remote_id=e.account_id) then raise exception 'payment_account_mismatch';end if;
 select local_entity_id::uuid into local_sale from accounting_entity_links where connection_id=e.connection_id and business_id=p_business and local_entity_type='sales_invoice' and remote_entity_type='invoice' and remote_entity_id=e.invoice_id;
 select * into v from sales_visits where sale_id=local_sale and business_id=p_business and company_entity_id=s.company_entity_id for update;
 if v.id is null or v.status<>'confirmed' or not exists(select 1 from accounting_entity_links where connection_id=e.connection_id and business_id=p_business and local_entity_type='customer' and local_entity_id=v.customer_id::text and remote_entity_id=e.customer_id) then raise exception 'receipt_identity_mismatch';end if;
 if v.revision<>p_revision then raise exception 'revision_conflict';end if;
 -- Imported identity must be strong, and unverified outbound money must be settled first.
 if exists(select 1 from bridge_cloud_outbox where connection_id=e.connection_id and kind='receipt' and snapshot#>>'{record,visit_id}'=v.id::text and status<>'completed') then raise exception 'resolve_outbound_receipts_first';end if;
 ev:=e.id;
 result:=sales_visit_command(p_business,v.business_group_id,p_actor,v.id,p_revision,ev,'payment','{}',
 jsonb_build_object('payments',jsonb_build_array(jsonb_build_object('amount',e.amount,'mode',p_mode)), 'requestHash',e.source_hash,'source','Zoho Books','accountingDate',e.payment_date), '{}',false);
 update sales_receipts set status='erp_verified' where visit_id=v.id and event_id=ev;
 update accounting_transactions set transaction_date=e.payment_date,export_status='exported',gst_fields=gst_fields||jsonb_build_object('verification','erp_verified','zohoEvidence',e.id)
 where business_group_id=v.business_group_id and company_entity_id=v.company_entity_id and gst_fields->>'receipt_event'=ev::text;
 update bridge_cloud_receipt_evidence set status='applied',visit_id=v.id,reviewed_by=p_actor,reviewed_at=now() where id=e.id;
 return jsonb_build_object('status','applied','sale',result);
end$$;
revoke all on function bridge_cloud_apply_receipt(uuid,uuid,uuid,text,integer) from public,anon,authenticated;
grant execute on function bridge_cloud_apply_receipt(uuid,uuid,uuid,text,integer) to service_role;

create function bridge_cloud_save_link(p_business uuid,p_actor uuid,p_connection uuid,p_kind text,p_local uuid,p_remote text,p_reference text default null)
returns void language plpgsql security definer set search_path=public as $$
declare c accounting_connections%rowtype;g uuid;t text;remote_type text;
begin
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin')) then raise exception 'owner_required';end if;
 if p_kind not in ('customer','supplier','item','sales_invoice','purchase_entry') or p_remote !~ '^[0-9]+$' then raise exception 'invalid_cloud_identity';end if;
 select * into c from accounting_connections where id=p_connection and business_id=p_business and status='connected' and provider_organization_id is not null for update;
 if c.id is null then raise exception 'connection_not_ready';end if;
 select id into g from business_groups where auth_business_id=p_business and not coalesce(is_demo,false);
 if g is null then raise exception 'business_not_authorised';end if;
 if p_kind in ('sales_invoice','purchase_entry') and p_reference is null then raise exception 'document_reference_required';end if;
 if p_kind='sales_invoice' then perform 1 from sale_entries x join bridge_cloud_settings s on s.connection_id=c.id and s.company_entity_id=x.company_entity_id where x.id=p_local and x.business_group_id=g and x.status='confirmed';
 elsif p_kind='purchase_entry' then perform 1 from purchase_entries x join bridge_cloud_settings s on s.connection_id=c.id and s.company_entity_id=x.company_entity_id where x.id=p_local and x.business_group_id=g and x.status='confirmed';
 elsif p_kind='item' then perform 1 from products where id=p_local and business_group_id=g;
 elsif p_kind='customer' then perform 1 from customers where id=p_local and business_group_id=g;
 else perform 1 from external_parties where id=p_local and business_group_id=g and party_type='supplier';end if;
 if not found then raise exception 'local_identity_not_authorised';end if;
 if exists(select 1 from accounting_entity_links where connection_id=c.id and local_entity_type=p_kind and ((local_entity_id=p_local::text and remote_entity_id<>p_remote) or (remote_entity_id=p_remote and local_entity_id<>p_local::text))) then raise exception 'cloud_identity_conflict';end if;
 remote_type:=case p_kind when 'customer' then 'contact_customer' when 'supplier' then 'contact_vendor' when 'sales_invoice' then 'invoice' when 'purchase_entry' then 'bill' else 'item' end;
 update bridge_cloud_settings set enabled=false,reviewed_at=null,updated_at=now() where connection_id=c.id;
 insert into accounting_entity_links(business_id,connection_id,local_entity_type,local_entity_id,remote_entity_type,remote_entity_id,remote_reference,sync_status,last_synced_at)
 values(p_business,c.id,p_kind,p_local::text,remote_type,p_remote,p_reference,'synced',now()) on conflict(connection_id,local_entity_type,local_entity_id) do nothing;
end$$;
create function bridge_cloud_save_mapping(p_business uuid,p_actor uuid,p_connection uuid,p_kind text,p_key text,p_remote text,p_label text)
returns void language plpgsql security definer set search_path=public as $$
declare c accounting_connections%rowtype;
begin
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin')) then raise exception 'owner_required';end if;
 if p_kind not in ('account','tax') or p_remote !~ '^[0-9]+$' or length(p_key)>120 or length(p_label)>200 then raise exception 'invalid_cloud_mapping';end if;
 select * into c from accounting_connections where id=p_connection and business_id=p_business and status='connected' and provider_organization_id is not null for update;
 if c.id is null then raise exception 'connection_not_ready';end if;
 update bridge_cloud_settings set enabled=false,reviewed_at=null,updated_at=now() where connection_id=c.id;
 insert into accounting_field_mappings(business_id,connection_id,mapping_kind,local_key,remote_id,remote_label) values(p_business,c.id,p_kind,p_key,p_remote,p_label)
 on conflict(connection_id,mapping_kind,local_key) do update set remote_id=excluded.remote_id,remote_label=excluded.remote_label,updated_at=now();
end$$;
revoke all on function bridge_cloud_save_link(uuid,uuid,uuid,text,uuid,text,text),bridge_cloud_save_mapping(uuid,uuid,uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function bridge_cloud_save_link(uuid,uuid,uuid,text,uuid,text,text),bridge_cloud_save_mapping(uuid,uuid,uuid,text,text,text,text) to service_role;

notify pgrst,'reload schema';
commit;
