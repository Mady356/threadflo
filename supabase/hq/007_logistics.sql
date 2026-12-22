-- Apply only to the dedicated HQ project or the explicitly approved synthetic pilot.
-- Logistics (docs/architecture/hq-logistics.md): the founders' housekeeping. Which accounts Threadflo has, who owns
-- each one, who else can sign in, where its login lives, what it costs and when it renews; other running costs; people
-- to call; links to company documents; house rules.
-- HQ never stores a secret. "Where the login lives" is a link or a vault item's name, never a password, and every
-- free-text field is screened by the app before it is written. Documents are links only, never files.
-- Additive and safe to run again. It changes nothing from 001–006. Until it is applied Logistics shows its empty
-- "not set up" state and keeps nothing; Keys & settings and Devices on the same page work without it.
-- Take a manual backup first (Supabase Free has no scheduled backups).
begin;

create table if not exists threadflo_hq.logistics_accounts (
  id uuid primary key,
  service text not null check (length(service) between 1 and 80 and service !~ '[\r\n]'),
  purpose text check (length(purpose) <= 160 and purpose !~ '[\r\n]'),
  -- A founder's label ("mady"). "Also has access" holds labels too; empty means only the owner can sign in.
  owner text not null check (owner ~ '^[a-z][a-z0-9_-]{0,29}$'),
  shared_with text[] not null default '{}' check (cardinality(shared_with) <= 10),
  -- A link (https) or the vault item's name. Empty: HQ shows "Missing from vault".
  login_where text check (length(login_where) between 1 and 300 and login_where !~ '[\r\n]'),
  two_factor text check (length(two_factor) <= 60 and two_factor !~ '[\r\n]'),
  plan text check (length(plan) <= 60 and plan !~ '[\r\n]'),
  cost_amount numeric(12, 2) check (cost_amount >= 0 and cost_amount < 10000000),
  cost_currency text check (cost_currency in ('INR', 'USD')),
  cost_cadence text check (cost_cadence in ('month', 'year')),
  payer text check (payer ~ '^(shared|[a-z][a-z0-9_-]{0,29})$'),
  renews_on date,
  notes text check (length(notes) <= 400),
  created_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_by uuid not null,
  updated_at timestamptz not null default clock_timestamp(),
  deleted_by uuid,
  deleted_at timestamptz,
  check ((cost_amount is null) = (cost_currency is null) and (cost_amount is null) = (cost_cadence is null))
);

-- Running costs that are not an account above: a founder's own subscription, a domain, a yearly fee.
create table if not exists threadflo_hq.logistics_costs (
  id uuid primary key,
  name text not null check (length(name) between 1 and 80 and name !~ '[\r\n]'),
  amount numeric(12, 2) not null check (amount >= 0 and amount < 10000000),
  currency text not null check (currency in ('INR', 'USD')),
  cadence text not null check (cadence in ('month', 'year')),
  payer text not null check (payer ~ '^(shared|[a-z][a-z0-9_-]{0,29})$'),
  renews_on date,
  note text check (length(note) <= 160 and note !~ '[\r\n]'),
  created_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_by uuid not null,
  updated_at timestamptz not null default clock_timestamp(),
  deleted_by uuid,
  deleted_at timestamptz
);

create table if not exists threadflo_hq.logistics_contacts (
  id uuid primary key,
  name text not null check (length(name) between 1 and 80 and name !~ '[\r\n]'),
  role text check (length(role) <= 80 and role !~ '[\r\n]'),
  detail text check (length(detail) <= 240 and detail !~ '[\r\n]'),
  created_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_by uuid not null,
  updated_at timestamptz not null default clock_timestamp(),
  deleted_by uuid,
  deleted_at timestamptz
);

-- A link to where the document is kept. HQ never holds the file.
create table if not exists threadflo_hq.logistics_documents (
  id uuid primary key,
  title text not null check (length(title) between 1 and 120 and title !~ '[\r\n]'),
  detail text check (length(detail) <= 160 and detail !~ '[\r\n]'),
  url text not null check (url ~ '^https://' and length(url) <= 500 and url !~ '\s'),
  created_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_by uuid not null,
  updated_at timestamptz not null default clock_timestamp(),
  deleted_by uuid,
  deleted_at timestamptz
);

create table if not exists threadflo_hq.logistics_rules (
  id uuid primary key,
  position integer not null check (position between 0 and 1000),
  text text not null check (length(text) between 1 and 240 and text !~ '[\r\n]'),
  created_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_by uuid not null,
  updated_at timestamptz not null default clock_timestamp(),
  deleted_by uuid,
  deleted_at timestamptz
);

revoke all on threadflo_hq.logistics_accounts, threadflo_hq.logistics_costs, threadflo_hq.logistics_contacts,
  threadflo_hq.logistics_documents, threadflo_hq.logistics_rules from public, anon, authenticated, service_role;
alter table threadflo_hq.logistics_accounts enable row level security;
alter table threadflo_hq.logistics_costs enable row level security;
alter table threadflo_hq.logistics_contacts enable row level security;
alter table threadflo_hq.logistics_documents enable row level security;
alter table threadflo_hq.logistics_rules enable row level security;

-- Who made a row and when never changes. The app cannot delete a row: deleting in HQ hides it.
grant select, insert, update (service, purpose, owner, shared_with, login_where, two_factor, plan, cost_amount, cost_currency,
  cost_cadence, payer, renews_on, notes, updated_by, updated_at, deleted_by, deleted_at) on threadflo_hq.logistics_accounts to threadflo_hq_writer;
grant select, insert, update (name, amount, currency, cadence, payer, renews_on, note, updated_by, updated_at, deleted_by, deleted_at)
  on threadflo_hq.logistics_costs to threadflo_hq_writer;
grant select, insert, update (name, role, detail, updated_by, updated_at, deleted_by, deleted_at)
  on threadflo_hq.logistics_contacts to threadflo_hq_writer;
grant select, insert, update (title, detail, url, updated_by, updated_at, deleted_by, deleted_at)
  on threadflo_hq.logistics_documents to threadflo_hq_writer;
grant select, insert, update (position, text, updated_by, updated_at, deleted_by, deleted_at)
  on threadflo_hq.logistics_rules to threadflo_hq_writer;

drop policy if exists logistics_accounts_all on threadflo_hq.logistics_accounts;
create policy logistics_accounts_all on threadflo_hq.logistics_accounts for all to threadflo_hq_writer using (true) with check (true);
drop policy if exists logistics_costs_all on threadflo_hq.logistics_costs;
create policy logistics_costs_all on threadflo_hq.logistics_costs for all to threadflo_hq_writer using (true) with check (true);
drop policy if exists logistics_contacts_all on threadflo_hq.logistics_contacts;
create policy logistics_contacts_all on threadflo_hq.logistics_contacts for all to threadflo_hq_writer using (true) with check (true);
drop policy if exists logistics_documents_all on threadflo_hq.logistics_documents;
create policy logistics_documents_all on threadflo_hq.logistics_documents for all to threadflo_hq_writer using (true) with check (true);
drop policy if exists logistics_rules_all on threadflo_hq.logistics_rules;
create policy logistics_rules_all on threadflo_hq.logistics_rules for all to threadflo_hq_writer using (true) with check (true);

commit;
