-- Apply only to the dedicated HQ project, after 024_todo_steps.sql. 025 is Pilots: the two do not depend on each other.
-- HQ Problems (docs/architecture/hq-problems.md): what shop owners want solved, broken down. The problem statement is at
-- the top, the big problems sit under it, and smaller problems under those, as deep as the founders take it.
-- What shops said is kept here and never in the code. The app screens every text before it is written: no password or key.
-- Additive and safe to run again. It changes nothing from 001–025. Until it is applied Problems says "Not set up yet".
-- Take a manual backup first (Supabase Free has no scheduled backups).
begin;

create table if not exists threadflo_hq.problems (
  id uuid primary key,
  -- Goes up by one on every save, so an edit made from an older copy is refused, not written over a newer one.
  version integer not null default 1 check (version >= 1),
  -- The problem this one sits under. Only the problem statement, at the very top, has none.
  parent uuid references threadflo_hq.problems (id),
  -- Its place among the problems under the same parent, most important first. The app renumbers them together.
  position integer not null check (position >= 1),
  name text not null check (length(name) between 1 and 300 and name !~ '[\r\n]'),
  -- What the page shows when a problem is opened: what happens, why, how we know, what it costs a shop, what a shop
  -- pays for today, the parts of Threadflo that help, and notes. The app checks each one. A new kind of detail needs no new SQL file.
  detail jsonb not null default '{}'::jsonb check (jsonb_typeof(detail) = 'object' and octet_length(detail::text) <= 40000),
  -- Written by Claude, and no founder has agreed to it or changed it yet.
  suggested boolean not null default false,
  created_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_by uuid not null,
  updated_at timestamptz not null default clock_timestamp(),
  deleted_by uuid,
  deleted_at timestamptz,
  constraint problems_not_under_itself check (parent is null or parent <> id)
);
-- One problem statement.
create unique index if not exists problems_statement on threadflo_hq.problems ((parent is null)) where parent is null and deleted_at is null;
create index if not exists problems_under on threadflo_hq.problems (parent, position) where deleted_at is null;

revoke all on threadflo_hq.problems from public, anon, authenticated, service_role;
alter table threadflo_hq.problems enable row level security;
-- Taking a problem off the page hides it and everything under it, and keeps the rows. The app cannot delete one.
grant select, insert, update (version, parent, position, name, detail, suggested, updated_by, updated_at, deleted_by, deleted_at)
  on threadflo_hq.problems to threadflo_hq_writer;
drop policy if exists problems_all on threadflo_hq.problems;
create policy problems_all on threadflo_hq.problems for all to threadflo_hq_writer using (true) with check (true);

commit;
