-- Product knowledge, Ask turns, evaluation labels, and versioned training exports.
-- Additive. Does not replace products, visual observations, or operational documents.
-- A verified fact still requires an explicit human verification.
begin;

create table if not exists public.product_knowledge_claims (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  product_id text not null,
  variant_id text,
  scope text not null check (scope in ('product', 'variant', 'supplier_spec', 'batch')),
  scope_key text,
  attribute text not null,
  value text,
  source_kind text not null check (source_kind in ('verified_fact', 'model_prediction', 'measured_observation', 'document_extraction', 'unknown')),
  source_record_id text,
  source_image_id text,
  model_id text,
  model_version text,
  preprocessing_version text,
  original_prediction text,
  model_output text,
  rejection_reason text,
  verification_status text not null check (verification_status in ('unreviewed', 'human_verified', 'rejected')),
  verified_by uuid references auth.users(id),
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  check (source_kind <> 'verified_fact' or verification_status = 'human_verified')
);

alter table public.product_knowledge_claims add column if not exists model_output text;
alter table public.product_knowledge_claims add column if not exists rejection_reason text;

create index if not exists product_knowledge_product_idx on public.product_knowledge_claims (business_id, product_id, attribute, created_at desc);
alter table public.product_knowledge_claims enable row level security;
drop policy if exists product_knowledge_read on public.product_knowledge_claims;
create policy product_knowledge_read on public.product_knowledge_claims for select to authenticated
  using (business_id = public.vision_business_id());
grant select on public.product_knowledge_claims to authenticated;
grant all on public.product_knowledge_claims to service_role;

create table if not exists public.intelligence_ask_turns (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  user_id uuid references auth.users(id),
  conversation_id text not null,
  question text not null,
  answer text not null,
  product_id text,
  created_at timestamptz not null default now()
);
create index if not exists intelligence_ask_turns_conversation_idx on public.intelligence_ask_turns (business_id, conversation_id, created_at);
alter table public.intelligence_ask_turns enable row level security;
drop policy if exists intelligence_ask_read on public.intelligence_ask_turns;
create policy intelligence_ask_read on public.intelligence_ask_turns for select to authenticated
  using (business_id = public.vision_business_id());
grant select on public.intelligence_ask_turns to authenticated;
grant all on public.intelligence_ask_turns to service_role;

create table if not exists public.intelligence_data_permissions (
  business_id uuid primary key references public.businesses(id),
  data_use text not null default 'withheld' check (data_use in ('business_improvement', 'withheld')),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
alter table public.intelligence_data_permissions enable row level security;
drop policy if exists intelligence_data_permission_read on public.intelligence_data_permissions;
create policy intelligence_data_permission_read on public.intelligence_data_permissions for select to authenticated
  using (business_id = public.vision_business_id());
grant select on public.intelligence_data_permissions to authenticated;
grant all on public.intelligence_data_permissions to service_role;

create table if not exists public.intelligence_eval_examples (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  kind text not null check (kind in ('invoice', 'garment')),
  title text not null,
  source_kind text not null check (source_kind in ('photographed', 'pdf', 'synthetic')),
  label jsonb not null,
  prediction jsonb,
  notes text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists intelligence_eval_examples_business_idx on public.intelligence_eval_examples (business_id, kind, created_at desc);
alter table public.intelligence_eval_examples enable row level security;
drop policy if exists intelligence_eval_read on public.intelligence_eval_examples;
create policy intelligence_eval_read on public.intelligence_eval_examples for select to authenticated
  using (business_id = public.vision_business_id());
grant select on public.intelligence_eval_examples to authenticated;
grant all on public.intelligence_eval_examples to service_role;

create table if not exists public.intelligence_training_examples (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  product_id text not null,
  image_id text,
  attribute text not null,
  prediction text,
  corrected_value text not null,
  model_id text,
  model_version text,
  data_use text not null default 'withheld' check (data_use in ('business_improvement', 'withheld')),
  split text not null check (split in ('train', 'eval', 'holdout')),
  dataset_version text,
  claim_id uuid references public.product_knowledge_claims(id),
  created_at timestamptz not null default now()
);
create unique index if not exists intelligence_training_example_version_idx
  on public.intelligence_training_examples (business_id, claim_id, dataset_version, split)
  where claim_id is not null and dataset_version is not null;
alter table public.intelligence_training_examples enable row level security;
drop policy if exists intelligence_training_read on public.intelligence_training_examples;
create policy intelligence_training_read on public.intelligence_training_examples for select to authenticated
  using (business_id = public.vision_business_id());
grant select on public.intelligence_training_examples to authenticated;
grant all on public.intelligence_training_examples to service_role;

create table if not exists public.intelligence_dataset_versions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  dataset_version text not null,
  split text not null check (split in ('train', 'eval', 'holdout')),
  example_count integer not null,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (business_id, dataset_version, split)
);
alter table public.intelligence_dataset_versions enable row level security;
drop policy if exists intelligence_dataset_version_read on public.intelligence_dataset_versions;
create policy intelligence_dataset_version_read on public.intelligence_dataset_versions for select to authenticated
  using (business_id = public.vision_business_id());
grant select on public.intelligence_dataset_versions to authenticated;
grant all on public.intelligence_dataset_versions to service_role;

commit;
