-- Processed document page variants linked to vision_documents.
begin;
create table if not exists public.vision_document_assets (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  document_id uuid not null references public.vision_documents(id),
  page_index integer not null check (page_index >= 0),
  variant text not null check (variant in ('processed','preview')),
  object_path text not null,
  mime_type text not null,
  width integer,
  height integer,
  transform_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (business_id, document_id, page_index, variant)
);
create index if not exists vision_document_assets_doc_idx on public.vision_document_assets (document_id, page_index);

alter table public.vision_document_assets enable row level security;
-- Read assets for same business
drop policy if exists vision_document_assets_read on public.vision_document_assets;
create policy vision_document_assets_read on public.vision_document_assets
for select to authenticated
using (business_id = public.vision_business_id());
-- Writes only via service role
revoke all on public.vision_document_assets from anon, authenticated;
grant select on public.vision_document_assets to authenticated;
grant all on public.vision_document_assets to service_role;
commit;
