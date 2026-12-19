-- Dedicated research database only. The database owner is the independent authority.
do $$ begin
  if not exists (select from pg_roles where rolname = 'research_bridge_verifier') then
    create role research_bridge_verifier nologin nosuperuser nocreatedb nocreaterole nobypassrls noreplication;
  end if;
end $$;
grant usage on schema research to research_bridge_verifier;

-- A trusted release operator provisions unique login credentials for an attested immutable
-- deployment. Runtime login names, build digests and evidence cannot be registered by runtimes.
create table research.trial_deployments (
  id uuid primary key default gen_random_uuid(),
  environment_id text not null check (environment_id ~ '^[a-z0-9-]{3,80}$'),
  build_digest text not null check (build_digest ~ '^sha256:[0-9a-f]{64}$'),
  worker_login name not null unique,
  verifier_login name unique check (verifier_login <> worker_login),
  attestation_reference text not null check (length(btrim(attestation_reference)) between 1 and 500),
  attested_at timestamptz not null,
  expires_at timestamptz not null check (expires_at > attested_at),
  revoked_at timestamptz,
  unique (id, environment_id, build_digest)
);
create table research.trial_provider_approvals (
  id uuid primary key default gen_random_uuid(),
  deployment_id uuid not null,
  environment_id text not null,
  build_digest text not null,
  foreign key (deployment_id, environment_id, build_digest) references research.trial_deployments(id, environment_id, build_digest),
  tenant_id uuid not null references research.tenants(id) on delete cascade,
  provider text not null check (provider = 'tally.bridge' or provider ~ '^zoho[.]books[.](in|com|eu|au|jp|ca|sa|ae)$'),
  approval_reference text not null,
  adapter_version text not null,
  external_account_id text not null check (length(btrim(external_account_id)) between 1 and 100),
  provider_origin text not null check (provider_origin ~ '^https://[a-z0-9.-]+$'),
  identity_origin text check (identity_origin ~ '^https://[a-z0-9.-]+$'),
  datasets text[] not null check (cardinality(datasets) > 0),
  collection_start date,
  collection_end date,
  expires_at timestamptz not null,
  enroll_until timestamptz check (enroll_until <= expires_at),
  revoked_at timestamptz,
  research_connection_id uuid references research.connections(id) on delete cascade,
  erp_connection_id uuid,
  device_id uuid,
  company_guid text check (company_guid ~ '^[A-Za-z0-9-]{1,100}$'),
  tally_as_of date,
  check ((collection_start is null and collection_end is null) or
         (collection_start is not null and collection_end is not null and collection_start <= collection_end)),
  check ((provider = 'tally.bridge' and research_connection_id is not null and erp_connection_id is not null and device_id is not null
          and company_guid is not null and company_guid = external_account_id and tally_as_of is not null and tally_as_of >= date '1900-01-01'
          and identity_origin is null and enroll_until is null and collection_start is null)
      or (provider <> 'tally.bridge' and erp_connection_id is null and device_id is null and company_guid is null and tally_as_of is null
          and identity_origin is not null and external_account_id ~ '^[0-9]{1,30}$'))
);
create unique index trial_one_active_provider_scope on research.trial_provider_approvals
  (deployment_id, tenant_id, provider, approval_reference) where revoked_at is null;

-- Existing jobs retain their approval ID. A changed target or window needs a new ID;
-- filling a Zoho connection after verified enrollment is the one permitted binding transition.
create function research.preserve_trial_scope() returns trigger
language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if (to_jsonb(new) - array['revoked_at','expires_at','research_connection_id']) <>
     (to_jsonb(old) - array['revoked_at','expires_at','research_connection_id'])
     or (new.research_connection_id is distinct from old.research_connection_id
          and (old.provider='tally.bridge' or old.research_connection_id is not null or new.research_connection_id is null))
     or (old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at)
     or new.expires_at > old.expires_at
  then raise exception 'replace the revoked first-trial approval to change its scope' using errcode='42501';
  end if;
  if new.research_connection_id is distinct from old.research_connection_id and not exists (
    select from research.connections c where c.id=new.research_connection_id and c.tenant_id=new.tenant_id
      and c.provider=new.provider and c.external_account_id=new.external_account_id and c.adapter_version=new.adapter_version
      and c.status='active' and c.granted_permissions=array['ZohoBooks.settings.READ'])
  then raise exception 'the approved Zoho identity enrollment was not confirmed' using errcode='42501';
  end if;
  return new;
end $$;
create trigger preserve_trial_scope before update on research.trial_provider_approvals
  for each row execute function research.preserve_trial_scope();
create table research.tally_invocation_proofs (
  digest text primary key check (digest ~ '^[0-9a-f]{64}$'),
  request_hash text not null check (request_hash ~ '^[0-9a-f]{64}$'),
  approval_id uuid not null references research.trial_provider_approvals(id) on delete cascade,
  binding jsonb not null,
  lease uuid not null,
  expires_at timestamptz not null
);
create index tally_invocation_proofs_expiry on research.tally_invocation_proofs(expires_at);

alter table research.trial_deployments enable row level security;
alter table research.trial_provider_approvals enable row level security;
alter table research.tally_invocation_proofs enable row level security;
revoke all on research.trial_deployments, research.trial_provider_approvals, research.tally_invocation_proofs
  from public, research_app, research_worker, research_identity_broker, research_bridge_verifier;

alter table research.import_runs add column intent_credential_epoch int;

-- Only a transaction activated by the independent browser identity broker may create
-- live provider intent. A collector's research.actor setting cannot create such intent.
create function research.capture_trial_intent() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare provider_id text;
begin
  if tg_table_name='import_runs' then
    select c.provider,c.credential_epoch into provider_id,new.intent_credential_epoch
      from research.connections c where c.id=new.connection_id and c.tenant_id=new.tenant_id;
  else
    provider_id := new.provider;
    if new.kind='revoke' then return new; end if;
  end if;
  if (provider_id='tally.bridge' or provider_id like 'zoho.books.%')
    and not exists (select from research.store_meta where key='fixture_identity')
    and not exists (select from pg_namespace n where n.nspname='research' and pg_has_role(session_user,n.nspowner,'MEMBER'))
    and not exists (select from research.actor_transactions a where a.transaction_id=pg_current_xact_id_if_assigned()
      and a.backend_id=pg_backend_pid() and a.researcher_id=new.requested_by and a.expires_at > statement_timestamp())
  then raise exception 'research provider intent requires a verified researcher' using errcode='42501';
  end if;
  return new;
end $$;
revoke all on function research.capture_trial_intent() from public;
create trigger capture_trial_run before insert on research.import_runs
  for each row execute function research.capture_trial_intent();
create trigger capture_trial_operation before insert on research.connection_ops
  for each row execute function research.capture_trial_intent();

revoke update on research.datasets from research_app;
grant update (descriptor,last_run_id,last_complete_run_id,last_complete_at,sync_token) on research.datasets to research_app;

-- The worker may checkpoint a run, but cannot revise the subject, account, dataset, or request window.
-- Checkpoint-owned metadata can still be added to params.
create function research.preserve_import_intent() returns trigger
language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if (new.requested_by, new.tenant_id, new.connection_id, new.dataset_id, new.mode, new.intent_credential_epoch, new.params - 'checkpoint_sync_token')
     is distinct from (old.requested_by, old.tenant_id, old.connection_id, old.dataset_id, old.mode, old.intent_credential_epoch, old.params - 'checkpoint_sync_token') then
    raise exception 'research collection intent is immutable' using errcode='42501';
  end if;
  return new;
end $$;
create trigger preserve_import_intent before update on research.import_runs
  for each row execute function research.preserve_import_intent();

create function research.active_trial(t uuid, p text, ref text, version text, verifier boolean)
returns setof research.trial_provider_approvals
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select a.* from research.trial_provider_approvals a
  join research.trial_deployments d on d.id=a.deployment_id
  where a.tenant_id=t and a.provider=p and a.approval_reference=ref and a.adapter_version=version
    and a.revoked_at is null and a.expires_at > statement_timestamp()
    and d.revoked_at is null and d.attested_at <= statement_timestamp() and d.expires_at > statement_timestamp()
    and (case when verifier then d.verifier_login else d.worker_login end)=session_user
    and not exists (select from research.store_meta where key='fixture_identity')
    and exists (select from research.store_meta where key='live_authorization' and value=ref)
    and research.live_provider_approved(t,p,ref,version)
$$;

create function research.trial_worker_policy(t uuid, p text, ref text, version text)
returns table(account_id text, origin text, auth_origin text, datasets text[], start_date text, end_date text,
              enrollment_open boolean, connection_id uuid)
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select external_account_id, provider_origin, identity_origin, datasets, collection_start::text, collection_end::text,
         coalesce(enroll_until > statement_timestamp(), false), research_connection_id
    from research.active_trial(t,p,ref,version,false)
$$;

-- A worker proof requires the *current* lease. Device checks may finish an already accepted
-- job while the durable collection is explicitly parked waiting for its asynchronous result.
create function research.tally_intent(kind text, idem uuid, tok uuid, aid uuid)
returns table(binding jsonb, dataset text, expires_at timestamptz, as_of text, allowed_datasets text[])
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  with intent as (
    select r.tenant_id, r.connection_id, r.requested_by, 'import' as scope, d.dataset_key, r.lease_expires_at as intent_expiry, r.intent_credential_epoch as intent_epoch
    from research.import_runs r
    join research.datasets d on d.id=r.dataset_id and d.connection_id=r.connection_id and d.tenant_id=r.tenant_id
    where kind='collection' and r.id=idem and r.mode='full' and not r.cancel_requested
      and ((r.status='running' and r.lease_expires_at > statement_timestamp() and (tok is null or r.lease_token=tok))
           or (tok is null and r.status='queued' and r.pending_since > statement_timestamp()-interval '30 minutes' and r.pending_cursor is not null))
    union all
    select o.tenant_id, o.connection_id, o.requested_by, o.required_scope, null, least(o.expires_at,o.lease_expires_at), o.connection_epoch
    from research.connection_ops o
    where kind='connection_operation' and o.id=idem and o.provider='tally.bridge' and o.kind='health' and o.status='running'
      and o.expires_at > statement_timestamp() and o.lease_expires_at > statement_timestamp() and (tok is null or o.lease_token=tok)
  )
  select jsonb_build_object('actorId',i.requested_by,'tenantId',i.tenant_id,'businessId',t.operational_business_id,
         'provider',c.provider,'intentId',idem,'intentKind',kind,'connectionId',c.id,'credentialEpoch',c.credential_epoch,
         'approvalId',a.id,'erpConnectionId',a.erp_connection_id,'deviceId',a.device_id,'companyGuid',a.company_guid),
    i.dataset_key, least(i.intent_expiry,a.expires_at,g.expires_at,t.consent_expires_at,(t.retention_until+1)::timestamptz,d.expires_at), a.tally_as_of::text, a.datasets
  from intent i
  join research.connections c on c.id=i.connection_id and c.tenant_id=i.tenant_id and c.provider='tally.bridge' and c.status='active'
    and c.credential_epoch=i.intent_epoch
  join research.trial_provider_approvals a on a.id=aid and a.research_connection_id=c.id and a.tenant_id=c.tenant_id
    and a.provider=c.provider and a.adapter_version=c.adapter_version and a.external_account_id=c.external_account_id
  join research.trial_deployments d on d.id=a.deployment_id
  join research.tenants t on t.id=i.tenant_id and t.operational_business_id ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
  join research.grants g on g.tenant_id=i.tenant_id and g.researcher_id=i.requested_by
    and i.scope=any(g.scopes) and g.revoked_at is null and (g.expires_at is null or g.expires_at > statement_timestamp())
  join research.researchers s on s.id=i.requested_by and s.disabled_at is null
  where (i.dataset_key is null or i.dataset_key=any(a.datasets))
    and exists (select from research.active_trial(a.tenant_id,a.provider,a.approval_reference,a.adapter_version,session_user=d.verifier_login) available where available.id=a.id)
$$;

create function research.issue_tally_invocation(kind text, idem uuid, tok uuid, ref text, origin text,
  request jsonb, nonce_hash text)
returns boolean language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare policy record; selected record; action text := request->>'action'; ds text := request->'payload'->>'dataset';
begin
  if tok is null or action is null or action not in ('describe','submit','status') then return false; end if;
  select a.id into policy
    from research.trial_provider_approvals a join research.trial_deployments d on d.id=a.deployment_id and d.worker_login=session_user
    where a.provider='tally.bridge' and a.approval_reference=ref and a.provider_origin=origin and a.revoked_at is null
    and a.research_connection_id=case when kind='collection'
      then (select connection_id from research.import_runs where id=idem)
      else (select connection_id from research.connection_ops where id=idem) end;
  if not found then return false; end if;
  select * into selected from research.tally_intent(kind,idem,tok,policy.id);
  if not found or request->'ref' is distinct from jsonb_build_object(
      'erpConnectionId',selected.binding->'erpConnectionId','deviceId',selected.binding->'deviceId','companyGuid',selected.binding->'companyGuid')
    then return false; end if;
  if action <> 'describe' then
    if (request->'payload'->>'asOf') is distinct from selected.as_of
      or request->>'kind' is null or ds is null then return false; end if;
    if selected.dataset is null then
      if request->>'kind' <> 'tally.company_info' or ds <> 'company' then return false; end if;
    elsif request->>'kind' not in ('tally.read_collection','tally.read_summary') or not (ds=any(selected.allowed_datasets))
      or not (ds=selected.dataset or (selected.dataset='bills' and ds='ledgers') or (selected.dataset='batches' and ds='items')) then return false;
    end if;
  end if;
  delete from research.tally_invocation_proofs where expires_at <= statement_timestamp();
  insert into research.tally_invocation_proofs(digest,request_hash,approval_id,binding,lease,expires_at)
    values (nonce_hash,encode(sha256(convert_to(request::text,'UTF8')),'hex'),policy.id,selected.binding,tok,least(selected.expires_at,statement_timestamp()+interval '20 seconds'));
  return true;
end $$;

-- A one-shot delete is committed by the verifier before handing a binding to Bridge.
create function research.consume_tally_invocation(nonce_hash text, request jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare proof research.tally_invocation_proofs; current_binding jsonb;
begin
  delete from research.tally_invocation_proofs p using research.trial_provider_approvals a, research.trial_deployments d
    where p.digest=nonce_hash and p.approval_id=a.id and d.id=a.deployment_id and d.verifier_login=session_user
    returning p.* into proof;
  if not found or proof.expires_at <= statement_timestamp() or proof.request_hash is distinct from encode(sha256(convert_to(request::text,'UTF8')),'hex') then return null; end if;
  select binding into current_binding from research.tally_intent(proof.binding->>'intentKind',(proof.binding->>'intentId')::uuid,proof.lease,proof.approval_id);
  if current_binding is distinct from proof.binding then return null; end if;
  return current_binding;
end $$;

create function research.tally_invocation_current(b jsonb)
returns boolean language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select from research.tally_intent(b->>'intentKind',(b->>'intentId')::uuid,null,(b->>'approvalId')::uuid) i
    join research.trial_provider_approvals a on a.id=(i.binding->>'approvalId')::uuid
    join research.trial_deployments d on d.id=a.deployment_id and d.verifier_login=session_user
    where i.binding=b)
$$;

create function research.tally_verifier_ready(ref text)
returns boolean language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (select from pg_roles r where r.rolname=session_user and not (r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb)
    and pg_has_role(r.oid,'research_bridge_verifier','MEMBER')
    and not pg_has_role(r.oid,'research_app','MEMBER') and not pg_has_role(r.oid,'research_identity_broker','MEMBER')
    and not exists (select from pg_namespace n where n.nspname='research' and pg_has_role(r.oid,n.nspowner,'MEMBER'))
    and not exists (select from pg_auth_members m where m.member=r.oid and m.admin_option))
  and exists (select from research.trial_provider_approvals a
    cross join lateral research.active_trial(a.tenant_id,a.provider,a.approval_reference,a.adapter_version,true) active
    where a.provider='tally.bridge' and a.approval_reference=ref and active.id=a.id)
$$;

revoke all on function research.active_trial(uuid,text,text,text,boolean), research.trial_worker_policy(uuid,text,text,text),
  research.tally_intent(text,uuid,uuid,uuid), research.issue_tally_invocation(text,uuid,uuid,text,text,jsonb,text),
  research.consume_tally_invocation(text,jsonb), research.tally_invocation_current(jsonb), research.tally_verifier_ready(text)
  from public;
grant execute on function research.trial_worker_policy(uuid,text,text,text), research.issue_tally_invocation(text,uuid,uuid,text,text,jsonb,text) to research_worker;
grant execute on function research.consume_tally_invocation(text,jsonb), research.tally_invocation_current(jsonb), research.tally_verifier_ready(text) to research_bridge_verifier;

update research.store_meta set value='13' where key='schema_version';
