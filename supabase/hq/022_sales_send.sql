-- Apply only to the dedicated HQ project, after 016_mail.sql and 020_sales.sql.
-- Sending a reply from Sales (docs/architecture/hq-sales.md, "Sending an email"). Decided by Maadhavan, 25 December 2026:
-- a founder may send an email reply from HQ, one press for one reply. HQ still holds no Google sign-in. A founder's
-- reply waits here; the script in that founder's own Google account collects it within a minute and sends it from
-- their own mailbox, as a reply in the same conversation. Nothing is sent that a founder did not press Send on.
-- Additive and safe to run again. Until it is applied Sales offers "Copy for Gmail" and nothing else changes.
-- Take a manual backup first (Supabase Free has no scheduled backups).
begin;

-- Set by a script that asked Google for permission to send. An older, read-only script leaves it false.
alter table threadflo_hq.mail_mailboxes add column if not exists can_send boolean not null default false;
grant update (can_send) on threadflo_hq.mail_mailboxes to threadflo_hq_writer;

create table if not exists threadflo_hq.sales_outbox (
  id uuid primary key,
  -- The page's own id for this press, so pressing Send twice queues one email.
  key uuid not null,
  founder uuid not null,
  founder_label text check (founder_label ~ '^[a-z][a-z0-9_-]{0,29}$'),
  person uuid not null references threadflo_hq.sales_people (id),
  -- The sender's own mailbox. Disconnecting it removes what was waiting.
  mailbox uuid not null references threadflo_hq.mail_mailboxes (id) on delete cascade,
  gmail_thread text not null check (gmail_thread ~ '^[0-9a-f]{8,24}$'),
  -- The person's address on the sheet when Send was pressed. Never an address taken from an email.
  recipient text not null check (length(recipient) between 3 and 254 and recipient = lower(recipient) and recipient !~ '[\s<>,;"]'),
  body text not null check (length(body) between 1 and 4000),
  -- queued: waiting for the script. sending: handed to the script, once. sent or failed: what the script reported.
  -- cancelled: the founder took it back before it was handed over.
  state text not null default 'queued' check (state in ('queued', 'sending', 'sent', 'failed', 'cancelled')),
  queued_at timestamptz not null default clock_timestamp(),
  taken_at timestamptz,
  done_at timestamptz,
  unique (founder, key)
);
create index if not exists sales_outbox_waiting on threadflo_hq.sales_outbox (mailbox, queued_at) where state = 'queued';
create index if not exists sales_outbox_person on threadflo_hq.sales_outbox (person, queued_at desc);

revoke all on threadflo_hq.sales_outbox from public, anon, authenticated, service_role;
alter table threadflo_hq.sales_outbox enable row level security;
-- What was written, to whom and by whom never change, and the app cannot delete a row: this is the record of every send.
grant select, insert, update (state, taken_at, done_at) on threadflo_hq.sales_outbox to threadflo_hq_writer;
drop policy if exists sales_outbox_all on threadflo_hq.sales_outbox;
create policy sales_outbox_all on threadflo_hq.sales_outbox for all to threadflo_hq_writer using (true) with check (true);

commit;
