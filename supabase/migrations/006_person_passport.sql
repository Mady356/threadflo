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
