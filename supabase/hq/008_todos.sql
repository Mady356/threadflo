-- Apply only to the dedicated HQ project or the explicitly approved synthetic pilot.
-- To-dos on Today (docs/architecture/hq-today.md): one list per founder, one table whatever the source. A to-do is
-- added in HQ, made from a Slack note of kind "todo" (/hq todo, or Send to HQ → To-do), or made by HQ when a job's
-- result, verdict or report is ready ("Review the result of …" for the founder who queued it).
-- Every founder can add, edit, reassign, date, reorder, finish and delete any to-do, on either list. Each row records
-- who last changed it and what they changed. Deleting hides a row and keeps it.
-- HQ never stores a secret: the app screens every to-do's text before it is written.
-- Additive and safe to run again. It changes nothing from 001–007. Until it is applied Today shows "Not set up yet"
-- where the to-dos go, and everything else on Today works without it.
-- Take a manual backup first (Supabase Free has no scheduled backups).
begin;

create table if not exists threadflo_hq.todos (
  id uuid primary key,
  -- A founder's label ("mady"), from THREADFLO_HQ_SLACK_FOUNDERS, else mady or advik.
  owner text not null check (owner ~ '^[a-z][a-z0-9_-]{0,29}$'),
  text text not null check (length(text) between 1 and 200 and text !~ '[\r\n]'),
  due date,
  -- Order within the owner's list, smallest first. Set by the page when a founder drags a row.
  position double precision not null default 0 check (position > -1e12 and position < 1e12),
  status text not null default 'open' check (status in ('open', 'done')),
  source text not null check (source in ('slack', 'hq', 'job')),
  -- The Slack note's id, or the job's goal. Empty for a to-do added in HQ. One to-do per note and per job, so
  -- reading a note again or seeing a finished job again never makes a second one.
  source_ref text check (source_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  -- Who added it in HQ. Empty for a to-do HQ made from Slack or a job; created_label then says who sent it.
  created_by uuid,
  created_label text check (created_label ~ '^[a-z][a-z0-9_-]{0,29}$'),
  created_at timestamptz not null default clock_timestamp(),
  -- Who last changed it in HQ, as which founder, and what they changed. Empty until a founder changes it.
  updated_by uuid,
  updated_label text check (updated_label ~ '^[a-z][a-z0-9_-]{0,29}$'),
  last_change text check (last_change in ('text', 'owner', 'due', 'position', 'done', 'reopened')),
  updated_at timestamptz not null default clock_timestamp(),
  done_at timestamptz,
  deleted_by uuid,
  deleted_at timestamptz,
  unique (source, source_ref),
  check ((source = 'hq') = (source_ref is null)),
  check ((status = 'done') = (done_at is not null))
);

create index if not exists todos_live on threadflo_hq.todos (owner, status, position) where deleted_at is null;

-- Which founder label a verified founder is, recorded when they open HQ. A job's to-do goes to the label of the
-- founder who queued it.
create table if not exists threadflo_hq.todo_founders (
  founder uuid primary key,
  label text not null check (label ~ '^[a-z][a-z0-9_-]{0,29}$'),
  seen_at timestamptz not null default clock_timestamp()
);

revoke all on threadflo_hq.todos, threadflo_hq.todo_founders from public, anon, authenticated, service_role;
alter table threadflo_hq.todos enable row level security;
alter table threadflo_hq.todo_founders enable row level security;

-- Where a to-do came from and who made it never change. The app cannot delete a row: deleting in HQ hides it.
grant select, insert, update (owner, text, due, position, status, updated_by, updated_label, last_change, updated_at, done_at,
  deleted_by, deleted_at) on threadflo_hq.todos to threadflo_hq_writer;
grant select, insert, update (label, seen_at) on threadflo_hq.todo_founders to threadflo_hq_writer;

drop policy if exists todos_all on threadflo_hq.todos;
create policy todos_all on threadflo_hq.todos for all to threadflo_hq_writer using (true) with check (true);
drop policy if exists todo_founders_all on threadflo_hq.todo_founders;
create policy todo_founders_all on threadflo_hq.todo_founders for all to threadflo_hq_writer using (true) with check (true);

commit;
