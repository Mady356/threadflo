begin;
create table if not exists public.vision_usage (
  business_id uuid not null references public.businesses(id),
  month text not null,
  ocr_count integer not null default 0,
  vision_count integer not null default 0,
  primary key (business_id, month)
);
alter table public.vision_usage enable row level security;
drop policy if exists vision_usage_read on public.vision_usage;
create policy vision_usage_read on public.vision_usage for select to authenticated using (business_id = public.vision_business_id());
revoke all on public.vision_usage from anon, authenticated;
grant select on public.vision_usage to authenticated;
grant all on public.vision_usage to service_role;
-- Atomic increments preserve counts when multiple requests complete together.
create or replace function public.increment_ocr_usage(p_business_id uuid, p_month text)
returns void language sql set search_path = '' as $$
  insert into public.vision_usage (business_id, month, ocr_count)
  values (p_business_id, p_month, 1)
  on conflict (business_id, month) do update
  set ocr_count = public.vision_usage.ocr_count + 1;
$$;
revoke all on function public.increment_ocr_usage(uuid, text) from public, anon, authenticated;
grant execute on function public.increment_ocr_usage(uuid, text) to service_role;
notify pgrst, 'reload schema';
commit;
