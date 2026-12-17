-- Hosted Control Room knowledge ledger.
--
-- Durable copy of the founder Control Room's knowledge ledger (component notes,
-- scoped sessions, decisions, activity and idempotency receipts). The app keeps
-- the ledger's existing SQLite rules and stores each row here as JSON, keyed by
-- its source table and primary key. One head row per ledger serializes writers.
--
-- No merchant data is stored here. Merchant roles (anon, authenticated) and the
-- service role have no access. The app connects as a dedicated login role that is
-- a member of control_room_runtime (see docs/release/control-room-hosted/README.md).

create schema if not exists control_room;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'control_room_runtime') then
    create role control_room_runtime nologin;
  end if;
end
$$;

create table if not exists control_room.ledger_head (
  ledger text primary key check (ledger ~ '^[a-z_]{1,32}$'),
  revision bigint not null default 0 check (revision >= 0),
  digest text check (digest is null or digest ~ '^[0-9a-f]{64}$'),
  updated_at timestamptz not null default now()
);

create table if not exists control_room.ledger_rows (
  ledger text not null references control_room.ledger_head(ledger),
  tbl text not null check (tbl ~ '^[a-z_][a-z0-9_]{0,62}$'),
  key text not null check (length(key) between 2 and 1024),
  row jsonb not null check (jsonb_typeof(row) = 'object'),
  updated_at timestamptz not null default now(),
  primary key (ledger, tbl, key)
);

alter table control_room.ledger_head enable row level security;
alter table control_room.ledger_rows enable row level security;
alter table control_room.ledger_head force row level security;
alter table control_room.ledger_rows force row level security;

revoke all on schema control_room from public, anon, authenticated, service_role;
revoke all on all tables in schema control_room from public, anon, authenticated, service_role;

grant usage on schema control_room to control_room_runtime;
grant select, insert, update on control_room.ledger_head to control_room_runtime;
grant select, insert, update, delete on control_room.ledger_rows to control_room_runtime;

drop policy if exists control_room_runtime_head on control_room.ledger_head;
create policy control_room_runtime_head on control_room.ledger_head
  for all to control_room_runtime using (true) with check (true);
drop policy if exists control_room_runtime_rows on control_room.ledger_rows;
create policy control_room_runtime_rows on control_room.ledger_rows
  for all to control_room_runtime using (true) with check (true);
