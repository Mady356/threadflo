begin;
alter table public.draft_purchases add column if not exists revision integer not null default 1;
alter table public.draft_purchases add column if not exists updated_at timestamptz not null default now();
alter table public.draft_purchases add column if not exists provenance_json jsonb not null default '{}'::jsonb;
notify pgrst, 'reload schema';
commit;
