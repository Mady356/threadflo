-- Connect contract closure. Replaces the 019 retrieval and retention functions.
-- Fresh databases apply 019, then this file. Research mode still skips merchant consent.

create table if not exists research.consent_tombstones(
  consent_id uuid primary key,
  tenant_id uuid not null,
  provider text not null,
  account_id text,
  purged_at timestamptz not null default now()
);

-- shortcut: a connection row written before evidenceOrigin was stamped still uses the provider id prefix.
create or replace function research.evidence_origin(p_connection uuid) returns text
language sql stable security definer set search_path = research, pg_temp as $$
  select coalesce(nullif(c.account_metadata->>'evidenceOrigin', ''),
    case when c.provider like 'synthetic.%' then 'synthetic_adapter' else 'provider' end)
  from research.connections c where c.id = p_connection
$$;

-- Strip a parent prefix only when the stored parent key is exactly that prefix. The source row is unchanged.
create or replace function research.child_native_id(p_external text, p_parent text) returns text
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select case
    when p_parent is not null and p_parent <> '' and p_external like p_parent || ':%'
    then substr(p_external, length(p_parent) + 2)
    else p_external
  end
$$;

create or replace function research.enqueue_observation_evidence() returns trigger
language plpgsql security definer set search_path = research, pg_temp as $$
declare env jsonb; class text; origin text; parent text;
begin
  if research.integration_environment() = 'connect'
     and not research.collection_consent_ok(new.tenant_id, (select connection_id from research.source_records where id = new.record_id),
       (select d.dataset_key from research.datasets d join research.source_records r on r.dataset_id = d.id where r.id = new.record_id),
       (select params->>'since' from research.import_runs where id = new.run_id),
       (select params->>'until' from research.import_runs where id = new.run_id)) then
    raise exception 'consent_revoked' using errcode = '42501';
  end if;
  select research.evidence_origin(c.id),
    coalesce(v.provenance->>'parentGuid', v.provenance->>'parentKey', v.provenance->>'parentId', v.provenance->>'qrId', v.provenance->>'parent_id')
    into origin, parent
  from research.record_versions v
  join research.source_records r on r.id = v.record_id
  join research.connections c on c.id = r.connection_id
  where v.id = new.version_id;
  class := case
    when origin <> 'provider' then 'synthetic'
    when (select provider from research.connections c join research.source_records r on r.connection_id = c.id where r.id = new.record_id) = 'file.upload'
      and (select v.provenance->>'evidence_class' from research.record_versions v where v.id = new.version_id) in ('uploaded','manual','provider_report')
      then (select v.provenance->>'evidence_class' from research.record_versions v where v.id = new.version_id)
    when (select provider from research.connections c join research.source_records r on r.connection_id = c.id where r.id = new.record_id) = 'file.upload' then 'uploaded'
    else 'provider' end;
  select jsonb_strip_nulls(jsonb_build_object(
    'contractVersion','1.2','schemaVersion','1.2','event','observation',
    'deliveryId','observation:' || new.id::text,
    'tenantId', new.tenant_id, 'businessId', t.operational_business_id,
    'connectionId', c.id, 'provider', c.provider, 'providerAccountId', c.external_account_id,
    'datasetKey', d.dataset_key, 'objectType', r.object_type,
    'nativeId', research.child_native_id(r.external_id, parent),
    'identityScope', d.descriptor #>> '{identity,scope}',
    'parentKey', parent,
    'recordId', r.id, 'versionId', v.id, 'versionNo', v.version_no, 'payloadHash', v.payload_hash, 'sourceVersion', v.source_version,
    'observationId', new.id, 'sourceCreatedAt', v.source_created_at,
    'observedAt', new.observed_at, 'runId', new.run_id, 'completeness', v.completeness,
    'runCompleteness', run.status, 'sourceState', v.source_state, 'outOfOrder', v.out_of_order,
    'evidenceClass', class, 'evidenceOrigin', origin, 'verifiedProvider', class = 'provider',
    'synthetic', origin <> 'provider',
    'consentId', consent.id, 'purpose', consent.purpose, 'sensitiveRestricted', coalesce(consent.sensitive_restricted, true),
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
declare env jsonb; class text; origin text; parent text;
begin
  if new.source_state is not distinct from old.source_state or new.source_state not in ('deleted','cancelled') then
    return null;
  end if;
  origin := research.evidence_origin(new.connection_id);
  select coalesce(v.provenance->>'parentGuid', v.provenance->>'parentKey', v.provenance->>'parentId') into parent
    from research.record_versions v where v.id = coalesce(new.state_version_id, new.current_version_id);
  class := case when origin <> 'provider' then 'synthetic' when (select provider from research.connections where id = new.connection_id) = 'file.upload' then 'uploaded' else 'provider' end;
  select jsonb_strip_nulls(jsonb_build_object(
    'contractVersion','1.2','schemaVersion','1.2','event','deletion',
    'deliveryId','deletion:' || new.id::text || ':' || new.source_state,
    'tenantId', new.tenant_id, 'businessId', t.operational_business_id,
    'connectionId', new.connection_id, 'provider', c.provider, 'providerAccountId', c.external_account_id,
    'datasetKey', d.dataset_key, 'objectType', new.object_type,
    'nativeId', research.child_native_id(new.external_id, parent),
    'identityScope', d.descriptor #>> '{identity,scope}',
    'parentKey', parent,
    'recordId', new.id, 'versionId', v.id, 'versionNo', v.version_no, 'payloadHash', v.payload_hash,
    'sourceCreatedAt', v.source_created_at, 'observedAt', v.first_observed_at,
    'sourceState', new.source_state, 'evidenceClass', class, 'evidenceOrigin', origin,
    'verifiedProvider', class = 'provider', 'synthetic', origin <> 'provider',
    'outOfOrder', false, 'sensitiveRestricted', true,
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

create or replace function research.pending_evidence(p_limit int) returns jsonb
language sql stable security definer set search_path = research, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'deliveryId', envelope->>'deliveryId', 'envelope', envelope) order by id), '[]'::jsonb)
  from (
    select o.id, o.envelope from research.evidence_outbox o
     where o.delivered_at is null and o.suppressed_at is null
       and (o.event_type <> 'observation' or research.collection_consent_ok(
         o.tenant_id, (o.envelope->>'connectionId')::uuid, o.envelope->>'datasetKey',
         coalesce(o.envelope->>'sourceUpdatedAt', (select r.params->>'since' from research.import_runs r where r.id = (o.envelope->>'runId')::uuid)),
         coalesce(o.envelope->>'sourceUpdatedAt', (select r.params->>'until' from research.import_runs r where r.id = (o.envelope->>'runId')::uuid)),
         true))
     order by o.id limit greatest(p_limit, 0)
  ) q
$$;

drop function if exists research.evidence_source(bigint);
create function research.evidence_source(p_observation bigint, p_business text) returns jsonb
language plpgsql security definer set search_path = research, pg_temp as $$
declare payload jsonb; consent research.merchant_consents%rowtype; conn research.connections%rowtype;
        meta record; bound text; redacted boolean := false; delivered jsonb;
begin
  select c.* into conn from research.connections c
    join research.source_records r on r.connection_id = c.id
    join research.record_observations o on o.record_id = r.id
   where o.id = p_observation;
  if not found then return null; end if;
  select evidence_outbox.envelope into delivered from research.evidence_outbox where dedupe_key = 'observation:' || p_observation::text;
  select v.payload_hash, v.source_created_at, v.source_updated_at, v.provenance, r.object_type, r.external_id,
         d.dataset_key, d.descriptor #>> '{identity,scope}' as scope,
         coalesce(v.source_updated_at::text, run.params->>'since') as since_at,
         coalesce(v.source_updated_at::text, run.params->>'until') as until_at
    into meta
    from research.record_versions v
    join research.record_observations o on o.version_id = v.id
    join research.source_records r on r.id = o.record_id
    join research.datasets d on d.id = r.dataset_id
    left join research.import_runs run on run.id = o.run_id
   where o.id = p_observation;
  if research.integration_environment() = 'connect' then
    select operational_business_id into bound from research.tenants where id = conn.tenant_id;
    if p_business is null or p_business is distinct from bound then
      raise exception 'business_unauthorized' using errcode = '42501';
    end if;
    if not research.collection_consent_ok(conn.tenant_id, conn.id, meta.dataset_key, meta.since_at, meta.until_at, true) then
      raise exception 'consent_revoked' using errcode = '42501';
    end if;
    select * into consent from research.governing_consent(conn.tenant_id, conn.provider, conn.external_account_id, conn.id);
    if delivered is not null and delivered ? 'purpose' and delivered->>'purpose' is distinct from consent.purpose then
      raise exception 'consent_revoked' using errcode = '42501';
    end if;
    if delivered is not null and exists (
      select 1 from jsonb_array_elements_text(coalesce(delivered->'subprocessors', '[]'::jsonb)) s
      where not (s = any(consent.subprocessors))
    ) then raise exception 'consent_revoked' using errcode = '42501'; end if;
    redacted := consent.sensitive_restricted;
    if redacted then
      select research.mask_evidence(v.payload, coalesce((select paths from research.privacy_rules where provider = conn.provider), '[]'::jsonb),
        coalesce((select identifiers from research.privacy_rules where provider = conn.provider), '[]'::jsonb), '', false, 0)
        into payload
        from research.record_versions v join research.record_observations o on o.version_id = v.id
       where o.id = p_observation;
    else
      select v.payload into payload from research.record_versions v join research.record_observations o on o.version_id = v.id where o.id = p_observation;
    end if;
  else
    select v.payload into payload from research.record_versions v join research.record_observations o on o.version_id = v.id where o.id = p_observation;
  end if;
  return jsonb_build_object(
    'observationId', p_observation, 'payload', payload, 'payloadHash', meta.payload_hash,
    'payloadIntegrity', case when redacted then 'redacted' else 'original' end,
    'objectType', meta.object_type,
    'nativeId', research.child_native_id(meta.external_id, coalesce(meta.provenance->>'parentGuid', meta.provenance->>'parentKey', meta.provenance->>'parentId')),
    'identityScope', meta.scope,
    'parentKey', coalesce(meta.provenance->>'parentGuid', meta.provenance->>'parentKey', meta.provenance->>'parentId'),
    'sourceCreatedAt', meta.source_created_at, 'sourceUpdatedAt', meta.source_updated_at,
    'purpose', consent.purpose,
    'sensitiveRestricted', coalesce(consent.sensitive_restricted, true),
    'subprocessors', coalesce(to_jsonb(consent.subprocessors), '[]'::jsonb),
    'thirdPartyAi', coalesce(consent.third_party_ai, false));
end $$;

create or replace function research.apply_consent_retention() returns int
language plpgsql security definer set search_path = pg_catalog, research, pg_temp as $$
declare c research.merchant_consents%rowtype; n int := 0; env jsonb; conn uuid;
begin
  for c in select * from research.merchant_consents where retention_until < current_date and purged_at is null loop
    if exists (
      select 1 from research.merchant_consents newer
       where newer.tenant_id = c.tenant_id and newer.provider = c.provider and newer.account_id = c.account_id
         and newer.id <> c.id and newer.granted_at > c.granted_at and newer.purged_at is null
         and newer.revoked_at is null and newer.retention_until >= current_date
         and (newer.expires_at is null or newer.expires_at > statement_timestamp())
    ) then
      update research.merchant_consents set purged_at = statement_timestamp() where id = c.id;
      continue;
    end if;
    env := jsonb_build_object(
      'contractVersion','1.2','schemaVersion','1.2','event','privacy_purge',
      'deliveryId','privacy_purge:consent:' || c.id::text,
      'tenantId', c.tenant_id, 'businessId', c.business_id, 'consentId', c.id,
      'provider', c.provider, 'providerAccountId', c.account_id,
      'synthetic', false, 'verifiedProvider', false, 'outOfOrder', false,
      'sensitiveRestricted', true, 'subprocessors', '[]'::jsonb, 'thirdPartyAi', false, 'modelTraining', false,
      'chronology', 'sourceUpdatedAt,versionNo,observedAt');
    perform research.assert_evidence_envelope(env);
    insert into research.evidence_outbox(tenant_id, event_type, dedupe_key, envelope)
    values (c.tenant_id, 'privacy_purge', env->>'deliveryId', env)
    on conflict (dedupe_key) do nothing;
    update research.evidence_outbox set suppressed_at = statement_timestamp(),
      envelope = envelope - 'nativeId' - 'parentKey' - 'recordId' - 'versionId' - 'observationId' - 'payloadHash' - 'sourceVersion'
     where delivered_at is null and event_type = 'observation' and tenant_id = c.tenant_id
       and envelope->>'provider' = c.provider
       and (c.account_id is null or envelope->>'providerAccountId' = c.account_id);
    insert into research.consent_tombstones(consent_id, tenant_id, provider, account_id)
    values (c.id, c.tenant_id, c.provider, c.account_id)
    on conflict (consent_id) do nothing;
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
    insert into research.audit_events(actor, tenant_id, action, target, detail) values (null, null, 'consent_retention', c.id::text, '{}');
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function research.reapply_privacy_tombstones() returns int
language plpgsql security definer set search_path = pg_catalog, research, pg_temp as $$
declare t uuid; c research.consent_tombstones%rowtype; n int := 0;
begin
  for t in select tenant_id from research.privacy_tombstones loop
    if exists (select 1 from research.tenants where id = t) then
      perform set_config('research.purge', 'on', true);
      delete from research.tenants where id = t;
      perform set_config('research.purge', 'off', true);
      n := n + 1;
    end if;
  end loop;
  for c in select * from research.consent_tombstones loop
    if not exists (
      select 1 from research.merchant_consents newer
       where newer.tenant_id = c.tenant_id and newer.provider = c.provider and newer.account_id is not distinct from c.account_id
         and newer.purged_at is null and newer.revoked_at is null and newer.retention_until >= current_date
    ) then
      perform set_config('research.purge', 'on', true);
      delete from research.connections
       where tenant_id = c.tenant_id and provider = c.provider
         and (c.account_id is null or external_account_id = c.account_id);
      perform set_config('research.purge', 'off', true);
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

create or replace function research.export_consent_tombstones() returns jsonb
language sql stable security definer set search_path = research, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('consentId', consent_id, 'tenantId', tenant_id, 'provider', provider, 'accountId', account_id)), '[]'::jsonb)
  from research.consent_tombstones
$$;

create or replace function research.import_consent_tombstones(p_rows jsonb) returns int
language plpgsql security definer set search_path = research, pg_temp as $$
declare n int;
begin
  insert into research.consent_tombstones(consent_id, tenant_id, provider, account_id)
  select (value->>'consentId')::uuid, (value->>'tenantId')::uuid, value->>'provider', value->>'accountId'
  from jsonb_array_elements(p_rows)
  on conflict (consent_id) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- research_app cannot select record_versions.payload. A revision still needs the previous body to record changed paths, and only for a tenant the actor may import.
create function research.stored_payload(p_version uuid) returns jsonb
language plpgsql stable security definer set search_path = research, pg_temp as $$
declare p jsonb; allowed boolean;
begin
  select payload into p from research.record_versions where id = p_version;
  if not found then return null; end if;
  select exists (
    select 1 from research.grants g
    join research.record_versions v on v.tenant_id = g.tenant_id
    where v.id = p_version and g.researcher_id = research.actor()
      and 'import' = any(g.scopes) and g.revoked_at is null
      and (g.expires_at is null or g.expires_at > statement_timestamp())
  ) into allowed;
  if not allowed then raise exception 'payload_denied' using errcode = '42501'; end if;
  return p;
end $$;

revoke all on function research.evidence_source(bigint, text), research.export_consent_tombstones(), research.import_consent_tombstones(jsonb), research.evidence_origin(uuid), research.child_native_id(text, text), research.stored_payload(uuid) from public;
grant execute on function research.evidence_source(bigint, text) to connect_projection;
grant execute on function research.import_consent_tombstones(jsonb) to research_worker, research_retention;
grant execute on function research.stored_payload(uuid) to research_app, research_worker;

update research.store_meta set value = '20' where key = 'schema_version';
