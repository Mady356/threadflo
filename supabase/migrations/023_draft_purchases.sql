begin;
create table if not exists public.draft_purchases (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  document_id uuid references public.vision_documents(id),
  extraction_id uuid references public.document_extractions(id),
  supplier_id uuid references public.external_parties(id),
  invoice_json jsonb not null default '{}'::jsonb,
  links_json jsonb not null default '{}'::jsonb,
  status text not null default 'draft' check (status in ('draft','ready','posted','discarded')),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists draft_purchases_business_created_idx on public.draft_purchases (business_id, created_at desc);
alter table public.draft_purchases enable row level security;
drop policy if exists draft_purchases_read on public.draft_purchases;
create policy draft_purchases_read on public.draft_purchases for select to authenticated using (business_id = public.vision_business_id());
revoke all on public.draft_purchases from anon, authenticated;
grant select on public.draft_purchases to authenticated;
grant all on public.draft_purchases to service_role;
commit;
