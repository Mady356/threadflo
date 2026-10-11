begin;

alter table sync_jobs add column connection_scope text;

create function bridge_connection_scope(c erp_connections) returns jsonb
language sql immutable set search_path=public as $$
 select jsonb_build_array(c.provider,c.connection_mode,c.device_id,
  coalesce(c.config->'host','"127.0.0.1"'::jsonb),coalesce(c.config->'port','9000'::jsonb),
  c.config->'company',c.config->'companyGuid');
$$;

-- Integration metadata only: never a second product, party, stock or money ledger.
create table bridge_source_records (
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null references businesses(id),
 connection_id uuid not null references erp_connections(id),
 connection_scope text not null,
 kind text not null check(kind in ('customer','supplier','product')),
 source_id text not null,
 source_version text not null,
 evidence jsonb not null,
 job_id uuid not null references sync_jobs(id),
 decision text not null default 'pending' check(decision in ('pending','linked','excluded')),
 canonical_id uuid,
 reviewed_by uuid references auth.users(id),
 reviewed_at timestamptz,
 review_note text,
 created_at timestamptz not null default now(),
 check ((decision='linked')=(canonical_id is not null)),
 unique(connection_id,connection_scope,kind,source_id,source_version)
);
create index bridge_source_review_idx on bridge_source_records(business_id,connection_id,connection_scope,kind,source_id);

create table bridge_source_snapshots (
 business_id uuid not null references businesses(id),
 connection_id uuid not null references erp_connections(id),
 connection_scope text not null,
 kind text not null check(kind in ('customer','supplier','product')),
 job_id uuid not null references sync_jobs(id),
 record_ids uuid[] not null,
 captured_at timestamptz not null default now(),
 primary key(connection_id,connection_scope,kind)
);

create table bridge_reconciliation_baselines (
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null references businesses(id),
 connection_id uuid not null references erp_connections(id),
 connection_scope text not null,
 snapshot jsonb not null,
 approved_by uuid not null references auth.users(id),
 approved_at timestamptz not null default now(),
 -- Approval of master identities is not proof of provider write permissions,
 -- historical-balance reconciliation, or a functioning automatic sync worker.
 automatic_enabled boolean not null default false check(not automatic_enabled)
);
create index bridge_baseline_scope_idx on bridge_reconciliation_baselines(business_id,connection_id,approved_at desc);

create view bridge_current_source_records with (security_invoker=true) as
 select r.* from bridge_source_snapshots s join bridge_source_records r
 on r.connection_id=s.connection_id and r.connection_scope=s.connection_scope and r.kind=s.kind and r.id=any(s.record_ids);
revoke all on bridge_current_source_records from public,anon,authenticated;
grant select on bridge_current_source_records to service_role;

alter table bridge_source_records enable row level security;
alter table bridge_source_snapshots enable row level security;
alter table bridge_reconciliation_baselines enable row level security;
revoke all on bridge_source_records,bridge_source_snapshots,bridge_reconciliation_baselines from anon,authenticated;
grant all on bridge_source_records,bridge_source_snapshots,bridge_reconciliation_baselines to service_role;

-- All source staging and review mutations serialize on the connection. Results
-- cannot cross a company/device change, even while an HTTP request is in flight.
create function bridge_stage_source_records(p_business uuid,p_job uuid,p_scope text,p_kind text,p_records jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare j sync_jobs%rowtype; c erp_connections%rowtype; r jsonb; previous bridge_source_records%rowtype;
 ids uuid[]:='{}'; source_ids text[]:='{}'; rid uuid; expected text;
begin
 select * into j from sync_jobs where id=p_job and business_id=p_business;
 if not found then raise exception 'source_job_not_found';end if;
 select * into c from erp_connections where id=j.connection_id and business_id=p_business for update;
 if not found or c.disconnected_at is not null or c.device_id is distinct from j.device_id or j.connection_scope is distinct from p_scope then raise exception 'source_scope_changed';end if;
 if p_scope::jsonb<>bridge_connection_scope(c) then raise exception 'source_scope_changed';end if;
 if nullif(c.config->>'companyGuid','') is null then raise exception 'verified_company_guid_required';end if;
 expected:=case p_kind when 'customer' then 'get_customers' when 'supplier' then 'get_suppliers' when 'product' then 'get_items' end;
 if expected is null or j.operation<>expected or j.status not in ('running','completed') then raise exception 'source_job_mismatch';end if;
 if jsonb_typeof(p_records) is distinct from 'array' or jsonb_array_length(p_records)>10000 then raise exception 'source_collection_invalid';end if;
 for r in select value from jsonb_array_elements(p_records) loop
  if nullif(r->>'sourceId','') is null or nullif(r->>'name','') is null or coalesce(r->>'sourceVersion','') !~ '^[0-9]+$' then raise exception 'stable_source_identity_required';end if;
  if (r->>'sourceId')=any(source_ids) then raise exception 'duplicate_source_identity';end if;
  source_ids:=array_append(source_ids,r->>'sourceId');
  select * into previous from bridge_source_records where connection_id=c.id and connection_scope=p_scope and kind=p_kind and source_id=r->>'sourceId' and source_version=r->>'sourceVersion';
  if found then
   if previous.evidence<>r then raise exception 'source_version_content_changed';end if;
   rid:=previous.id;
  else
   insert into bridge_source_records(business_id,connection_id,connection_scope,kind,source_id,source_version,evidence,job_id)
    values(p_business,c.id,p_scope,p_kind,r->>'sourceId',r->>'sourceVersion',r,p_job) returning id into rid;
  end if;
  if rid=any(ids) then raise exception 'duplicate_source_identity';end if;
  ids:=array_append(ids,rid);
 end loop;
 -- A late older response must not replace a newer complete snapshot.
 if exists(select 1 from bridge_source_snapshots s join sync_jobs x on x.id=s.job_id where s.connection_id=c.id and s.connection_scope=p_scope and s.kind=p_kind and x.created_at>j.created_at) then
  return jsonb_build_object('status','older_snapshot_ignored');
 end if;
 insert into bridge_source_snapshots(business_id,connection_id,connection_scope,kind,job_id,record_ids)
 values(p_business,c.id,p_scope,p_kind,p_job,ids)
 on conflict(connection_id,connection_scope,kind) do update set job_id=excluded.job_id,record_ids=excluded.record_ids,captured_at=now();
 return jsonb_build_object('status','staged','count',cardinality(ids));
end $$;

create function bridge_review_source_record(p_business uuid,p_record uuid,p_actor uuid,p_decision text,p_canonical uuid,p_note text,p_scope text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare r bridge_source_records%rowtype; c erp_connections%rowtype; allowed boolean:=false;
begin
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin')) then raise exception 'identity_review_not_authorised';end if;
 select * into r from bridge_source_records where id=p_record and business_id=p_business;
 if not found then raise exception 'source_record_not_found';end if;
 select * into c from erp_connections where id=r.connection_id and business_id=p_business for update;
 if c.disconnected_at is not null or r.connection_scope<>p_scope or p_scope::jsonb<>bridge_connection_scope(c) then raise exception 'source_scope_changed';end if;
 select * into r from bridge_source_records where id=p_record for update;
 if r.decision<>'pending' then
  if r.decision=p_decision and r.canonical_id is not distinct from p_canonical then return jsonb_build_object('status','already_reviewed');end if;
  raise exception 'approved_identity_immutable';
 end if;
 if p_decision not in ('linked','excluded') or length(trim(coalesce(p_note,'')))<3 then raise exception 'review_decision_and_reason_required';end if;
 if not exists(select 1 from bridge_source_snapshots s where s.connection_id=c.id and s.connection_scope=p_scope and s.kind=r.kind and r.id=any(s.record_ids)) then raise exception 'source_snapshot_superseded';end if;
 if p_decision='linked' then
  if r.kind='product' then select exists(select 1 from products x join business_groups g on g.id=x.business_group_id where x.id=p_canonical and g.auth_business_id=p_business) into allowed;
  elsif r.kind='customer' then select exists(select 1 from customers x join business_groups g on g.id=x.business_group_id where x.id=p_canonical and g.auth_business_id=p_business) into allowed;
  elsif r.kind='supplier' then select exists(select 1 from external_parties x join business_groups g on g.id=x.business_group_id where x.id=p_canonical and g.auth_business_id=p_business and x.party_type in ('supplier','manufacturer')) into allowed;
  end if;
  if not allowed then raise exception 'canonical_identity_outside_business';end if;
  if exists(select 1 from bridge_source_records x where x.connection_id=c.id and x.connection_scope=p_scope and x.kind=r.kind and x.source_id=r.source_id and x.decision='linked' and x.canonical_id<>p_canonical) then raise exception 'approved_identity_immutable';end if;
 elsif p_canonical is not null then raise exception 'excluded_record_has_no_canonical_identity';end if;
 update bridge_source_records set decision=p_decision,canonical_id=p_canonical,reviewed_by=p_actor,reviewed_at=now(),review_note=left(p_note,1000) where id=r.id;
 insert into bridge_events(business_id,kind,title,audit,actor_user_id,ref_type,ref_id,detail)
 values(p_business,'source_identity_reviewed','ERP identity reviewed',true,p_actor,'bridge_source_record',r.id,jsonb_build_object('decision',p_decision,'canonicalId',p_canonical,'reason',left(p_note,1000)));
 return jsonb_build_object('status',p_decision);
end $$;

create function bridge_approve_identity_baseline(p_business uuid,p_connection uuid,p_actor uuid,p_scope text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare c erp_connections%rowtype; snapshot jsonb; baseline uuid;
begin
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin')) then raise exception 'baseline_not_authorised';end if;
 select * into c from erp_connections where id=p_connection and business_id=p_business for update;
 if not found or c.disconnected_at is not null or nullif(c.config->>'companyGuid','') is null then raise exception 'verified_company_required';end if;
 if p_scope::jsonb<>bridge_connection_scope(c) then raise exception 'source_scope_changed';end if;
 if (select count(*) from bridge_source_snapshots where connection_id=c.id and connection_scope=p_scope)<>3 then raise exception 'all_master_snapshots_required';end if;
 if exists(select 1 from bridge_source_snapshots s join bridge_source_records r on r.id=any(s.record_ids) where s.connection_id=c.id and s.connection_scope=p_scope and r.decision='pending') then raise exception 'unreviewed_identities';end if;
 select jsonb_agg(jsonb_build_object('kind',s.kind,'jobId',s.job_id,'records',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'sourceId',r.source_id,'sourceVersion',r.source_version,'decision',r.decision,'canonicalId',r.canonical_id) order by r.source_id) from bridge_source_records r where r.id=any(s.record_ids)),'[]'::jsonb)) order by s.kind)
 into snapshot from bridge_source_snapshots s where s.connection_id=c.id and s.connection_scope=p_scope;
 insert into bridge_reconciliation_baselines(business_id,connection_id,connection_scope,snapshot,approved_by) values(p_business,c.id,p_scope,snapshot,p_actor) returning id into baseline;
 insert into bridge_events(business_id,kind,title,audit,actor_user_id,ref_type,ref_id,detail)
 values(p_business,'identity_baseline_approved','ERP master identity baseline approved',true,p_actor,'erp_connection',c.id,jsonb_build_object('baselineId',baseline,'automaticEnabled',false));
 return jsonb_build_object('status','approved','baselineId',baseline,'automaticEnabled',false);
end $$;

revoke all on function bridge_stage_source_records(uuid,uuid,text,text,jsonb),bridge_review_source_record(uuid,uuid,uuid,text,uuid,text,text),bridge_approve_identity_baseline(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function bridge_stage_source_records(uuid,uuid,text,text,jsonb),bridge_review_source_record(uuid,uuid,uuid,text,uuid,text,text),bridge_approve_identity_baseline(uuid,uuid,uuid,text) to service_role;
commit;
