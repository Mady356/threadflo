-- =============================================================================
-- Satvaseekr STAGING fresh apply: migrations 001–014 + safety appendix
-- Project ONLY: zfxfdnwidxkwbznmnwoy
--
-- SQL Editor:
--   1. Open project zfxfdnwidxkwbznmnwoy (staging) — NOT production
--   2. SQL → New query
--   3. Query source: Database  (default)
--   4. Do NOT enable role impersonation / "run as authenticated"
--   5. Paste entire file → Run  (runs as postgres; expected)
--   6. Acknowledge "Destructive SQL" warning (see inventory below — safe on empty DB)
--   7. "Tables created without RLS" mid-script is expected; appendix enables RLS at end
--
-- Does NOT: DROP TABLE / TRUNCATE / DELETE data / ALTER auth.* schema
-- Storage: only INSERT/UPSERT one bucket row into storage.buckets (idempotent)
-- Auth: only FK references to auth.users(id); no mutation of auth tables
-- =============================================================================


-- ========== BEGIN 001_initial_schema.sql ==========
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
-- ========== END 001_initial_schema.sql ==========

-- ========== BEGIN 002_product_os_erp_modules.sql ==========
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
-- ========== END 002_product_os_erp_modules.sql ==========

-- ========== BEGIN 003_os_first_workflow.sql ==========
create extension if not exists pg_trgm;
create table if not exists company_entities (id uuid primary key default gen_random_uuid(), name text not null, legal_name text, entity_type text, gstin text, owner_user_id uuid, parent_group_id uuid, created_at timestamptz default now());
create table if not exists entity_access (id uuid primary key default gen_random_uuid(), user_id uuid, company_entity_id uuid references company_entities(id), permissions jsonb default '{}'::jsonb);
create table if not exists external_parties (id uuid primary key default gen_random_uuid(), name text not null, party_type text, phone text, gstin text, location text, notes text, created_at timestamptz default now());
create table if not exists product_media (id uuid primary key default gen_random_uuid(), product_id uuid, component_id uuid, entity_type text, entity_id uuid, media_type text, media_url text, purpose text, uploaded_by uuid, uploaded_at timestamptz default now(), notes text);
create table if not exists purchase_entries (id uuid primary key default gen_random_uuid(), company_entity_id uuid references company_entities(id), supplier_id uuid references external_parties(id), invoice_number text, invoice_date date, gstin_supplier text, gstin_buyer text, hsn_summary jsonb default '{}'::jsonb, subtotal numeric, tax_total numeric, total numeric, status text, source_media_id uuid, raw_ocr_payload jsonb, created_by uuid, created_at timestamptz default now());
create table if not exists purchase_line_items (id uuid primary key default gen_random_uuid(), purchase_entry_id uuid references purchase_entries(id), product_id uuid, raw_description text, normalized_description text, supplier_code text, internal_code text, quantity numeric, unit text, rate numeric, hsn_code text, gst_rate numeric, line_total numeric, is_new_product boolean default false, linked_previous_product_id uuid);
create table if not exists inventory_locations (id uuid primary key default gen_random_uuid(), company_entity_id uuid references company_entities(id), name text, location_type text);
create table if not exists message_boards (id uuid primary key default gen_random_uuid(), company_entity_id uuid references company_entities(id), external_party_id uuid references external_parties(id), board_name text, board_type text, visibility text, created_by uuid, created_at timestamptz default now());
create table if not exists board_members (id uuid primary key default gen_random_uuid(), board_id uuid references message_boards(id), user_id uuid, permissions jsonb default '{}'::jsonb);
create table if not exists board_messages (id uuid primary key default gen_random_uuid(), board_id uuid references message_boards(id), sender_user_id uuid, message_type text, text text, media_id uuid, linked_product_id uuid, linked_order_id uuid, linked_job_id uuid, created_at timestamptz default now());
create table if not exists accounting_transactions (id uuid primary key default gen_random_uuid(), company_entity_id uuid references company_entities(id), transaction_type text, related_entity_type text, related_entity_id uuid, transaction_date date, debit_account text, credit_account text, amount numeric, gst_fields jsonb default '{}'::jsonb, export_status text default 'not_exported', created_at timestamptz default now());
create index if not exists external_parties_name_trgm on external_parties using gin (name gin_trgm_ops);
create index if not exists board_messages_text_trgm on board_messages using gin (text gin_trgm_ops);
create index if not exists product_media_product_idx on product_media(product_id, purpose);
-- ========== END 003_os_first_workflow.sql ==========

-- ========== BEGIN 004_backend_data_backbone.sql ==========
create extension if not exists pgcrypto;
create extension if not exists pg_trgm;

-- Satvaseekr canonical backend backbone.
-- Additive by design: existing demo tables are preserved, missing columns/tables are added.

create table if not exists business_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table users drop constraint if exists users_role_check;
alter table users add column if not exists phone text;
alter table users add column if not exists email text;
alter table users add column if not exists default_company_entity_id uuid references company_entities(id);
alter table users add column if not exists created_at timestamptz not null default now();
alter table users add column if not exists updated_at timestamptz not null default now();
alter table users add constraint users_role_backend_check check (role in ('owner','admin','warehouse','designer','salesperson','accounts','production_manager','viewer','stock','manufacturer')) not valid;

alter table company_entities add column if not exists business_group_id uuid references business_groups(id);
alter table company_entities add column if not exists address text;
alter table company_entities add column if not exists phone text;
alter table company_entities add column if not exists email text;
alter table company_entities add column if not exists is_active boolean not null default true;
alter table company_entities add column if not exists updated_at timestamptz not null default now();

create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text,
  email text,
  role text not null check (role in ('owner','admin','warehouse','designer','salesperson','accounts','production_manager','viewer')),
  default_company_entity_id uuid references company_entities(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table entity_access add column if not exists access_role text;
alter table entity_access add column if not exists created_at timestamptz not null default now();

alter table external_parties add column if not exists business_group_id uuid references business_groups(id);
alter table external_parties add column if not exists whatsapp text;
alter table external_parties add column if not exists metadata jsonb not null default '{}'::jsonb;
alter table external_parties add column if not exists updated_at timestamptz not null default now();

create table if not exists external_party_capabilities (
  id uuid primary key default gen_random_uuid(),
  external_party_id uuid not null references external_parties(id),
  capability_type text not null,
  capability_name text not null,
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists products (
  id uuid primary key default gen_random_uuid(),
  business_group_id uuid references business_groups(id),
  title text not null,
  product_type text not null,
  category text,
  status text not null default 'draft' check (status in ('draft','active','in_work','ready','sold','returned','archived')),
  origin_entity_id uuid references company_entities(id),
  current_entity_id uuid references company_entities(id),
  current_location_id uuid,
  parent_product_id uuid references products(id),
  source_type text default 'new' check (source_type in ('new','reorder','legacy_import','external_purchase','produced_in_house','other')),
  supplier_id uuid references external_parties(id),
  manufacturer_id uuid references external_parties(id),
  advayam_design_ref text,
  palki_sku text,
  barcode text,
  internal_code text,
  legacy_code text,
  notes text,
  metadata jsonb not null default '{}'::jsonb,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table products add column if not exists business_group_id uuid references business_groups(id);
alter table products add column if not exists product_type text;
alter table products add column if not exists origin_entity_id uuid references company_entities(id);
alter table products add column if not exists current_entity_id uuid references company_entities(id);
alter table products add column if not exists current_location_id uuid;
alter table products add column if not exists source_type text default 'new';
alter table products add column if not exists supplier_id uuid;
alter table products add column if not exists manufacturer_id uuid;
alter table products add column if not exists advayam_design_ref text;
alter table products add column if not exists palki_sku text;
alter table products add column if not exists barcode text;
alter table products add column if not exists internal_code text;
alter table products add column if not exists legacy_code text;
alter table products add column if not exists notes text;
alter table products add column if not exists metadata jsonb not null default '{}'::jsonb;
alter table products add column if not exists created_by uuid;
alter table products add column if not exists updated_at timestamptz not null default now();
alter table products drop constraint if exists products_supplier_id_fkey;
alter table products drop constraint if exists products_manufacturer_id_fkey;
alter table products add constraint products_supplier_external_party_fkey foreign key (supplier_id) references external_parties(id) not valid;
alter table products add constraint products_manufacturer_external_party_fkey foreign key (manufacturer_id) references external_parties(id) not valid;

alter table product_components drop constraint if exists product_components_component_type_check;
alter table product_components add column if not exists title text;
alter table product_components add column if not exists status text not null default 'active';
alter table product_components add column if not exists created_at timestamptz not null default now();
alter table product_components add column if not exists metadata jsonb not null default '{}'::jsonb;
alter table product_components add column if not exists updated_at timestamptz not null default now();

create table if not exists product_attributes (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products(id),
  component_id uuid references product_components(id),
  attribute_type text not null,
  attribute_value text not null,
  source_type text not null default 'human' check (source_type in ('human','imported','legacy','ai_suggested','supplier','manufacturer')),
  confidence_score numeric,
  human_verified boolean not null default false,
  verified_by uuid,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists media_assets (
  id uuid primary key default gen_random_uuid(),
  business_group_id uuid references business_groups(id),
  uploaded_by uuid,
  media_type text not null check (media_type in ('image','video','voice','pdf','document')),
  storage_url text not null,
  thumbnail_url text,
  file_name text,
  mime_type text,
  file_size bigint,
  purpose text not null check (purpose in ('invoice','inward_photo','product_photo','khaka','job_issue','job_receive','finished_product','alteration','customer_fitting','catalog','reference','other')),
  source text not null default 'upload' check (source in ('upload','camera','whatsapp_forward','import','generated','other')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists media_links (
  id uuid primary key default gen_random_uuid(),
  media_id uuid not null references media_assets(id),
  linked_entity_type text not null,
  linked_entity_id uuid not null,
  relationship_type text not null,
  notes text,
  created_at timestamptz not null default now()
);

alter table purchase_entries add column if not exists business_group_id uuid references business_groups(id);
alter table purchase_entries add column if not exists normalized_payload jsonb;
alter table purchase_entries add column if not exists reviewed_by uuid;
alter table purchase_entries add column if not exists reviewed_at timestamptz;
alter table purchase_entries add column if not exists updated_at timestamptz not null default now();

alter table purchase_line_items add column if not exists tax_amount numeric;
alter table purchase_line_items add column if not exists review_status text not null default 'unresolved' check (review_status in ('unresolved','linked','new_product_created','ignored'));
alter table purchase_line_items add column if not exists metadata jsonb not null default '{}'::jsonb;
alter table purchase_line_items add column if not exists created_at timestamptz not null default now();

alter table inventory_locations add column if not exists business_group_id uuid references business_groups(id);
alter table inventory_locations add column if not exists external_party_id uuid references external_parties(id);
alter table inventory_locations add column if not exists is_active boolean not null default true;
alter table inventory_locations add column if not exists created_at timestamptz not null default now();

create table if not exists inventory_units (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products(id),
  component_id uuid references product_components(id),
  company_entity_id uuid not null references company_entities(id),
  location_id uuid not null references inventory_locations(id),
  sku text,
  barcode text,
  quantity numeric not null default 1,
  status text not null default 'in_stock' check (status in ('in_stock','reserved','in_production','in_transit','sold','returned','damaged','written_off','archived')),
  cost_price numeric,
  selling_price numeric,
  received_date date,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table inventory_units add column if not exists component_id uuid;
alter table inventory_units add column if not exists company_entity_id uuid references company_entities(id);
alter table inventory_units add column if not exists location_id uuid references inventory_locations(id);
alter table inventory_units add column if not exists barcode text;
alter table inventory_units add column if not exists quantity numeric not null default 1;
alter table inventory_units add column if not exists metadata jsonb not null default '{}'::jsonb;
alter table inventory_units add column if not exists created_at timestamptz not null default now();
alter table inventory_units add column if not exists updated_at timestamptz not null default now();

alter table inventory_movements drop constraint if exists inventory_movements_movement_type_check;
alter table inventory_movements add column if not exists business_group_id uuid references business_groups(id);
alter table inventory_movements add column if not exists component_id uuid;
alter table inventory_movements add column if not exists from_entity_id uuid references company_entities(id);
alter table inventory_movements add column if not exists to_entity_id uuid references company_entities(id);
alter table inventory_movements add column if not exists from_location_id uuid references inventory_locations(id);
alter table inventory_movements add column if not exists to_location_id uuid references inventory_locations(id);
alter table inventory_movements add column if not exists related_entity_type text;
alter table inventory_movements add column if not exists related_entity_id uuid;
alter table inventory_movements add column if not exists created_by uuid;

create table if not exists inventory_movements (
  id uuid primary key default gen_random_uuid(),
  business_group_id uuid references business_groups(id),
  product_id uuid not null references products(id),
  component_id uuid references product_components(id),
  from_entity_id uuid references company_entities(id),
  to_entity_id uuid references company_entities(id),
  from_location_id uuid references inventory_locations(id),
  to_location_id uuid references inventory_locations(id),
  movement_type text not null check (movement_type in ('inward','transfer','inter_entity_sale','job_issue','job_receive','sale','return','alteration_send','alteration_receive','adjustment','write_off')),
  quantity numeric not null default 1,
  reason text,
  authorized_by uuid,
  related_entity_type text,
  related_entity_id uuid,
  created_by uuid,
  created_at timestamptz not null default now()
);

create table if not exists design_records (
  id uuid primary key default gen_random_uuid(),
  business_group_id uuid references business_groups(id),
  product_id uuid references products(id),
  title text not null,
  design_status text not null default 'draft' check (design_status in ('draft','khaka','sampling','approved','rejected','archived')),
  designer_id uuid,
  notes text,
  metadata jsonb not null default '{}'::jsonb,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists khaka_records (
  id uuid primary key default gen_random_uuid(),
  design_id uuid not null references design_records(id),
  product_id uuid references products(id),
  media_id uuid not null references media_assets(id),
  description text,
  created_by uuid,
  created_at timestamptz not null default now()
);

alter table production_jobs drop constraint if exists production_jobs_stage_check;
alter table production_jobs drop constraint if exists production_jobs_status_check;
alter table production_jobs add column if not exists business_group_id uuid references business_groups(id);
alter table production_jobs add column if not exists component_id uuid;
alter table production_jobs add column if not exists assigned_party_id uuid;
alter table production_jobs add column if not exists reference_media_id uuid;
alter table production_jobs add column if not exists issue_media_id uuid;
alter table production_jobs add column if not exists receive_media_id uuid;
alter table production_jobs add column if not exists payment_status text;
alter table production_jobs add column if not exists created_by uuid;
alter table production_jobs add column if not exists acknowledged_at timestamptz;

create table if not exists production_job_events (
  id uuid primary key default gen_random_uuid(),
  production_job_id uuid not null references production_jobs(id),
  event_type text not null,
  actor_user_id uuid,
  external_party_id uuid references external_parties(id),
  notes text,
  media_id uuid references media_assets(id),
  event_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists qc_records (
  id uuid primary key default gen_random_uuid(),
  business_group_id uuid references business_groups(id),
  product_id uuid not null references products(id),
  component_id uuid references product_components(id),
  production_job_id uuid references production_jobs(id),
  issue_type text not null,
  severity text not null check (severity in ('low','medium','high','critical')),
  description text,
  media_id uuid references media_assets(id),
  detected_by uuid,
  resolution_status text not null default 'open' check (resolution_status in ('open','under_review','resolved','accepted_with_discount','rejected','sent_back')),
  resolution_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists order_requests (
  id uuid primary key default gen_random_uuid(),
  business_group_id uuid references business_groups(id),
  company_entity_id uuid not null references company_entities(id),
  external_party_id uuid not null references external_parties(id),
  order_type text not null default 'purchase' check (order_type in ('purchase','reorder','sample','alteration','other')),
  status text not null default 'draft' check (status in ('draft','sent','accepted','partial','rejected','alternative_suggested','received','cancelled')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists order_items (
  id uuid primary key default gen_random_uuid(),
  order_request_id uuid not null references order_requests(id),
  product_id uuid references products(id),
  description text not null,
  quantity_requested numeric not null,
  quantity_confirmed numeric,
  expected_price numeric,
  confirmed_price numeric,
  notes text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table order_items add column if not exists order_request_id uuid references order_requests(id);
alter table order_items add column if not exists description text;
alter table order_items add column if not exists metadata jsonb not null default '{}'::jsonb;
alter table order_items add column if not exists created_at timestamptz not null default now();

create table if not exists customers (
  id uuid primary key default gen_random_uuid(),
  business_group_id uuid references business_groups(id),
  name text,
  phone text,
  location text,
  notes text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table customers add column if not exists business_group_id uuid references business_groups(id);
alter table customers add column if not exists location text;
alter table customers add column if not exists notes text;
alter table customers add column if not exists metadata jsonb not null default '{}'::jsonb;
alter table customers add column if not exists created_at timestamptz not null default now();

alter table customer_interactions drop constraint if exists customer_interactions_interaction_type_check;
alter table customer_interactions add column if not exists business_group_id uuid references business_groups(id);
alter table customer_interactions add column if not exists component_id uuid;
alter table customer_interactions add column if not exists occasion text;
alter table customer_interactions add column if not exists notes text;

create table if not exists customer_interactions (
  id uuid primary key default gen_random_uuid(),
  business_group_id uuid references business_groups(id),
  customer_id uuid references customers(id),
  product_id uuid not null references products(id),
  component_id uuid references product_components(id),
  salesperson_id uuid,
  interaction_type text not null check (interaction_type in ('shown','liked','rejected','asked_similar','wishlisted','sold','returned')),
  reason text,
  occasion text,
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists sale_entries (
  id uuid primary key default gen_random_uuid(),
  business_group_id uuid references business_groups(id),
  company_entity_id uuid not null references company_entities(id),
  customer_id uuid references customers(id),
  salesperson_id uuid,
  invoice_number text,
  sale_date date not null default current_date,
  subtotal numeric,
  discount_total numeric,
  tax_total numeric,
  total numeric,
  status text not null default 'draft' check (status in ('draft','confirmed','returned','cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists sale_line_items (
  id uuid primary key default gen_random_uuid(),
  sale_entry_id uuid not null references sale_entries(id),
  product_id uuid not null references products(id),
  component_id uuid references product_components(id),
  quantity numeric not null,
  selling_price numeric not null,
  discount numeric,
  hsn_code text,
  gst_rate numeric,
  tax_amount numeric,
  line_total numeric,
  created_at timestamptz not null default now()
);

alter table accounting_transactions drop constraint if exists accounting_transactions_export_status_check;
alter table accounting_transactions add column if not exists business_group_id uuid references business_groups(id);
alter table accounting_transactions add column if not exists warning_status text not null default 'clear' check (warning_status in ('clear','needs_review','blocked'));
alter table accounting_transactions add column if not exists updated_at timestamptz not null default now();

create table if not exists export_batches (
  id uuid primary key default gen_random_uuid(),
  business_group_id uuid references business_groups(id),
  company_entity_id uuid not null references company_entities(id),
  export_type text not null check (export_type in ('purchase_csv','sales_csv','gst_summary','tally_xml','cleartax_export')),
  status text not null default 'draft' check (status in ('draft','generated','downloaded','reviewed')),
  file_url text,
  created_by uuid,
  created_at timestamptz not null default now()
);

create table if not exists accounting_warnings (
  id uuid primary key default gen_random_uuid(),
  business_group_id uuid references business_groups(id),
  company_entity_id uuid references company_entities(id),
  related_entity_type text not null,
  related_entity_id uuid not null,
  warning_type text not null,
  severity text not null check (severity in ('low','medium','high','blocking')),
  message text not null,
  status text not null default 'open' check (status in ('open','resolved','ignored')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create table if not exists context_threads (
  id uuid primary key default gen_random_uuid(),
  business_group_id uuid references business_groups(id),
  thread_type text not null check (thread_type in ('product','order','job','supplier','customer','sale','internal_board')),
  title text not null,
  linked_entity_type text,
  linked_entity_id uuid,
  external_party_id uuid references external_parties(id),
  visibility text not null default 'private_internal' check (visibility in ('private_internal','shared_opt_in')),
  created_by uuid,
  created_at timestamptz not null default now()
);

create table if not exists thread_messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references context_threads(id),
  sender_user_id uuid,
  message_type text not null check (message_type in ('text','image','voice','document','system')),
  text text,
  media_id uuid references media_assets(id),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists legacy_erp_records (
  id uuid primary key default gen_random_uuid(),
  business_group_id uuid references business_groups(id),
  company_entity_id uuid references company_entities(id),
  legacy_system_name text not null,
  legacy_record_id text,
  record_type text,
  raw_payload jsonb not null,
  imported_at timestamptz not null default now(),
  linked_product_id uuid references products(id),
  linked_design_id uuid references design_records(id),
  enrichment_status text not null default 'not_started' check (enrichment_status in ('not_started','partially_enriched','enriched','ignored')),
  notes text
);

alter table legacy_erp_records add column if not exists business_group_id uuid references business_groups(id);
alter table legacy_erp_records add column if not exists company_entity_id uuid references company_entities(id);
alter table legacy_erp_records add column if not exists legacy_system_name text;
alter table legacy_erp_records add column if not exists legacy_record_id text;
alter table legacy_erp_records add column if not exists record_type text;
alter table legacy_erp_records add column if not exists raw_payload jsonb;
alter table legacy_erp_records add column if not exists notes text;

create table if not exists legacy_links (
  id uuid primary key default gen_random_uuid(),
  legacy_record_id uuid not null references legacy_erp_records(id),
  linked_entity_type text not null,
  linked_entity_id uuid not null,
  link_reason text,
  created_by uuid,
  created_at timestamptz not null default now()
);

create table if not exists vocabulary_terms (
  id uuid primary key default gen_random_uuid(),
  business_group_id uuid references business_groups(id),
  category text not null,
  canonical_name text not null,
  description text,
  status text not null default 'active' check (status in ('active','pending_review','inactive')),
  metadata jsonb not null default '{}'::jsonb,
  created_by uuid,
  created_at timestamptz not null default now()
);

alter table vocabulary_terms add column if not exists business_group_id uuid references business_groups(id);
alter table vocabulary_terms add column if not exists status text default 'active';
alter table vocabulary_terms add column if not exists metadata jsonb not null default '{}'::jsonb;
alter table vocabulary_terms add column if not exists created_by uuid;
alter table vocabulary_terms add column if not exists created_at timestamptz not null default now();

create table if not exists synonym_map (
  id uuid primary key default gen_random_uuid(),
  vocabulary_term_id uuid not null references vocabulary_terms(id),
  synonym text not null,
  source text,
  created_at timestamptz not null default now()
);

alter table synonym_map add column if not exists vocabulary_term_id uuid references vocabulary_terms(id);
alter table synonym_map add column if not exists synonym text;
alter table synonym_map add column if not exists source text;
alter table synonym_map add column if not exists created_at timestamptz not null default now();

create table if not exists business_settings (
  id uuid primary key default gen_random_uuid(),
  business_group_id uuid not null references business_groups(id),
  setting_key text not null,
  setting_value jsonb not null default '{}'::jsonb,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  unique (business_group_id, setting_key)
);

create table if not exists raw_data_events (
  id uuid primary key default gen_random_uuid(),
  business_group_id uuid references business_groups(id),
  entity_type text not null,
  entity_id uuid,
  event_type text not null,
  actor_user_id uuid,
  source text not null,
  raw_payload jsonb not null default '{}'::jsonb,
  normalized_payload jsonb,
  active_phase text,
  notes text,
  created_at timestamptz not null default now()
);

alter table raw_data_events add column if not exists business_group_id uuid references business_groups(id);
alter table raw_data_events add column if not exists active_phase text;

create table if not exists activity_log (
  id uuid primary key default gen_random_uuid(),
  business_group_id uuid references business_groups(id),
  entity_type text not null,
  entity_id uuid,
  action text not null,
  actor_user_id uuid,
  summary text not null,
  active_phase text,
  created_at timestamptz not null default now()
);

alter table activity_log add column if not exists business_group_id uuid references business_groups(id);
alter table activity_log add column if not exists action text;
alter table activity_log add column if not exists summary text;
alter table activity_log add column if not exists active_phase text;
alter table activity_log alter column message drop not null;
alter table activity_log alter column event_type drop not null;

create table if not exists feature_flags (
  id uuid primary key default gen_random_uuid(),
  business_group_id uuid references business_groups(id),
  feature_name text not null,
  enabled boolean not null default false,
  phase text,
  metadata jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create index if not exists products_group_status_idx on products(business_group_id, status);
create index if not exists products_title_trgm on products using gin (title gin_trgm_ops);
create index if not exists product_attributes_lookup_idx on product_attributes(product_id, attribute_type);
create index if not exists media_links_entity_idx on media_links(linked_entity_type, linked_entity_id);
create index if not exists inventory_units_location_idx on inventory_units(location_id, status);
create index if not exists inventory_movements_product_idx on inventory_movements(product_id, created_at desc);
create index if not exists production_jobs_wip_idx on production_jobs(stage, status, due_date);
create index if not exists raw_data_events_entity_idx on raw_data_events(entity_type, entity_id, created_at desc);
create index if not exists activity_log_entity_idx on activity_log(entity_type, entity_id, created_at desc);
create index if not exists legacy_erp_records_payload_gin on legacy_erp_records using gin (raw_payload);
create index if not exists thread_messages_text_trgm on thread_messages using gin (text gin_trgm_ops);

create or replace view product_current_status_view as
select p.id product_id, p.title, p.status, p.current_entity_id, ce.name current_entity_name,
       p.current_location_id, il.name current_location_name, im.id latest_movement_id,
       im.movement_type latest_movement_type, im.created_at latest_movement_at
from products p
left join company_entities ce on ce.id = p.current_entity_id
left join inventory_locations il on il.id = p.current_location_id
left join lateral (
  select * from inventory_movements m where m.product_id = p.id order by m.created_at desc limit 1
) im on true;

create or replace view stock_by_location_view as
select il.id location_id, il.name location_name, il.location_type, il.company_entity_id,
       count(distinct iu.product_id) product_count, coalesce(sum(iu.quantity),0) total_quantity,
       count(*) filter (where iu.status in ('damaged','written_off')) warning_count
from inventory_locations il
left join inventory_units iu on iu.location_id = il.id and iu.status not in ('sold','archived')
group by il.id, il.name, il.location_type, il.company_entity_id;

create or replace view active_wip_view as
select pj.business_group_id, pj.id production_job_id, pj.product_id, p.title product_title, pj.component_id, pj.stage,
       pj.assigned_party_id, ep.name assigned_party_name, pj.due_date,
       (pj.due_date is not null and pj.due_date < current_date and pj.status <> 'completed') overdue,
       pj.status
from production_jobs pj
join products p on p.id = pj.product_id
left join external_parties ep on ep.id = pj.assigned_party_id
where pj.status not in ('completed','cancelled');

create or replace view needs_attention_view as
select 'purchase_review' attention_type, id entity_id, 'purchase_entry' entity_type, created_at, status::text detail
from purchase_entries where status = 'pending_review'
union all
select 'unresolved_line_item', id, 'purchase_line_item', created_at, review_status from purchase_line_items where review_status = 'unresolved'
union all
select 'missing_photo', p.id, 'product', p.created_at, p.status from products p
where not exists (select 1 from media_links ml join media_assets ma on ma.id = ml.media_id where ml.linked_entity_type = 'product' and ml.linked_entity_id = p.id and ma.purpose = 'product_photo')
union all
select 'overdue_production_job', id, 'production_job', created_at, status from production_jobs where due_date < current_date and status <> 'completed'
union all
select 'accounting_warning', id, 'accounting_warning', created_at, status from accounting_warnings where status = 'open'
union all
select 'qc_pending', id, 'qc_record', created_at, resolution_status from qc_records where resolution_status in ('open','under_review');

-- Fresh-install safe: media branch must use media_links.linked_entity_id (not bare product_id).
-- 014 also recreates this view for environments that already applied the buggy form.
create or replace view product_lifecycle_timeline_view as
select product_id, 'inventory_movement' event_source, movement_type event_type, created_at, id source_id, reason summary from inventory_movements
union all
select product_id, 'production_job', stage || ':' || status, created_at, id, instructions_text from production_jobs
union all
select product_id, 'customer_interaction', interaction_type, created_at, id, reason from customer_interactions
union all
select ml.linked_entity_id as product_id, 'media', ma.purpose, ma.created_at, ma.id, ml.notes
from media_assets ma
join media_links ml on ml.media_id = ma.id and ml.linked_entity_type = 'product';

create or replace view finance_export_ready_view as
select atx.*
from accounting_transactions atx
where atx.export_status = 'not_exported' and atx.warning_status = 'clear';
-- ========== END 004_backend_data_backbone.sql ==========

-- ========== BEGIN 005_business_native_documents.sql ==========
create table if not exists job_issue_slips (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references production_jobs(id),
  slip_number text not null unique,
  issued_to_party_id uuid references external_parties(id),
  product_id uuid references products(id),
  component_id uuid references product_components(id),
  quantity numeric not null default 1,
  instructions text not null,
  expected_return_date date,
  issued_by uuid references users(id),
  issue_date date not null default current_date,
  printable_url text,
  created_at timestamptz not null default now()
);

create table if not exists job_receive_records (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references production_jobs(id),
  received_by uuid references users(id),
  received_date date not null default current_date,
  quantity_received numeric not null default 0,
  quantity_rejected numeric not null default 0,
  returned_slip_media_id uuid,
  returned_product_media_id uuid,
  quality_status text not null default 'needs_review',
  karigar_quoted_rate numeric not null default 0,
  owner_agreed_rate numeric not null default 0,
  rate_difference numeric generated always as (karigar_quoted_rate - owner_agreed_rate) stored,
  rate_cut_reason text,
  approved_by uuid references users(id),
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists alteration_requests (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid references sale_entries(id),
  product_id uuid not null references products(id),
  customer_id uuid references customers(id),
  request_type text not null,
  instructions text not null,
  media_id uuid,
  charging_decision text not null check (charging_decision in ('customer_pays','store_absorbs','production_fault_free')),
  status text not null default 'open',
  linked_production_job_id uuid references production_jobs(id),
  created_at timestamptz not null default now()
);

create table if not exists purchase_returns (
  id uuid primary key default gen_random_uuid(),
  purchase_entry_id uuid not null references purchase_entries(id),
  supplier_id uuid references external_parties(id),
  reason text not null,
  status text not null default 'draft',
  total_amount numeric not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists debit_credit_notes (
  id uuid primary key default gen_random_uuid(),
  note_type text not null check (note_type in ('debit','credit')),
  related_entity_type text not null,
  related_entity_id uuid,
  party_id uuid references external_parties(id),
  amount numeric not null default 0,
  reason text not null,
  gst_fields jsonb not null default '{}'::jsonb,
  status text not null default 'draft',
  created_at timestamptz not null default now()
);

create index if not exists job_issue_slips_job_idx on job_issue_slips(job_id);
create index if not exists job_receive_records_job_idx on job_receive_records(job_id);
create index if not exists alteration_requests_product_idx on alteration_requests(product_id);
create index if not exists purchase_returns_purchase_idx on purchase_returns(purchase_entry_id);
create index if not exists debit_credit_notes_party_idx on debit_credit_notes(party_id, note_type);
-- ========== END 005_business_native_documents.sql ==========

-- ========== BEGIN 006_person_passport.sql ==========
-- Digital Role ID / Person Passport layer.
-- Additive: users and external_parties remain the source records, person_profiles unifies them for access and responsibility.

create table if not exists person_profiles (
  id uuid primary key default gen_random_uuid(),
  linked_user_id uuid references users(id),
  linked_external_party_id uuid references external_parties(id),
  business_group_id uuid not null references business_groups(id),
  name text not null,
  photo_url text,
  phone text,
  role_label text not null,
  role_category text not null check (role_category in ('owner','warehouse','production_partner','salesperson','accounts','supplier_manufacturer','viewer')),
  entity_id uuid references company_entities(id),
  access_level text not null default 'read_only',
  status text not null default 'active' check (status in ('active','invited','inactive','blocked')),
  joined_or_added_date date not null default current_date,
  notes text,
  payment_terms text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint person_profiles_one_source check (linked_user_id is not null or linked_external_party_id is not null)
);

create table if not exists person_documents (
  id uuid primary key default gen_random_uuid(),
  person_profile_id uuid not null references person_profiles(id) on delete cascade,
  document_type text not null check (document_type in ('pan','aadhaar','gstin','contract','id_card','other')),
  document_number text,
  media_id uuid,
  verified boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists person_capabilities (
  id uuid primary key default gen_random_uuid(),
  person_profile_id uuid not null references person_profiles(id) on delete cascade,
  capability_type text not null,
  capability_name text not null,
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists person_assignments (
  id uuid primary key default gen_random_uuid(),
  person_profile_id uuid not null references person_profiles(id) on delete cascade,
  linked_entity_type text not null,
  linked_entity_id uuid not null,
  assignment_type text not null,
  status text not null default 'active',
  start_date date,
  due_date date,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists person_performance_snapshots (
  id uuid primary key default gen_random_uuid(),
  person_profile_id uuid not null references person_profiles(id) on delete cascade,
  period_start date not null,
  period_end date not null,
  metrics jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists person_profiles_user_idx on person_profiles(linked_user_id);
create index if not exists person_profiles_party_idx on person_profiles(linked_external_party_id);
create index if not exists person_profiles_role_idx on person_profiles(business_group_id, role_category, status);
create index if not exists person_documents_profile_idx on person_documents(person_profile_id, document_type);
create index if not exists person_capabilities_profile_idx on person_capabilities(person_profile_id, capability_type);
create index if not exists person_assignments_profile_idx on person_assignments(person_profile_id, status);
create index if not exists person_assignments_entity_idx on person_assignments(linked_entity_type, linked_entity_id);
create index if not exists person_performance_snapshots_profile_idx on person_performance_snapshots(person_profile_id, period_start, period_end);
-- ========== END 006_person_passport.sql ==========

-- ========== BEGIN 007_auth_business_profiles.sql ==========
-- Auth business model for Supabase-backed production access.
-- Links auth.users to businesses via user_profiles.

create table if not exists businesses (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
);

create table if not exists user_profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  business_id uuid not null references businesses(id) on delete cascade,
  full_name text not null,
  role text not null check (role in (
    'owner', 'admin', 'manager', 'purchase', 'production', 'inventory', 'sales', 'viewer'
  )),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists user_profiles_business_id_idx on user_profiles(business_id);

alter table businesses enable row level security;
alter table user_profiles enable row level security;

-- Users can read their own business.
create policy businesses_select_member on businesses
  for select to authenticated
  using (
    exists (
      select 1 from user_profiles up
      where up.business_id = businesses.id
        and up.user_id = auth.uid()
    )
  );

-- Users can read profiles in their business.
create policy user_profiles_select_same_business on user_profiles
  for select to authenticated
  using (
    business_id in (
      select business_id from user_profiles where user_id = auth.uid()
    )
  );

-- Users can read their own profile even before business membership is visible elsewhere.
create policy user_profiles_select_self on user_profiles
  for select to authenticated
  using (user_id = auth.uid());

-- Service role bypasses RLS. Initial signup provisioning uses SUPABASE_SERVICE_ROLE_KEY server-side.
-- For direct client inserts (optional future path), authenticated users may insert only their own owner profile once:
create policy user_profiles_insert_self_owner on user_profiles
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and role = 'owner'
    and not exists (select 1 from user_profiles where user_id = auth.uid())
  );

create policy businesses_insert_authenticated on businesses
  for insert to authenticated
  with check (true);

-- Block updates/deletes from anon/authenticated clients for now; use service role or admin tooling.
revoke all on table businesses from anon;
revoke all on table user_profiles from anon;
grant select, insert on table businesses to authenticated;
grant select, insert on table user_profiles to authenticated;
-- ========== END 007_auth_business_profiles.sql ==========

-- ========== BEGIN 008_accounting_integrations.sql ==========
-- Accounting integration infrastructure (Zoho Books first; provider-agnostic schema).
-- Satvaseekr remains operational system of record; accounting providers receive consequences.

create table if not exists accounting_connections (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  provider text not null check (provider in ('zoho_books')),
  status text not null default 'disconnected'
    check (status in ('disconnected', 'connected', 'error', 'reconnect_required')),

  provider_account_id text,
  provider_organization_id text,
  provider_organization_name text,

  api_domain text,
  accounts_server text,
  data_center text,

  encrypted_refresh_token text,
  access_token_ciphertext text,
  access_token_expires_at timestamptz,
  granted_scopes text[],

  connected_by uuid references auth.users(id) on delete set null,
  connected_at timestamptz,
  last_successful_sync_at timestamptz,
  last_error_at timestamptz,
  last_error_message text,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  unique (business_id, provider)
);

create index if not exists accounting_connections_business_idx
  on accounting_connections(business_id);

create table if not exists accounting_entity_links (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  connection_id uuid not null references accounting_connections(id) on delete cascade,

  local_entity_type text not null,
  local_entity_id text not null,

  remote_entity_type text not null,
  remote_entity_id text not null,
  remote_reference text,

  last_synced_at timestamptz,
  last_local_version text,
  last_remote_version text,
  sync_status text not null default 'synced'
    check (sync_status in ('pending', 'synced', 'failed', 'requires_review')),

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  unique (connection_id, local_entity_type, local_entity_id)
);

create index if not exists accounting_entity_links_local_idx
  on accounting_entity_links(business_id, local_entity_type, local_entity_id);

create index if not exists accounting_entity_links_remote_idx
  on accounting_entity_links(connection_id, remote_entity_type, remote_entity_id);

create table if not exists accounting_sync_events (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  connection_id uuid references accounting_connections(id) on delete set null,

  event_type text not null,
  entity_type text not null,
  entity_id text not null,

  status text not null default 'pending'
    check (status in ('pending', 'processing', 'synced', 'failed', 'requires_review')),

  attempt_count integer not null default 0,
  next_attempt_at timestamptz not null default now(),

  payload_snapshot jsonb,
  metadata jsonb,

  last_error text,
  remote_entity_id text,

  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz
);

create index if not exists accounting_sync_events_queue_idx
  on accounting_sync_events(status, next_attempt_at)
  where status in ('pending', 'failed');

create index if not exists accounting_sync_events_entity_idx
  on accounting_sync_events(business_id, entity_type, entity_id);

create table if not exists accounting_field_mappings (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  connection_id uuid not null references accounting_connections(id) on delete cascade,

  mapping_kind text not null
    check (mapping_kind in ('tax', 'account', 'location')),
  local_key text not null,
  remote_id text not null,
  remote_label text,
  metadata jsonb,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  unique (connection_id, mapping_kind, local_key)
);

create table if not exists accounting_webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  business_id uuid references businesses(id) on delete set null,
  connection_id uuid references accounting_connections(id) on delete set null,

  event_id text,
  entity_type text,
  event_type text,
  payload jsonb not null,

  received_at timestamptz not null default now(),
  processed_at timestamptz,
  status text not null default 'received'
    check (status in ('received', 'processed', 'ignored', 'rejected', 'error')),
  error text,

  unique (provider, event_id)
);

create index if not exists accounting_webhook_events_status_idx
  on accounting_webhook_events(status, received_at);

-- RLS: only owners/admins of the business may read accounting connection metadata.
-- Secrets (encrypted tokens) are never selectable via anon/authenticated policies —
-- server uses service role. Authenticated members can see non-secret status fields
-- through a limited view if needed later; for V1, all access is server-side.

alter table accounting_connections enable row level security;
alter table accounting_entity_links enable row level security;
alter table accounting_sync_events enable row level security;
alter table accounting_field_mappings enable row level security;
alter table accounting_webhook_events enable row level security;

-- No policies for authenticated role on credential tables = deny by default.
-- Service role bypasses RLS for server-side AccountingService.

create or replace function accounting_connections_touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists accounting_connections_updated_at on accounting_connections;
create trigger accounting_connections_updated_at
  before update on accounting_connections
  for each row execute function accounting_connections_touch_updated_at();

drop trigger if exists accounting_entity_links_updated_at on accounting_entity_links;
create trigger accounting_entity_links_updated_at
  before update on accounting_entity_links
  for each row execute function accounting_connections_touch_updated_at();

drop trigger if exists accounting_field_mappings_updated_at on accounting_field_mappings;
create trigger accounting_field_mappings_updated_at
  before update on accounting_field_mappings
  for each row execute function accounting_connections_touch_updated_at();
-- ========== END 008_accounting_integrations.sql ==========

-- ========== BEGIN 009_vision_review.sql ==========
-- Additive vision evidence layer; never a replacement for canonical transactions.
begin;
create table public.vision_documents (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  kind text not null check (kind in ('purchase_invoice','product_photo','job_receive')),
  document_hash text not null,
  files jsonb not null,
  page_count integer,
  uploaded_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (business_id, kind, document_hash)
);
create table public.document_extractions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  document_id uuid not null references public.vision_documents(id),
  document_type text not null default 'purchase_invoice' check (document_type = 'purchase_invoice'),
  provider text not null default 'openai', model text not null,
  schema_version text not null, prompt_version text not null,
  status text not null check (status in ('queued','processing','ready','needs_review','failed')),
  raw_extraction_json jsonb, normalized_extraction_json jsonb, provenance_json jsonb,
  review_issues_json jsonb, overall_confidence numeric,
  error text, attempts integer not null default 0,
  created_at timestamptz not null default now(), started_at timestamptz, completed_at timestamptz,
  unique (business_id, document_id, schema_version, prompt_version, model)
);
create table public.item_image_analyses (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  image_id uuid not null references public.vision_documents(id),
  item_id text not null,
  provider text not null default 'openai', model text not null,
  schema_version text not null, prompt_version text not null, taxonomy_hash text not null,
  status text not null check (status in ('processing','needs_review','confirmed','failed')),
  suggested_attributes_json jsonb, confirmed_attributes_json jsonb,
  created_at timestamptz not null default now(), confirmed_at timestamptz,
  confirmed_by uuid references auth.users(id),
  unique (business_id, image_id, item_id, schema_version, taxonomy_hash)
);
create table public.vision_events (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  document_id uuid references public.vision_documents(id),
  event_name text not null,
  created_at timestamptz not null default now()
);
create index vision_documents_business_created_idx on public.vision_documents (business_id, created_at desc);
create index document_extractions_business_status_idx on public.document_extractions (business_id, status, created_at desc);
create index document_extractions_document_idx on public.document_extractions (document_id);
create index item_image_analyses_item_idx on public.item_image_analyses (business_id, item_id, created_at desc);
create index item_image_analyses_image_idx on public.item_image_analyses (image_id);
create index vision_events_business_name_idx on public.vision_events (business_id, event_name, created_at desc);
create index vision_events_document_idx on public.vision_events (document_id);
-- Membership helper avoids recursive user_profiles policies from migration 007.
create function public.vision_business_id() returns uuid
language sql stable security definer set search_path = ''
as $$ select business_id from public.user_profiles where user_id = auth.uid() $$;
revoke all on function public.vision_business_id() from public;
grant execute on function public.vision_business_id() to authenticated;
-- Legacy migration 007 allowed self-provisioning an owner profile for an arbitrary
-- business UUID. Provisioning already uses the service role; close that join path.
drop policy if exists user_profiles_insert_self_owner on public.user_profiles;
drop policy if exists businesses_insert_authenticated on public.businesses;
revoke insert on public.user_profiles, public.businesses from authenticated;
drop policy if exists user_profiles_select_same_business on public.user_profiles;
create policy user_profiles_select_same_business on public.user_profiles for select to authenticated
using (business_id = public.vision_business_id());
alter table public.vision_documents enable row level security;
alter table public.document_extractions enable row level security;
alter table public.item_image_analyses enable row level security;
alter table public.vision_events enable row level security;
create policy vision_documents_read on public.vision_documents for select to authenticated using (business_id = public.vision_business_id());
create policy document_extractions_read on public.document_extractions for select to authenticated using (business_id = public.vision_business_id());
create policy item_image_analyses_read on public.item_image_analyses for select to authenticated using (business_id = public.vision_business_id());
create policy vision_events_read on public.vision_events for select to authenticated using (business_id = public.vision_business_id());
-- All writes require authenticated server routes. Workers cannot forge model results.
revoke all on public.vision_documents, public.document_extractions, public.item_image_analyses, public.vision_events from anon, authenticated;
grant select on public.vision_documents, public.document_extractions, public.item_image_analyses, public.vision_events to authenticated;
grant all on public.vision_documents, public.document_extractions, public.item_image_analyses, public.vision_events to service_role;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('satvaseekr-evidence','satvaseekr-evidence',false,10485760,array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict (id) do update set public = false;
-- No direct object policies: downloads go through an authorized, business-scoped endpoint.
commit;
-- ========== END 009_vision_review.sql ==========

-- ========== BEGIN 010_owner_decisions.sql ==========
-- Owner decision memory foundation
-- Tracks Satvaseekr recommendation vs owner choice vs later outcome.

create table if not exists owner_decisions (
  id text primary key,
  business_id text not null,
  insight_id text,
  recommendation_type text not null,
  recommendation_payload jsonb,
  owner_response text not null check (owner_response in ('accepted', 'modified', 'rejected', 'deferred')),
  owner_reason text,
  final_action text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  outcome_tracking_status text not null default 'pending'
    check (outcome_tracking_status in ('pending', 'tracking', 'completed', 'none'))
);

create index if not exists owner_decisions_business_idx on owner_decisions (business_id, created_at desc);
create index if not exists owner_decisions_insight_idx on owner_decisions (insight_id);

comment on table owner_decisions is 'Owner Workspace decision memory: recommendation, owner response, and outcome tracking status.';
-- ========== END 010_owner_decisions.sql ==========

-- ========== BEGIN 011_ai_conversations.sql ==========
-- Persistent Ask Satvaseekr conversations and projects (Owner Workspace)

create table if not exists ai_projects (
  id text primary key,
  business_id text not null,
  user_id text not null,
  name text not null,
  description text,
  shared_context jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists ai_conversations (
  id text primary key,
  business_id text not null,
  user_id text not null,
  project_id text references ai_projects(id) on delete set null,
  title text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

create table if not exists ai_messages (
  id text primary key,
  conversation_id text not null references ai_conversations(id) on delete cascade,
  role text not null check (role in ('owner', 'satvaseekr', 'system')),
  content text not null,
  context_snapshot jsonb,
  created_at timestamptz not null default now()
);

create index if not exists ai_conversations_user_idx on ai_conversations (business_id, user_id, updated_at desc);
create index if not exists ai_messages_conversation_idx on ai_messages (conversation_id, created_at);
create index if not exists ai_projects_user_idx on ai_projects (business_id, user_id, updated_at desc);
-- ========== END 011_ai_conversations.sql ==========

-- ========== BEGIN 012_operational_cutover.sql ==========
-- Milestone B: operational cutover foundations
-- Idempotency, tenant bridge, RLS on operational ledger, concurrency helpers.
-- SAFE: additive only. Does not drop tables or rewrite merchant data.
-- Do NOT apply to production without backup + dry-run review.

-- ---------------------------------------------------------------------------
-- 1. Bridge auth businesses <-> operational business_groups
-- ---------------------------------------------------------------------------
alter table business_groups
  add column if not exists auth_business_id uuid references businesses(id);

alter table business_groups
  add column if not exists is_demo boolean not null default false;

create unique index if not exists business_groups_auth_business_id_uidx
  on business_groups(auth_business_id)
  where auth_business_id is not null;

-- Prefer 1:1 UUID mapping for new tenants (provisioning inserts matching ids).
-- Backfill helper: when names match uniquely, link them (best-effort, non-destructive).
update business_groups bg
set auth_business_id = b.id
from businesses b
where bg.auth_business_id is null
  and lower(bg.name) = lower(b.name)
  and not exists (
    select 1 from business_groups other
    where other.auth_business_id = b.id
  );

-- ---------------------------------------------------------------------------
-- 2. Durable idempotency for finalized operational mutations
-- ---------------------------------------------------------------------------
create table if not exists operational_idempotency_keys (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  operation text not null,
  idempotency_key text not null,
  request_hash text,
  response_snapshot jsonb not null default '{}'::jsonb,
  status text not null default 'committed'
    check (status in ('in_progress', 'committed', 'failed')),
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, operation, idempotency_key)
);

create index if not exists operational_idempotency_business_idx
  on operational_idempotency_keys (business_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 3. Operational audit / structured failure log (no secrets)
-- ---------------------------------------------------------------------------
create table if not exists operational_mutation_log (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  operation text not null,
  transaction_id text,
  idempotency_key text,
  actor_user_id uuid,
  error_category text,
  message text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists operational_mutation_log_business_idx
  on operational_mutation_log (business_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 4. Duplicate purchase guard (supplier + invoice) when confirmed
-- ---------------------------------------------------------------------------
create unique index if not exists purchase_entries_supplier_invoice_uidx
  on purchase_entries (business_group_id, supplier_id, lower(invoice_number))
  where status = 'confirmed'
    and invoice_number is not null
    and length(trim(invoice_number)) > 0
    and business_group_id is not null
    and supplier_id is not null;

-- ---------------------------------------------------------------------------
-- 5. Membership helper for RLS
-- ---------------------------------------------------------------------------
create or replace function public.current_auth_business_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select business_id from user_profiles where user_id = auth.uid();
$$;

revoke all on function public.current_auth_business_ids() from public;
grant execute on function public.current_auth_business_ids() to authenticated;

create or replace function public.current_business_group_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select bg.id
  from business_groups bg
  where bg.auth_business_id in (select public.current_auth_business_ids())
     or bg.id in (select public.current_auth_business_ids());
$$;

revoke all on function public.current_business_group_ids() from public;
grant execute on function public.current_business_group_ids() to authenticated;

-- ---------------------------------------------------------------------------
-- 6. RLS on core operational tables (read for members; writes via service role)
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'business_groups',
    'company_entities',
    'external_parties',
    'products',
    'purchase_entries',
    'purchase_line_items',
    'inventory_locations',
    'inventory_units',
    'inventory_movements',
    'production_jobs',
    'job_issue_slips',
    'job_receive_records',
    'sale_entries',
    'sale_line_items',
    'purchase_returns',
    'accounting_transactions',
    'customers',
    'customer_interactions',
    'activity_log',
    'raw_data_events'
  ]
  loop
    begin
      execute format('alter table %I enable row level security', t);
    exception when undefined_table then
      null;
    end;
  end loop;
end $$;

drop policy if exists ops_business_groups_select on business_groups;
create policy ops_business_groups_select on business_groups
  for select to authenticated
  using (id in (select public.current_business_group_ids()) or auth_business_id in (select public.current_auth_business_ids()));

drop policy if exists ops_company_entities_select on company_entities;
create policy ops_company_entities_select on company_entities
  for select to authenticated
  using (business_group_id in (select public.current_business_group_ids()));

drop policy if exists ops_external_parties_select on external_parties;
create policy ops_external_parties_select on external_parties
  for select to authenticated
  using (business_group_id in (select public.current_business_group_ids()));

drop policy if exists ops_products_select on products;
create policy ops_products_select on products
  for select to authenticated
  using (business_group_id in (select public.current_business_group_ids()));

drop policy if exists ops_purchase_entries_select on purchase_entries;
create policy ops_purchase_entries_select on purchase_entries
  for select to authenticated
  using (business_group_id in (select public.current_business_group_ids()));

drop policy if exists ops_inventory_locations_select on inventory_locations;
create policy ops_inventory_locations_select on inventory_locations
  for select to authenticated
  using (business_group_id in (select public.current_business_group_ids()));

drop policy if exists ops_inventory_movements_select on inventory_movements;
create policy ops_inventory_movements_select on inventory_movements
  for select to authenticated
  using (business_group_id in (select public.current_business_group_ids()));

drop policy if exists ops_production_jobs_select on production_jobs;
create policy ops_production_jobs_select on production_jobs
  for select to authenticated
  using (business_group_id in (select public.current_business_group_ids()));

drop policy if exists ops_sale_entries_select on sale_entries;
create policy ops_sale_entries_select on sale_entries
  for select to authenticated
  using (business_group_id in (select public.current_business_group_ids()));

drop policy if exists ops_customers_select on customers;
create policy ops_customers_select on customers
  for select to authenticated
  using (business_group_id in (select public.current_business_group_ids()));

drop policy if exists ops_accounting_tx_select on accounting_transactions;
create policy ops_accounting_tx_select on accounting_transactions
  for select to authenticated
  using (business_group_id in (select public.current_business_group_ids()));

drop policy if exists ops_inventory_units_select on inventory_units;
create policy ops_inventory_units_select on inventory_units
  for select to authenticated
  using (
    exists (
      select 1 from products p
      where p.id = inventory_units.product_id
        and p.business_group_id in (select public.current_business_group_ids())
    )
  );

drop policy if exists ops_purchase_lines_select on purchase_line_items;
create policy ops_purchase_lines_select on purchase_line_items
  for select to authenticated
  using (
    exists (
      select 1 from purchase_entries pe
      where pe.id = purchase_line_items.purchase_entry_id
        and pe.business_group_id in (select public.current_business_group_ids())
    )
  );

drop policy if exists ops_sale_lines_select on sale_line_items;
create policy ops_sale_lines_select on sale_line_items
  for select to authenticated
  using (
    exists (
      select 1 from sale_entries se
      where se.id = sale_line_items.sale_entry_id
        and se.business_group_id in (select public.current_business_group_ids())
    )
  );

do $$
begin
  if to_regclass('public.job_issue_slips') is not null then
    execute 'drop policy if exists ops_job_issue_slips_select on job_issue_slips';
    execute $p$
      create policy ops_job_issue_slips_select on job_issue_slips
        for select to authenticated
        using (
          exists (
            select 1 from production_jobs j
            where j.id = job_issue_slips.job_id
              and j.business_group_id in (select public.current_business_group_ids())
          )
        )
    $p$;
  end if;
  if to_regclass('public.job_receive_records') is not null then
    execute 'drop policy if exists ops_job_receive_records_select on job_receive_records';
    execute $p$
      create policy ops_job_receive_records_select on job_receive_records
        for select to authenticated
        using (
          exists (
            select 1 from production_jobs j
            where j.id = job_receive_records.job_id
              and j.business_group_id in (select public.current_business_group_ids())
          )
        )
    $p$;
  end if;
  if to_regclass('public.purchase_returns') is not null then
    execute 'drop policy if exists ops_purchase_returns_select on purchase_returns';
    execute $p$
      create policy ops_purchase_returns_select on purchase_returns
        for select to authenticated
        using (
          exists (
            select 1 from purchase_entries pe
            where pe.id = purchase_returns.purchase_entry_id
              and pe.business_group_id in (select public.current_business_group_ids())
          )
        )
    $p$;
  end if;
end $$;

alter table operational_idempotency_keys enable row level security;
alter table operational_mutation_log enable row level security;

drop policy if exists ops_idempotency_select on operational_idempotency_keys;
create policy ops_idempotency_select on operational_idempotency_keys
  for select to authenticated
  using (business_id in (select public.current_auth_business_ids()));

drop policy if exists ops_mutation_log_select on operational_mutation_log;
create policy ops_mutation_log_select on operational_mutation_log
  for select to authenticated
  using (business_id in (select public.current_auth_business_ids()));

revoke insert, update, delete on operational_idempotency_keys from authenticated, anon;
revoke insert, update, delete on operational_mutation_log from authenticated, anon;

-- ---------------------------------------------------------------------------
-- 7. Atomic stock apply RPC (service role only)
-- ---------------------------------------------------------------------------
create or replace function public.apply_stock_delta(
  p_product_id uuid,
  p_location_id uuid,
  p_company_entity_id uuid,
  p_delta numeric,
  p_allowed_statuses text[],
  p_target_status text default null,
  p_target_location_id uuid default null,
  p_sku text default null,
  p_barcode text default null,
  p_cost_price numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  remaining numeric := abs(p_delta);
  u record;
  taken numeric;
begin
  if p_delta = 0 then
    raise exception 'stock_delta_zero';
  end if;

  if p_delta < 0 then
    for u in
      select * from inventory_units
      where product_id = p_product_id
        and location_id = p_location_id
        and status = any(p_allowed_statuses)
        and quantity > 0
      order by created_at
      for update
    loop
      exit when remaining <= 0;
      taken := least(u.quantity, remaining);
      remaining := remaining - taken;
      if taken = u.quantity then
        update inventory_units
        set quantity = 0,
            status = coalesce(p_target_status, 'sold'),
            location_id = coalesce(p_target_location_id, location_id),
            updated_at = now()
        where id = u.id;
      else
        update inventory_units
        set quantity = quantity - taken, updated_at = now()
        where id = u.id;
        if p_target_status is not null or p_target_location_id is not null then
          insert into inventory_units (
            product_id, company_entity_id, location_id, sku, barcode, quantity, status, cost_price, created_at, updated_at
          ) values (
            p_product_id,
            p_company_entity_id,
            coalesce(p_target_location_id, u.location_id),
            coalesce(p_sku, u.sku),
            coalesce(p_barcode, u.barcode),
            taken,
            coalesce(p_target_status, u.status),
            coalesce(p_cost_price, u.cost_price),
            now(),
            now()
          );
        end if;
      end if;
    end loop;
    if remaining > 0 then
      raise exception 'insufficient_stock remaining=%', remaining;
    end if;
  else
    select * into u
    from inventory_units
    where product_id = p_product_id
      and location_id = coalesce(p_target_location_id, p_location_id)
      and status = 'in_stock'
    order by created_at
    for update
    limit 1;

    if found then
      update inventory_units
      set quantity = quantity + p_delta,
          cost_price = coalesce(cost_price, p_cost_price),
          updated_at = now()
      where id = u.id;
    else
      insert into inventory_units (
        product_id, company_entity_id, location_id, sku, barcode, quantity, status, cost_price, created_at, updated_at
      ) values (
        p_product_id,
        p_company_entity_id,
        coalesce(p_target_location_id, p_location_id),
        p_sku,
        p_barcode,
        p_delta,
        coalesce(p_target_status, 'in_stock'),
        p_cost_price,
        now(),
        now()
      );
    end if;
  end if;

  return jsonb_build_object('ok', true, 'product_id', p_product_id, 'delta', p_delta);
end;
$$;

revoke all on function public.apply_stock_delta from public;
grant execute on function public.apply_stock_delta to service_role;
-- ========== END 012_operational_cutover.sql ==========

-- ========== BEGIN 013_demo_seed_snapshots.sql ==========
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
-- ========== END 013_demo_seed_snapshots.sql ==========

-- ========== BEGIN 014_operational_schema_compat.sql ==========
-- 014: Operational schema compatibility + complete business RLS
-- Fixes CREATE IF NOT EXISTS conflicts from 001/002 winning over 004.
-- Additive. Safe for staging. Do not apply to production without backup.

-- ---------------------------------------------------------------------------
-- 1. inventory_units: align with operational mutations + apply_stock_delta
-- ---------------------------------------------------------------------------
alter table inventory_units alter column sku drop not null;

alter table inventory_units add column if not exists barcode text;
alter table inventory_units add column if not exists location_id uuid;
alter table inventory_units add column if not exists company_entity_id uuid;
alter table inventory_units add column if not exists quantity numeric;
alter table inventory_units add column if not exists cost_price numeric;
alter table inventory_units add column if not exists selling_price numeric;
alter table inventory_units add column if not exists received_date date;
alter table inventory_units add column if not exists metadata jsonb;
alter table inventory_units add column if not exists created_at timestamptz;
alter table inventory_units add column if not exists updated_at timestamptz;
alter table inventory_units add column if not exists component_id uuid;

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'inventory_units' and column_name = 'barcode_qr'
  ) then
    execute 'update inventory_units set barcode = coalesce(barcode, barcode_qr) where barcode is null';
  end if;
end $$;

update inventory_units set quantity = coalesce(quantity, 1) where quantity is null;
alter table inventory_units alter column quantity set default 1;
alter table inventory_units alter column quantity set not null;

update inventory_units set metadata = '{}'::jsonb where metadata is null;
alter table inventory_units alter column metadata set default '{}'::jsonb;
alter table inventory_units alter column metadata set not null;

update inventory_units set created_at = coalesce(created_at, now()) where created_at is null;
alter table inventory_units alter column created_at set default now();
alter table inventory_units alter column created_at set not null;

update inventory_units set updated_at = coalesce(updated_at, now()) where updated_at is null;
alter table inventory_units alter column updated_at set default now();
alter table inventory_units alter column updated_at set not null;

update inventory_units set status = 'in_transit' where status = 'transferred';

alter table inventory_units drop constraint if exists inventory_units_status_check;
alter table inventory_units add constraint inventory_units_status_check
  check (status in (
    'in_stock','reserved','in_production','in_transit',
    'sold','returned','damaged','written_off','archived'
  ));

-- ---------------------------------------------------------------------------
-- 2. inventory_movements: restore movement_type check + numeric quantity
-- ---------------------------------------------------------------------------
do $$
begin
  begin
    alter table inventory_movements
      alter column quantity type numeric using quantity::numeric;
  exception when others then
    null;
  end;
end $$;

alter table inventory_movements drop constraint if exists inventory_movements_movement_type_check;
alter table inventory_movements add constraint inventory_movements_movement_type_check
  check (movement_type in (
    'inward','transfer','inter_entity_sale','job_issue','job_receive',
    'sale','return','alteration_send','alteration_receive','adjustment','write_off'
  ));

-- ---------------------------------------------------------------------------
-- 3. sale_entries / purchase_returns / job_receive_records mutation parity
-- ---------------------------------------------------------------------------
alter table sale_entries add column if not exists customer_name text;
alter table sale_entries add column if not exists created_by uuid;
alter table sale_entries add column if not exists invoice_number text;
alter table sale_entries add column if not exists sale_date date;
alter table sale_entries add column if not exists total numeric;
alter table sale_entries add column if not exists status text;
alter table sale_entries add column if not exists company_entity_id uuid;
alter table sale_entries add column if not exists business_group_id uuid;

alter table purchase_returns add column if not exists product_id uuid;
alter table purchase_returns add column if not exists quantity numeric;
alter table purchase_returns add column if not exists product_version_id uuid;
alter table purchase_returns add column if not exists purchase_line_id uuid;
alter table purchase_returns add column if not exists accounting_id uuid;

alter table job_receive_records alter column job_id drop not null;

alter table job_receive_records add column if not exists issue_slip_id uuid;
alter table job_receive_records add column if not exists notes text;
alter table job_receive_records add column if not exists output_product_id uuid;

-- ---------------------------------------------------------------------------
-- 4. Actor columns: drop legacy public.users FKs (auth.users used by APIs)
-- ---------------------------------------------------------------------------
alter table inventory_movements drop constraint if exists inventory_movements_authorized_by_fkey;
alter table inventory_movements drop constraint if exists inventory_movements_created_by_fkey;
alter table job_receive_records drop constraint if exists job_receive_records_received_by_fkey;
alter table job_receive_records drop constraint if exists job_receive_records_approved_by_fkey;
alter table job_issue_slips drop constraint if exists job_issue_slips_issued_by_fkey;

do $$
begin
  begin
    alter table inventory_movements
      add constraint inventory_movements_authorized_by_auth_fkey
      foreign key (authorized_by) references auth.users(id) on delete set null not valid;
  exception when duplicate_object then null;
  when undefined_table then null;
  when invalid_schema_name then null;
  end;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Missing SELECT RLS policies (012 enabled RLS without policies)
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.activity_log') is not null then
    execute 'drop policy if exists ops_activity_log_select on activity_log';
    begin
      execute $p$
        create policy ops_activity_log_select on activity_log
          for select to authenticated
          using (business_group_id in (select public.current_business_group_ids()))
      $p$;
    exception when undefined_column then null;
    end;
  end if;

  if to_regclass('public.raw_data_events') is not null then
    execute 'drop policy if exists ops_raw_events_select on raw_data_events';
    begin
      execute $p$
        create policy ops_raw_events_select on raw_data_events
          for select to authenticated
          using (business_group_id in (select public.current_business_group_ids()))
      $p$;
    exception when undefined_column then null;
    end;
  end if;

  if to_regclass('public.customer_interactions') is not null then
    execute 'drop policy if exists ops_customer_interactions_select on customer_interactions';
    begin
      execute $p$
        create policy ops_customer_interactions_select on customer_interactions
          for select to authenticated
          using (business_group_id in (select public.current_business_group_ids()))
      $p$;
    exception when undefined_column then null;
    end;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 6. Deny authenticated / anon direct writes on operational ledger
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'products',
    'purchase_entries',
    'purchase_line_items',
    'inventory_units',
    'inventory_movements',
    'production_jobs',
    'job_issue_slips',
    'job_receive_records',
    'sale_entries',
    'sale_line_items',
    'purchase_returns',
    'accounting_transactions',
    'customers',
    'customer_interactions',
    'external_parties',
    'inventory_locations',
    'company_entities'
  ]
  loop
    begin
      execute format('revoke insert, update, delete on table %I from authenticated, anon', t);
    exception when undefined_table then null;
    end;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 7. Staging helper
-- ---------------------------------------------------------------------------
create or replace function public.user_can_access_business_group(p_business_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_business_group_id in (select public.current_business_group_ids());
$$;

revoke all on function public.user_can_access_business_group(uuid) from public;
grant execute on function public.user_can_access_business_group(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. Fix product_lifecycle_timeline_view (004 bug: bare product_id on media join)
-- ---------------------------------------------------------------------------
create or replace view product_lifecycle_timeline_view as
select product_id, 'inventory_movement'::text event_source, movement_type event_type, created_at, id source_id, reason summary
from inventory_movements
union all
select product_id, 'production_job', stage || ':' || status, created_at, id, instructions_text
from production_jobs
union all
select product_id, 'customer_interaction', interaction_type, created_at, id, reason
from customer_interactions
union all
select ml.linked_entity_id as product_id, 'media', ma.purpose, ma.created_at, ma.id, ml.notes
from media_assets ma
join media_links ml on ml.media_id = ma.id and ml.linked_entity_type = 'product';

-- ---------------------------------------------------------------------------
-- 9. Recreate views that depended on 004 columns missing when 002 won
-- ---------------------------------------------------------------------------
create or replace view stock_by_location_view as
select il.id location_id, il.name location_name, il.location_type, il.company_entity_id,
       count(distinct iu.product_id) product_count, coalesce(sum(iu.quantity),0) total_quantity,
       count(*) filter (where iu.status in ('damaged','written_off')) warning_count
from inventory_locations il
left join inventory_units iu on iu.location_id = il.id and iu.status not in ('sold','archived')
group by il.id, il.name, il.location_type, il.company_entity_id;

-- ---------------------------------------------------------------------------
-- 10. products.sku: 001 NOT NULL unique vs 004 title/product_type shape
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='products' and column_name='sku'
  ) then
    begin
      alter table products alter column sku drop not null;
    exception when others then null;
    end;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 11. Relax 001 products NOT NULL columns when overlapping 004 shape
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema='public' and table_name='products' and column_name='category') then
    begin alter table products alter column category drop not null; exception when others then null; end;
  end if;
  if exists (select 1 from information_schema.columns where table_schema='public' and table_name='products' and column_name='status') then
    -- status remains NOT NULL but check constraint may conflict; leave as-is
    null;
  end if;
end $$;
-- ========== END 014_operational_schema_compat.sql ==========

-- =============================================================================
-- STAGING SAFETY APPENDIX (after 001–014)
-- Enables RLS on any remaining public tables; deny-by-default without policies.
-- Grants: authenticated SELECT only; writes revoked (service_role for mutations).
-- =============================================================================

do $$
declare
  r record;
begin
  for r in
    select c.relname as tbl
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'r'
      and not c.relrowsecurity
  loop
    execute format('alter table public.%I enable row level security', r.tbl);
  end loop;
end $$;

-- Authenticated may read; all direct client writes denied. Mutations use service_role.
grant usage on schema public to anon, authenticated, service_role;
grant select on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
revoke insert, update, delete, truncate on all tables in schema public from anon, authenticated;
revoke all on all tables in schema public from anon;

-- Keep provisioning locked down (009 already revoked inserts; reaffirm).
revoke insert, update, delete on table public.businesses from authenticated, anon;
revoke insert, update, delete on table public.user_profiles from authenticated, anon;
grant select on table public.businesses to authenticated;
grant select on table public.user_profiles to authenticated;

-- Idempotency / mutation log / demo snapshots: select-only for members (policies already exist).
revoke insert, update, delete on table public.operational_idempotency_keys from authenticated, anon;
revoke insert, update, delete on table public.operational_mutation_log from authenticated, anon;
revoke insert, update, delete on table public.demo_seed_installations from authenticated, anon;
revoke insert, update, delete on table public.demo_operational_snapshots from authenticated, anon;

-- Accounting credential tables: RLS on, no authenticated policies => deny (service_role only).
revoke all on table public.accounting_connections from authenticated, anon;
revoke all on table public.accounting_entity_links from authenticated, anon;
revoke all on table public.accounting_sync_events from authenticated, anon;
revoke all on table public.accounting_field_mappings from authenticated, anon;
revoke all on table public.accounting_webhook_events from authenticated, anon;
grant all on table public.accounting_connections to service_role;
grant all on table public.accounting_entity_links to service_role;
grant all on table public.accounting_sync_events to service_role;
grant all on table public.accounting_field_mappings to service_role;
grant all on table public.accounting_webhook_events to service_role;

-- Verification helpers (optional SELECT after run)
-- See docs/audits/SATVASEEKR_STAGING_REPORT.md or query below in a new tab.
