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
  winner canon.projection_versions%rowtype;
  selection text;
begin
  update canon.projection_versions v
     set out_of_order = exists (
       select 1 from canon.projection_versions o
        where o.business_id = v.business_id and o.identity_id = v.identity_id
          and o.normalizer_id = v.normalizer_id and o.normalizer_version = v.normalizer_version
          and o.purged_at is null and v.purged_at is null
          and canon.version_later(o.source_updated_at, o.record_id, o.version_no, o.observed_at,
                                  v.source_updated_at, v.record_id, v.version_no, v.observed_at))
   where v.business_id = p_business and v.identity_id = p_identity
     and v.normalizer_id = p_normalizer and v.normalizer_version = p_normalizer_version;

  select count(*) into frontier_count
    from canon.projection_versions v
   where v.business_id = p_business and v.identity_id = p_identity
     and v.normalizer_id = p_normalizer and v.normalizer_version = p_normalizer_version
     and v.purged_at is null
     and not exists (
       select 1 from canon.projection_versions o
        where o.business_id = v.business_id and o.identity_id = v.identity_id
          and o.normalizer_id = v.normalizer_id and o.normalizer_version = v.normalizer_version
          and o.purged_at is null
          and (o.source_version_id, o.payload_hash) is distinct from (v.source_version_id, v.payload_hash)
          and canon.version_later(o.source_updated_at, o.record_id, o.version_no, o.observed_at,
                                  v.source_updated_at, v.record_id, v.version_no, v.observed_at));

  select v.* into winner
    from canon.projection_versions v
   where v.business_id = p_business and v.identity_id = p_identity
     and v.normalizer_id = p_normalizer and v.normalizer_version = p_normalizer_version
     and v.purged_at is null
     and not exists (
       select 1 from canon.projection_versions o
        where o.business_id = v.business_id and o.identity_id = v.identity_id
          and o.normalizer_id = v.normalizer_id and o.normalizer_version = v.normalizer_version
          and o.purged_at is null
          and canon.version_later(o.source_updated_at, o.record_id, o.version_no, o.observed_at,
                                  v.source_updated_at, v.record_id, v.version_no, v.observed_at))
   limit 1;

  if not found or frontier_count = 0 then
    insert into canon.projection_current(business_id, identity_id, normalizer_id, normalizer_version, source_version_id, selection, freshness_at)
    values (p_business, p_identity, p_normalizer, p_normalizer_version, null, 'none', null)
    on conflict (business_id, identity_id, normalizer_id, normalizer_version) do update
      set source_version_id = null, selection = 'none';
    return;
  elsif frontier_count > 1 then
    selection := 'ambiguous';
    winner.source_version_id := null;
  elsif winner.source_updated_at is not null then
    selection := 'source_time';
  elsif winner.version_no is not null then
    selection := 'lineage_version';
  else
    selection := 'collection_order_only';
  end if;

  insert into canon.projection_current(business_id, identity_id, normalizer_id, normalizer_version, source_version_id, selection, freshness_at)
  values (p_business, p_identity, p_normalizer, p_normalizer_version,
          case when selection = 'ambiguous' then null else winner.source_version_id end,
          selection, winner.observed_at)
  on conflict (business_id, identity_id, normalizer_id, normalizer_version) do update
    set source_version_id = excluded.source_version_id,
        selection = excluded.selection,
        freshness_at = coalesce(excluded.freshness_at, canon.projection_current.freshness_at);

  if selection <> 'ambiguous' and winner.source_version_id is not null then
    insert into canon.observed_entities(
      business_id, kind, identity_id, source_updated_at, freshness_at, normalizer_id, normalizer_version, source_version_id, body)
    values (p_business, winner.normalized_body->>'kind', p_identity, winner.source_updated_at, winner.observed_at,
            p_normalizer, p_normalizer_version, winner.source_version_id, winner.normalized_body)
    on conflict (business_id, identity_id, normalizer_id, normalizer_version) where identity_id is not null do update
      set source_updated_at = excluded.source_updated_at,
          freshness_at = excluded.freshness_at,
          source_version_id = excluded.source_version_id,
          body = excluded.body,
          kind = excluded.kind;
  end if;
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
begin
  if v_business is null or coalesce(length(v_delivery), 0) < 8 or v_event is null then
    return jsonb_build_object('status', 'refused', 'retryable', false, 'reason', 'delivery_identity', 'receipt', null);
  end if;
  perform pg_advisory_xact_lock(hashtext(v_business::text), hashtext(v_delivery));

  select * into v_existing from canon.transport_inbox where business_id = v_business and delivery_id = v_delivery for update;
  if found and v_existing.receipt is not null then
    if p->>'receipt' is null or p->>'receipt' = v_existing.receipt then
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
  if coalesce(p->>'synthetic', 'false') = 'true' or p->>'evidenceQuality' = 'synthetic' then
    insert into canon.transport_inbox(business_id, delivery_id, receipt, status) values (v_business, v_delivery, null, 'rejected');
    return jsonb_build_object('status', 'refused', 'retryable', false, 'reason', 'synthetic_not_merchant_evidence', 'receipt', null);
  end if;

  if v_event = 'revocation' then
    if v_consent is null or v_provider is null or v_account is null then
      return jsonb_build_object('status', 'refused', 'retryable', false, 'reason', 'consent_id', 'receipt', null);
    end if;
    insert into canon.consent_lineage(business_id, consent_id, provider, provider_account_id, state)
    values (v_business, v_consent, v_provider, v_account, 'revoked')
    on conflict (business_id, consent_id, state) do nothing;
    v_receipt := 'canon1:revocation:' || v_delivery;
    insert into canon.transport_inbox(business_id, delivery_id, receipt, status) values (v_business, v_delivery, v_receipt, 'applied');
    return jsonb_build_object('status', 'applied', 'retryable', false, 'reason', 'account_quarantine', 'receipt', v_receipt);
  end if;

  if v_event = 'retention_expiry' then
    if v_consent is null then
      return jsonb_build_object('status', 'refused', 'retryable', false, 'reason', 'consent_id', 'receipt', null);
    end if;
    insert into canon.consent_lineage(business_id, consent_id, provider, provider_account_id, state)
    values (v_business, v_consent, v_provider, v_account, 'expired')
    on conflict (business_id, consent_id, state) do nothing;
    v_receipt := 'canon1:retention_expiry:' || v_delivery;
    insert into canon.transport_inbox(business_id, delivery_id, receipt, status) values (v_business, v_delivery, v_receipt, 'applied');
    return jsonb_build_object('status', 'applied', 'retryable', false, 'reason', 'consent_expired', 'receipt', v_receipt);
  end if;

  if v_event = 'privacy_purge' then
    if v_consent is null or v_provider is null or v_account is null then
      return jsonb_build_object('status', 'refused', 'retryable', false, 'reason', 'consent_id', 'receipt', null);
    end if;
    insert into canon.consent_lineage(business_id, consent_id, provider, provider_account_id, state)
    values (v_business, v_consent, v_provider, v_account, 'purged')
    on conflict (business_id, consent_id, state) do nothing;
    insert into canon.privacy_tombstones(business_id, kind, consent_id, provider, provider_account_id, source_version_id)
    select distinct v_business, 'consent', v_consent, v_provider, v_account, source_version_id
      from canon.projection_versions
     where business_id = v_business and provider = v_provider and provider_account_id = v_account and consent_id = v_consent;
    update canon.projection_versions
       set purged_at = now()
     where business_id = v_business and provider = v_provider and provider_account_id = v_account and consent_id = v_consent;
    perform canon.refresh_current(business_id, identity_id, normalizer_id, normalizer_version)
      from canon.projection_versions
     where business_id = v_business and provider = v_provider and provider_account_id = v_account;
    v_receipt := 'canon1:privacy_purge:' || v_delivery;
    insert into canon.transport_inbox(business_id, delivery_id, receipt, status) values (v_business, v_delivery, v_receipt, 'applied');
    return jsonb_build_object('status', 'applied', 'retryable', false, 'reason', 'consent_privacy_purge', 'receipt', v_receipt);
  end if;

  if v_event = 'tenant_purge' then
    insert into canon.privacy_tombstones(business_id, kind, consent_id, provider, provider_account_id, source_version_id)
    values (v_business, 'tenant', null, null, null, null);
    update canon.projection_versions set purged_at = now() where business_id = v_business;
    perform canon.refresh_current(business_id, identity_id, normalizer_id, normalizer_version)
      from (select distinct business_id, identity_id, normalizer_id, normalizer_version from canon.projection_versions where business_id = v_business) s;
    v_receipt := 'canon1:tenant_purge:' || v_delivery;
    insert into canon.transport_inbox(business_id, delivery_id, receipt, status) values (v_business, v_delivery, v_receipt, 'applied');
    return jsonb_build_object('status', 'applied', 'retryable', false, 'reason', 'tenant_privacy_purge', 'receipt', v_receipt);
  end if;

  if v_event not in ('observation', 'deletion') then
    return jsonb_build_object('status', 'refused', 'retryable', false, 'reason', 'unsupported_event', 'receipt', null);
  end if;
  if v_version is null or v_record is null or v_normalizer is null or v_hash is null or v_observed is null or v_provider is null or v_account is null then
    return jsonb_build_object('status', 'refused', 'retryable', false, 'reason', 'incomplete_envelope', 'receipt', null);
  end if;
  if jsonb_typeof(p->'records') <> 'array' or jsonb_array_length(p->'records') = 0 then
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
  v_receipt := 'canon1:' || v_business::text || ':' || v_version::text || ':' || v_hash || ':' || v_normalizer || ':' || v_normalizer_version;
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
    if v_scope not in ('account', 'dataset', 'parent') or v_external is null or length(btrim(v_external)) = 0 or v_object is null then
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

  if v_event = 'deletion' and exists (
    select 1 from canon.projection_versions
     where business_id = v_business and record_id = v_record and payload_hash = v_hash
  ) then
    update canon.projection_versions
       set prior_source_states = prior_source_states || source_state,
           source_state = v_source_state
     where business_id = v_business and record_id = v_record and source_state is distinct from v_source_state;
    insert into canon.transport_inbox(business_id, delivery_id, receipt, status) values (v_business, v_delivery, v_receipt, 'applied');
    return jsonb_build_object('status', 'applied', 'retryable', false, 'reason', 'source_state_recorded', 'receipt', v_receipt);
  end if;

  if exists (
    select 1 from canon.projection_receipts
     where business_id = v_business and source_version_id = v_version
       and normalizer_id = v_normalizer and normalizer_version = v_normalizer_version
       and payload_hash = v_hash
  ) then
    update canon.projection_versions
       set observed_at = greatest(observed_at, v_observed)
     where business_id = v_business and source_version_id = v_version and payload_hash = v_hash
       and normalizer_id = v_normalizer and normalizer_version = v_normalizer_version and consent_id = v_consent;
    if not found then
      return jsonb_build_object('status', 'refused', 'retryable', false, 'reason', 'not_new_collection', 'receipt', null);
    end if;
    update canon.projection_current c
       set freshness_at = v_observed
      from canon.projection_versions v
     where v.business_id = c.business_id and v.identity_id = c.identity_id
       and v.normalizer_id = c.normalizer_id and v.normalizer_version = c.normalizer_version
       and v.source_version_id = v_version and v.consent_id = v_consent;
    insert into canon.transport_inbox(business_id, delivery_id, receipt, status) values (v_business, v_delivery, v_receipt, 'applied');
    return jsonb_build_object('status', 'freshness', 'retryable', false, 'reason', 'freshness_only', 'receipt', v_receipt);
  end if;

  if v_latest is null then
    insert into canon.consent_lineage(business_id, consent_id, provider, provider_account_id, state)
    values (v_business, v_consent, v_provider, v_account, 'granted');
  end if;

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
      out_of_order, consent_id, delivery_id, normalized_body)
    values (
      v_business, v_identity, v_provider, v_account, v_record, v_version_no, v_version,
      v_hash, v_source_updated, v_observed, v_source_state, v_normalizer, v_normalizer_version,
      false, v_consent, v_delivery, rec);
    perform canon.refresh_current(v_business, v_identity, v_normalizer, v_normalizer_version);
  end loop;

  if v_event = 'deletion' then
    update canon.projection_versions
       set prior_source_states = prior_source_states || source_state,
           source_state = v_source_state
     where business_id = v_business and record_id = v_record and source_state is distinct from v_source_state;
  end if;

  for issue in select value from jsonb_array_elements(coalesce(p->'issues', '[]'::jsonb)) loop
    insert into canon.normalization_issues(business_id, delivery_id, code, detail)
    values (v_business, v_delivery, issue->>'code', coalesce(issue->>'detail', ''))
    on conflict (business_id, delivery_id, code) do nothing;
  end loop;

  insert into canon.projection_receipts(business_id, source_version_id, normalizer_id, normalizer_version, payload_hash, collected_at)
  values (v_business, v_version, v_normalizer, v_normalizer_version, v_hash, v_observed);
  insert into canon.transport_inbox(business_id, delivery_id, receipt, status) values (v_business, v_delivery, v_receipt, 'applied');
  return jsonb_build_object('status', 'applied', 'retryable', false, 'reason', 'version_stored', 'receipt', v_receipt);
end $$;

create function canon.open_report(p_business uuid) returns void
language plpgsql security definer set search_path = canon, pg_temp as $$
declare
  claim uuid := nullif(current_setting('request.jwt.claim.business_id', true), '')::uuid;
begin
  if claim is null or claim is distinct from p_business then
    raise exception 'business_not_authorized';
  end if;
  perform set_config('canon.business_id', p_business::text, true);
end $$;

create view canon.merchant_current as
select business_id, identity_id, normalizer_id, normalizer_version, source_version_id, selection, freshness_at
from canon.projection_current
where business_id = nullif(current_setting('canon.business_id', true), '')::uuid;

create function canon.decide_link(p_business uuid, p_link uuid, p_status text) returns void
language plpgsql security definer set search_path = canon, pg_temp as $$
declare
  row canon.entity_links%rowtype;
begin
  if nullif(current_setting('canon.business_id', true), '')::uuid is distinct from p_business then
    raise exception 'business_not_authorized';
  end if;
  select * into row from canon.entity_links where business_id = p_business and id = p_link;
  if not found then raise exception 'link_not_found'; end if;
  if row.method = 'probabilistic' and p_status = 'verified' then
    raise exception 'probabilistic_not_verified';
  end if;
  update canon.entity_links set status = p_status where business_id = p_business and id = p_link;
end $$;

create function canon.reapply_tombstones() returns int
language plpgsql security definer set search_path = canon, pg_temp as $$
declare n int;
begin
  update canon.projection_versions v
     set purged_at = coalesce(v.purged_at, now())
    from canon.privacy_tombstones t
   where t.business_id = v.business_id
     and (t.kind = 'tenant' or t.source_version_id = v.source_version_id)
     and v.purged_at is null;
  get diagnostics n = row_count;
  return n;
end $$;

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
