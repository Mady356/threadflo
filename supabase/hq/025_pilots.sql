-- Apply only to the dedicated HQ project, after 024_todo_steps.sql.
-- HQ Pilots (docs/architecture/hq-pilots.md): the shops in the pilot, and the counts the merchant app sends about them.
-- Counts, days and short reason codes only. No customer, supplier, item, price, bill, message or staff name is kept
-- here: the app sends none, and HQ refuses anything that is not an id, a day, a code or a number.
-- HQ holds no login to the app's database, only the SHA-256 of the one key the app calls HQ with.
-- Additive and safe to run again. It changes nothing from 001–024. Until it is applied Pilots says "Not set up yet"
-- and the app's calls answer 503.
-- Take a manual backup first (Supabase Free has no scheduled backups).
begin;

create table if not exists threadflo_hq.pilot_shops (
  id uuid primary key,
  -- Goes up by one on every save, so an edit made from an older copy is refused, not written over a newer one.
  version integer not null default 1 check (version >= 1),
  -- What the founders call the shop. The app never sends a name.
  name text not null check (length(name) between 1 and 40 and name !~ '[\r\n]'),
  -- The shop's business id in the merchant app. The app reads counts only for the ids listed here.
  business_id uuid not null,
  kind text not null check (kind in ('real', 'test')),
  started_on date not null,
  -- The day the shop agreed that Threadflo may see these counts. Our own test business needs none.
  agreed_on date,
  -- The last India day anything was recorded there, kept so it outlives a quiet week.
  last_active_on date,
  created_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_by uuid not null,
  updated_at timestamptz not null default clock_timestamp(),
  deleted_by uuid,
  deleted_at timestamptz,
  constraint pilot_shops_agreed check (kind = 'test' or agreed_on is not null)
);
-- One tile per business, among the shops still on the page.
create unique index if not exists pilot_shops_business on threadflo_hq.pilot_shops (business_id) where deleted_at is null;

-- The one key the app calls HQ with, and when it last asked, reported or failed. A single row.
create table if not exists threadflo_hq.pilot_link (
  slot boolean primary key default true check (slot),
  key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  key_made_by uuid not null,
  key_made_at timestamptz not null default clock_timestamp(),
  asked_at timestamptz,
  reported_at timestamptz,
  failed_at timestamptz,
  -- A short code for what went wrong on the app's side, never a message.
  failed_code text check (failed_code ~ '^[a-z0-9][a-z0-9_.:-]{0,47}$')
);

-- The newest counts, replaced each time the app reports. A single row: HQ keeps no history of a shop's numbers.
create table if not exists threadflo_hq.pilot_counts (
  slot boolean primary key default true check (slot),
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object' and octet_length(snapshot::text) <= 4000000),
  -- Kinds of record the app could not read this time, each with a short code.
  unread jsonb not null default '{}' check (jsonb_typeof(unread) = 'object' and octet_length(unread::text) <= 8192),
  generated_at timestamptz not null,
  received_at timestamptz not null default clock_timestamp()
);

-- When each problem was first and last seen, so a tile can say how long it has been going on.
create table if not exists threadflo_hq.pilot_problems (
  fingerprint text primary key check (fingerprint ~ '^[0-9a-f]{16}$'),
  business_id uuid not null,
  first_seen timestamptz not null,
  last_seen timestamptz not null
);
create index if not exists pilot_problems_business on threadflo_hq.pilot_problems (business_id);

revoke all on threadflo_hq.pilot_shops, threadflo_hq.pilot_link, threadflo_hq.pilot_counts, threadflo_hq.pilot_problems
  from public, anon, authenticated, service_role;
alter table threadflo_hq.pilot_shops enable row level security;
alter table threadflo_hq.pilot_link enable row level security;
alter table threadflo_hq.pilot_counts enable row level security;
alter table threadflo_hq.pilot_problems enable row level security;

-- Removing a shop hides its row and keeps it. Its counts are really removed: HQ must not go on holding numbers about a
-- shop that left the pilot. They are cut out of the one row of counts, and HQ's own login may delete what it noted about
-- that shop's problems.
grant select, insert, update (version, name, business_id, kind, started_on, agreed_on, last_active_on, updated_by, updated_at, deleted_by, deleted_at)
  on threadflo_hq.pilot_shops to threadflo_hq_writer;
grant select, insert, update (key_hash, key_made_by, key_made_at, asked_at, reported_at, failed_at, failed_code) on threadflo_hq.pilot_link to threadflo_hq_writer;
grant select, insert, update (snapshot, unread, generated_at, received_at) on threadflo_hq.pilot_counts to threadflo_hq_writer;
grant select, insert, delete, update (first_seen, last_seen) on threadflo_hq.pilot_problems to threadflo_hq_writer;

drop policy if exists pilot_shops_all on threadflo_hq.pilot_shops;
create policy pilot_shops_all on threadflo_hq.pilot_shops for all to threadflo_hq_writer using (true) with check (true);
drop policy if exists pilot_link_all on threadflo_hq.pilot_link;
create policy pilot_link_all on threadflo_hq.pilot_link for all to threadflo_hq_writer using (true) with check (true);
drop policy if exists pilot_counts_all on threadflo_hq.pilot_counts;
create policy pilot_counts_all on threadflo_hq.pilot_counts for all to threadflo_hq_writer using (true) with check (true);
drop policy if exists pilot_problems_all on threadflo_hq.pilot_problems;
create policy pilot_problems_all on threadflo_hq.pilot_problems for all to threadflo_hq_writer using (true) with check (true);

commit;
