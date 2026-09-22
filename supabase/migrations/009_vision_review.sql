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
