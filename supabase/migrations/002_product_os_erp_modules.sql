create table if not exists roles (
  id uuid primary key default gen_random_uuid(),
  role text unique not null,
  label text not null,
  permissions jsonb not null default '[]'::jsonb
);

create table if not exists karigars_artisans (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  craft text,
  phone text,
  location text,
  reliability_score numeric,
  notes text
);

create table if not exists designs (
  id uuid primary key default gen_random_uuid(),
  design_code text unique not null,
  name text not null,
  category text,
  garment_type text,
  collection text,
  status text not null check (status in ('draft','under_review','approved_for_sampling','rejected','archived')),
  source_of_idea text,
  vendor_id uuid references suppliers_manufacturers(id),
  karigar_id uuid references karigars_artisans(id),
  main_color text,
  secondary_colors jsonb default '[]'::jsonb,
  motif_family text,
  motif_name text,
  border_type text,
  pallu_type text,
  body_design text,
  fabric text,
  weave text,
  technique text,
  density text,
  occasion text,
  region_style text,
  price_band text,
  target_customer text,
  notes text,
  verification_status text default 'needs_review',
  created_at timestamptz default now(),
  approved_at timestamptz
);

alter table products add column if not exists design_id uuid references designs(id);
alter table product_components add column if not exists design_id uuid references designs(id);
alter table product_components add column if not exists motif text;
alter table product_components add column if not exists color_palette jsonb default '[]'::jsonb;
alter table product_components add column if not exists fabric text;
alter table product_components add column if not exists weave text;
alter table product_components add column if not exists technique text;
alter table product_components add column if not exists density text;
alter table product_components add column if not exists source text;
alter table product_components add column if not exists confidence_score numeric;
alter table product_components add column if not exists human_verified boolean default false;

create table if not exists vocabulary_terms (
  id uuid primary key default gen_random_uuid(),
  canonical_name text not null,
  category text not null,
  synonyms jsonb default '[]'::jsonb,
  description text,
  examples jsonb default '[]'::jsonb,
  active boolean default true,
  review_status text not null default 'pending_review'
);

create table if not exists synonym_map (
  id uuid primary key default gen_random_uuid(),
  raw_term text not null,
  canonical_term_id uuid references vocabulary_terms(id),
  category text not null
);

create table if not exists samples (
  id uuid primary key default gen_random_uuid(),
  design_id uuid references designs(id),
  product_id uuid references products(id),
  status text not null check (status in ('sample_requested','in_progress','received','revision_requested','approved','rejected')),
  assigned_vendor_id uuid references suppliers_manufacturers(id),
  assigned_karigar_id uuid references karigars_artisans(id),
  sample_cost numeric,
  due_date date,
  images jsonb default '[]'::jsonb,
  review_notes text,
  revision_history jsonb default '[]'::jsonb,
  created_at timestamptz default now()
);

create table if not exists production_batches (
  id uuid primary key default gen_random_uuid(),
  design_id uuid references designs(id),
  product_id uuid references products(id),
  vendor_id uuid references suppliers_manufacturers(id),
  karigar_id uuid references karigars_artisans(id),
  status text,
  planned_quantity integer,
  completed_quantity integer default 0,
  stage text,
  started_at timestamptz default now(),
  completed_at timestamptz,
  cost_estimate numeric
);

alter table production_jobs add column if not exists sample_id uuid references samples(id);
alter table production_jobs add column if not exists production_batch_id uuid references production_batches(id);

create table if not exists inventory_units (
  id uuid primary key default gen_random_uuid(),
  product_id uuid references products(id),
  sku text not null,
  barcode_qr text,
  location text,
  status text not null,
  cost_price numeric,
  selling_price numeric,
  received_date date,
  production_batch_id uuid references production_batches(id)
);

create table if not exists qc_issues (
  id uuid primary key default gen_random_uuid(),
  product_id uuid references products(id),
  inventory_unit_id uuid references inventory_units(id),
  production_batch_id uuid references production_batches(id),
  issue_type text not null,
  severity text,
  affected_component text,
  description text,
  images jsonb default '[]'::jsonb,
  detected_by uuid references users(id),
  resolution_status text default 'open',
  resolution_notes text,
  created_at timestamptz default now(),
  resolved_at timestamptz
);

create table if not exists sales_events (
  id uuid primary key default gen_random_uuid(),
  product_id uuid references products(id),
  inventory_unit_id uuid references inventory_units(id),
  customer_id uuid references customers(id),
  salesperson_id uuid references users(id),
  event_type text not null,
  amount numeric,
  reason text,
  created_at timestamptz default now()
);

create table if not exists customer_feedback (
  id uuid primary key default gen_random_uuid(),
  product_id uuid references products(id),
  customer_id uuid references customers(id),
  feedback_tag text,
  sentiment text,
  notes text,
  created_at timestamptz default now()
);

create table if not exists legacy_erp_records (
  id uuid primary key default gen_random_uuid(),
  source_file text,
  raw_row jsonb not null default '{}'::jsonb,
  raw_text text,
  linked_product_id uuid references products(id),
  linked_design_id uuid references designs(id),
  enrichment_status text not null default 'not_started',
  imported_at timestamptz default now()
);

create table if not exists attachments_images (
  id uuid primary key default gen_random_uuid(),
  entity_type text not null,
  entity_id uuid,
  file_url text,
  file_type text,
  notes text,
  created_at timestamptz default now()
);

create table if not exists raw_data_events (
  id uuid primary key default gen_random_uuid(),
  entity_type text not null,
  entity_id uuid,
  event_type text not null,
  actor_user_id uuid references users(id),
  source text,
  raw_payload jsonb default '{}'::jsonb,
  normalized_payload jsonb default '{}'::jsonb,
  notes text,
  created_at timestamptz default now()
);

create table if not exists activity_log (
  id uuid primary key default gen_random_uuid(),
  entity_type text not null,
  entity_id uuid,
  actor_user_id uuid references users(id),
  message text not null,
  event_type text not null,
  created_at timestamptz default now()
);

create index if not exists designs_status_idx on designs(status);
create index if not exists inventory_units_product_status_idx on inventory_units(product_id, status);
create index if not exists qc_issues_product_status_idx on qc_issues(product_id, resolution_status);
create index if not exists legacy_erp_records_text_idx on legacy_erp_records using gin (to_tsvector('simple', coalesce(raw_text, '')));
create index if not exists raw_data_events_entity_idx on raw_data_events(entity_type, entity_id, created_at desc);
create index if not exists activity_log_entity_idx on activity_log(entity_type, entity_id, created_at desc);
