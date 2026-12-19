-- Migration-ready canonical transactions. Apply after lib/canonical/draft-schema/001_canon_draft.sql.
-- Do not copy this file into supabase/migrations until the founder approves installation.
-- Normalized bodies stored here are observations. Original provider payloads stay in Connect.
-- canon.project_delivery is the only projection write. It commits only when the caller commits.

create table canon.consent_lineage (
  business_id uuid not null,
  consent_id uuid not null,
  provider text not null,
  provider_account_id text not null,
  state text not null check (state in ('granted', 'revoked', 'expired', 'purged')),
  recorded_at timestamptz not null default now(),
  primary key (business_id, consent_id, state)
);

create table canon.normalization_issues (
  business_id uuid not null,
  delivery_id text not null,
  code text not null,
  detail text not null,
  recorded_at timestamptz not null default now(),
  primary key (business_id, delivery_id, code)
);

create unique index observed_entities_identity_normalizer
  on canon.observed_entities (business_id, identity_id, normalizer_id, normalizer_version)
  where identity_id is not null;

-- Provisioned explicitly in an isolated installation. Database login identity is immutable
-- for a non-superuser, unlike request GUCs or a business ID supplied as a function argument.
create table canon.business_access (
  principal name not null,
  business_id uuid not null,
  mode text not null check (mode in ('merchant', 'synthetic_isolated')),
  primary key (principal, business_id)
);

create unique index privacy_tombstones_key on canon.privacy_tombstones
  (business_id, kind, consent_id, source_version_id) nulls not distinct;

create table canon.source_lifecycle (
  business_id uuid not null,
  provider text not null,
  provider_account_id text not null,
  source_key text not null,
  consent_id uuid not null,
  source_updated_at timestamptz,
  observed_at timestamptz not null,
  source_state text not null check (source_state in ('deleted', 'cancelled')),
  primary key (business_id, provider, provider_account_id, source_key, consent_id)
);

create table canon.version_consents (
  business_id uuid not null,
  source_version_id uuid not null,
  consent_id uuid not null,
  observed_at timestamptz not null,
  primary key (business_id, source_version_id, consent_id)
);

alter table canon.projection_versions add column source_key text;
alter table canon.normalization_issues add column consent_id uuid, add column body jsonb;
alter table canon.transport_inbox add column request_digest text;
create table canon.worker_attempts (
  business_id uuid not null,
  delivery_id text not null,
  body jsonb not null,
  primary key (business_id, delivery_id)
);

create function canon.require_business(p_business uuid) returns text
language plpgsql stable security definer set search_path = canon, pg_temp as $$
declare mode text;
begin
  select a.mode into mode from canon.business_access a where principal = session_user and business_id = p_business;
  if mode is null then raise exception 'business_not_authorized' using errcode = '42501'; end if;
  return mode;
end $$;

create view canon.active_versions as
select v.*, life.consent_id as active_consent_id, life.observed_at as active_observed_at
from canon.projection_versions v
cross join lateral (
  select c.consent_id, c.observed_at
    from canon.version_consents c
   where c.business_id = v.business_id and c.source_version_id = v.source_version_id
     and not exists (
       select 1 from canon.consent_lineage l where l.business_id = c.business_id and l.consent_id = c.consent_id
         and l.state in ('revoked', 'expired', 'purged'))
   order by c.observed_at desc, c.consent_id desc limit 1
) life
where v.purged_at is null;

create function canon.version_later(
  a_time timestamptz, a_record uuid, a_no bigint, a_obs timestamptz,
  b_time timestamptz, b_record uuid, b_no bigint, b_obs timestamptz
) returns boolean
language sql immutable set search_path = pg_temp as $$
  select case
    when a_time is not null and b_time is not null and a_time <> b_time then a_time > b_time
    when a_time is not null and b_time is null then true
    when a_time is null and b_time is not null then false
    when a_record is distinct from b_record then false
    when a_no is not null and b_no is not null and a_no <> b_no then a_no > b_no
    else a_obs > b_obs
  end
$$;

create function canon.refresh_current(p_business uuid, p_identity uuid, p_normalizer text, p_normalizer_version text)
returns void
language plpgsql security definer set search_path = canon, pg_temp as $$
declare
  frontier_count int;
  winner canon.active_versions%rowtype;
  selection text;
begin
  update canon.projection_versions v
     set out_of_order = exists (
       select 1 from canon.active_versions o
        where o.business_id = v.business_id and o.identity_id = v.identity_id
          and o.normalizer_id = v.normalizer_id and o.normalizer_version = v.normalizer_version
          and canon.version_later(o.source_updated_at, o.record_id, o.version_no, o.observed_at,
                                  v.source_updated_at, v.record_id, v.version_no, v.observed_at))
   where v.business_id = p_business and v.identity_id = p_identity
     and v.normalizer_id = p_normalizer and v.normalizer_version = p_normalizer_version;

  select count(*) into frontier_count
    from canon.active_versions v join canon.projection_versions p using
      (business_id, identity_id, source_version_id, normalizer_id, normalizer_version, payload_hash)
   where v.business_id = p_business and v.identity_id = p_identity
     and v.normalizer_id = p_normalizer and v.normalizer_version = p_normalizer_version and not p.out_of_order;
  select v.* into winner
    from canon.active_versions v join canon.projection_versions p using
      (business_id, identity_id, source_version_id, normalizer_id, normalizer_version, payload_hash)
   where v.business_id = p_business and v.identity_id = p_identity
     and v.normalizer_id = p_normalizer and v.normalizer_version = p_normalizer_version and not p.out_of_order
   limit 1;

  selection := case when frontier_count = 0 then 'none' when frontier_count > 1 then 'ambiguous'
    when winner.source_updated_at is not null then 'source_time' when winner.version_no is not null then 'lineage_version'
    else 'collection_order_only' end;
  insert into canon.projection_current(business_id, identity_id, normalizer_id, normalizer_version, source_version_id, selection, freshness_at)
  values (p_business, p_identity, p_normalizer, p_normalizer_version,
          case when frontier_count = 1 then winner.source_version_id end, selection, winner.active_observed_at)
  on conflict (business_id, identity_id, normalizer_id, normalizer_version) do update
  set source_version_id = excluded.source_version_id, selection = excluded.selection, freshness_at = excluded.freshness_at;

  -- Observed entities are a relational read model of the selected version.
  if frontier_count = 1 then
    insert into canon.observed_entities(
      business_id, kind, identity_id, source_updated_at, freshness_at, normalizer_id, normalizer_version, source_version_id, body, quantity_kind)
    values (p_business, winner.normalized_body->>'kind', p_identity, winner.source_updated_at, winner.active_observed_at,
            p_normalizer, p_normalizer_version, winner.source_version_id, winner.normalized_body,
            coalesce(winner.normalized_body->>'quantityKind', winner.normalized_body #>> '{record,attributes,quantity_kind,value}'))
    on conflict (business_id, identity_id, normalizer_id, normalizer_version) where identity_id is not null do update
      set source_updated_at = excluded.source_updated_at, freshness_at = excluded.freshness_at,
          source_version_id = excluded.source_version_id, body = excluded.body, kind = excluded.kind, quantity_kind = excluded.quantity_kind;
  else
    update canon.observed_entities set body = '{}'
     where business_id = p_business and identity_id = p_identity and normalizer_id = p_normalizer and normalizer_version = p_normalizer_version;
  end if;
end $$;

create function canon.scrub_projection(p_business uuid, p_consent uuid default null) returns int
language plpgsql set search_path = canon, pg_temp as $$
declare removed int;
begin
  insert into canon.privacy_tombstones(business_id, kind, consent_id, source_version_id)
  select distinct p_business, 'consent', p_consent, c.source_version_id
    from canon.version_consents c where c.business_id = p_business and c.consent_id = p_consent
    and not exists (select 1 from canon.version_consents keep where keep.business_id = c.business_id
      and keep.source_version_id = c.source_version_id and keep.consent_id <> p_consent)
  on conflict do nothing;
  delete from canon.version_consents where business_id = p_business and (p_consent is null or consent_id = p_consent);
  delete from canon.source_lifecycle where business_id = p_business and (p_consent is null or consent_id = p_consent);
  delete from canon.normalization_issues where business_id = p_business and (p_consent is null or consent_id = p_consent);
  delete from canon.projection_versions v where business_id = p_business and (p_consent is null or not exists (
    select 1 from canon.version_consents c where c.business_id = v.business_id and c.source_version_id = v.source_version_id));
  get diagnostics removed = row_count;
  -- Reassign the stored consent column when authorized recollection independently supports the same version.
  update canon.projection_versions v set consent_id = (
    select c.consent_id from canon.version_consents c where c.business_id = v.business_id and c.source_version_id = v.source_version_id
      order by c.observed_at desc limit 1)
    where v.business_id = p_business and v.consent_id = p_consent;
  delete from canon.identity_sightings v where business_id = p_business and not exists (
    select 1 from canon.projection_versions p where p.business_id = v.business_id and p.identity_id = v.identity_id and p.source_version_id = v.source_version_id);
  delete from canon.projection_receipts v where business_id = p_business and not exists (
    select 1 from canon.version_consents c where c.business_id = v.business_id and c.source_version_id = v.source_version_id);
  -- Dependent decisions can contain evidence references. Remove them with the observation.
  delete from canon.link_allocations a using canon.entity_links l where a.business_id = p_business and a.business_id = l.business_id
    and a.link_id = l.id and exists (
      select 1 from canon.observed_entities e where e.business_id = l.business_id and e.id in (l.left_id, l.right_id)
        and not exists (select 1 from canon.projection_versions p where p.business_id = e.business_id and p.identity_id = e.identity_id
          and p.normalizer_id = e.normalizer_id and p.normalizer_version = e.normalizer_version and p.source_version_id = e.source_version_id));
  delete from canon.entity_links l where l.business_id = p_business and exists (
    select 1 from canon.observed_entities e where e.business_id = l.business_id and e.id in (l.left_id, l.right_id)
      and not exists (select 1 from canon.projection_versions p where p.business_id = e.business_id and p.identity_id = e.identity_id and p.source_version_id = e.source_version_id));
  delete from canon.adoption_proposals a using canon.observed_entities e where a.business_id = p_business and a.business_id = e.business_id
    and a.observed_entity_id = e.id and not exists (
      select 1 from canon.projection_versions p where p.business_id = e.business_id and p.identity_id = e.identity_id and p.source_version_id = e.source_version_id);
  delete from canon.observed_entities e where business_id = p_business and not exists (
    select 1 from canon.projection_versions p where p.business_id = e.business_id and p.identity_id = e.identity_id
      and p.normalizer_id = e.normalizer_id and p.normalizer_version = e.normalizer_version and p.source_version_id = e.source_version_id);
  delete from canon.projection_current e where business_id = p_business and not exists (
    select 1 from canon.projection_versions p where p.business_id = e.business_id and p.identity_id = e.identity_id
      and p.normalizer_id = e.normalizer_id and p.normalizer_version = e.normalizer_version);
  delete from canon.external_identity_aliases a where business_id = p_business and not exists (
    select 1 from canon.projection_versions p where p.business_id = a.business_id and p.identity_id = a.identity_id);
  delete from canon.external_identities e where business_id = p_business and not exists (
    select 1 from canon.projection_versions p where p.business_id = e.business_id and p.identity_id = e.id);
  if p_consent is null then
    delete from canon.worker_attempts where business_id = p_business;
    delete from canon.provider_accounts where business_id = p_business;
    delete from canon.merchant_identifiers where business_id = p_business;
    delete from canon.authority_policies where business_id = p_business;
    delete from canon.allocation_caps where business_id = p_business;
    delete from canon.consent_lineage where business_id = p_business;
  end if;
  return removed;
end $$;

create function canon.reject_restored_version() returns trigger
language plpgsql set search_path = canon, pg_temp as $$
begin
  if exists (select 1 from canon.privacy_tombstones where business_id = new.business_id and kind = 'tenant') then
    raise exception 'tenant_purged';
  end if;
  if exists (
    select 1 from canon.privacy_tombstones
     where business_id = new.business_id and source_version_id = new.source_version_id
  ) then
    raise exception 'purged_version';
  end if;
  return new;
end $$;

create trigger projection_versions_no_resurrection
  before insert on canon.projection_versions
  for each row execute function canon.reject_restored_version();

create function canon.project_delivery(p jsonb) returns jsonb
language plpgsql security definer set search_path = canon, pg_temp as $$
declare
  v_business uuid := (p->>'businessId')::uuid;
  v_delivery text := p->>'deliveryId';
  v_event text := p->>'event';
  v_provider text := p->>'provider';
  v_account text := p->>'providerAccountId';
  v_consent uuid := nullif(p->>'consentId', '')::uuid;
  v_consent_state text := p->>'consentState';
  v_version uuid := nullif(p->>'sourceVersionId', '')::uuid;
  v_record uuid := nullif(p->>'sourceRecordId', '')::uuid;
  v_source_key text := coalesce(p->>'sourceKey', v_record::text);
  v_normalizer text := p->>'normalizerId';
  v_normalizer_version text := p->>'normalizerVersion';
  v_hash text := p->>'payloadHash';
  v_observed timestamptz := nullif(p->>'observedAt', '')::timestamptz;
  v_source_updated timestamptz := nullif(p->>'sourceUpdatedAt', '')::timestamptz;
  v_source_state text := coalesce(p->>'sourceState', 'present');
  v_version_no bigint := nullif(p->>'versionNo', '')::bigint;
  v_receipt text;
  v_existing canon.transport_inbox%rowtype;
  v_latest text;
  rec jsonb;
  v_identity uuid;
  v_scope text;
  v_external text;
  v_parent text;
  v_dataset text;
  v_object text;
  v_kind text;
  issue jsonb;
  mode text;
  digest text := sha256(convert_to((p - 'receipt')::text, 'UTF8'))::text;
  changed int;
begin
  if v_business is null or coalesce(length(v_delivery), 0) < 8 or v_event is null then
    return jsonb_build_object('status', 'refused', 'retryable', false, 'reason', 'delivery_identity', 'receipt', null);
  end if;
  mode := canon.require_business(v_business);
  perform pg_advisory_xact_lock(hashtextextended(v_business::text, 0));

  select * into v_existing from canon.transport_inbox where business_id = v_business and delivery_id = v_delivery for update;
  if found and v_existing.receipt is not null then
    if digest = v_existing.request_digest and (p->>'receipt' is null or p->>'receipt' = v_existing.receipt) then
      return jsonb_build_object('status', 'replay', 'retryable', false, 'reason', 'already_applied', 'receipt', v_existing.receipt);
    end if;
    return jsonb_build_object('status', 'conflict', 'retryable', false, 'reason', 'receipt_conflict', 'receipt', v_existing.receipt);
  end if;
  if found and v_existing.status = 'rejected' then
    return jsonb_build_object('status', 'refused', 'retryable', false, 'reason', 'already_refused', 'receipt', null);
  end if;

  if exists (select 1 from canon.privacy_tombstones where business_id = v_business and kind = 'tenant') then
    return jsonb_build_object('status', 'refused', 'retryable', false, 'reason', 'tenant_purged', 'receipt', null);
  end if;
  if (mode = 'synthetic_isolated') is distinct from (coalesce(p->>'synthetic', 'false') = 'true' or p->>'evidenceQuality' is not distinct from 'synthetic') then
    return jsonb_build_object('status', 'refused', 'retryable', false, 'reason', 'synthetic_not_merchant_evidence', 'receipt', null);
  end if;
  if exists (select 1 from canon.consent_lineage l where l.business_id = v_business and l.consent_id = v_consent
       and (l.provider <> v_provider or l.provider_account_id <> v_account)) then
    return jsonb_build_object('status', 'refused', 'retryable', false, 'reason', 'consent_boundary', 'receipt', null);
  end if;

  if v_event in ('revocation', 'retention_expiry', 'privacy_purge', 'tenant_purge') then
    if v_event = 'tenant_purge' then
      insert into canon.privacy_tombstones(business_id, kind) values (v_business, 'tenant') on conflict do nothing;
      perform canon.scrub_projection(v_business);
    else
      if v_consent is null or v_provider is null or v_account is null then
        return jsonb_build_object('status', 'refused', 'retryable', false, 'reason', 'consent_id', 'receipt', null);
      end if;
      insert into canon.consent_lineage(business_id, consent_id, provider, provider_account_id, state)
      values (v_business, v_consent, v_provider, v_account,
              case v_event when 'revocation' then 'revoked' when 'retention_expiry' then 'expired' else 'purged' end)
      on conflict (business_id, consent_id, state) do nothing;
      if v_event = 'privacy_purge' then
        insert into canon.privacy_tombstones(business_id, kind, consent_id)
        values (v_business, 'consent', v_consent) on conflict do nothing;
        perform canon.scrub_projection(v_business, v_consent);
      end if;
      perform canon.refresh_current(business_id, identity_id, normalizer_id, normalizer_version)
        from (select distinct business_id, identity_id, normalizer_id, normalizer_version from canon.projection_versions
          where business_id = v_business and provider = v_provider and provider_account_id = v_account) affected;
    end if;
    v_receipt := 'canon1:' || encode(sha256(convert_to(v_business::text || ':' || v_delivery, 'UTF8')), 'hex');
    insert into canon.transport_inbox(business_id, delivery_id, receipt, status, request_digest)
    values (v_business, v_delivery, v_receipt, 'applied', digest);
    return jsonb_build_object('status', 'applied', 'retryable', false, 'reason', case v_event
      when 'revocation' then 'account_quarantine' when 'privacy_purge' then 'consent_purged'
      when 'tenant_purge' then 'tenant_purged' else 'consent_expired' end, 'receipt', v_receipt);
  end if;

  if v_event not in ('observation', 'deletion') then
    return jsonb_build_object('status', 'refused', 'retryable', false, 'reason', 'unsupported_event', 'receipt', null);
  end if;
  if v_record is null or v_observed is null or v_provider is null or v_account is null
     or (v_event = 'observation' and (v_version is null or v_normalizer is null or v_normalizer_version is null or v_hash is null)) then
    return jsonb_build_object('status', 'refused', 'retryable', false, 'reason', 'incomplete_envelope', 'receipt', null);
  end if;
  if v_event = 'observation' and (jsonb_typeof(p->'records') is distinct from 'array'
      or (jsonb_array_length(p->'records') = 0 and coalesce(jsonb_array_length(p->'issues'), 0) = 0)) then
    return jsonb_build_object('status', 'refused', 'retryable', false, 'reason', 'records_required', 'receipt', null);
  end if;

  select state into v_latest from canon.consent_lineage
   where business_id = v_business and consent_id = v_consent
   order by case state when 'purged' then 1 when 'revoked' then 2 when 'expired' then 3 else 4 end
   limit 1;
  if v_consent is null or v_latest in ('revoked', 'expired', 'purged') or (v_latest is null and v_consent_state is distinct from 'granted') then
    return jsonb_build_object('status', 'refused', 'retryable', false, 'reason', 'consent_blocked', 'receipt', null);
  end if;
  if exists (select 1 from canon.privacy_tombstones where business_id = v_business and source_version_id = v_version) then
    return jsonb_build_object('status', 'refused', 'retryable', false, 'reason', 'purged_version', 'receipt', null);
  end if;
  v_receipt := 'canon1:' || encode(sha256(convert_to(v_business::text || ':' || v_delivery, 'UTF8')), 'hex');
  if p->>'receipt' is not null and p->>'receipt' <> v_receipt then
    return jsonb_build_object('status', 'conflict', 'retryable', false, 'reason', 'receipt_mismatch', 'receipt', null);
  end if;

  if exists (
    select 1 from canon.projection_receipts
     where business_id = v_business and source_version_id = v_version
       and normalizer_id = v_normalizer and normalizer_version = v_normalizer_version
       and payload_hash <> v_hash
  ) then
    return jsonb_build_object('status', 'conflict', 'retryable', false, 'reason', 'source_version_conflict', 'receipt', null);
  end if;

  for rec in select value from jsonb_array_elements(p->'records') loop
    if rec->>'businessId' is not null and (rec->>'businessId')::uuid <> v_business then
      return jsonb_build_object('status', 'refused', 'retryable', false, 'reason', 'tenant_boundary', 'receipt', null);
    end if;
    if rec ? 'payload' or rec ? 'rawPayload' or rec ? 'credential' then
      return jsonb_build_object('status', 'refused', 'retryable', false, 'reason', 'raw_evidence_not_stored', 'receipt', null);
    end if;
    v_scope := rec->>'scope';
    v_external := rec->>'externalId';
    v_parent := nullif(rec->>'parentKey', '');
    v_dataset := nullif(rec->>'datasetKey', '');
    v_object := rec->>'objectType';
    if v_scope is null or v_scope not in ('account', 'dataset', 'parent') or v_external is null or length(btrim(v_external)) = 0 or v_object is null then
      return jsonb_build_object('status', 'refused', 'retryable', false, 'reason', 'identity_scope', 'receipt', null);
    end if;
    if v_scope = 'parent' and (v_parent is null or v_external like v_parent || ':%') then
      return jsonb_build_object('status', 'refused', 'retryable', false, 'reason', 'qualified_native_id', 'receipt', null);
    end if;
    if v_scope = 'dataset' and v_dataset is null then
      return jsonb_build_object('status', 'refused', 'retryable', false, 'reason', 'dataset_required', 'receipt', null);
    end if;
    if v_scope = 'account' then v_dataset := null; v_parent := null; end if;
    if v_scope = 'dataset' then v_parent := null; end if;
    if v_scope = 'parent' then v_dataset := null; end if;
  end loop;

  if v_latest is null then
    insert into canon.consent_lineage(business_id, consent_id, provider, provider_account_id, state)
    values (v_business, v_consent, v_provider, v_account, 'granted');
  end if;

  if v_event = 'deletion' then
    insert into canon.source_lifecycle as l
      (business_id, provider, provider_account_id, source_key, consent_id, source_updated_at, observed_at, source_state)
    values (v_business, v_provider, v_account, v_source_key, v_consent, v_source_updated, v_observed, v_source_state)
    on conflict (business_id, provider, provider_account_id, source_key, consent_id) do update
      set source_updated_at = excluded.source_updated_at, observed_at = excluded.observed_at, source_state = excluded.source_state
    where row(coalesce(excluded.source_updated_at, '-infinity'), excluded.observed_at, excluded.source_state = 'deleted')
        > row(coalesce(l.source_updated_at, '-infinity'), l.observed_at, l.source_state = 'deleted');
    get diagnostics changed = row_count;
    insert into canon.transport_inbox(business_id, delivery_id, receipt, status, request_digest)
    values (v_business, v_delivery, v_receipt, 'applied', digest);
    return jsonb_build_object('status', 'applied', 'retryable', false, 'reason', case when changed = 0 then 'stale_lifecycle_ignored'
      when v_source_state = 'deleted' then 'source_deleted' else 'source_cancelled' end, 'receipt', v_receipt);
  end if;

  insert into canon.version_consents as c(business_id, source_version_id, consent_id, observed_at)
  values (v_business, v_version, v_consent, v_observed)
  on conflict (business_id, source_version_id, consent_id) do update set observed_at = greatest(c.observed_at, excluded.observed_at);
  changed := 0;

  insert into canon.provider_accounts(business_id, provider, external_account_id, display_name, status)
  values (v_business, v_provider, v_account, v_account, 'active')
  on conflict (business_id, provider, external_account_id) do nothing;

  for rec in select value from jsonb_array_elements(p->'records') loop
    v_scope := rec->>'scope';
    v_external := rec->>'externalId';
    v_parent := nullif(rec->>'parentKey', '');
    v_dataset := nullif(rec->>'datasetKey', '');
    v_object := rec->>'objectType';
    v_kind := coalesce(rec->>'kind', v_object);
    if v_scope = 'account' then v_dataset := null; v_parent := null; end if;
    if v_scope = 'dataset' then v_parent := null; end if;
    if v_scope = 'parent' then v_dataset := null; end if;

    insert into canon.external_identities(
      business_id, provider, provider_account_id, scope, dataset_key, object_type, parent_key, external_id, generation, status)
    values (v_business, v_provider, v_account, v_scope, v_dataset, v_object, v_parent, v_external, 1, 'current')
    on conflict do nothing;

    select id into v_identity from canon.external_identities
     where business_id = v_business and provider = v_provider and provider_account_id = v_account
       and scope = v_scope and object_type = v_object and external_id = v_external and status = 'current'
       and coalesce(dataset_key, '') = coalesce(v_dataset, '')
       and coalesce(parent_key, '') = coalesce(v_parent, '')
     for update;

    insert into canon.identity_sightings(business_id, identity_id, connection_id, source_version_id, observed_at)
    values (v_business, v_identity, nullif(p->>'connectionId', '')::uuid, v_version, v_observed)
    on conflict (business_id, identity_id, source_version_id) do nothing;

    insert into canon.projection_versions(
      business_id, identity_id, provider, provider_account_id, record_id, version_no, source_version_id,
      payload_hash, source_updated_at, observed_at, source_state, normalizer_id, normalizer_version,
      out_of_order, consent_id, delivery_id, normalized_body, source_key)
    values (
      v_business, v_identity, v_provider, v_account, v_record, v_version_no, v_version,
      v_hash, v_source_updated, v_observed, v_source_state, v_normalizer, v_normalizer_version,
      false, v_consent, v_delivery, rec, v_source_key)
    on conflict (business_id, identity_id, source_version_id, normalizer_id, normalizer_version, payload_hash) do nothing;
    if found then changed := changed + 1; end if;
    perform canon.refresh_current(v_business, v_identity, v_normalizer, v_normalizer_version);
  end loop;

  for issue in select value from jsonb_array_elements(coalesce(p->'issues', '[]'::jsonb)) loop
    insert into canon.normalization_issues(business_id, delivery_id, code, detail, consent_id, body)
    values (v_business, v_delivery, issue->>'code', coalesce(issue->>'detail', ''), v_consent, issue->'issue')
    on conflict (business_id, delivery_id, code) do nothing;
  end loop;

  insert into canon.projection_receipts(business_id, source_version_id, normalizer_id, normalizer_version, payload_hash, collected_at)
  values (v_business, v_version, v_normalizer, v_normalizer_version, v_hash, v_observed)
  on conflict do nothing;
  insert into canon.transport_inbox(business_id, delivery_id, receipt, status, request_digest)
  values (v_business, v_delivery, v_receipt, 'applied', digest);
  return jsonb_build_object('status', case when changed = 0 then 'freshness' else 'applied' end, 'retryable', false,
    'reason', case when changed = 0 then 'freshness_only' else 'versions_stored' end, 'receipt', v_receipt);
end $$;

create function canon.open_report(p_business uuid) returns void
language plpgsql security definer set search_path = canon, pg_temp as $$
begin
  perform canon.require_business(p_business);
  perform set_config('canon.business_id', p_business::text, true);
end $$;

create view canon.merchant_current as
select business_id, identity_id, normalizer_id, normalizer_version, source_version_id, selection, freshness_at
from canon.projection_current
where business_id = nullif(current_setting('canon.business_id', true), '')::uuid
and exists (select 1 from canon.business_access a where a.business_id = projection_current.business_id and a.principal = session_user);

create function canon.decide_link(p_business uuid, p_link uuid, p_status text) returns void
language plpgsql security definer set search_path = canon, pg_temp as $$
declare
  row canon.entity_links%rowtype;
begin
  perform canon.require_business(p_business);
  select * into row from canon.entity_links where business_id = p_business and id = p_link;
  if not found then raise exception 'link_not_found'; end if;
  if row.method = 'probabilistic' and p_status = 'verified' then
    raise exception 'probabilistic_not_verified';
  end if;
  update canon.entity_links set status = p_status where business_id = p_business and id = p_link;
end $$;

create function canon.reapply_tombstones() returns int
language plpgsql security definer set search_path = canon, pg_temp as $$
declare t record; n int := 0;
begin
  for t in select distinct business_id, kind, consent_id from canon.privacy_tombstones loop
    perform pg_advisory_xact_lock(hashtextextended(t.business_id::text, 0));
    n := n + canon.scrub_projection(t.business_id, t.consent_id);
  end loop;
  return n;
end $$;

-- These JSON results are query responses over current relational rows, with no stored business snapshot.
create function canon.read_projection(p_business uuid, p_mode text) returns jsonb
language plpgsql stable security definer set search_path = canon, pg_temp as $$
begin
  if canon.require_business(p_business) <> p_mode then raise exception 'business_not_authorized' using errcode = '42501'; end if;
  return jsonb_build_object(
    'versions', coalesce((select jsonb_agg(jsonb_build_object(
      'id', v.identity_id, 'record', v.normalized_body->'record', 'consent', v.active_consent_id,
      'observedAt', v.active_observed_at, 'sourceState', coalesce(l.source_state, v.source_state),
      'sourceVersion', v.source_version_id, 'normalizer', v.normalizer_id, 'normalizerVersion', v.normalizer_version,
      'selection', case when c.source_version_id = v.source_version_id then c.selection end))
      from canon.active_versions v join canon.projection_current c using (business_id, identity_id, normalizer_id, normalizer_version)
      left join lateral (select x.source_state from canon.source_lifecycle x
        where x.business_id = v.business_id and x.provider = v.provider and x.provider_account_id = v.provider_account_id
          and x.source_key = coalesce(v.source_key, v.record_id::text) and x.consent_id = v.active_consent_id
          and coalesce(x.source_updated_at, '-infinity') >= coalesce(v.source_updated_at, '-infinity')
          and (x.source_updated_at is not null or x.observed_at >= v.observed_at)
        order by x.source_updated_at desc nulls last, x.observed_at desc limit 1) l on true
      where v.business_id = p_business and v.normalized_body ? 'record'), '[]'::jsonb),
    'ambiguous', coalesce((select jsonb_agg(identity_id) from canon.projection_current where business_id = p_business and selection = 'ambiguous'), '[]'::jsonb));
end $$;

create function canon.worker_inbox(p_business uuid) returns jsonb
language plpgsql stable security definer set search_path = canon, pg_temp as $$
begin
  perform canon.require_business(p_business);
  return coalesce((select jsonb_object_agg(id, body) from (
    select w.delivery_id as id, w.body from canon.worker_attempts w where w.business_id = p_business
      and not exists (select 1 from canon.transport_inbox i where i.business_id = p_business and i.delivery_id = w.delivery_id)
    union all
    select i.delivery_id, coalesce(w.body, '{}'::jsonb) || jsonb_build_object('deliveryId', i.delivery_id,
      'status', case when w.body->>'status' in ('acknowledged','held') then w.body->>'status' else 'applied' end, 'receipt', i.receipt)
    from canon.transport_inbox i left join canon.worker_attempts w using (business_id, delivery_id)
    where i.business_id = p_business and i.status = 'applied'
  ) entries), '{}'::jsonb);
end $$;

create function canon.record_worker_attempt(p_business uuid, p_delivery text, p_body jsonb) returns void
language plpgsql security definer set search_path = canon, pg_temp as $$
begin
  perform canon.require_business(p_business);
  insert into canon.worker_attempts as a(business_id, delivery_id, body)
  values (p_business, p_delivery, p_body)
  on conflict (business_id, delivery_id) do update set body = excluded.body;
end $$;

create function canon.retry_delivery(p_business uuid, p_delivery text) returns boolean
language plpgsql security definer set search_path = canon, pg_temp as $$
begin
  perform canon.require_business(p_business);
  perform pg_advisory_xact_lock(hashtextextended(p_business::text, 0));
  delete from canon.worker_attempts where business_id = p_business and delivery_id = p_delivery
    and body->>'status' in ('failed', 'held');
  return found;
end $$;

alter table canon.business_access enable row level security;
alter table canon.source_lifecycle enable row level security;
alter table canon.version_consents enable row level security;
alter table canon.worker_attempts enable row level security;
alter table canon.consent_lineage enable row level security;
alter table canon.normalization_issues enable row level security;

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'canon_reviewer') then create role canon_reviewer nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'canon_privacy') then create role canon_privacy nologin; end if;
end $$;

revoke all on all tables in schema canon from canon_projection, canon_report_reader, canon_reviewer, canon_privacy;
revoke all on all functions in schema canon from public, canon_projection, canon_report_reader, canon_reviewer, canon_privacy;
grant usage on schema canon to canon_projection, canon_report_reader, canon_reviewer, canon_privacy;
grant execute on function canon.project_delivery(jsonb) to canon_projection;
grant execute on function canon.open_report(uuid) to canon_report_reader, canon_reviewer;
grant select on canon.merchant_current to canon_report_reader;
grant execute on function canon.decide_link(uuid, uuid, text) to canon_reviewer;
grant execute on function canon.project_delivery(jsonb), canon.reapply_tombstones() to canon_privacy;

grant execute on function canon.read_projection(uuid, text) to canon_projection, canon_report_reader;
grant execute on function canon.worker_inbox(uuid), canon.record_worker_attempt(uuid, text, jsonb), canon.retry_delivery(uuid, text) to canon_projection;
