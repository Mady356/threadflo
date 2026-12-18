-- External Intelligence V1: founder review of imported experiment results.
-- Operator-only. Rows are read and written by the server with the service role;
-- RLS is enabled with no policies so no merchant session can read them.

create table if not exists external_intelligence_investigations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  merchant_label text not null check (length(merchant_label) between 1 and 200),
  decision text not null check (length(decision) between 1 and 500),
  product_scope jsonb not null default '[]'::jsonb check (jsonb_typeof(product_scope) = 'array'),
  evidence_class text not null check (evidence_class in ('observed', 'synthetic_demo')),
  created_by uuid not null,
  created_at timestamptz not null default now()
);
create index if not exists external_intelligence_investigations_business
  on external_intelligence_investigations (business_id, created_at desc);

-- One row per researcher run. The unique key makes a replayed import a no-op.
create table if not exists external_intelligence_runs (
  id uuid primary key default gen_random_uuid(),
  investigation_id uuid not null references external_intelligence_investigations(id) on delete cascade,
  business_id uuid not null,
  run_key text not null check (run_key ~ '^[A-Za-z0-9._:-]{1,120}$'),
  content_sha text not null check (content_sha ~ '^[0-9a-f]{64}$'),
  document jsonb not null,
  imported_by uuid not null,
  imported_at timestamptz not null default now(),
  unique (investigation_id, run_key)
);

-- Append-only verdicts; the latest per (investigation, theme) is current.
create table if not exists external_intelligence_reviews (
  id uuid primary key default gen_random_uuid(),
  investigation_id uuid not null references external_intelligence_investigations(id) on delete cascade,
  business_id uuid not null,
  theme text check (theme is null or theme ~ '^[a-z0-9_]{1,80}$'),
  verdict text not null check (verdict in ('investigate', 'propose_test', 'dismiss')),
  reason text not null check (length(reason) between 3 and 2000),
  proposed_measure text check (proposed_measure is null or length(proposed_measure) <= 500),
  comparison text check (comparison is null or length(comparison) <= 500),
  analysis_outcome text not null,
  reviewer uuid not null,
  created_at timestamptz not null default now(),
  check (verdict <> 'propose_test' or proposed_measure is not null)
);
create index if not exists external_intelligence_reviews_investigation
  on external_intelligence_reviews (investigation_id, created_at desc);

alter table external_intelligence_investigations enable row level security;
alter table external_intelligence_runs enable row level security;
alter table external_intelligence_reviews enable row level security;
revoke all on external_intelligence_investigations, external_intelligence_runs, external_intelligence_reviews from anon, authenticated;
