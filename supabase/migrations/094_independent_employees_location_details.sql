begin;
-- Employee records are operational people, never authentication principals.
create table public.employee_records (
 id uuid primary key,
 business_group_id uuid not null references public.business_groups(id),
 company_entity_id uuid not null references public.company_entities(id),
 code text not null,
 name text not null check(length(trim(name)) between 1 and 160),
 role_label text not null default '',
 phone text not null default '',
 status text not null default 'active' check(status in ('active','inactive')),
 revision integer not null default 1 check(revision>0),
 created_by uuid not null,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(business_group_id,code)
);
create index employee_records_entity on public.employee_records(business_group_id,company_entity_id,name,id);
alter table public.employee_records enable row level security;
revoke all on public.employee_records from public,anon,authenticated;
grant select,insert,update on public.employee_records to service_role;
-- No stock rows, stock movement triggers, user accounts or grants are created.
alter table public.inventory_locations add column if not exists location_note text not null default '';
alter table public.inventory_locations add column if not exists detail_revision integer not null default 1;
notify pgrst,'reload schema';
commit;
