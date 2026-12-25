-- Apply only to the dedicated HQ project, after 019_files_from_chats.sql.
-- HQ Sales (docs/architecture/hq-sales.md): the sheet of people the founders are reaching out to, the links they send
-- (slides, the demo video), and each founder's unsent reply drafts.
-- No message is stored here: WhatsApp chats stay in 009's tables and emails in 016's, and Sales reads them by a
-- person's phone number or address. No password or key belongs here; the app screens every field before it is written.
-- Additive and safe to run again. It changes nothing from 001–019. Until it is applied Sales says "Not set up yet".
-- Take a manual backup first (Supabase Free has no scheduled backups).
begin;

create table if not exists threadflo_hq.sales_people (
  id uuid primary key,
  -- Goes up by one on every save, so an edit made from an older copy is refused, not written over a newer one.
  version integer not null default 1 check (version >= 1),
  name text not null check (length(name) between 1 and 80 and name !~ '[\r\n]'),
  shop text check (length(shop) between 1 and 80 and shop !~ '[\r\n]'),
  wants text check (length(wants) between 1 and 400 and wants !~ '[\r\n]'),
  -- How close Threadflo is to what they want: 1 not planned, 2 planned, 3 being built, 4 small change needed, 5 ready today.
  closeness smallint check (closeness between 1 and 5),
  next_step text check (length(next_step) between 1 and 200 and next_step !~ '[\r\n]'),
  -- A founder's label ("mady").
  owner text not null check (owner ~ '^[a-z][a-z0-9_-]{0,29}$'),
  email text check (length(email) between 3 and 254 and email = lower(email) and email !~ '\s'),
  -- Digits with the country code, the way WhatsApp writes a number.
  phone text check (phone ~ '^[1-9][0-9]{7,14}$'),
  created_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_by uuid not null,
  updated_at timestamptz not null default clock_timestamp(),
  deleted_by uuid,
  deleted_at timestamptz
);
-- One person per number and per address, among those still in the sheet.
create unique index if not exists sales_people_phone on threadflo_hq.sales_people (phone) where deleted_at is null and phone is not null;
create unique index if not exists sales_people_email on threadflo_hq.sales_people (email) where deleted_at is null and email is not null;

create table if not exists threadflo_hq.sales_kit (
  id uuid primary key,
  kind text not null check (kind in ('slides', 'video', 'other')),
  title text not null check (length(title) between 1 and 80 and title !~ '[\r\n]'),
  url text not null check (length(url) <= 500 and url ~ '^https://[^\s]+$'),
  note text check (length(note) between 1 and 200 and note !~ '[\r\n]'),
  created_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_by uuid not null,
  updated_at timestamptz not null default clock_timestamp(),
  deleted_by uuid,
  deleted_at timestamptz
);

-- A founder's own unsent reply to one person on one channel. Emptying the box deletes the row.
create table if not exists threadflo_hq.sales_drafts (
  person uuid not null references threadflo_hq.sales_people (id) on delete cascade,
  channel text not null check (channel in ('whatsapp', 'gmail')),
  founder uuid not null,
  body text not null check (length(body) between 1 and 4000),
  updated_at timestamptz not null default clock_timestamp(),
  primary key (person, channel, founder)
);

revoke all on threadflo_hq.sales_people, threadflo_hq.sales_kit, threadflo_hq.sales_drafts from public, anon, authenticated, service_role;
alter table threadflo_hq.sales_people enable row level security;
alter table threadflo_hq.sales_kit enable row level security;
alter table threadflo_hq.sales_drafts enable row level security;

-- Removing a person or a kit link hides the row and keeps it. A draft is the founder's own scratch text and is really deleted.
grant select, insert, update (version, name, shop, wants, closeness, next_step, owner, email, phone, updated_by, updated_at, deleted_by, deleted_at)
  on threadflo_hq.sales_people to threadflo_hq_writer;
grant select, insert, update (kind, title, url, note, updated_by, updated_at, deleted_by, deleted_at) on threadflo_hq.sales_kit to threadflo_hq_writer;
grant select, insert, delete, update (body, updated_at) on threadflo_hq.sales_drafts to threadflo_hq_writer;

drop policy if exists sales_people_all on threadflo_hq.sales_people;
create policy sales_people_all on threadflo_hq.sales_people for all to threadflo_hq_writer using (true) with check (true);
drop policy if exists sales_kit_all on threadflo_hq.sales_kit;
create policy sales_kit_all on threadflo_hq.sales_kit for all to threadflo_hq_writer using (true) with check (true);
drop policy if exists sales_drafts_all on threadflo_hq.sales_drafts;
create policy sales_drafts_all on threadflo_hq.sales_drafts for all to threadflo_hq_writer using (true) with check (true);

commit;
