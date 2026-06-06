create extension if not exists "pgcrypto";

create table companies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  type text not null
);

create table users (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references companies(id) on delete cascade,
  name text not null,
  role text not null check (role in ('owner','designer','stock','salesperson','manufacturer','admin'))
);

create table suppliers_manufacturers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  contact_name text,
  phone text,
  whatsapp text,
  location text,
  notes text,
  avg_lead_time integer,
  reliability_score numeric
);

create table products (
  id uuid primary key default gen_random_uuid(),
  sku text unique not null,
  title text not null,
  category text not null,
  status text not null,
  origin_entity text,
  current_entity text,
  current_location text,
  manufacturer_id uuid references suppliers_manufacturers(id),
  supplier_id uuid references suppliers_manufacturers(id),
  parent_product_id uuid references products(id),
  image_url text,
  price numeric,
  stock integer default 0,
  occasion text,
  fabric text,
  color text,
  created_at timestamptz not null default now()
);

create table product_components (
  id uuid primary key default gen_random_uuid(),
  product_id uuid references products(id) on delete cascade,
  component_type text not null check (component_type in ('body','border','pallu','blouse','dupatta','lehenga','chunni','sleeve','neckline')),
  notes text
);

create table design_attributes (
  id uuid primary key default gen_random_uuid(),
  product_id uuid references products(id) on delete cascade,
  component_id uuid references product_components(id),
  attribute_type text not null,
  attribute_value text not null,
  source_method text not null check (source_method in ('ai','human','manufacturer','imported')),
  confidence_score numeric,
  human_verified boolean default false,
  verified_by uuid references users(id),
  verified_at timestamptz
);

create table technical_fingerprints (
  id uuid primary key default gen_random_uuid(),
  product_id uuid references products(id) on delete cascade,
  image_id text,
  component_bounding_boxes jsonb default '{}'::jsonb,
  motif_coordinates jsonb default '[]'::jsonb,
  density_vectors jsonb default '[]'::jsonb,
  color_vectors jsonb default '[]'::jsonb,
  harmony_scores jsonb default '{}'::jsonb,
  embedding_ref text,
  generated_at timestamptz default now()
);

create table harmony_matrices (
  id uuid primary key default gen_random_uuid(),
  product_id uuid references products(id) on delete cascade,
  component_a text not null,
  component_b text not null,
  color_delta numeric,
  motif_family_match_score numeric,
  technique_consistency_score numeric,
  density_ratio numeric,
  contrast_score numeric,
  coherence_score numeric
);

create table business_events (
  id uuid primary key default gen_random_uuid(),
  product_id uuid references products(id),
  user_id uuid references users(id),
  event_type text not null,
  event_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table correction_logs (
  id uuid primary key default gen_random_uuid(),
  product_id uuid references products(id) on delete cascade,
  component_id uuid references product_components(id),
  attribute_type text not null,
  ai_prediction text,
  human_correction text not null,
  corrected_by uuid references users(id),
  correction_reason text,
  corrected_at timestamptz not null default now()
);

create table production_jobs (
  id uuid primary key default gen_random_uuid(),
  product_id uuid references products(id) on delete cascade,
  stage text not null check (stage in ('dyer','karigar','tailor','finishing','design','completed')),
  assigned_to text,
  instructions_text text,
  voice_note_url text,
  reference_image_url text,
  due_date date,
  status text not null check (status in ('pending','acknowledged','in_progress','returned','correction_needed','completed')),
  quoted_rate numeric,
  agreed_rate numeric,
  quality_status text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create table inventory_movements (
  id uuid primary key default gen_random_uuid(),
  product_id uuid references products(id) on delete cascade,
  from_location text,
  to_location text,
  movement_type text not null check (movement_type in ('inward','transfer','sale','return','alteration_send','alteration_receive','adjustment')),
  quantity integer not null,
  reason text,
  authorized_by uuid references users(id),
  created_at timestamptz not null default now()
);

create table orders (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid references suppliers_manufacturers(id),
  manufacturer_id uuid references suppliers_manufacturers(id),
  status text not null check (status in ('draft','sent','accepted','partial','rejected','alternative_suggested','received','cancelled')),
  created_by uuid references users(id),
  created_at timestamptz not null default now()
);

create table order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references orders(id) on delete cascade,
  product_id uuid references products(id),
  quantity_requested integer not null,
  quantity_confirmed integer,
  expected_price numeric,
  confirmed_price numeric,
  notes text
);

create table customers (
  id uuid primary key default gen_random_uuid(),
  name text,
  phone text,
  occasion text,
  budget_range text,
  preferences jsonb default '{}'::jsonb
);

create table customer_interactions (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references customers(id),
  product_id uuid references products(id) on delete cascade,
  salesperson_id uuid references users(id),
  interaction_type text not null check (interaction_type in ('shown','liked','rejected','asked_similar','wishlisted','sold')),
  reason text,
  created_at timestamptz not null default now()
);

create index business_events_product_created_idx on business_events(product_id, created_at desc);
create index products_status_idx on products(status);
create index production_jobs_stage_status_idx on production_jobs(stage, status);
create index customer_interactions_product_idx on customer_interactions(product_id, interaction_type);
