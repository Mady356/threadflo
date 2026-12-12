-- Local-only V2 investigation records. Not a hosted migration.
create table if not exists storefront_fixture.general_targets (
 business_id uuid not null, entity_id uuid not null, id text not null,
 revision integer not null default 1, target jsonb not null, internal_evidence jsonb not null default '[]',
 primary key(business_id,entity_id,id)
);
create table if not exists storefront_fixture.general_runs (
 id uuid primary key, business_id uuid not null, entity_id uuid not null, target_id text not null,
 requester uuid not null, revision integer not null default 1, execution_id uuid,
 status text not null check(status in ('investigating','completed','failed','stale')),
 input jsonb not null, target_revision integer not null, target_snapshot jsonb not null,
 progress jsonb not null default '{}', result jsonb, source_fingerprint text,
 decisions jsonb not null default '{}', preview_id uuid,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 foreign key(business_id,entity_id,target_id) references storefront_fixture.general_targets(business_id,entity_id,id)
);
create index if not exists storefront_general_runs_scope on storefront_fixture.general_runs(business_id,entity_id,updated_at desc);
create table if not exists storefront_fixture.general_events (
 run_id uuid not null references storefront_fixture.general_runs(id), revision integer not null,
 event text not null, actor uuid not null, snapshot jsonb not null, recorded_at timestamptz not null default now(),
 primary key(run_id,revision)
);
create table if not exists storefront_fixture.general_receipts (
 business_id uuid not null, entity_id uuid not null, request_id uuid not null,
 request_hash text not null, run_id uuid not null references storefront_fixture.general_runs(id),
 primary key(business_id,entity_id,request_id)
);
alter table storefront_fixture.general_targets enable row level security;
alter table storefront_fixture.general_runs enable row level security;
alter table storefront_fixture.general_events enable row level security;
alter table storefront_fixture.general_receipts enable row level security;
revoke all on storefront_fixture.general_targets,storefront_fixture.general_runs,storefront_fixture.general_events,storefront_fixture.general_receipts from public,anon,authenticated;
drop trigger if exists immutable_storefront_general_event on storefront_fixture.general_events;
create trigger immutable_storefront_general_event before update or delete on storefront_fixture.general_events
 for each row execute function storefront_fixture.immutable_event();
