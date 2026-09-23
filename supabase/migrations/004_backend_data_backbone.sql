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
