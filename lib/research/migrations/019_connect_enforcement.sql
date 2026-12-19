-- Connect enforcement. Replaces the 1.1 checks from 018. Research mode still skips merchant consent.
-- Contract 1.2. Apply only to a dedicated research or Connect database.

insert into research.store_meta(key, value) values ('connect_provider_run_cap', '2')
on conflict (key) do nothing;

alter table research.merchant_consents add column if not exists purged_at timestamptz;
alter table research.sync_schedules add column if not exists last_skip text;
alter table research.evidence_outbox add column if not exists suppressed_at timestamptz;

alter table research.evidence_outbox drop constraint if exists evidence_outbox_event_type_check;
alter table research.evidence_outbox add constraint evidence_outbox_event_type_check
  check (event_type in ('observation','deletion','revocation','tenant_purge','privacy_purge'));

create table if not exists research.privacy_tombstones(
  tenant_id uuid primary key,
  purged_at timestamptz not null default now()
);

-- Newest consent wins, including a revoked one. An older broader consent does not stay in force.
create or replace function research.governing_consent(p_tenant uuid, p_provider text, p_account text, p_connection uuid)
returns setof research.merchant_consents
language sql stable security definer set search_path = research, pg_temp as $$
  select * from research.merchant_consents c
   where c.tenant_id = p_tenant and c.provider = p_provider
     and p_account is not null and c.account_id = p_account
     and (c.connection_id is null or p_connection is null or c.connection_id = p_connection)
   order by c.granted_at desc
   limit 1
$$;

drop function if exists research.collection_consent_ok(uuid, uuid, text, text, text);
create function research.collection_consent_ok(p_tenant uuid, p_connection uuid, p_dataset text, p_since text, p_until text, p_bound boolean default true) returns boolean
language plpgsql stable security definer set search_path = research, pg_temp as $$
declare c research.merchant_consents%rowtype; conn research.connections%rowtype; declared text[]; bound_id text;
begin
  if research.integration_environment() <> 'connect' then return true; end if;
  select * into conn from research.connections where id = p_connection and tenant_id = p_tenant;
  if not found then return false; end if;
  select * into c from research.governing_consent(p_tenant, conn.provider, conn.external_account_id, p_connection);
  if not found or c.revoked_at is not null or c.purged_at is not null then return false; end if;
  if c.expires_at is not null and c.expires_at <= statement_timestamp() then return false; end if;
  if c.retention_until < current_date then return false; end if;
  if c.cross_tenant_use or c.model_training then return false; end if;
  select operational_business_id into bound_id from research.tenants where id = p_tenant;
  if bound_id is distinct from c.business_id then return false; end if;
  if cardinality(c.datasets) = 0 or not (p_dataset = any(c.datasets)) then return false; end if;
  select coalesce(array_agg(elem->>'capability'), '{}') into declared
    from research.datasets d, lateral jsonb_array_elements(coalesce(d.descriptor->'businessCapabilities', '[]'::jsonb)) elem
   where d.connection_id = p_connection and d.dataset_key = p_dataset;
  if declared is null or cardinality(c.capabilities) = 0 or cardinality(declared) = 0 or not (c.capabilities && declared) then return false; end if;
  if p_bound then
    if p_since is not null and btrim(p_since) <> '' and left(p_since, 10) !~ '^\d{4}-\d{2}-\d{2}$' then return false; end if;
    if p_until is not null and btrim(p_until) <> '' and left(p_until, 10) !~ '^\d{4}-\d{2}-\d{2}$' then return false; end if;
    if c.history_start is not null and (p_since is null or btrim(p_since) = '' or left(p_since, 10) !~ '^\d{4}-\d{2}-\d{2}$' or left(p_since, 10) < c.history_start::text) then return false; end if;
    if c.history_end is not null and (p_until is null or btrim(p_until) = '' or left(p_until, 10) !~ '^\d{4}-\d{2}-\d{2}$' or left(p_until, 10) > c.history_end::text) then return false; end if;
  end if;
  return true;
end $$;

drop function if exists research.connection_consent_ok(uuid, text);
create function research.connection_consent_ok(p_tenant uuid, p_provider text, p_account text) returns boolean
language plpgsql stable security definer set search_path = research, pg_temp as $$
declare c research.merchant_consents%rowtype; bound_id text;
begin
  if research.integration_environment() <> 'connect' then return true; end if;
  if p_account is null or btrim(p_account) = '' then return false; end if;
  select * into c from research.governing_consent(p_tenant, p_provider, p_account, null);
  if not found or c.revoked_at is not null or c.purged_at is not null then return false; end if;
  if c.expires_at is not null and c.expires_at <= statement_timestamp() then return false; end if;
  if c.retention_until < current_date then return false; end if;
  if c.cross_tenant_use or c.model_training then return false; end if;
  select operational_business_id into bound_id from research.tenants where id = p_tenant;
  if bound_id is distinct from c.business_id then return false; end if;
  if cardinality(c.datasets) = 0 or cardinality(c.capabilities) = 0 then return false; end if;
  return true;
end $$;

create or replace function research.assert_evidence_envelope(env jsonb) returns void
language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
begin
  if env->>'contractVersion' <> '1.2' or env->>'schemaVersion' <> '1.2' then
    raise exception 'evidence contract must be 1.2' using errcode = '22023';
  end if;
  if env->>'event' not in ('observation','deletion','revocation','tenant_purge','privacy_purge') then
    raise exception 'unknown evidence event' using errcode = '22023';
  end if;
  if coalesce(length(env->>'deliveryId'), 0) < 8 or env->>'chronology' <> 'sourceUpdatedAt,versionNo,observedAt' then
    raise exception 'evidence identity or chronology is invalid' using errcode = '22023';
  end if;
  if coalesce(env->>'modelTraining', 'false') <> 'false' then
    raise exception 'model training is not a delivery mode' using errcode = '22023';
  end if;
  if env->>'event' = 'privacy_purge' then
    if env->>'nativeId' is not null or env->>'objectType' is not null then
      raise exception 'a consent privacy purge keeps no native identity' using errcode = '22023';
    end if;
    if env->>'businessId' is null or env->>'consentId' is null then
      raise exception 'a consent privacy purge names the business and consent' using errcode = '22023';
    end if;
    return;
  end if;
  if env->>'event' = 'tenant_purge' then
    if env->>'nativeId' is not null or env->>'objectType' is not null or env->>'providerAccountId' is not null then
      raise exception 'a tenant purge keeps no account or native identity' using errcode = '22023';
    end if;
    if not (env ? 'businessId') then
      raise exception 'a tenant purge copies the business id before the tenant row is deleted' using errcode = '22023';
    end if;
    return;
  end if;
  if env->>'event' in ('observation','deletion') then
    if env->>'objectType' is null or env->>'nativeId' is null or env->>'recordId' is null or env->>'versionId' is null
       or env->>'payloadHash' is null or env->>'evidenceClass' is null
       or jsonb_typeof(env->'synthetic') <> 'boolean' or not (env ? 'sourceUpdatedAt')
       or env->>'identityScope' not in ('account','dataset','parent') then
      raise exception 'evidence identity is incomplete' using errcode = '22023';
    end if;
    if env->>'evidenceClass' = 'provider' and env->>'verifiedProvider' <> 'true' then
      raise exception 'provider evidence must be verified' using errcode = '22023';
    end if;
    if env->>'evidenceClass' <> 'provider' and env->>'verifiedProvider' = 'true' then
      raise exception 'only provider-origin evidence is verified' using errcode = '22023';
    end if;
    if env->>'synthetic' = 'true' and env->>'verifiedProvider' = 'true' then
      raise exception 'synthetic evidence is not verified provider evidence' using errcode = '22023';
    end if;
  end if;
  if env->>'event' = 'observation' then
    if jsonb_typeof(env->'versionNo') <> 'number' or env->>'observationId' is null or env->>'runId' is null then
      raise exception 'observation envelope is incomplete' using errcode = '22023';
    end if;
  end if;
  if env->>'event' = 'deletion' and env->>'sourceState' not in ('deleted','cancelled') then
    raise exception 'deletion sourceState is deleted or cancelled' using errcode = '22023';
  end if;
  if env->>'event' = 'revocation' and env->>'consentId' is null then
    raise exception 'revocation requires consentId' using errcode = '22023';
  end if;
end $$;

create or replace function research.enqueue_observation_evidence() returns trigger
language plpgsql security definer set search_path = research, pg_temp as $$
declare env jsonb; class text;
begin
  if research.integration_environment() = 'connect'
     and not research.collection_consent_ok(new.tenant_id, (select connection_id from research.source_records where id = new.record_id),
       (select d.dataset_key from research.datasets d join research.source_records r on r.dataset_id = d.id where r.id = new.record_id),
       (select params->>'since' from research.import_runs where id = new.run_id),
       (select params->>'until' from research.import_runs where id = new.run_id)) then
    raise exception 'consent_revoked' using errcode = '42501';
  end if;
  select case
      when c.provider like 'synthetic.%' then 'synthetic'
      when c.provider = 'file.upload' and v.provenance->>'evidence_class' in ('uploaded','manual','provider_report') then v.provenance->>'evidence_class'
      when c.provider = 'file.upload' then 'uploaded'
      else 'provider' end
    into class
  from research.record_versions v
  join research.source_records r on r.id = v.record_id
  join research.connections c on c.id = r.connection_id
  where v.id = new.version_id;
  select jsonb_strip_nulls(jsonb_build_object(
    'contractVersion','1.2','schemaVersion','1.2','event','observation',
    'deliveryId','observation:' || new.id::text,
    'tenantId', new.tenant_id, 'businessId', t.operational_business_id,
    'connectionId', c.id, 'provider', c.provider, 'providerAccountId', c.external_account_id,
    'datasetKey', d.dataset_key, 'objectType', r.object_type, 'nativeId', r.external_id,
    'identityScope', d.descriptor #>> '{identity,scope}',
    'parentKey', coalesce(v.provenance->>'parentGuid', v.provenance->>'parentKey', v.provenance->>'parentId', v.provenance->>'qrId', v.provenance->>'parent_id'),
    'recordId', r.id, 'versionId', v.id, 'versionNo', v.version_no, 'payloadHash', v.payload_hash, 'sourceVersion', v.source_version,
    'observationId', new.id, 'sourceCreatedAt', v.source_created_at,
    'observedAt', new.observed_at, 'runId', new.run_id, 'completeness', v.completeness,
    'runCompleteness', run.status, 'sourceState', v.source_state, 'outOfOrder', v.out_of_order,
    'evidenceClass', class, 'verifiedProvider', class = 'provider',
    'synthetic', c.provider like 'synthetic.%',
    'consentId', consent.id, 'sensitiveRestricted', coalesce(consent.sensitive_restricted, true),
    'subprocessors', coalesce(to_jsonb(consent.subprocessors), '[]'::jsonb),
    'thirdPartyAi', coalesce(consent.third_party_ai, false), 'modelTraining', false,
    'chronology', 'sourceUpdatedAt,versionNo,observedAt'
  )) || jsonb_build_object('sourceUpdatedAt', v.source_updated_at) into env
  from research.record_versions v
  join research.source_records r on r.id = v.record_id
  join research.datasets d on d.id = r.dataset_id
  join research.connections c on c.id = r.connection_id
  join research.tenants t on t.id = r.tenant_id
  join research.import_runs run on run.id = new.run_id
  left join lateral (
    select * from research.governing_consent(r.tenant_id, c.provider, c.external_account_id, c.id)
  ) consent on true
  where v.id = new.version_id;
  if env is null then return null; end if;
  if research.integration_environment() = 'connect' then
    if env->>'identityScope' not in ('account','dataset','parent') then
      raise exception 'identity scope is required' using errcode = '22023';
    end if;
    if env->>'synthetic' <> 'true' and env->>'businessId' is null then
      raise exception 'merchant observation requires a bound business' using errcode = '22023';
    end if;
  end if;
  perform research.assert_evidence_envelope(env);
  insert into research.evidence_outbox(tenant_id, event_type, dedupe_key, envelope)
  values (new.tenant_id, 'observation', env->>'deliveryId', env)
  on conflict (dedupe_key) do nothing;
  return null;
end $$;

create or replace function research.enqueue_deletion_evidence() returns trigger
language plpgsql security definer set search_path = research, pg_temp as $$
declare env jsonb; class text; synthetic boolean;
begin
  if new.source_state is not distinct from old.source_state or new.source_state not in ('deleted','cancelled') then
    return null;
  end if;
  select c.provider like 'synthetic.%',
    case when c.provider like 'synthetic.%' then 'synthetic' when c.provider = 'file.upload' then 'uploaded' else 'provider' end
    into synthetic, class
    from research.connections c where c.id = new.connection_id;
  select jsonb_strip_nulls(jsonb_build_object(
    'contractVersion','1.2','schemaVersion','1.2','event','deletion',
    'deliveryId','deletion:' || new.id::text || ':' || new.source_state,
    'tenantId', new.tenant_id, 'businessId', t.operational_business_id,
    'connectionId', new.connection_id, 'provider', c.provider, 'providerAccountId', c.external_account_id,
    'datasetKey', d.dataset_key, 'objectType', new.object_type, 'nativeId', new.external_id,
    'identityScope', d.descriptor #>> '{identity,scope}',
    'parentKey', coalesce(v.provenance->>'parentGuid', v.provenance->>'parentKey', v.provenance->>'parentId'),
    'recordId', new.id, 'versionId', v.id, 'versionNo', v.version_no, 'payloadHash', v.payload_hash,
    'sourceCreatedAt', v.source_created_at, 'observedAt', v.first_observed_at,
    'sourceState', new.source_state, 'evidenceClass', class, 'verifiedProvider', class = 'provider',
    'synthetic', synthetic, 'outOfOrder', false, 'sensitiveRestricted', true,
    'subprocessors', '[]'::jsonb, 'thirdPartyAi', false, 'modelTraining', false,
    'chronology', 'sourceUpdatedAt,versionNo,observedAt'
  )) || jsonb_build_object('sourceUpdatedAt', v.source_updated_at) into env
  from research.record_versions v
  join research.datasets d on d.id = new.dataset_id
  join research.connections c on c.id = new.connection_id
  join research.tenants t on t.id = new.tenant_id
  where v.id = coalesce(new.state_version_id, new.current_version_id);
  if env is null then return null; end if;
  perform research.assert_evidence_envelope(env);
  insert into research.evidence_outbox(tenant_id, event_type, dedupe_key, envelope)
  values (new.tenant_id, 'deletion', env->>'deliveryId', env)
  on conflict (dedupe_key) do nothing;
  return null;
end $$;

create or replace function research.revoke_merchant_consent(p_consent uuid, p_actor text) returns void
language plpgsql security definer set search_path = research, pg_temp as $$
declare c research.merchant_consents%rowtype; env jsonb;
begin
  if research.actor() is null or not research.can((select tenant_id from research.merchant_consents where id = p_consent), 'manage') then
    raise exception 'consent revoke denied' using errcode = '42501';
  end if;
  update research.merchant_consents set revoked_at = statement_timestamp(), revoked_by = left(p_actor, 80)
   where id = p_consent and revoked_at is null
   returning * into c;
  if not found then return; end if;
  update research.evidence_outbox o set suppressed_at = statement_timestamp()
   where o.delivered_at is null and o.suppressed_at is null and o.event_type = 'observation'
     and o.tenant_id = c.tenant_id and o.envelope->>'provider' = c.provider
     and (c.connection_id is null or o.envelope->>'connectionId' = c.connection_id::text)
     and (c.account_id is null or o.envelope->>'providerAccountId' = c.account_id);
  env := jsonb_build_object(
    'contractVersion','1.2','schemaVersion','1.2','event','revocation',
    'deliveryId','revocation:' || c.id::text,
    'tenantId', c.tenant_id, 'businessId', c.business_id, 'provider', c.provider,
    'connectionId', c.connection_id, 'consentId', c.id,
    'providerAccountId', c.account_id,
    'evidenceClass', 'provider', 'verifiedProvider', false,
    'sensitiveRestricted', c.sensitive_restricted, 'subprocessors', to_jsonb(c.subprocessors),
    'thirdPartyAi', c.third_party_ai, 'modelTraining', false,
    'outOfOrder', false, 'chronology', 'sourceUpdatedAt,versionNo,observedAt');
  perform research.assert_evidence_envelope(env);
  insert into research.evidence_outbox(tenant_id, event_type, dedupe_key, envelope)
  values (c.tenant_id, 'revocation', env->>'deliveryId', env)
  on conflict (dedupe_key) do nothing;
  update research.import_runs r set cancel_requested = true,
    status = case when r.status = 'queued' then 'cancelled' else r.status end,
    finished_at = case when r.status = 'queued' then statement_timestamp() else r.finished_at end,
    error = case when r.status = 'queued' then 'consent_revoked' else r.error end
   where r.tenant_id = c.tenant_id and r.status in ('queued','running')
     and exists (select 1 from research.connections x where x.id = r.connection_id and x.provider = c.provider
       and (c.connection_id is null or x.id = c.connection_id)
       and (c.account_id is null or x.external_account_id = c.account_id));
end $$;

create or replace function research.enqueue_due_schedules(p_limit int) returns int
language plpgsql security definer set search_path = research, pg_temp as $$
declare s research.sync_schedules%rowtype; n int := 0; cap int; provider_cap int; live int; provider_live int;
        ds research.datasets%rowtype; conn research.connections%rowtype; mode text; params jsonb; token text;
begin
  select coalesce(value::int, 4) into cap from research.store_meta where key = 'connect_tenant_run_cap';
  select coalesce(value::int, 2) into provider_cap from research.store_meta where key = 'connect_provider_run_cap';
  cap := coalesce(cap, 4); provider_cap := coalesce(provider_cap, 2);
  for s in
    select * from research.sync_schedules
     where not paused and next_run_at <= statement_timestamp()
     order by priority, next_run_at
     limit greatest(p_limit, 0)
     for update skip locked
  loop
    select * into conn from research.connections c where c.id = s.connection_id and c.tenant_id = s.tenant_id;
    if not found or conn.status <> 'active' then
      update research.sync_schedules set next_run_at = statement_timestamp() + interval '15 minutes', last_skip = 'connection' where id = s.id;
      continue;
    end if;
    -- shortcut: a current trial approval with a device is the Bridge presence this database stores; a live device ping needs Bridge to report presence here.
    if conn.provider = 'tally.bridge' and not exists (
      select 1 from research.trial_provider_approvals a
       where a.research_connection_id = s.connection_id and a.revoked_at is null and a.expires_at > statement_timestamp() and a.device_id is not null
    ) then
      update research.sync_schedules set next_run_at = statement_timestamp() + interval '15 minutes', last_skip = 'bridge_unavailable' where id = s.id;
      continue;
    end if;
    select * into ds from research.datasets where connection_id = s.connection_id and dataset_key = s.dataset_key;
    if not found then
      update research.sync_schedules set next_run_at = statement_timestamp() + interval '15 minutes', last_skip = 'dataset' where id = s.id;
      continue;
    end if;
    if s.mode = 'incremental' and coalesce(ds.descriptor #>> '{incremental,supported}', 'false') <> 'true' then
      update research.sync_schedules set paused = true, last_skip = 'unsupported_incremental' where id = s.id;
      continue;
    end if;
    if s.mode = 'range' and ds.descriptor #>> '{history,rangeSupported}' = 'false' then
      update research.sync_schedules set paused = true, last_skip = 'unsupported_range' where id = s.id;
      continue;
    end if;
    if s.kind = 'backfill' and exists (
      select 1 from research.import_runs r where r.dataset_id = ds.id and r.status = 'completed' and r.params->>'schedule_id' = s.id::text
    ) then
      update research.sync_schedules set paused = true, last_skip = 'backfill_complete' where id = s.id;
      continue;
    end if;
    if not research.collection_consent_ok(s.tenant_id, s.connection_id, s.dataset_key, s.window_start::text, s.window_end::text) then
      update research.sync_schedules set next_run_at = statement_timestamp() + interval '15 minutes', last_skip = 'consent' where id = s.id;
      continue;
    end if;
    if exists (select 1 from research.import_runs r where r.dataset_id = ds.id and r.status in ('queued','running')) then
      update research.sync_schedules set last_skip = 'duplicate' where id = s.id;
      continue;
    end if;
    select count(*) into live from research.import_runs r where r.tenant_id = s.tenant_id and r.status in ('queued','running');
    if live >= cap then
      update research.sync_schedules set last_skip = 'tenant_cap' where id = s.id;
      continue;
    end if;
    select count(*) into provider_live from research.import_runs r
      join research.connections c on c.id = r.connection_id
     where c.tenant_id = s.tenant_id and c.provider = conn.provider and c.external_account_id = conn.external_account_id
       and r.status in ('queued','running');
    if provider_live >= provider_cap then
      update research.sync_schedules set last_skip = 'backpressure' where id = s.id;
      continue;
    end if;
    mode := s.mode;
    token := case when jsonb_typeof(ds.sync_token) = 'string' then ds.sync_token #>> '{}' else null end;
    params := jsonb_strip_nulls(jsonb_build_object(
      'since', coalesce(s.window_start::text, case when mode = 'incremental' then token end),
      'until', s.window_end, 'schedule_id', s.id, 'schedule_kind', s.kind, 'sync_token', token));
    insert into research.import_runs(tenant_id, connection_id, dataset_id, mode, params, requested_by, max_attempts)
    values (s.tenant_id, s.connection_id, ds.id, mode, params, s.requested_by, 5);
    update research.sync_schedules set next_run_at = statement_timestamp() + make_interval(secs => s.cadence_seconds), last_skip = null where id = s.id;
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function research.pending_evidence(p_limit int) returns jsonb
language sql stable security definer set search_path = research, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'deliveryId', envelope->>'deliveryId', 'envelope', envelope) order by id), '[]'::jsonb)
  from (
    select id, envelope from research.evidence_outbox o
     where delivered_at is null and suppressed_at is null
       and (event_type <> 'observation' or research.collection_consent_ok(
         tenant_id, (envelope->>'connectionId')::uuid, envelope->>'datasetKey', null, null, false))
     order by id limit greatest(p_limit, 0)
  ) q
$$;

-- Least-privilege source read. Execute is granted only to connect_projection; the owner used by tests is the function owner.
create or replace function research.evidence_source(p_observation bigint) returns jsonb
language plpgsql security definer set search_path = research, pg_temp as $$
declare payload jsonb; consent research.merchant_consents%rowtype; conn research.connections%rowtype;
        meta record;
begin
  select * into conn from research.connections c
    join research.source_records r on r.connection_id = c.id
    join research.record_observations o on o.record_id = r.id
   where o.id = p_observation;
  if not found then return null; end if;
  if research.integration_environment() = 'connect' then
    select * into consent from research.governing_consent(conn.tenant_id, conn.provider, conn.external_account_id, conn.id);
    if not found or consent.revoked_at is not null or consent.purged_at is not null or consent.retention_until < current_date then
      raise exception 'consent_revoked' using errcode = '42501';
    end if;
    if consent.sensitive_restricted then
      select research.mask_evidence(v.payload, coalesce((select paths from research.privacy_rules where provider = conn.provider), '[]'::jsonb), '[]'::jsonb, '', false, 0)
        into payload
        from research.record_versions v join research.record_observations o on o.version_id = v.id
       where o.id = p_observation;
    else
      select v.payload into payload from research.record_versions v join research.record_observations o on o.version_id = v.id where o.id = p_observation;
    end if;
  else
    select v.payload into payload from research.record_versions v join research.record_observations o on o.version_id = v.id where o.id = p_observation;
  end if;
  select v.payload_hash, v.source_created_at, v.source_updated_at, v.provenance, r.object_type, r.external_id,
         d.descriptor #>> '{identity,scope}' as scope
    into meta
    from research.record_versions v
    join research.record_observations o on o.version_id = v.id
    join research.source_records r on r.id = o.record_id
    join research.datasets d on d.id = r.dataset_id
   where o.id = p_observation;
  return jsonb_build_object(
    'observationId', p_observation, 'payload', payload, 'payloadHash', meta.payload_hash,
    'objectType', meta.object_type, 'nativeId', meta.external_id, 'identityScope', meta.scope,
    'parentKey', coalesce(meta.provenance->>'parentGuid', meta.provenance->>'parentKey', meta.provenance->>'parentId'),
    'sourceCreatedAt', meta.source_created_at, 'sourceUpdatedAt', meta.source_updated_at,
    'sensitiveRestricted', coalesce(consent.sensitive_restricted, true),
    'subprocessors', coalesce(to_jsonb(consent.subprocessors), '[]'::jsonb),
    'thirdPartyAi', coalesce(consent.third_party_ai, false));
end $$;

create or replace function research.apply_consent_retention() returns int
language plpgsql security definer set search_path = pg_catalog, research, pg_temp as $$
declare c research.merchant_consents%rowtype; n int := 0; env jsonb; conn uuid;
begin
  for c in select * from research.merchant_consents where retention_until < current_date and purged_at is null loop
    env := jsonb_build_object(
      'contractVersion','1.2','schemaVersion','1.2','event','privacy_purge',
      'deliveryId','privacy_purge:consent:' || c.id::text,
      'tenantId', c.tenant_id, 'businessId', c.business_id, 'consentId', c.id,
      'provider', c.provider, 'providerAccountId', c.account_id, 'connectionId', c.connection_id,
      'synthetic', false, 'verifiedProvider', false, 'outOfOrder', false,
      'sensitiveRestricted', true, 'subprocessors', '[]'::jsonb, 'thirdPartyAi', false, 'modelTraining', false,
      'chronology', 'sourceUpdatedAt,versionNo,observedAt');
    perform research.assert_evidence_envelope(env);
    insert into research.evidence_outbox(tenant_id, event_type, dedupe_key, envelope)
    values (c.tenant_id, 'privacy_purge', env->>'deliveryId', env)
    on conflict (dedupe_key) do nothing;
    update research.evidence_outbox set suppressed_at = statement_timestamp()
     where delivered_at is null and event_type = 'observation' and tenant_id = c.tenant_id
       and envelope->>'provider' = c.provider
       and (c.account_id is null or envelope->>'providerAccountId' = c.account_id);
    update research.merchant_consents set connection_id = null where id = c.id;
    perform set_config('research.purge', 'on', true);
    for conn in select id from research.connections
      where tenant_id = c.tenant_id and provider = c.provider
        and (c.connection_id is null or id = c.connection_id)
        and (c.account_id is null or external_account_id = c.account_id) loop
      delete from research.connections where id = conn;
    end loop;
    perform set_config('research.purge', 'off', true);
    update research.merchant_consents set purged_at = statement_timestamp() where id = c.id;
    insert into research.audit_events(actor, tenant_id, action, target, detail) values (null, null, 'consent_retention', null, '{}');
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function research.apply_retention() returns int
language plpgsql security definer set search_path = pg_catalog, research, pg_temp as $$
declare t uuid; n int := 0; env jsonb;
begin
  perform pg_advisory_xact_lock(367101819, 8);
  perform research.apply_consent_retention();
  for t in select id from research.tenants where retention_until is not null and retention_until < current_date loop
    insert into research.privacy_tombstones(tenant_id) values (t) on conflict (tenant_id) do nothing;
    env := jsonb_build_object(
      'contractVersion','1.2','schemaVersion','1.2','event','tenant_purge',
      'deliveryId','tenant_purge:' || t::text,
      'tenantId', t, 'businessId', (select operational_business_id from research.tenants where id = t),
      'synthetic', false, 'verifiedProvider', false, 'outOfOrder', false,
      'sensitiveRestricted', true, 'subprocessors', '[]'::jsonb, 'thirdPartyAi', false, 'modelTraining', false,
      'chronology', 'sourceUpdatedAt,versionNo,observedAt');
    perform research.assert_evidence_envelope(env);
    insert into research.evidence_outbox(tenant_id, event_type, dedupe_key, envelope)
    values (t, 'tenant_purge', env->>'deliveryId', env)
    on conflict (dedupe_key) do nothing;
    perform set_config('research.purge', 'on', true);
    delete from research.import_checkpoints where tenant_id = t;
    delete from research.tenants where id = t;
    perform set_config('research.purge', 'off', true);
    -- The tenant id is the deletion key the existing retention acceptance check and downstream purge both require.
    -- The row carries no payload, native id, account id, or business label.
    insert into research.audit_events(actor, tenant_id, action, target, detail) values (null, t, 'retention_purge', t::text, '{}');
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function research.reject_purged_tenant() returns trigger
language plpgsql set search_path = research, pg_temp as $$
begin
  if exists (select 1 from research.privacy_tombstones where tenant_id = new.id) then
    raise exception 'purged tenant cannot be restored into this database' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists tenants_reject_purged on research.tenants;
create trigger tenants_reject_purged before insert on research.tenants
  for each row execute function research.reject_purged_tenant();

create or replace function research.reapply_privacy_tombstones() returns int
language plpgsql security definer set search_path = pg_catalog, research, pg_temp as $$
declare t uuid; n int := 0;
begin
  for t in select tenant_id from research.privacy_tombstones loop
    if exists (select 1 from research.tenants where id = t) then
      perform set_config('research.purge', 'on', true);
      delete from research.tenants where id = t;
      perform set_config('research.purge', 'off', true);
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

create or replace function research.export_privacy_tombstones() returns jsonb
language sql stable security definer set search_path = research, pg_temp as $$
  select coalesce(jsonb_agg(tenant_id), '[]'::jsonb) from research.privacy_tombstones
$$;

create or replace function research.import_privacy_tombstones(p_ids jsonb) returns int
language plpgsql security definer set search_path = research, pg_temp as $$
declare n int;
begin
  insert into research.privacy_tombstones(tenant_id)
  select value::uuid from jsonb_array_elements_text(p_ids)
  on conflict (tenant_id) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function research.governing_consent(uuid, text, text, uuid), research.collection_consent_ok(uuid, uuid, text, text, text, boolean), research.connection_consent_ok(uuid, text, text) from public;
revoke all on function research.assert_evidence_envelope(jsonb), research.evidence_source(bigint), research.apply_consent_retention(), research.reapply_privacy_tombstones(), research.export_privacy_tombstones(), research.import_privacy_tombstones(jsonb) from public;
revoke all on function research.pending_evidence(int) from public;
grant execute on function research.collection_consent_ok(uuid, uuid, text, text, text, boolean), research.connection_consent_ok(uuid, text, text) to research_app, research_worker;
grant execute on function research.pending_evidence(int), research.acknowledge_evidence(bigint, text), research.evidence_source(bigint) to connect_projection;
grant execute on function research.enqueue_due_schedules(int) to research_app, research_worker;
grant execute on function research.apply_consent_retention(), research.reapply_privacy_tombstones(), research.import_privacy_tombstones(jsonb) to research_worker, research_retention;

update research.store_meta set value = '19' where key = 'schema_version';
