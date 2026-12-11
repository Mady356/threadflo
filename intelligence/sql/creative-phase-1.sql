-- Apply only through the isolated Intelligence fixture setup for this phase.
create schema if not exists intelligence_creative;
revoke all on schema intelligence_creative from public, anon, authenticated, service_role;

create table if not exists intelligence_creative.projects (
  id uuid primary key, actor uuid not null, business uuid not null, branch uuid not null,
  product uuid not null, evidence jsonb not null, fixture boolean not null,
  created_at timestamptz not null default now()
);

create table if not exists intelligence_creative.tasks (
  id uuid primary key default gen_random_uuid(),
  project uuid not null references intelligence_creative.projects(id),
  revision int not null check (revision between 1 and 20),
  kind text not null check (kind in ('candidate','export')),
  status text not null default 'queued' check (status in ('queued','running','completed','failed','cancelled','uncertain')),
  recipe jsonb not null, lease uuid, lease_until timestamptz,
  attempts int not null default 0,
  review text check (review in ('approved','rejected')), review_note text,
  reviewed_at timestamptz, reviewed_by uuid,
  error text, completed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (project, revision, kind)
);

create index if not exists creative_task_pending on intelligence_creative.tasks (created_at)
  where status in ('queued','running');
create index if not exists creative_project_owner on intelligence_creative.projects (business, actor, created_at desc);

create table if not exists intelligence_creative.artifacts (
  id uuid primary key default gen_random_uuid(),
  project uuid not null references intelligence_creative.projects(id),
  task uuid references intelligence_creative.tasks(id),
  kind text not null check (kind in ('photo','logo','candidate','image','video')),
  lineage jsonb not null, sha256 text not null,
  mime text not null check (mime in ('image/png','image/jpeg','image/webp','video/mp4')),
  bytes bytea not null check (octet_length(bytes) between 1 and 18000000),
  created_at timestamptz not null default now(),
  unique (task, kind)
);

create table if not exists intelligence_creative.budgets (
  business uuid primary key, currency text not null check (currency ~ '^[A-Z]{3}$'),
  limit_minor integer not null check (limit_minor > 0), price jsonb not null
);

create table if not exists intelligence_creative.charges (
  business uuid not null references intelligence_creative.budgets(business),
  request uuid not null,
  request_hash text not null,
  price jsonb not null, currency text not null,
  reserved_minor integer not null check (reserved_minor > 0),
  actual_minor integer check (actual_minor >= 0),
  status text not null check (status in ('submitting','uncertain','returned','failed')),
  external_id text, usage jsonb, reconciliation jsonb,
  submitted_at timestamptz not null default now(),
  primary key (business, request)
);
alter table intelligence_creative.charges add column if not exists candidate_bytes bytea;
alter table intelligence_creative.charges add column if not exists candidate_sha256 text;
