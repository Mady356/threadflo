begin;
create table if not exists public.vision_usage (
  business_id uuid not null references public.businesses(id),
  month text not null,
  ocr_count integer not null default 0,
  vision_count integer not null default 0,
  primary key (business_id, month)
);
alter table public.vision_usage enable row level security;
create policy vision_usage_read on public.vision_usage for select to authenticated using (business_id = public.vision_business_id());
revoke all on public.vision_usage from anon, authenticated;
grant select on public.vision_usage to authenticated;
grant all on public.vision_usage to service_role;
commit;
