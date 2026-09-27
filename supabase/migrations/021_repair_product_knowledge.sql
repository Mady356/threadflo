-- Additive repair for production after a partial application of 020.
-- Does not drop tables, delete rows, or recreate existing objects.
-- CREATE TABLE IF NOT EXISTS does not add columns to a table that already exists,
-- so the two missing claim columns are added explicitly.
-- Not applied by this change. Run only after review, and only on the project that lacks these objects.

begin;

alter table public.product_knowledge_claims add column if not exists model_output text;
alter table public.product_knowledge_claims add column if not exists rejection_reason text;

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
do $$ begin
  create policy intelligence_ask_read on public.intelligence_ask_turns for select to authenticated
    using (business_id = public.vision_business_id());
exception when duplicate_object then null;
end $$;
grant select on public.intelligence_ask_turns to authenticated;
grant all on public.intelligence_ask_turns to service_role;

create table if not exists public.intelligence_data_permissions (
  business_id uuid primary key references public.businesses(id),
  data_use text not null default 'withheld' check (data_use in ('business_improvement', 'withheld')),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
alter table public.intelligence_data_permissions enable row level security;
do $$ begin
  create policy intelligence_data_permission_read on public.intelligence_data_permissions for select to authenticated
    using (business_id = public.vision_business_id());
exception when duplicate_object then null;
end $$;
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
do $$ begin
  create policy intelligence_eval_read on public.intelligence_eval_examples for select to authenticated
    using (business_id = public.vision_business_id());
exception when duplicate_object then null;
end $$;
grant select on public.intelligence_eval_examples to authenticated;
grant all on public.intelligence_eval_examples to service_role;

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
do $$ begin
  create policy intelligence_dataset_version_read on public.intelligence_dataset_versions for select to authenticated
    using (business_id = public.vision_business_id());
exception when duplicate_object then null;
end $$;
grant select on public.intelligence_dataset_versions to authenticated;
grant all on public.intelligence_dataset_versions to service_role;

notify pgrst, 'reload schema';

commit;
