begin;
create table if not exists intelligence_creative.ad_runs (
  id uuid primary key default gen_random_uuid(),
  project uuid not null references intelligence_creative.projects(id) on delete cascade,
  parent uuid references intelligence_creative.ad_runs(id) on delete set null,
  kind text not null check (kind in ('research','production')),
  status text not null default 'queued' check (status in ('queued','running','waiting','completed','failed','cancelled')),
  evidence text not null,
  input jsonb not null,
  result jsonb,
  revision integer check (revision between 1 and 20),
  error text,
  lease uuid,
  lease_until timestamptz,
  runnable_at timestamptz not null default now(),
  attempts integer not null default 0,
  created_at timestamptz not null default now()
);
create unique index if not exists ad_run_revision on intelligence_creative.ad_runs(project,revision) where revision is not null;
create index if not exists ad_run_queue on intelligence_creative.ad_runs(runnable_at,created_at) where status in ('queued','running','waiting');

create table if not exists intelligence_creative.ad_operations (
  id uuid primary key default gen_random_uuid(),
  run uuid not null references intelligence_creative.ad_runs(id) on delete cascade,
  name text not null,
  provider text not null,
  model text not null,
  request_hash text not null,
  status text not null default 'intent' check (status in ('intent','accepted','returned','uncertain','failed')),
  external_id text,
  usage jsonb,
  result jsonb,
  updated_at timestamptz not null default now(),
  unique (run,name)
);
create table if not exists intelligence_creative.ad_scenes (
  run uuid not null references intelligence_creative.ad_runs(id) on delete cascade,
  position integer not null check (position between 0 and 3),
  method text not null,
  artifact uuid not null references intelligence_creative.artifacts(id),
  clip uuid references intelligence_creative.artifacts(id),
  inherited_from uuid references intelligence_creative.ad_runs(id) on delete set null,
  primary key(run,position)
);
alter table intelligence_creative.budgets add column if not exists prices jsonb not null default '[]'::jsonb;

create table if not exists intelligence_creative.ad_shared_brand (
  id uuid primary key default gen_random_uuid(),
  business uuid not null,
  branch uuid not null,
  actor uuid not null,
  brand jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists ad_shared_brand_scope on intelligence_creative.ad_shared_brand(business,branch,created_at desc);
revoke all on intelligence_creative.ad_runs, intelligence_creative.ad_operations, intelligence_creative.ad_scenes,
  intelligence_creative.ad_shared_brand from public, anon, authenticated;
commit;
