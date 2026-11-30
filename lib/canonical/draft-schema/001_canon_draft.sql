-- DRAFT. Keep this file in lib/canonical/draft-schema.
-- Do not apply it to a hosted database and do not add it to the application migration chain.
-- Behavioral specification: lib/canonical, verified by scripts/canonical/architecture-verification.ts.
-- This DDL makes the corrected identity key, unverified probabilistic links,
-- weak deterministic rules, and operational deletion mutations unrepresentable.
-- It does not install a precedence integer. Ambiguous policies are rejected in lib/canonical/authority.ts.

create schema if not exists canon;

create table canon.provider_accounts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  provider text not null check (provider ~ '^[a-z0-9_.:-]+$'),
  external_account_id text not null check (length(btrim(external_account_id)) > 0),
  display_name text not null,
  status text not null check (status in ('active', 'disconnected', 'revoked')),
  created_at timestamptz not null default now(),
  unique (business_id, provider, external_account_id),
  unique (business_id, id)
);

create table canon.external_identities (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  provider text not null,
  provider_account_id text not null,
  scope text not null check (scope in ('account', 'dataset', 'parent')),
  dataset_key text,
  object_type text not null,
  parent_key text,
  external_id text not null check (length(btrim(external_id)) > 0 and external_id = btrim(external_id)),
  generation integer not null check (generation >= 1),
  status text not null check (status in ('current', 'superseded')),
  observed_entity_id uuid,
  created_at timestamptz not null default now(),
  superseded_at timestamptz,
  check (
    (scope = 'account' and dataset_key is null and parent_key is null)
    or (scope = 'dataset' and dataset_key is not null and parent_key is null)
    or (scope = 'parent' and parent_key is not null and dataset_key is null)
  ),
  unique (business_id, id)
);

-- Null scope columns are coalesced so Postgres does not treat them as distinct.
-- Connection id is intentionally absent. Reconnection must not mint a new identity.
create unique index external_identities_generation_key on canon.external_identities (
  business_id, provider, provider_account_id, scope, object_type, generation,
  coalesce(dataset_key, ''), coalesce(parent_key, ''), external_id
);
create unique index external_identities_current_key on canon.external_identities (
  business_id, provider, provider_account_id, scope, object_type,
  coalesce(dataset_key, ''), coalesce(parent_key, ''), external_id
) where status = 'current';

create table canon.identity_sightings (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  identity_id uuid not null,
  connection_id uuid,
  source_version_id uuid not null,
  observed_at timestamptz not null,
  foreign key (business_id, identity_id) references canon.external_identities (business_id, id),
  unique (business_id, identity_id, source_version_id)
);

create table canon.external_identity_aliases (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  provider text not null,
  provider_account_id text not null,
  scope text not null,
  dataset_key text,
  object_type text not null,
  parent_key text,
  external_id text not null,
  identity_id uuid not null,
  reason text not null check (reason in ('rename', 'recycle', 'manual', 'account_migration')),
  actor_id uuid not null,
  decided_at timestamptz not null,
  foreign key (business_id, identity_id) references canon.external_identities (business_id, id)
);
create unique index external_identity_alias_key on canon.external_identity_aliases (
  business_id, provider, provider_account_id, scope, object_type,
  coalesce(dataset_key, ''), coalesce(parent_key, ''), external_id
);

create table canon.merchant_identifiers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  kind text not null check (kind in ('sku', 'barcode', 'purchase_item_code', 'colour_code')),
  value text not null,
  subject_kind text not null,
  subject_id uuid not null,
  unique (business_id, id)
);
-- No unique index on (business_id, kind, value). Duplicate SKUs are flagged, not merged.

create table canon.observed_entities (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  kind text not null,
  identity_id uuid,
  quantity_kind text,
  currency char(3),
  amount_minor bigint,
  event_at timestamptz,
  source_updated_at timestamptz,
  freshness_at timestamptz,
  normalizer_id text not null,
  normalizer_version text not null,
  source_version_id uuid not null,
  body jsonb not null default '{}'::jsonb,
  check (kind <> 'inventory_quantity' or quantity_kind is not null),
  check (amount_minor is null or currency is not null),
  unique (business_id, id),
  foreign key (business_id, identity_id) references canon.external_identities (business_id, id)
);

create table canon.match_rules (
  id text not null,
  version text not null,
  keys text[] not null,
  semantics_established boolean not null,
  primary key (id, version),
  check (cardinality(keys) > 0),
  check (not (keys <@ array['amount', 'amount_minor', 'timestamp', 'occurred_at', 'currency']::text[])),
  check (not (semantics_established and 'sku' = any(keys)))
);

create table canon.entity_links (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  left_id uuid not null,
  right_id uuid not null,
  relation text not null check (relation in (
    'same_as', 'fulfils', 'pays_for', 'settles', 'tracks', 'returns', 'invoices', 'summarizes', 'represents'
  )),
  status text not null check (status in ('candidate', 'verified', 'conflicting', 'rejected', 'superseded')),
  method text not null check (method in ('deterministic_key', 'human_review', 'probabilistic', 'imported_legacy')),
  rule_id text not null,
  rule_version text not null,
  semantics_established boolean not null,
  confidence numeric,
  evidence_ref text not null,
  actor_id uuid,
  decided_at timestamptz,
  superseded_by uuid,
  check (status <> 'verified' or method in ('deterministic_key', 'human_review', 'imported_legacy')),
  check (method <> 'deterministic_key' or semantics_established),
  check (method <> 'probabilistic' or (confidence is not null and confidence >= 0 and confidence < 1 and status <> 'verified')),
  check (status <> 'verified' or method <> 'human_review' or actor_id is not null),
  check (left_id <> right_id),
  foreign key (rule_id, rule_version) references canon.match_rules (id, version),
  foreign key (business_id, left_id) references canon.observed_entities (business_id, id),
  foreign key (business_id, right_id) references canon.observed_entities (business_id, id),
  unique (business_id, id)
);

create table canon.link_allocations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  link_id uuid not null,
  source_id uuid not null,
  dimension text not null check (dimension in ('money', 'quantity')),
  amount_minor bigint not null check (amount_minor > 0),
  status text not null check (status in ('active', 'reversed')),
  foreign key (business_id, link_id) references canon.entity_links (business_id, id)
);
-- Reversed rows do not occupy this index. The sum cap is enforced by the trigger below.
create unique index link_allocations_active_key on canon.link_allocations (business_id, link_id, source_id, dimension)
  where status = 'active';

create table canon.allocation_caps (
  business_id uuid not null,
  source_id uuid not null,
  dimension text not null check (dimension in ('money', 'quantity')),
  cap_minor bigint not null check (cap_minor > 0),
  primary key (business_id, source_id, dimension)
);

create function canon.enforce_allocation_cap() returns trigger
language plpgsql set search_path = canon, pg_temp as $$
declare used bigint; cap bigint;
begin
  select cap_minor into cap from canon.allocation_caps
   where business_id = new.business_id and source_id = new.source_id and dimension = new.dimension;
  if cap is null then raise exception 'allocation_cap_required'; end if;
  select coalesce(sum(amount_minor), 0) into used from canon.link_allocations
   where business_id = new.business_id and source_id = new.source_id and dimension = new.dimension and status = 'active';
  if used > cap then raise exception 'allocation_exceeds_source'; end if;
  return new;
end $$;

create trigger link_allocations_cap after insert or update on canon.link_allocations
  for each row execute function canon.enforce_allocation_cap();

create table canon.authority_policies (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  authority_kind text not null check (authority_kind in (
    'record_creation', 'identity', 'field_value', 'state_transition', 'mutation',
    'financial', 'inventory', 'derived_metric', 'conflict_resolution'
  )),
  role text not null check (role in ('primary', 'approved_fallback', 'display_only')),
  target_type text not null check (target_type in ('provider_account', 'threadflo', 'manual', 'unknown', 'competing')),
  target_provider text,
  target_account_id text,
  capability text,
  entity_kind text,
  field_name text,
  operation text,
  location_id uuid,
  product_ref uuid,
  channel text,
  quantity_kind text,
  effective_from timestamptz not null,
  effective_to timestamptz,
  revoked_at timestamptz,
  permits_consequential_write boolean not null default false,
  max_age interval,
  approved_by uuid not null,
  approved_at timestamptz not null,
  check (effective_to is null or effective_to > effective_from),
  check (target_type <> 'provider_account' or (target_provider is not null and target_account_id is not null))
);
-- No precedence column. Equal specificity with different targets is ambiguous.

create table canon.adoption_proposals (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  observed_entity_id uuid not null,
  operation text not null,
  authority_resolution jsonb not null,
  status text not null check (status in ('proposed', 'approved', 'rejected', 'applied')),
  approved_by uuid,
  approved_at timestamptz,
  applied_at timestamptz,
  check (status <> 'approved' and status <> 'applied' or approved_by is not null),
  foreign key (business_id, observed_entity_id) references canon.observed_entities (business_id, id)
);

create table canon.projection_receipts (
  business_id uuid not null,
  source_version_id uuid not null,
  normalizer_id text not null,
  normalizer_version text not null,
  payload_hash text not null,
  collected_at timestamptz not null,
  primary key (business_id, source_version_id, normalizer_id, normalizer_version, payload_hash)
);

-- One current pointer per identity and normalizer. version_no is comparable only with the same record_id.
create table canon.projection_versions (
  business_id uuid not null,
  identity_id uuid not null,
  provider text not null,
  provider_account_id text not null,
  record_id uuid not null,
  version_no bigint,
  source_version_id uuid not null,
  payload_hash text not null,
  source_updated_at timestamptz,
  observed_at timestamptz not null,
  source_state text not null check (source_state in ('present', 'deleted', 'cancelled')),
  normalizer_id text not null,
  normalizer_version text not null,
  out_of_order boolean not null,
  purged_at timestamptz,
  primary key (business_id, source_version_id, normalizer_id, normalizer_version, payload_hash),
  foreign key (business_id, identity_id) references canon.external_identities (business_id, id)
);

create table canon.projection_current (
  business_id uuid not null,
  identity_id uuid not null,
  normalizer_id text not null,
  normalizer_version text not null,
  source_version_id uuid,
  selection text not null check (selection in ('source_time', 'lineage_version', 'collection_order_only', 'ambiguous', 'none')),
  freshness_at timestamptz,
  primary key (business_id, identity_id, normalizer_id, normalizer_version),
  foreign key (business_id, identity_id) references canon.external_identities (business_id, id)
);

create table canon.transport_inbox (
  business_id uuid not null,
  delivery_id text not null,
  receipt text,
  status text not null check (status in ('applied', 'rejected')),
  check (status <> 'applied' or receipt is not null),
  primary key (business_id, delivery_id)
);

create table canon.privacy_tombstones (
  business_id uuid not null,
  kind text not null check (kind in ('consent', 'tenant')),
  consent_id uuid,
  provider text,
  provider_account_id text,
  source_version_id uuid,
  recorded_at timestamptz not null default now(),
  check (kind <> 'consent' or consent_id is not null)
);

-- Durable boundary. The TypeScript quarantine is a prototype and is not this function.
-- Connect is acknowledged only after this transaction commits. A lost acknowledgement replays the stored receipt.
create function canon.commit_delivery(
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
            or (kind = 'consent' and provider = p_provider and (provider_account_id is null or provider_account_id = p_account)))
  ) then
    raise exception 'purged_data_cannot_be_restored';
  end if;
  insert into canon.transport_inbox(business_id, delivery_id, receipt, status)
  values (p_business, p_delivery, p_receipt, 'applied');
  insert into canon.projection_versions(
    business_id, identity_id, provider, provider_account_id, record_id, version_no, source_version_id,
    payload_hash, source_updated_at, observed_at, source_state, normalizer_id, normalizer_version, out_of_order
  ) values (
    p_business, p_identity, p_provider, p_account, p_record, p_version_no, p_source_version,
    p_payload_hash, p_source_updated, p_observed, p_source_state, p_normalizer, p_normalizer_version, false
  );
  insert into canon.projection_receipts(business_id, source_version_id, normalizer_id, normalizer_version, payload_hash, collected_at)
  values (p_business, p_source_version, p_normalizer, p_normalizer_version, p_payload_hash, p_observed);
  return p_receipt;
end $$;

create view canon.current_subjects as
select business_id, identity_id, normalizer_id, normalizer_version, source_version_id, selection, freshness_at
from canon.projection_current
where source_version_id is not null;

create table canon.deletion_requests (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  subject_kind text not null,
  subject_id uuid not null,
  requested_at timestamptz not null,
  originals text not null check (originals = 'propagate_to_connect'),
  operational_mutations text[] not null default '{}',
  check (operational_mutations = '{}')
);

create table canon.intelligence_results (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  metric_id text not null,
  metric_version text not null,
  label text not null check (label in ('observed_fact', 'derived_metric', 'estimate', 'recommendation')),
  status text not null check (status in ('evidence_supported', 'discrepancy_found', 'insufficient_evidence', 'partial')),
  coverage jsonb not null,
  authority_policy_ids uuid[] not null,
  evidence_refs text[] not null,
  assumptions text[] not null,
  missing text[] not null,
  currency char(3),
  amount_minor bigint,
  refreshed_at timestamptz not null,
  check (amount_minor is null or currency is not null)
);

alter table canon.provider_accounts enable row level security;
alter table canon.external_identities enable row level security;
alter table canon.identity_sightings enable row level security;
alter table canon.external_identity_aliases enable row level security;
alter table canon.merchant_identifiers enable row level security;
alter table canon.observed_entities enable row level security;
alter table canon.match_rules enable row level security;
alter table canon.entity_links enable row level security;
alter table canon.link_allocations enable row level security;
alter table canon.authority_policies enable row level security;
alter table canon.adoption_proposals enable row level security;
alter table canon.projection_receipts enable row level security;
alter table canon.projection_versions enable row level security;
alter table canon.projection_current enable row level security;
alter table canon.transport_inbox enable row level security;
alter table canon.privacy_tombstones enable row level security;
alter table canon.allocation_caps enable row level security;
alter table canon.deletion_requests enable row level security;
alter table canon.intelligence_results enable row level security;

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'canon_projection') then create role canon_projection nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'canon_report_reader') then create role canon_report_reader nologin; end if;
end $$;

revoke all on schema canon from public, anon, authenticated;
revoke all on all tables in schema canon from public, anon, authenticated, canon_projection, canon_report_reader;
revoke all on all functions in schema canon from public;
grant usage on schema canon to canon_projection, canon_report_reader;
grant execute on function canon.commit_delivery(uuid, text, text, uuid, text, text, uuid, bigint, uuid, text, timestamptz, timestamptz, text, text, text) to canon_projection;
grant select on canon.current_subjects, canon.observed_entities, canon.external_identities, canon.intelligence_results, canon.entity_links to canon_report_reader;
