-- INT-AGT-005 local demonstration storage only. Never applied to a hosted database.
create schema if not exists storefront_fixture;
revoke all on schema storefront_fixture from public, anon, authenticated;
create table if not exists storefront_fixture.catalogues (
  business_id uuid not null, entity_id uuid not null, page_id text not null,
  scenario_id text not null, label text not null, description text not null,
  suggested_objective text not null, bundle jsonb not null,
  updated_at timestamptz not null default now(),
  primary key(business_id,entity_id,page_id)
);
create table if not exists storefront_fixture.investigations (
  id uuid primary key, business_id uuid not null, entity_id uuid not null, page_id text not null,
  investigation_key text not null, requester uuid not null, revision integer not null default 1,
  status text not null check(status in ('investigating','ready','accepted','rejected','revision_requested','restored','blocked','failed')),
  read_only boolean not null default false, plan jsonb not null, pending_plan jsonb, evidence jsonb not null, verification jsonb,
  evidence_fingerprint text not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique(business_id,entity_id,investigation_key),
  foreign key(business_id,entity_id,page_id) references storefront_fixture.catalogues(business_id,entity_id,page_id)
);
create index if not exists storefront_investigations_scope on storefront_fixture.investigations(business_id,entity_id,updated_at desc);
create table if not exists storefront_fixture.events (
  investigation_id uuid not null references storefront_fixture.investigations(id),
  revision integer not null, event text not null, actor uuid not null, reason text,
  snapshot jsonb not null, recorded_at timestamptz not null default now(),
  primary key(investigation_id,revision)
);
create table if not exists storefront_fixture.receipts (
  business_id uuid not null, entity_id uuid not null, request_id uuid not null,
  request_hash text not null, investigation_id uuid not null references storefront_fixture.investigations(id),
  primary key(business_id,entity_id,request_id)
);
alter table storefront_fixture.catalogues enable row level security;
alter table storefront_fixture.investigations enable row level security;
alter table storefront_fixture.events enable row level security;
alter table storefront_fixture.receipts enable row level security;
revoke all on all tables in schema storefront_fixture from public,anon,authenticated;
create or replace function storefront_fixture.immutable_event() returns trigger language plpgsql as $$
begin raise exception 'Storefront history is append only'; end $$;
drop trigger if exists immutable_storefront_event on storefront_fixture.events;
create trigger immutable_storefront_event before update or delete on storefront_fixture.events
for each row execute function storefront_fixture.immutable_event();
