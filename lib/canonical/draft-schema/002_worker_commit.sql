-- Local projection commit for the worker. Not an application migration and not for a hosted database.
-- The first version of a delivery goes through canon.commit_delivery. Further versions of that
-- delivery are inserted here because the inbox key is the delivery, not the normalized record.

create table if not exists canon.worker_snapshots (
  business_id uuid primary key,
  mode text not null check (mode in ('merchant', 'synthetic_isolated')),
  body jsonb not null,
  updated_at timestamptz not null default now()
);
revoke all on table canon.worker_snapshots from public;
alter table canon.worker_snapshots enable row level security;

create or replace function canon.commit_delivery(
  p_business uuid,
  p_delivery text,
  p_receipt text,
  p_identity uuid,
  p_provider text,
  p_account text,
  p_record uuid,
  p_version_no bigint,
  p_source_version uuid,
  p_payload_hash text,
  p_source_updated timestamptz,
  p_observed timestamptz,
  p_source_state text,
  p_normalizer text,
  p_normalizer_version text
) returns text
language plpgsql security definer set search_path = canon, pg_temp as $$
begin
  if p_receipt is null or length(p_receipt) < 8 then
    raise exception 'projection_failed_has_no_receipt';
  end if;
  if exists (
    select 1 from canon.privacy_tombstones
     where business_id = p_business
       and (kind = 'tenant' or source_version_id = p_source_version
            or (kind = 'consent' and provider is not null and provider = p_provider and (provider_account_id is null or provider_account_id = p_account)))
  ) then
    raise exception 'purged_data_cannot_be_restored';
  end if;
  insert into canon.transport_inbox(business_id, delivery_id, receipt, status)
  values (p_business, p_delivery, p_receipt, 'applied')
  on conflict (business_id, delivery_id) do nothing;
  if exists (
    select 1 from canon.transport_inbox
     where business_id = p_business and delivery_id = p_delivery and receipt is distinct from p_receipt
  ) then
    raise exception 'delivery_receipt_conflict';
  end if;
  insert into canon.projection_versions(
    business_id, identity_id, provider, provider_account_id, record_id, version_no, source_version_id,
    payload_hash, source_updated_at, observed_at, source_state, normalizer_id, normalizer_version, out_of_order
  ) values (
    p_business, p_identity, p_provider, p_account, p_record, p_version_no, p_source_version,
    p_payload_hash, p_source_updated, p_observed, p_source_state, p_normalizer, p_normalizer_version, false
  ) on conflict do nothing;
  insert into canon.projection_receipts(business_id, source_version_id, normalizer_id, normalizer_version, payload_hash, collected_at)
  values (p_business, p_source_version, p_normalizer, p_normalizer_version, p_payload_hash, p_observed)
  on conflict (business_id, source_version_id, normalizer_id, normalizer_version, payload_hash)
  do update set collected_at = greatest(canon.projection_receipts.collected_at, excluded.collected_at);
  return p_receipt;
end $$;

create or replace function canon.persist_projection(p_business uuid, p_mode text, p_body jsonb, p_versions jsonb, p_inbox jsonb, p_tombstones jsonb) returns void
language plpgsql security definer set search_path = canon, pg_temp as $$
declare row jsonb; identity uuid; delivery text; wanted text;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_business::text, 0));
  insert into canon.worker_snapshots(business_id, mode, body)
  values (p_business, p_mode, p_body)
  on conflict (business_id) do update set mode = excluded.mode, body = excluded.body, updated_at = now();

  for row in select value from jsonb_array_elements(coalesce(p_versions, '[]'::jsonb)) loop
    insert into canon.external_identities(
      business_id, provider, provider_account_id, scope, dataset_key, object_type, parent_key, external_id, generation, status
    )
    select p_business, row->>'provider', row->>'account', row->>'scope',
      nullif(row->>'datasetKey', ''), row->>'objectType', nullif(row->>'parentKey', ''), row->>'externalId', 1, 'current'
    where not exists (
      select 1 from canon.external_identities e
       where e.business_id = p_business and e.status = 'current' and e.provider = row->>'provider'
         and e.provider_account_id = row->>'account' and e.scope = row->>'scope' and e.object_type = row->>'objectType'
         and e.external_id = row->>'externalId'
         and coalesce(e.dataset_key, '') = coalesce(nullif(row->>'datasetKey', ''), '')
         and coalesce(e.parent_key, '') = coalesce(nullif(row->>'parentKey', ''), '')
    );
    select e.id into identity from canon.external_identities e
     where e.business_id = p_business and e.status = 'current' and e.provider = row->>'provider'
       and e.provider_account_id = row->>'account' and e.scope = row->>'scope' and e.object_type = row->>'objectType'
       and e.external_id = row->>'externalId'
       and coalesce(e.dataset_key, '') = coalesce(nullif(row->>'datasetKey', ''), '')
       and coalesce(e.parent_key, '') = coalesce(nullif(row->>'parentKey', ''), '');
    perform canon.commit_delivery(
      p_business, row->>'deliveryId', row->>'receipt', identity, row->>'provider', row->>'account',
      (row->>'recordId')::uuid, nullif(row->>'versionNo', '')::bigint, (row->>'sourceVersionId')::uuid, row->>'payloadHash',
      nullif(row->>'sourceUpdated', '')::timestamptz, (row->>'observedAt')::timestamptz, row->>'sourceState',
      row->>'normalizerId', row->>'normalizerVersion'
    );
    update canon.projection_versions set out_of_order = coalesce((row->>'outOfOrder')::boolean, false)
     where business_id = p_business and source_version_id = (row->>'sourceVersionId')::uuid
       and normalizer_id = row->>'normalizerId' and normalizer_version = row->>'normalizerVersion'
       and payload_hash = row->>'payloadHash';
    insert into canon.projection_current(business_id, identity_id, normalizer_id, normalizer_version, source_version_id, selection, freshness_at)
    values (
      p_business, identity, row->>'normalizerId', row->>'normalizerVersion',
      nullif(row->>'currentSourceVersionId', '')::uuid, row->>'selection', nullif(row->>'freshnessAt', '')::timestamptz
    )
    on conflict (business_id, identity_id, normalizer_id, normalizer_version)
    do update set source_version_id = excluded.source_version_id, selection = excluded.selection, freshness_at = excluded.freshness_at;
  end loop;

  for row in select value from jsonb_array_elements(coalesce(p_inbox, '[]'::jsonb)) loop
    delivery := row->>'deliveryId';
    wanted := row->>'receipt';
    if wanted is null or length(wanted) < 8 then continue; end if;
    insert into canon.transport_inbox(business_id, delivery_id, receipt, status)
    values (p_business, delivery, wanted, 'applied')
    on conflict (business_id, delivery_id) do nothing;
    if exists (
      select 1 from canon.transport_inbox inbox
       where inbox.business_id = p_business and inbox.delivery_id = delivery and inbox.receipt is distinct from wanted
    ) then
      raise exception 'delivery_receipt_conflict';
    end if;
  end loop;

  -- Tombstones name source versions, not the whole account, so a later consent can still project.
  insert into canon.privacy_tombstones(business_id, kind, consent_id, provider, provider_account_id, source_version_id)
  select p_business, t.kind, t.consent_id, null, null, t.source_version_id
    from jsonb_to_recordset(coalesce(p_tombstones, '[]'::jsonb)) as t(kind text, consent_id uuid, source_version_id uuid)
   where t.kind = 'consent' and t.consent_id is not null and t.source_version_id is not null
     and not exists (
       select 1 from canon.privacy_tombstones existing
        where existing.business_id = p_business and existing.source_version_id = t.source_version_id
     );
  insert into canon.privacy_tombstones(business_id, kind, consent_id, provider, provider_account_id, source_version_id)
  select p_business, 'tenant', null, null, null, null
    from jsonb_to_recordset(coalesce(p_tombstones, '[]'::jsonb)) as t(kind text)
   where t.kind = 'tenant'
     and not exists (select 1 from canon.privacy_tombstones existing where existing.business_id = p_business and existing.kind = 'tenant');
end $$;

create or replace function canon.load_projection(p_business uuid) returns jsonb
language sql stable security definer set search_path = canon, pg_temp as $$
  select body from canon.worker_snapshots where business_id = p_business
$$;

revoke all on function canon.persist_projection(uuid, text, jsonb, jsonb, jsonb, jsonb), canon.load_projection(uuid) from public;
grant execute on function canon.persist_projection(uuid, text, jsonb, jsonb, jsonb, jsonb) to canon_projection;
grant execute on function canon.load_projection(uuid) to canon_projection, canon_report_reader;
