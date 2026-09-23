-- Demo seed installation tracking + operational snapshot SoT for demo deployments.
-- Additive. Does not touch production merchant data.

create table if not exists demo_seed_installations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  business_group_id uuid references business_groups(id) on delete set null,
  seed_slug text not null default 'demo-palki-2026',
  seed_version text not null,
  manifest_checksum text not null,
  as_of date,
  record_counts jsonb not null default '{}'::jsonb,
  installed_by uuid,
  installed_at timestamptz not null default now(),
  unique (business_id, seed_slug)
);

create index if not exists demo_seed_installations_business_idx
  on demo_seed_installations (business_id, installed_at desc);

-- Full TemporaryLocalData-compatible payload for demo hydrate / reset.
-- Relational tables remain the long-term production SoT; demo uses this
-- snapshot so fixture string IDs and Owner oracle stay consistent.
create table if not exists demo_operational_snapshots (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  seed_version text not null,
  manifest_checksum text not null,
  analytics_as_of timestamptz,
  payload jsonb not null,
  updated_at timestamptz not null default now(),
  unique (business_id)
);

alter table demo_seed_installations enable row level security;
alter table demo_operational_snapshots enable row level security;

drop policy if exists demo_seed_installations_select on demo_seed_installations;
create policy demo_seed_installations_select on demo_seed_installations
  for select to authenticated
  using (business_id in (select public.current_auth_business_ids()));

drop policy if exists demo_snapshots_select on demo_operational_snapshots;
create policy demo_snapshots_select on demo_operational_snapshots
  for select to authenticated
  using (business_id in (select public.current_auth_business_ids()));

revoke insert, update, delete on demo_seed_installations from authenticated, anon;
revoke insert, update, delete on demo_operational_snapshots from authenticated, anon;
grant select on demo_seed_installations to authenticated;
grant select on demo_operational_snapshots to authenticated;
