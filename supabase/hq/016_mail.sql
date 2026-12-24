-- Apply only to the dedicated HQ project, after 015_whatsapp_groups.sql.
-- Gmail in HQ (docs/architecture/hq-mail.md): conversations a founder gave the Gmail label "Threadflo". A script in the
-- founder's own Google account sends them; HQ holds no Google sign-in, only the SHA-256 of that script's key.
-- Text, people, date, subject and attachment names. Never an attachment. Removing the label deletes what HQ stored.
-- Additive and safe to run again. Until it is applied the Gmail page says "Not set up yet" and the script's calls answer 503.
-- Take a manual backup first (Supabase Free has no scheduled backups).
begin;

create table if not exists threadflo_hq.mail_mailboxes (
  id uuid primary key,
  owner uuid not null,
  owner_label text check (owner_label ~ '^[a-z][a-z0-9_-]{0,29}$'),
  key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  -- The script reports it the first time it runs. One address is connected once.
  address text unique check (length(address) between 3 and 254 and address = lower(address) and address !~ '\s'),
  seen_at timestamptz,
  problem text check (problem in ('no_label', 'too_many')),
  created_at timestamptz not null default clock_timestamp()
);

create table if not exists threadflo_hq.mail_threads (
  id uuid primary key,
  mailbox uuid not null references threadflo_hq.mail_mailboxes (id) on delete cascade,
  gmail_id text not null check (gmail_id ~ '^[0-9a-f]{8,24}$'),
  -- Gmail's own change number: the script sends a conversation again only when it differs.
  history text not null check (history ~ '^[0-9]{1,20}$'),
  -- Set when a complete read no longer has it. A second complete read deletes it.
  missing_at timestamptz,
  unique (mailbox, gmail_id)
);

-- One row per email, however many founders received it.
create table if not exists threadflo_hq.mail_messages (
  id text primary key check (id ~ '^[0-9a-f]{64}$'),
  sent_at timestamptz not null,
  ours boolean not null,
  sender jsonb not null check (jsonb_typeof(sender) = 'object' and octet_length(sender::text) <= 2048),
  recipients jsonb not null check (jsonb_typeof(recipients) = 'array' and octet_length(recipients::text) <= 16384),
  subject text not null check (length(subject) <= 300),
  body text not null check (length(body) <= 20000),
  attachments jsonb not null default '[]' check (jsonb_typeof(attachments) = 'array' and octet_length(attachments::text) <= 16384)
);

create table if not exists threadflo_hq.mail_copies (
  thread uuid not null references threadflo_hq.mail_threads (id) on delete cascade,
  message text not null references threadflo_hq.mail_messages (id),
  primary key (thread, message)
);
create index if not exists mail_copies_message on threadflo_hq.mail_copies (message);

revoke all on threadflo_hq.mail_mailboxes, threadflo_hq.mail_threads, threadflo_hq.mail_messages, threadflo_hq.mail_copies
  from public, anon, authenticated, service_role;
alter table threadflo_hq.mail_mailboxes enable row level security;
alter table threadflo_hq.mail_threads enable row level security;
alter table threadflo_hq.mail_messages enable row level security;
alter table threadflo_hq.mail_copies enable row level security;

-- Unlike most HQ tables the app may delete here: removing the label or disconnecting must really remove the emails.
-- Whose mailbox it is never changes, and an email's text is never edited.
grant select, insert, delete, update (key_hash, address, seen_at, problem) on threadflo_hq.mail_mailboxes to threadflo_hq_writer;
grant select, insert, delete, update (history, missing_at) on threadflo_hq.mail_threads to threadflo_hq_writer;
grant select, insert, delete, update (ours) on threadflo_hq.mail_messages to threadflo_hq_writer;
grant select, insert, delete on threadflo_hq.mail_copies to threadflo_hq_writer;

drop policy if exists mail_mailboxes_all on threadflo_hq.mail_mailboxes;
create policy mail_mailboxes_all on threadflo_hq.mail_mailboxes for all to threadflo_hq_writer using (true) with check (true);
drop policy if exists mail_threads_all on threadflo_hq.mail_threads;
create policy mail_threads_all on threadflo_hq.mail_threads for all to threadflo_hq_writer using (true) with check (true);
drop policy if exists mail_messages_all on threadflo_hq.mail_messages;
create policy mail_messages_all on threadflo_hq.mail_messages for all to threadflo_hq_writer using (true) with check (true);
drop policy if exists mail_copies_all on threadflo_hq.mail_copies;
create policy mail_copies_all on threadflo_hq.mail_copies for all to threadflo_hq_writer using (true) with check (true);

commit;
