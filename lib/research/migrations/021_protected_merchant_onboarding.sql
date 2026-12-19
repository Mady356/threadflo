-- Protected merchant enrollment. The owner gate stays closed. No row inserted here is collectable.
insert into research.store_meta(key, value) values ('connect_pilot_gate', 'closed')
on conflict (key) do nothing;

create table research.merchant_enrollments(
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references research.tenants(id) on delete cascade,
  business_id text not null check (business_id ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'),
  provider text not null check (provider in ('shopify.research', 'razorpay.research', 'shiprocket', 'file.upload')),
  account_id text not null check (length(btrim(account_id)) > 0),
  stage text not null check (stage in ('requested', 'verified_account', 'approved_collection', 'active_access')),
  datasets text[] not null default '{}',
  capabilities text[] not null default '{}',
  permissions text[] not null default '{}',
  history_start date,
  history_end date,
  purpose text,
  retention_until date,
  subprocessors text[] not null default '{}',
  sensitive_restricted boolean not null default true,
  transport_origin text,
  session_seconds int,
  operator_ref text,
  owner_enabled boolean not null default false,
  privacy_hold boolean not null default false,
  connection_id uuid references research.connections(id) on delete cascade,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  check (stage <> 'active_access' or (
    cardinality(datasets) > 0 and cardinality(capabilities) > 0 and cardinality(permissions) > 0
    and history_start is not null and history_end is not null and history_start <= history_end
    and purpose is not null and retention_until is not null and transport_origin is not null
    and session_seconds between 60 and 900 and operator_ref is not null and connection_id is not null
  ))
);

create table research.pilot_sessions(
  id uuid primary key default gen_random_uuid(),
  enrollment_id uuid not null references research.merchant_enrollments(id) on delete cascade,
  status text not null check (status in ('running', 'paused', 'cancelled', 'completed', 'failed')),
  dataset_key text not null,
  started_at timestamptz not null default now(),
  ends_at timestamptz not null,
  cancel_requested boolean not null default false,
  check (ends_at > started_at)
);

-- Owner stop. The web role cannot call it. Closing the gate also cancels sessions that have already started.
create function research.pilot_emergency_stop() returns int
language plpgsql security definer set search_path = research, pg_temp as $$
declare n int;
begin
  insert into research.store_meta(key, value) values ('connect_pilot_gate', 'stopped')
  on conflict (key) do update set value = 'stopped';
  update research.pilot_sessions set status = 'cancelled', cancel_requested = true
   where status in ('running', 'paused');
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on research.merchant_enrollments, research.pilot_sessions from public;
revoke all on function research.pilot_emergency_stop() from public;
grant select on research.merchant_enrollments to research_worker;
grant select, insert, update on research.pilot_sessions to research_worker;
grant execute on function research.pilot_emergency_stop() to research_worker;

-- The 020 read stays the consent check. This replacement only adds the time of that check.
-- A caller cannot treat an older observation as authorization: the stamp is statement_timestamp(), and only after the checks pass.
create or replace function research.evidence_source(p_observation bigint, p_business text) returns jsonb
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
    if delivered is null or consent.id is null
       or delivered->>'consentId' is distinct from consent.id::text
       or delivered->>'purpose' is distinct from consent.purpose then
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
    'purpose', consent.purpose, 'consentId', consent.id,
    'sensitiveRestricted', coalesce(consent.sensitive_restricted, true),
    'subprocessors', coalesce(to_jsonb(consent.subprocessors), '[]'::jsonb),
    'thirdPartyAi', coalesce(consent.third_party_ai, false),
    'consentCheckedAt', statement_timestamp());
end $$;

-- Scope a poll before its limit, so other businesses or deferred rows cannot starve this worker.
create function research.pending_business_evidence(p_business text, p_limit int, p_skip text[]) returns jsonb
language sql stable security definer set search_path = research, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'deliveryId', envelope->>'deliveryId', 'envelope', envelope) order by id), '[]'::jsonb)
  from (
    select o.id, o.envelope from research.evidence_outbox o
    where o.delivered_at is null and o.suppressed_at is null
      and o.envelope->>'businessId' = p_business
      and not (o.envelope->>'deliveryId' = any(coalesce(p_skip, '{}')))
      and (o.event_type <> 'observation' or research.collection_consent_ok(
        o.tenant_id, (o.envelope->>'connectionId')::uuid, o.envelope->>'datasetKey',
        coalesce(o.envelope->>'sourceUpdatedAt', (select r.params->>'since' from research.import_runs r where r.id = (o.envelope->>'runId')::uuid)),
        coalesce(o.envelope->>'sourceUpdatedAt', (select r.params->>'until' from research.import_runs r where r.id = (o.envelope->>'runId')::uuid)), true))
    order by o.id limit least(greatest(p_limit, 0), 5000)
  ) q
$$;
revoke all on function research.pending_business_evidence(text, int, text[]) from public;
grant execute on function research.pending_business_evidence(text, int, text[]) to connect_projection;

update research.store_meta set value = '21' where key = 'schema_version';
