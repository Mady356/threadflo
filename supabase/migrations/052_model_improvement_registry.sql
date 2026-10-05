begin;
-- Repair the absent consent table without opting any business into training.
create table if not exists public.intelligence_data_permissions (
 business_id uuid primary key references public.businesses(id),
 data_use text not null default 'withheld' check(data_use in ('business_improvement','withheld')),
 updated_at timestamptz not null default now(),updated_by uuid references auth.users(id)
);
alter table public.intelligence_data_permissions enable row level security;
grant select,insert,update on public.intelligence_data_permissions to service_role;
-- Internal aggregate results only. Private images and vectors stay in controlled exports.
create table if not exists public.model_improvement_experiments (
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null references public.businesses(id),
 version text not null,
 dataset_checksum text not null,
 report jsonb not null,
 created_at timestamptz not null default now(),
 unique(business_id,version)
);
create index if not exists model_improvement_experiments_business_created
 on public.model_improvement_experiments(business_id,created_at desc);
alter table public.model_improvement_experiments enable row level security;
revoke all on public.model_improvement_experiments from public,anon,authenticated;
grant select,insert on public.model_improvement_experiments to service_role;
create or replace function public.immutable_improvement_result() returns trigger
language plpgsql set search_path=public as $$begin raise exception 'Versioned experiment results are immutable';end$$;
drop trigger if exists immutable_improvement_result on public.model_improvement_experiments;
create trigger immutable_improvement_result before update or delete on public.model_improvement_experiments
 for each row execute function public.immutable_improvement_result();
revoke all on function public.immutable_improvement_result() from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
