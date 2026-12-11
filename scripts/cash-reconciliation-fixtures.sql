-- Installed only by the isolated local fixture script. No operational table owns a bank credit.
create schema if not exists cash_fixture;

create table if not exists cash_fixture.batches (
  business_id uuid not null references businesses(id),
  entity_id uuid not null references company_entities(id),
  id uuid not null,
  settlement_reference text not null check (settlement_reference <> ''),
  provider_account text not null,
  bank_account text not null,
  currency text not null check (currency = 'INR'),
  reported_at date not null,
  primary key (business_id, entity_id, id)
);
create index if not exists cash_fixture_batch_reference on cash_fixture.batches
  (business_id, entity_id, provider_account, bank_account, currency, settlement_reference);

create table if not exists cash_fixture.allocations (
  business_id uuid not null,
  entity_id uuid not null,
  batch_id uuid not null,
  kind text not null check (kind in ('capture', 'fee', 'refund')),
  source_reference text not null,
  amount_paise bigint not null check (amount_paise > 0),
  order_id uuid,
  primary key (business_id, entity_id, batch_id, kind, source_reference),
  foreign key (business_id, entity_id, batch_id) references cash_fixture.batches,
  check (order_id is null or kind = 'refund')
);

create table if not exists cash_fixture.bank_credits (
  business_id uuid not null references businesses(id),
  entity_id uuid not null references company_entities(id),
  bank_account text not null,
  statement_record text not null,
  provider_account text not null,
  settlement_reference text not null,
  currency text not null check (currency = 'INR'),
  amount_paise bigint not null check (amount_paise > 0),
  booked_at date not null,
  correction_batch_id uuid,
  primary key (business_id, entity_id, bank_account, statement_record),
  foreign key (business_id, entity_id, correction_batch_id) references cash_fixture.batches
);

-- A separate provider record can identify the owner of a previously ambiguous credit.
create table if not exists cash_fixture.credit_links (
  business_id uuid not null,
  entity_id uuid not null,
  bank_account text not null,
  statement_record text not null,
  batch_id uuid not null,
  source_reference text not null check (btrim(source_reference) <> ''),
  primary key (business_id, entity_id, bank_account, statement_record),
  foreign key (business_id, entity_id, bank_account, statement_record) references cash_fixture.bank_credits,
  foreign key (business_id, entity_id, batch_id) references cash_fixture.batches
);

create table if not exists cash_fixture.cases (
  business_id uuid not null,
  entity_id uuid not null,
  batch_id uuid not null,
  id uuid not null default gen_random_uuid(),
  status text not null check (status in ('open', 'resolved')),
  primary key (business_id, entity_id, batch_id),
  unique (business_id, entity_id, id),
  foreign key (business_id, entity_id, batch_id) references cash_fixture.batches
);
create table if not exists cash_fixture.case_events (
  business_id uuid not null,
  entity_id uuid not null,
  case_id uuid not null,
  revision integer not null,
  event text not null check (event in ('opened', 'resolved', 'reopened')),
  actor_id uuid not null references auth.users(id),
  evidence jsonb not null,
  recorded_at timestamptz not null default now(),
  primary key (business_id, entity_id, case_id, revision),
  foreign key (business_id, entity_id, case_id) references cash_fixture.cases (business_id, entity_id, id)
);

-- Imported evidence stays inside the isolated finance fixture.
alter table cash_fixture.bank_credits add column if not exists import_digest text;
alter table cash_fixture.bank_credits add column if not exists import_line integer;
alter table cash_fixture.bank_credits add column if not exists imported_at timestamptz;
alter table cash_fixture.batches add column if not exists courier_remittance text;
-- The courier issues the remittance ID. Bank routing is evidence about that remittance.
create unique index if not exists cash_courier_remittance_identity on cash_fixture.batches
  (business_id, entity_id, provider_account, courier_remittance) where courier_remittance is not null;
create table if not exists cash_fixture.cod_lines (
  business_id uuid not null, entity_id uuid not null, batch_id uuid not null,
  order_reference text not null, collected_paise bigint not null check (collected_paise > 0),
  deduction_paise bigint not null check (deduction_paise between 0 and collected_paise),
  import_digest text not null, import_line integer not null check (import_line >= 2),
  primary key (business_id,entity_id,batch_id,order_reference),
  foreign key (business_id,entity_id,batch_id) references cash_fixture.batches
);

alter table cash_fixture.cod_lines add column if not exists import_name text;
alter table cash_fixture.bank_credits add column if not exists import_name text;
create index if not exists cash_import_recent on cash_fixture.bank_credits
  (business_id,entity_id,imported_at desc) where import_digest is not null;
create index if not exists cash_import_credit_reference on cash_fixture.bank_credits
  (business_id,entity_id,bank_account,provider_account,currency,settlement_reference);
create index if not exists cash_cod_order on cash_fixture.cod_lines (business_id,entity_id,order_reference);

-- Allocation reports can omit the processing date or bank reference, especially for planned payouts.
alter table cash_fixture.batches alter column settlement_reference drop not null;
alter table cash_fixture.batches alter column reported_at drop not null;
alter table cash_fixture.batches add column if not exists courier_allocation_report boolean not null default false;

create table if not exists cash_fixture.cod_allocations (
  business_id uuid not null,
  entity_id uuid not null,
  batch_id uuid not null,
  provider_account text not null,
  allocation_id text not null,
  shipment_reference text not null,
  collected_paise bigint check (collected_paise >= 0),
  awaiting_paise bigint check (awaiting_paise >= 0),
  deduction_paise bigint check (deduction_paise >= 0),
  remittance_amount_paise bigint check (remittance_amount_paise >= 0),
  payout_status text check (payout_status in ('completed', 'pending')),
  processed_at date,
  bank_reference text,
  import_digest text not null,
  import_line integer not null check (import_line >= 2),
  import_name text,
  primary key (business_id,entity_id,provider_account,allocation_id),
  foreign key (business_id,entity_id,batch_id) references cash_fixture.batches
);
create index if not exists cash_cod_allocations_batch on cash_fixture.cod_allocations (business_id,entity_id,batch_id);
create index if not exists cash_cod_allocations_shipment on cash_fixture.cod_allocations
  (business_id,entity_id,provider_account,shipment_reference);

-- The current row stays keyed by the courier's allocation ID. A completion preserves its prior pending report.
create table if not exists cash_fixture.cod_pending_observations (
  business_id uuid not null,
  entity_id uuid not null,
  provider_account text not null,
  allocation_id text not null,
  evidence jsonb not null check (evidence->>'payout_status' is not distinct from 'pending'),
  primary key (business_id,entity_id,provider_account,allocation_id),
  foreign key (business_id,entity_id,provider_account,allocation_id) references cash_fixture.cod_allocations
);
