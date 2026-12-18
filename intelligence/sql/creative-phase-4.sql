begin;
alter table intelligence_creative.ad_runs add column if not exists stage text;
alter table intelligence_creative.ad_operations add column if not exists dispatched_at timestamptz;
create table if not exists intelligence_creative.ad_pilot_profiles (
  project uuid primary key references intelligence_creative.projects(id),
  operator uuid not null,
  settings jsonb not null,
  configured_at timestamptz not null default now()
);
create table if not exists intelligence_creative.ad_pilot_estimates (
  id uuid primary key default gen_random_uuid(),
  project uuid not null references intelligence_creative.projects(id),
  actor uuid not null,
  kind text not null check (kind in ('research','production')),
  parent uuid references intelligence_creative.ad_runs(id),
  evidence text not null,
  plan jsonb not null,
  quote jsonb not null,
  binding text not null,
  approved_at timestamptz,
  run uuid unique references intelligence_creative.ad_runs(id),
  created_at timestamptz not null default now()
);
create index if not exists ad_pilot_estimates_project on intelligence_creative.ad_pilot_estimates(project,created_at desc);
create table if not exists intelligence_creative.ad_pilot_grants (
  estimate uuid primary key references intelligence_creative.ad_pilot_estimates(id),
  operator uuid not null,
  binding text not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists intelligence_creative.ad_pilot_objects (
  artifact uuid primary key references intelligence_creative.artifacts(id) on delete cascade,
  backend text not null,
  size integer not null check (size between 1 and 18000000),
  digest text not null,
  created_at timestamptz not null default now()
);
revoke all on intelligence_creative.ad_pilot_profiles, intelligence_creative.ad_pilot_estimates,
  intelligence_creative.ad_pilot_grants, intelligence_creative.ad_pilot_objects from public, anon, authenticated, service_role;
commit;
