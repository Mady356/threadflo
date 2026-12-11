-- Local creative fixture schema only. Run through the worker setup command.
create table if not exists intelligence_creative.ad_memory (
  id uuid primary key default gen_random_uuid(), business uuid not null, actor uuid not null, branch uuid not null,
  product uuid, project uuid references intelligence_creative.projects,
  kind text not null check (kind in ('brand','observation','feedback','performance_contract')),
  payload jsonb not null, created_at timestamptz not null default now()
);
create index if not exists ad_memory_scope on intelligence_creative.ad_memory(business,actor,branch,product,created_at desc);
create table if not exists intelligence_creative.ad_strategies (
  id uuid primary key default gen_random_uuid(), project uuid not null references intelligence_creative.projects,
  snapshot jsonb not null, created_at timestamptz not null default now()
);
create index if not exists ad_strategies_project on intelligence_creative.ad_strategies(project,created_at desc);
create table if not exists intelligence_creative.finished_reviews (
  task uuid primary key references intelligence_creative.tasks, actor uuid not null,
  binding jsonb not null, checks jsonb not null, decision text not null check (decision in ('approved','rejected')),
  note text not null, reviewed_at timestamptz not null default now()
);
create table if not exists intelligence_creative.media_jobs (
  task uuid primary key references intelligence_creative.tasks, provider text not null, external_id text,
  status text not null check (status in ('submitting','waiting','completed','uncertain','cancelled')),
  polls int not null default 0, updated_at timestamptz not null default now()
);
alter table intelligence_creative.artifacts alter column bytes drop not null;
alter table intelligence_creative.artifacts drop constraint if exists artifacts_kind_check;
alter table intelligence_creative.artifacts add constraint artifacts_kind_check
  check (kind in ('photo','logo','candidate','image','video','backdrop','support_clip','reference_clip','audio'));
alter table intelligence_creative.artifacts drop constraint if exists artifacts_mime_check;
alter table intelligence_creative.artifacts add constraint artifacts_mime_check
  check (mime in ('image/png','image/jpeg','image/webp','video/mp4','audio/wav'));
create table if not exists intelligence_creative.artifact_payloads (
  artifact uuid primary key references intelligence_creative.artifacts on delete cascade,
  bytes bytea not null check (octet_length(bytes) between 1 and 18000000)
);
alter table intelligence_creative.budgets add column if not exists allowance_version text not null default 'legacy-v1';
alter table intelligence_creative.charges add column if not exists allowance_version text not null default 'legacy-v1';
alter table intelligence_creative.charges add column if not exists overrun boolean not null default false;
alter table intelligence_creative.charges add column if not exists project uuid references intelligence_creative.projects;
alter table intelligence_creative.charges add column if not exists parameters jsonb;
create table if not exists intelligence_creative.media_receipts (
  business uuid not null, request uuid not null, digest text not null, receipt jsonb not null,
  recorded_at timestamptz not null default now(), primary key (business,request,digest),
  foreign key (business,request) references intelligence_creative.charges
);
create index if not exists creative_budget_spend on intelligence_creative.charges(business,currency,allowance_version);
revoke all on all tables in schema intelligence_creative from public, anon, authenticated, service_role;
alter table intelligence_creative.tasks add column if not exists runnable_at timestamptz not null default now();
create table if not exists intelligence_creative.finished_evaluations (
  task uuid primary key references intelligence_creative.tasks,
  results jsonb not null, created_at timestamptz not null default now()
);
revoke all on intelligence_creative.finished_evaluations from public, anon, authenticated, service_role;
alter table intelligence_creative.charges add column if not exists candidate_task uuid references intelligence_creative.tasks;
