begin;
-- BRG-007: source evidence and current opening positions have different authorities.
-- No backfill, posting, code rewrite or merchant cutover is performed by installation.
-- This release has no default grants. Only the database administrator can
-- enroll a business. No API role, owner profile or scheduler can enroll one.
create table public.bridge_migration_enrollments (
  business_id uuid primary key references public.businesses(id)
);
alter table public.bridge_migration_enrollments enable row level security;
revoke all on public.bridge_migration_enrollments from public, anon, authenticated, service_role;
create function public.bridge_migration_enabled(p_business uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.bridge_migration_enrollments where business_id = p_business)
$$;
revoke all on function public.bridge_migration_enabled(uuid) from public,anon,authenticated;
grant execute on function public.bridge_migration_enabled(uuid) to service_role;
create function public.bridge_require_migration(p_business uuid) returns void
language plpgsql stable set search_path = '' as $$
begin
  if not public.bridge_migration_enabled(p_business) then
    raise exception 'source_migration_disabled' using errcode='42501';
  end if;
end $$;
revoke all on function public.bridge_require_migration(uuid) from public,anon,authenticated;
grant execute on function public.bridge_require_migration(uuid) to service_role;

create table bridge_migration_companies (
 id uuid primary key default gen_random_uuid(),business_id uuid not null references businesses(id),
 provider text not null check(provider in ('tally','zoho_books')),native_namespace text not null,native_company_id text not null check(length(native_company_id) between 1 and 200),
 connection_id uuid not null,connection_scope text not null,head_capture uuid,cutover_at timestamptz,
 created_at timestamptz not null default now(),unique(business_id,provider,native_namespace,native_company_id),unique(business_id,id)
);
create table bridge_history_captures (
 id uuid primary key,business_id uuid not null,company_id uuid not null,source_run uuid,requested_by uuid not null references auth.users(id),
 status text not null default 'reading' check(status in ('reading','published','conflict')),manifest jsonb not null default '{}',
 created_at timestamptz not null default now(),published_at timestamptz,content_hash text,
 foreign key(business_id,company_id) references bridge_migration_companies(business_id,id),unique(business_id,company_id,id)
);
alter table bridge_migration_companies add foreign key(business_id,id,head_capture) references bridge_history_captures(business_id,company_id,id);
create table bridge_history_capture_rows (
 business_id uuid not null,company_id uuid not null,capture_id uuid not null,
 dataset text not null,native_type text not null,source_id text not null,record jsonb not null,content_hash text not null,
 primary key(capture_id,dataset,native_type,source_id),
 foreign key(business_id,company_id,capture_id) references bridge_history_captures(business_id,company_id,id)
);
create table bridge_history_documents (
 id uuid primary key default gen_random_uuid(),business_id uuid not null,company_id uuid not null,
 dataset text not null,native_type text not null,source_id text not null,current_capture uuid not null,
 name text not null,aliases text[] not null default '{}',kind text not null,source_version text not null,
 record jsonb not null,content_hash text not null,review_state text not null check(review_state in ('reference','needs_review')),
 first_seen_at timestamptz not null default now(),last_seen_at timestamptz not null default now(),
 foreign key(business_id,company_id,current_capture) references bridge_history_captures(business_id,company_id,id),
 unique(company_id,dataset,native_type,source_id),unique(business_id,company_id,id)
);
create index bridge_history_search on bridge_history_documents(business_id,company_id,kind,name,id);
create index bridge_history_native_id on bridge_history_documents(company_id,source_id,dataset);
create table bridge_history_versions (
 business_id uuid not null,company_id uuid not null,document_id uuid not null,capture_id uuid not null,
 source_version text not null,content_hash text not null,record jsonb not null,observed_at timestamptz not null default now(),
 primary key(document_id,capture_id),
 foreign key(business_id,company_id,document_id) references bridge_history_documents(business_id,company_id,id),
 foreign key(business_id,company_id,capture_id) references bridge_history_captures(business_id,company_id,id)
);
create table bridge_history_changes (
 id uuid primary key default gen_random_uuid(),business_id uuid not null,company_id uuid not null,document_id uuid not null,capture_id uuid not null,
 kind text not null,prior_hash text,new_hash text not null,state text not null check(state in ('reference','needs_review','resolved')),
 resolution text,resolved_by uuid references auth.users(id),resolved_at timestamptz,created_at timestamptz not null default now(),
 foreign key(business_id,company_id,document_id) references bridge_history_documents(business_id,company_id,id),
 foreign key(business_id,company_id,capture_id) references bridge_history_captures(business_id,company_id,id),unique(document_id,capture_id)
);
create index bridge_history_change_review on bridge_history_changes(business_id,company_id,state,created_at);

create function bridge_migration_owner(p_business uuid,p_actor uuid) returns void language plpgsql stable set search_path=public as $$
begin
 perform public.bridge_require_migration(p_business);
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin')) then raise exception 'migration_owner_required';end if;
end $$;
create function bridge_migration_scope(p_business uuid,p_company uuid) returns bridge_migration_companies
language plpgsql stable set search_path=public as $$
declare m bridge_migration_companies%rowtype;c erp_connections%rowtype;z accounting_connections%rowtype;
begin
 perform public.bridge_require_migration(p_business);
 select * into m from bridge_migration_companies where business_id=p_business and id=p_company;
 if m.id is null then raise exception 'migration_company_missing';end if;
 if m.provider='tally' then
  select * into c from erp_connections where business_id=p_business and id=m.connection_id;
  if m.native_namespace<>'tally' or c.id is null or c.provider<>'tally' or c.disconnected_at is not null or c.config->>'companyGuid' is distinct from m.native_company_id
    or bridge_connection_scope(c)::jsonb is distinct from m.connection_scope::jsonb then raise exception 'migration_company_scope_changed';end if;
 else
  select * into z from accounting_connections where business_id=p_business and id=m.connection_id;
  if m.native_namespace is distinct from z.api_domain or z.id is null or z.provider<>'zoho_books' or z.status<>'connected' or z.provider_organization_id is distinct from m.native_company_id
    or m.connection_scope is distinct from jsonb_build_array(z.provider,z.id,z.provider_organization_id,z.api_domain)::text then raise exception 'migration_company_scope_changed';end if;
 end if;
 return m;
end $$;
create function bridge_migration_request_scope(p_business uuid,p_company uuid,p_snapshot jsonb) returns boolean
language plpgsql stable set search_path=public as $$
declare m bridge_migration_companies%rowtype;
begin
 perform public.bridge_require_migration(p_business);
 m:=bridge_migration_scope(p_business,p_company);
 return p_snapshot->>'connectionId' is not distinct from m.connection_id::text and nullif(p_snapshot->>'connectionScope','')::jsonb is not distinct from m.connection_scope::jsonb;
end $$;
create function bridge_migration_company(p_business uuid,p_actor uuid,p_connection uuid,p_provider text) returns uuid
language plpgsql security definer set search_path=public as $$
declare native text;scope text;namespace text;result uuid;c erp_connections%rowtype;z accounting_connections%rowtype;
begin
 perform public.bridge_require_migration(p_business);
 perform bridge_migration_owner(p_business,p_actor);
 if p_provider='tally' then
  select * into c from erp_connections where id=p_connection and business_id=p_business and provider='tally' and disconnected_at is null;
  namespace:='tally';native:=c.config->>'companyGuid';scope:=bridge_connection_scope(c)::text;
  if native is null or c.config->>'expectedCompanyGuid' is not null and c.config->>'expectedCompanyGuid'<>native then raise exception 'migration_verified_company_required';end if;
 elsif p_provider='zoho_books' then
  select * into z from accounting_connections where id=p_connection and business_id=p_business and provider='zoho_books' and status='connected';
  namespace:=z.api_domain;native:=z.provider_organization_id;scope:=jsonb_build_array(z.provider,z.id,z.provider_organization_id,z.api_domain)::text;
 else raise exception 'migration_provider_unsupported';end if;
 if nullif(native,'') is null then raise exception 'migration_verified_company_required';end if;
 insert into bridge_migration_companies(business_id,provider,native_namespace,native_company_id,connection_id,connection_scope)
 values(p_business,p_provider,namespace,native,p_connection,scope)
 on conflict(business_id,provider,native_namespace,native_company_id) do update set connection_id=excluded.connection_id,connection_scope=excluded.connection_scope
 returning id into result;
 return result;
end $$;
-- Source completeness is independent of the old operational baseline's write reconciliation.
create view bridge_history_tally_sources with(security_invoker=true) as
 select distinct on(business_id,connection_id) business_id,connection_id,id run_id,status,created_at from bridge_shop_runs
 where status='approved' or status in ('ready','conflict') and report#>>'{sourceCapture,complete}'='true' and report#>>'{sourceCapture,version}'='1'
 order by business_id,connection_id,created_at desc;
revoke all on bridge_history_tally_sources from public,anon,authenticated;grant select on bridge_history_tally_sources to service_role;
create function bridge_history_tally_run_valid(p_business uuid,p_company uuid,p_run uuid) returns boolean
language sql stable set search_path=public as $$
 select exists(select 1 from bridge_migration_companies m join bridge_shop_runs r on r.business_id=m.business_id and r.connection_id=m.connection_id
  join bridge_history_tally_sources latest on latest.business_id=r.business_id and latest.connection_id=r.connection_id and latest.run_id=r.id
  where m.business_id=p_business and m.id=p_company and m.provider='tally' and r.id=p_run and r.connection_scope::jsonb=m.connection_scope::jsonb
  and ((r.status='approved' and exists(select 1 from bridge_shop_heads h where h.business_id=p_business and h.connection_id=r.connection_id and h.run_id=r.id))
   or r.status in ('ready','conflict') and r.report#>>'{sourceCapture,complete}'='true' and r.report#>>'{sourceCapture,version}'='1' and r.report#>>'{sourceCapture,companyGuid}'=m.native_company_id
    and not exists(select 1 from bridge_shop_tasks where run_id=r.id and status not in ('completed','split'))))
$$;
create function bridge_history_start(p_business uuid,p_actor uuid,p_company uuid,p_capture uuid,p_source_run uuid,p_manifest jsonb) returns uuid
language plpgsql security definer set search_path=public as $$
declare m bridge_migration_companies%rowtype;r bridge_history_captures%rowtype;
begin
 perform public.bridge_require_migration(p_business);
 perform bridge_migration_owner(p_business,p_actor);m:=bridge_migration_scope(p_business,p_company);
 if (p_manifest is null or jsonb_typeof(p_manifest)<>'object') then raise exception 'migration_manifest_required';end if;
 if m.provider='tally' and not bridge_history_tally_run_valid(p_business,m.id,p_source_run) then raise exception 'migration_current_capture_required';end if;
 insert into bridge_history_captures(id,business_id,company_id,source_run,requested_by,manifest)
 values(p_capture,p_business,p_company,p_source_run,p_actor,p_manifest) on conflict(id) do nothing;
 select * into r from bridge_history_captures where id=p_capture;
 if r.business_id<>p_business or r.company_id<>p_company or r.source_run is distinct from p_source_run or r.manifest<>p_manifest then raise exception 'migration_capture_identity_reused';end if;
 return r.id;
end $$;
create function bridge_history_stage(p_business uuid,p_actor uuid,p_capture uuid,p_records jsonb) returns void
language plpgsql security definer set search_path=public as $$
declare r bridge_history_captures%rowtype;v jsonb;h text;old bridge_history_capture_rows%rowtype;
begin
 perform public.bridge_require_migration(p_business);
 perform bridge_migration_owner(p_business,p_actor);
 select * into r from bridge_history_captures where id=p_capture and business_id=p_business for update;
 if not found then raise exception 'migration_capture_missing';end if;
 perform bridge_migration_scope(p_business,r.company_id);
 if (p_records is null or jsonb_typeof(p_records)<>'array') or jsonb_array_length(p_records)>500 then raise exception 'migration_page_invalid';end if;
 for v in select value from jsonb_array_elements(p_records) loop
  if nullif(v->>'sourceId','') is null or nullif(v->>'nativeType','') is null or nullif(v->>'dataset','') is null or nullif(v->>'name','') is null
   or nullif(v->>'version','') is null or jsonb_typeof(v->'payload')<>'object' or v->>'identityQuality' not in ('native','composite')
   or jsonb_typeof(v->'links')<>'array' or jsonb_typeof(v->'unavailable')<>'array' then raise exception 'migration_native_identity_required';end if;
  h:=encode(sha256(convert_to(v::text,'UTF8')),'hex');
  select * into old from bridge_history_capture_rows where capture_id=r.id and dataset=v->>'dataset' and native_type=v->>'nativeType' and source_id=v->>'sourceId';
  if found then
   if old.content_hash<>h then raise exception 'migration_page_replay_conflict';end if;
  else
   if r.status<>'reading' then raise exception 'migration_capture_sealed';end if;
   insert into bridge_history_capture_rows values(p_business,r.company_id,r.id,v->>'dataset',v->>'nativeType',v->>'sourceId',v,h);
  end if;
 end loop;
end $$;

create function bridge_history_publish(p_business uuid,p_actor uuid,p_capture uuid) returns jsonb
language plpgsql security definer set search_path=public as $$
declare r bridge_history_captures%rowtype;m bridge_migration_companies%rowtype;s bridge_history_capture_rows%rowtype;d bridge_history_documents%rowtype;
 k text;review_decision text;doc uuid;counted int;expected int;v jsonb;entry record;prior_hash text;
begin
 perform public.bridge_require_migration(p_business);
 perform bridge_migration_owner(p_business,p_actor);
 select * into r from bridge_history_captures where id=p_capture and business_id=p_business for update;
 if not found then raise exception 'migration_capture_missing';end if;
 select * into m from bridge_migration_companies where id=r.company_id and business_id=p_business for update;
 perform bridge_migration_scope(p_business,m.id);
 if r.status='published' then return jsonb_build_object('captureId',r.id,'replayed',true);end if;
 if r.status<>'reading' then raise exception 'migration_capture_conflict_needs_new_read';end if;
 if m.provider='tally' and not bridge_history_tally_run_valid(p_business,m.id,r.source_run) then raise exception 'migration_current_capture_required';end if;
 if m.head_capture is not null and exists(select 1 from bridge_history_captures where id=m.head_capture and created_at>r.created_at) then raise exception 'migration_capture_superseded';end if;
 if r.manifest->'counts' is null or jsonb_typeof(r.manifest->'counts')<>'object' then raise exception 'migration_manifest_counts_required';end if;
 for entry in select key,value from jsonb_each_text(r.manifest->'counts') loop
  select count(*) into counted from bridge_history_capture_rows where capture_id=r.id and dataset=entry.key;
  if counted<>entry.value::int then raise exception 'migration_capture_incomplete';end if;
 end loop;
 select coalesce(sum(value::int),0) into expected from jsonb_each_text(r.manifest->'counts');
 if expected<>(select count(*) from bridge_history_capture_rows where capture_id=r.id) then raise exception 'migration_capture_incomplete';end if;
 for s in select * from bridge_history_capture_rows where capture_id=r.id order by dataset,native_type,source_id loop
  v:=s.record;d:=null;prior_hash:=null;
  select * into d from bridge_history_documents where company_id=m.id and dataset=s.dataset and native_type=s.native_type and source_id=s.source_id for update;
  prior_hash:=d.content_hash;
  if d.id is not null and d.content_hash=s.content_hash then k:='unchanged';
  elsif coalesce((v->>'cancelled')::boolean,false) then k:='cancelled';
  elsif v->>'origin'='threadflo_verified' then k:='threadflo_echo';
  elsif m.provider='tally' and s.dataset='vouchers' and exists(select 1 from bridge_history_documents where company_id=m.id and dataset=s.dataset and source_id=s.source_id and native_type<>s.native_type) then k:='identity_ambiguity';
  elsif d.id is not null then
   if (d.record-'name'-'version'-'payload')=(v-'name'-'version'-'payload') and ((d.record->'payload')-'NAME'-'@_NAME'-'ALTERID')=((v->'payload')-'NAME'-'@_NAME'-'ALTERID') then k:='rename';
   elsif s.dataset in ('items','batches','godowns') then k:='stock_drift';else k:='accounting_change';end if;
  elsif m.cutover_at is null then k:='new_history';
  elsif v->>'kind'='credit' and ((v->'payload')?'ALLINVENTORYENTRIES.LIST' or (v->'payload')?'INVENTORYENTRIES.LIST' or (v->'payload')?'line_items') then k:=case when nullif(v->>'date','')::date<(m.cutover_at at time zone 'Asia/Kolkata')::date then 'new_backdated' else 'post_cutover_operation' end;
  elsif v->>'kind' in ('receipt','payment','credit') then k:='external_payment';
  elsif v->>'kind' in ('invoice','purchase','sales_order','purchase_order','job_work','stock_movement','unknown') then
   k:=case when nullif(v->>'date','')::date<(m.cutover_at at time zone 'Asia/Kolkata')::date then 'new_backdated' else 'post_cutover_operation' end;
  elsif s.dataset in ('items','batches','godowns') then k:='stock_drift';else k:='new_history';end if;
  review_decision:=case when k in ('unchanged','rename','new_history','threadflo_echo') then 'reference' else 'needs_review' end;
  if d.id is null then
   insert into bridge_history_documents(business_id,company_id,dataset,native_type,source_id,current_capture,name,kind,source_version,record,content_hash,review_state)
   values(p_business,m.id,s.dataset,s.native_type,s.source_id,r.id,v->>'name',v->>'kind',v->>'version',v,s.content_hash,review_decision) returning id into doc;
  else
   doc:=d.id;
   update bridge_history_documents set current_capture=r.id,name=v->>'name',aliases=case when name<>v->>'name' then array(select distinct unnest(aliases||array[name])) else aliases end,
    source_version=v->>'version',record=v,content_hash=s.content_hash,last_seen_at=now(),
    review_state=case when review_decision='needs_review' or exists(select 1 from bridge_history_changes where document_id=doc and state='needs_review') then 'needs_review' else 'reference' end where id=doc;
  end if;
  insert into bridge_history_versions(business_id,company_id,document_id,capture_id,source_version,content_hash,record)
   values(p_business,m.id,doc,r.id,v->>'version',s.content_hash,v);
  if k<>'unchanged' then insert into bridge_history_changes(business_id,company_id,document_id,capture_id,kind,prior_hash,new_hash,state)
   values(p_business,m.id,doc,r.id,k,prior_hash,s.content_hash,review_decision);end if;
 end loop;
 -- Absence is evidence of an incomplete/deleted source record, never permission to delete live operations.
 insert into bridge_history_changes(business_id,company_id,document_id,capture_id,kind,prior_hash,new_hash,state)
 select p_business,m.id,missing.id,r.id,'missing_source',missing.content_hash,missing.content_hash,'needs_review' from bridge_history_documents missing
 where missing.company_id=m.id and not exists(select 1 from bridge_history_capture_rows observed where observed.capture_id=r.id and observed.dataset=missing.dataset and observed.native_type=missing.native_type and observed.source_id=missing.source_id);
 update bridge_history_documents reviewed set review_state='needs_review' where reviewed.company_id=m.id and exists(select 1 from bridge_history_changes ch where ch.document_id=reviewed.id and ch.state='needs_review');
 update bridge_history_captures set status='published',published_at=now(),content_hash=(select encode(sha256(convert_to(coalesce(string_agg(content_hash,'' order by dataset,native_type,source_id),''),'UTF8')),'hex') from bridge_history_capture_rows where capture_id=r.id) where id=r.id;
 update bridge_migration_companies set head_capture=r.id where id=m.id;
 return jsonb_build_object('captureId',r.id,'count',expected,'replayed',false);
end $$;

-- Harden the old API too: no caller can bypass review by choosing the legacy RPC.
alter function bridge_import_shop_master(uuid,uuid,uuid,text,text,text,uuid,uuid) rename to bridge_import_shop_master_pre_brg007;
revoke all on function bridge_import_shop_master_pre_brg007(uuid,uuid,uuid,text,text,text,uuid,uuid) from public,anon,authenticated,service_role;
create function bridge_import_shop_master(p_business uuid,p_run uuid,p_actor uuid,p_dataset text,p_source text,p_kind text,p_target uuid,p_entity uuid)
returns uuid language plpgsql security definer set search_path=public as $$
begin
 if not bridge_migration_enabled(p_business) then
   return bridge_import_shop_master_pre_brg007(p_business,p_run,p_actor,p_dataset,p_source,p_kind,p_target,p_entity);
 end if;
 perform bridge_migration_owner(p_business,p_actor);
 if not exists(select 1 from bridge_shop_heads h join bridge_shop_runs r on r.id=h.run_id where r.id=p_run and r.business_id=p_business and r.connection_id=h.connection_id) then raise exception 'shop_baseline_superseded';end if;
 if p_kind='product' and p_target is null then raise exception 'shop_item_classification_and_existing_master_required';end if;
 return bridge_import_shop_master_pre_brg007(p_business,p_run,p_actor,p_dataset,p_source,p_kind,p_target,p_entity);
end $$;

do $$ declare t text;f record;begin
 foreach t in array array['bridge_migration_companies','bridge_history_captures','bridge_history_capture_rows','bridge_history_documents','bridge_history_versions','bridge_history_changes'] loop
  execute format('alter table %I enable row level security',t);execute format('revoke all on %I from public,anon,authenticated',t);execute format('grant all on %I to service_role',t);
 end loop;
 for f in select oid::regprocedure signature from pg_proc where pronamespace='public'::regnamespace and proname in ('bridge_migration_request_scope','bridge_history_tally_run_valid','bridge_migration_owner','bridge_migration_scope','bridge_migration_company','bridge_history_start','bridge_history_stage','bridge_history_publish','bridge_import_shop_master') loop
  execute format('revoke all on function %s from public,anon,authenticated',f.signature);execute format('grant execute on function %s to service_role',f.signature);
 end loop;
end $$;
commit;
