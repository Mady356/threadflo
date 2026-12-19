-- Competitor intelligence store: the store registry, dated store snapshots,
-- evaluation runs and evaluator labels.
--
-- Every row describes a public competitor storefront or an evaluation of the
-- pipeline. No merchant records and no personal data are stored here, so the
-- tables carry no business_id. Operator-only: rows are read and written by the
-- server with the service role; RLS is enabled with no policies.

-- The registry of stores the pipeline may read. `robots` records the last
-- robots.txt check, so a store whose rules could not be read is visible.
create table if not exists competitor_stores (
  host text primary key check (host ~ '^[a-z0-9.-]{3,253}$'),
  label text not null check (length(label) between 1 and 200),
  categories jsonb not null default '[]'::jsonb check (jsonb_typeof(categories) = 'array'),
  audience text check (audience is null or length(audience) <= 80),
  tiers jsonb not null default '{}'::jsonb check (jsonb_typeof(tiers) = 'object'),
  found_via text check (found_via is null or length(found_via) <= 300),
  verified jsonb check (verified is null or jsonb_typeof(verified) = 'object'),
  robots jsonb check (robots is null or jsonb_typeof(robots) = 'object'),
  status text not null default 'active' check (status in ('active', 'excluded')),
  status_reason text check (status_reason is null or length(status_reason) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status <> 'excluded' or status_reason is not null)
);

-- One row per observation of a store, never rewritten. The unique key makes a
-- replayed save a no-op; the same key with different content is refused.
create table if not exists competitor_snapshots (
  id uuid primary key default gen_random_uuid(),
  host text not null references competitor_stores(host) on delete restrict,
  observed_at timestamptz not null,
  content_sha text not null check (content_sha ~ '^[0-9a-f]{8,64}$'),
  catalogue_complete boolean not null,
  product_count integer not null check (product_count >= 0),
  failure_count integer not null check (failure_count >= 0),
  evidence_class text not null check (evidence_class in ('observed', 'synthetic_demo')),
  document jsonb not null check (jsonb_typeof(document) = 'object'),
  stored_at timestamptz not null default now(),
  unique (host, observed_at)
);
create index if not exists competitor_snapshots_host on competitor_snapshots (host, observed_at desc);

-- One row per evaluation run of the pipeline over a set of anchor products.
create table if not exists competitor_eval_runs (
  id uuid primary key default gen_random_uuid(),
  run_key text not null unique check (run_key ~ '^[A-Za-z0-9._:-]{1,120}$'),
  split text not null check (split in ('calibration', 'evaluation')),
  pipeline_version text not null check (length(pipeline_version) between 1 and 80),
  started_at timestamptz not null,
  content_sha text not null check (content_sha ~ '^[0-9a-f]{64}$'),
  anchor_count integer not null check (anchor_count >= 0),
  evidence_class text not null check (evidence_class in ('observed', 'synthetic_demo')),
  document jsonb not null check (jsonb_typeof(document) = 'object'),
  stored_at timestamptz not null default now()
);

-- One label per (run, evaluator, anchor, item). Labels are append-only: a
-- repeated identical label is a no-op and a different one is refused, so a
-- score can always be traced to what the evaluator first recorded.
-- `evaluator_kind` keeps AI labels from ever being reported as human ground truth.
create table if not exists competitor_eval_labels (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references competitor_eval_runs(id) on delete cascade,
  evaluator text not null check (evaluator ~ '^[A-Za-z0-9._ -]{1,80}$'),
  evaluator_kind text not null check (evaluator_kind in ('human', 'ai')),
  anchor text not null check (length(anchor) between 1 and 500),
  item_id text not null check (length(item_id) between 1 and 500),
  label text not null check (label in ('yes', 'borderline', 'no')),
  reason text check (reason is null or length(reason) <= 1000),
  created_at timestamptz not null default now(),
  unique (run_id, evaluator, anchor, item_id)
);
create index if not exists competitor_eval_labels_run on competitor_eval_labels (run_id, evaluator);

alter table competitor_stores enable row level security;
alter table competitor_snapshots enable row level security;
alter table competitor_eval_runs enable row level security;
alter table competitor_eval_labels enable row level security;
revoke all on competitor_stores, competitor_snapshots, competitor_eval_runs, competitor_eval_labels from anon, authenticated;
