-- Apply only to the dedicated HQ project or the explicitly approved synthetic pilot.
-- Provision the restricted login separately.
begin;

create role threadflo_hq_writer nologin;
create schema threadflo_hq;
revoke all on schema threadflo_hq from public, anon, authenticated, service_role;

create table threadflo_hq.ledger (
  slot boolean primary key check (slot),
  revision bigint not null default 0 check (revision >= 0),
  snapshot bytea check (octet_length(snapshot) between 4096 and 8388608),
  updated_at timestamptz not null default clock_timestamp()
);

insert into threadflo_hq.ledger(slot) values (true);

create table threadflo_hq.client_grants (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  principal text not null check (principal ~ '^client:[a-z0-9][a-z0-9-]{0,30}$'),
  session_id uuid not null,
  component text not null check (length(component) between 1 and 120),
  can_write boolean not null default false,
  expires_at timestamptz not null,
  revoked_at timestamptz
);

revoke all on all tables in schema threadflo_hq from public, anon, authenticated, service_role;
alter table threadflo_hq.ledger enable row level security;
alter table threadflo_hq.client_grants enable row level security;
grant usage on schema threadflo_hq to threadflo_hq_writer;
grant select, update (revision, snapshot, updated_at) on threadflo_hq.ledger to threadflo_hq_writer;
grant select on threadflo_hq.client_grants to threadflo_hq_writer;
create policy ledger_read on threadflo_hq.ledger for select to threadflo_hq_writer using (slot);
create policy ledger_write on threadflo_hq.ledger for update to threadflo_hq_writer using (slot) with check (slot);
create policy grant_read on threadflo_hq.client_grants for select to threadflo_hq_writer
  using (revoked_at is null and expires_at > statement_timestamp());

commit;
