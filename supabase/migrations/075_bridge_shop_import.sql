begin;
-- Historical source evidence is kept apart from posted Threadflo operations.
-- Publishing a baseline never fires financial or inventory posting triggers.
create table bridge_shop_runs (
 id uuid primary key, business_id uuid not null references businesses(id), connection_id uuid not null references erp_connections(id),
 connection_scope text not null, as_of date not null, requested_by uuid not null references auth.users(id),
 status text not null default 'reading' check(status in ('reading','ready','approved','conflict','failed')),
 issue text, report jsonb, approved_by uuid references auth.users(id), approved_at timestamptz,
 created_at timestamptz not null default now(), unique(business_id,connection_id,id)
);
create index bridge_shop_active on bridge_shop_runs(business_id,connection_id,created_at desc);
create unique index bridge_shop_one_read on bridge_shop_runs(connection_id) where status='reading';
create table bridge_shop_tasks (
 id uuid primary key default gen_random_uuid(),business_id uuid not null references businesses(id),run_id uuid not null references bridge_shop_runs(id),
 task_key text not null, query jsonb not null,status text not null default 'pending' check(status in ('pending','queued','completed','split','failed')),
 job_id uuid references sync_jobs(id), reply_hash text, summary jsonb,record_count integer not null default 0,
 unique(run_id,task_key),unique(job_id)
);
create index bridge_shop_task_queue on bridge_shop_tasks(business_id,run_id,status);
create table bridge_shop_records (
 business_id uuid not null references businesses(id),run_id uuid not null references bridge_shop_runs(id), dataset text not null,
 source_id text not null,source_version text not null,master_id bigint not null default 0,name text not null,data_hash text not null,data jsonb not null,
 primary key(run_id,dataset,source_id)
);
create index bridge_shop_browse on bridge_shop_records(business_id,run_id,dataset,name,source_id);
create table bridge_shop_heads (
 business_id uuid not null references businesses(id),connection_id uuid primary key references erp_connections(id),run_id uuid not null references bridge_shop_runs(id)
);
create table bridge_shop_links (
 business_id uuid not null references businesses(id),connection_id uuid not null references erp_connections(id),company_guid text not null,
 dataset text not null,source_id text not null,canonical_kind text not null check(canonical_kind in ('customer','supplier','product','location')),
 canonical_id uuid not null,actor_id uuid not null references auth.users(id),created_at timestamptz not null default now(),
 primary key(business_id,company_guid,dataset,source_id,canonical_kind)
);
do $$ declare t text;begin
 foreach t in array array['bridge_shop_runs','bridge_shop_tasks','bridge_shop_records','bridge_shop_heads','bridge_shop_links'] loop
 execute format('alter table %I enable row level security',t);
 execute format('revoke all on %I from public,anon,authenticated',t);
 execute format('grant all on %I to service_role',t);
 end loop;
end $$;

create function bridge_stage_shop_page(p_business uuid,p_task uuid,p_job uuid,p_hash text,p_records jsonb,p_summary jsonb)
returns void language plpgsql security definer set search_path=public as $$
declare t bridge_shop_tasks%rowtype;r bridge_shop_runs%rowtype;c erp_connections%rowtype;j sync_jobs%rowtype;v jsonb;prior bridge_shop_records%rowtype;
begin
 select * into t from bridge_shop_tasks where id=p_task and business_id=p_business for update;
 if not found then raise exception 'shop_task_missing';end if;
 select * into r from bridge_shop_runs where id=t.run_id and business_id=p_business for update;
 select * into c from erp_connections where id=r.connection_id and business_id=p_business for update;
 select * into j from sync_jobs where id=p_job and business_id=p_business;
 if c.id is null or c.disconnected_at is not null or c.provider<>'tally' or r.connection_scope::jsonb<>bridge_connection_scope(c)
 or j.id is null or j.connection_id<>c.id or j.device_id is distinct from c.device_id or j.connection_scope is distinct from r.connection_scope
 or j.operation<>'get_shop_data' or not j.is_idempotent or j.direction<>'pull' or j.entity_type<>'shop_import' or j.entity_id<>t.id::text
 or t.job_id is distinct from j.id or j.status not in ('running','completed') then raise exception 'shop_scope_or_job_changed';end if;
 if t.status='completed' then
 if t.reply_hash is distinct from p_hash then raise exception 'shop_page_replay_conflict';end if;return;end if;
 if r.status<>'reading' or t.status<>'queued' then raise exception 'shop_run_not_reading';end if;
 if p_hash!~'^[a-f0-9]{64}$' or jsonb_typeof(p_records)<>'array' or jsonb_array_length(p_records)>10000 then raise exception 'invalid_shop_page';end if;
 if t.query->>'mode'='summary' and (p_summary is null or jsonb_array_length(p_records)<>0) then raise exception 'missing_shop_summary';end if;
 for v in select value from jsonb_array_elements(p_records) loop
 if nullif(v->>'sourceId','') is null or nullif(v->>'version','') is null or nullif(v->>'name','') is null or jsonb_typeof(v->'data')<>'object' then raise exception 'invalid_shop_identity';end if;
 select * into prior from bridge_shop_records where run_id=r.id and dataset=t.query->>'dataset' and source_id=v->>'sourceId';
 if found then raise exception 'shop_page_overlap';end if;
 insert into bridge_shop_records(business_id,run_id,dataset,source_id,source_version,master_id,name,data_hash,data)
 values(p_business,r.id,t.query->>'dataset',v->>'sourceId',v->>'version',(v->>'masterId')::bigint,v->>'name',v->>'hash',v->'data');
 end loop;
 update bridge_shop_tasks set status='completed',reply_hash=p_hash,summary=p_summary,record_count=jsonb_array_length(p_records) where id=t.id;
end $$;

create function bridge_approve_shop(p_business uuid,p_run uuid,p_actor uuid,p_report_hash text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare r bridge_shop_runs%rowtype;c erp_connections%rowtype;
begin
 select * into r from bridge_shop_runs where id=p_run and business_id=p_business for update;
 if not found then raise exception 'shop_run_missing';end if;
 select * into c from erp_connections where id=r.connection_id and business_id=p_business for update;
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin')) then raise exception 'shop_owner_required';end if;
 if c.disconnected_at is not null or r.connection_scope::jsonb<>bridge_connection_scope(c) then raise exception 'shop_scope_changed';end if;
 if r.status not in ('ready','approved') or r.report->>'hash' is distinct from p_report_hash or coalesce((r.report->>'blocking')::int,1)<>0 then raise exception 'shop_review_not_ready';end if;
 if exists(select 1 from bridge_shop_tasks where run_id=r.id and status not in ('completed','split')) then raise exception 'shop_read_incomplete';end if;
 if r.status='approved' then return jsonb_build_object('runId',r.id,'replayed',true);end if;
 if exists(select 1 from bridge_shop_heads h join bridge_shop_runs old on old.id=h.run_id where h.connection_id=c.id and old.created_at>r.created_at) then raise exception 'shop_baseline_superseded';end if;
 update bridge_shop_runs set status='approved',approved_by=p_actor,approved_at=now() where id=r.id;
 insert into bridge_shop_heads values(p_business,c.id,r.id) on conflict(connection_id) do update set run_id=excluded.run_id,business_id=excluded.business_id;
 return jsonb_build_object('runId',r.id,'replayed',false);
end $$;
revoke all on function bridge_stage_shop_page(uuid,uuid,uuid,text,jsonb,jsonb),bridge_approve_shop(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function bridge_stage_shop_page(uuid,uuid,uuid,text,jsonb,jsonb),bridge_approve_shop(uuid,uuid,uuid,text) to service_role;
create function bridge_shop_text(p_data jsonb,p_key text) returns text language sql immutable as $$
 select case jsonb_typeof(p_data->p_key) when 'string' then p_data->>p_key when 'object' then p_data->p_key->>'#text' end;
$$;
create function bridge_import_shop_master(p_business uuid,p_run uuid,p_actor uuid,p_dataset text,p_source text,p_kind text,p_target uuid,p_entity uuid)
returns uuid language plpgsql security definer set search_path=public as $$
declare r bridge_shop_runs%rowtype;c erp_connections%rowtype;s bridge_shop_records%rowtype;existing bridge_shop_links%rowtype;gid uuid;target uuid;sid uuid;parent text;expected text;seen text[]:='{}';meta jsonb;phone text;loc text;
begin
 select * into r from bridge_shop_runs where id=p_run and business_id=p_business;
 select * into c from erp_connections where id=r.connection_id and business_id=p_business for update;
 if r.id is null or r.status<>'approved' or c.disconnected_at is not null or r.connection_scope::jsonb<>bridge_connection_scope(c) then raise exception 'shop_approved_baseline_required';end if;
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin')) then raise exception 'shop_owner_required';end if;
 select g.id into gid from business_groups g where (g.auth_business_id=p_business or g.id=p_business);
 if gid is null or not exists(select 1 from company_entities where id=p_entity and business_group_id=gid) then raise exception 'shop_branch_outside_business';end if;
 select * into s from bridge_shop_records where business_id=p_business and run_id=p_run and dataset=p_dataset and source_id=p_source;
 if s.source_id is null or nullif(bridge_shop_text(s.data,'GUID'),'') is null then raise exception 'shop_master_stable_guid_required';end if;
 if p_dataset='items' then expected:='product';
 elsif p_dataset='godowns' then expected:='location';
 elsif p_dataset='ledgers' then
 parent:=bridge_shop_text(s.data,'PARENT');
 while parent is not null and not(parent=any(seen)) loop
 seen:=array_append(seen,parent);
 if parent='Sundry Debtors' then expected:='customer';exit;end if;
 if parent='Sundry Creditors' then expected:='supplier';exit;end if;
 select bridge_shop_text(data,'PARENT') into parent from bridge_shop_records where run_id=r.id and dataset='groups' and name=parent;
 end loop;
 end if;
 if expected is null or expected<>p_kind then raise exception 'shop_master_kind_mismatch';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||(c.config->>'companyGuid')||p_kind||p_source,0));
 select * into existing from bridge_shop_links where business_id=p_business and company_guid=c.config->>'companyGuid' and dataset=p_dataset and source_id=p_source and canonical_kind=p_kind;
 if found then
 if p_target is not null and p_target<>existing.canonical_id then raise exception 'shop_identity_immutable';end if;return existing.canonical_id;end if;
 -- Reuse the previously reviewed canonical identity, including after a fresh scan.
 select canonical_id into target from bridge_current_source_records where business_id=p_business and connection_id=c.id and connection_scope=r.connection_scope and source_id=p_source and kind=p_kind and decision='linked';
 if target is not null and p_target is not null and target<>p_target then raise exception 'shop_identity_immutable';end if;
 target:=coalesce(target,p_target);
 if target is not null then
 if (p_kind='customer' and not exists(select 1 from customers where id=target and business_group_id=gid))
 or (p_kind='supplier' and not exists(select 1 from external_parties where id=target and business_group_id=gid and party_type in ('supplier','manufacturer')))
 or (p_kind='product' and not exists(select 1 from products where id=target and business_group_id=gid))
 or (p_kind='location' and not exists(select 1 from inventory_locations where id=target and business_group_id=gid and company_entity_id=p_entity)) then raise exception 'shop_target_outside_business';end if;
 else
 -- A name collision requires a reviewed link, never a second guessed master.
 if (p_kind='customer' and exists(select 1 from customers where business_group_id=gid and lower(trim(name))=lower(trim(s.name))))
 or (p_kind='supplier' and exists(select 1 from external_parties where business_group_id=gid and lower(trim(name))=lower(trim(s.name))))
 or (p_kind='product' and exists(select 1 from products where business_group_id=gid and lower(trim(title))=lower(trim(s.name))))
 or (p_kind='location' and exists(select 1 from inventory_locations where company_entity_id=p_entity and lower(trim(name))=lower(trim(s.name)))) then raise exception 'shop_similar_master_needs_link';end if;
 target:=gen_random_uuid();meta:=jsonb_build_object('tally',jsonb_build_object('companyGuid',c.config->>'companyGuid','sourceGuid',p_source,'runId',r.id,'native',s.data));
 phone:=coalesce(bridge_shop_text(s.data,'LEDGERMOBILE'),bridge_shop_text(s.data,'LEDGERPHONE'));loc:=bridge_shop_text(s.data,'LEDSTATENAME');
 if p_kind='customer' then insert into customers(id,business_group_id,name,phone,location,metadata) values(target,gid,s.name,phone,loc,meta);
 elsif p_kind='supplier' then insert into external_parties(id,business_group_id,name,party_type,phone,gstin,location,metadata) values(target,gid,s.name,'supplier',phone,bridge_shop_text(s.data,'PARTYGSTIN'),loc,meta);
 elsif p_kind='product' then insert into products(id,business_group_id,sku,title,category,status,product_type,origin_entity_id,current_entity_id,source_type,created_by,metadata) values(target,gid,'TALLY-'||target::text,s.name,coalesce(bridge_shop_text(s.data,'PARENT'),'Imported'),'active','garment',p_entity,p_entity,'legacy_import',p_actor,meta);
 else insert into inventory_locations(id,business_group_id,company_entity_id,name,location_type) values(target,gid,p_entity,s.name,'store');end if;
 end if;
 insert into bridge_shop_links(business_id,connection_id,company_guid,dataset,source_id,canonical_kind,canonical_id,actor_id) values(p_business,c.id,c.config->>'companyGuid',p_dataset,p_source,p_kind,target,p_actor);
 -- Reuse the existing approved master identity path for future automatic posts.
 if p_kind in ('customer','supplier','product') then
 select id into sid from bridge_current_source_records where business_id=p_business and connection_id=c.id and connection_scope=r.connection_scope and source_id=p_source and kind=p_kind and decision='pending';
 if sid is not null then perform bridge_review_source_record(p_business,sid,p_actor,'linked',target,'Verified from approved existing-shop import',r.connection_scope);end if;
 end if;
 return target;
end $$;
revoke all on function bridge_import_shop_master(uuid,uuid,uuid,text,text,text,uuid,uuid) from public,anon,authenticated;
grant execute on function bridge_import_shop_master(uuid,uuid,uuid,text,text,text,uuid,uuid) to service_role;
commit;
