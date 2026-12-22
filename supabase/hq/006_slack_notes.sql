-- Apply only to the dedicated HQ project or the explicitly approved synthetic pilot.
-- Notes from Slack (docs/architecture/hq-slack.md, "Notes"): what a founder sent to HQ with the "Send to HQ" shortcut
-- or /hq, as HQ understood it: a decision, a question, a to-do or a job draft.
-- Additive and safe to run again. It changes nothing from 001–005. Until it is applied the shortcut and /hq answer
-- "HQ isn't set up for notes yet" and keep nothing; the rest of HQ, including "From Slack", works without it.
-- Take a manual backup first (Supabase Free has no scheduled backups).
begin;

create table if not exists threadflo_hq.slack_notes (
  id uuid primary key,
  -- The command's trigger id or the form's view id. Slack's retry finds it here and saves nothing new.
  source_key text not null unique check (source_key ~ '^(cmd|view):[0-9A-Za-z.]{8,100}$'),
  kind text not null check (kind in ('decision', 'question', 'todo', 'job')),
  source text not null check (source in ('shortcut', 'command')),
  channel text not null check (channel ~ '^C[A-Z0-9]{6,20}$'),
  -- The message the shortcut was used on and its thread. Empty for /hq.
  ts text check (ts ~ '^[0-9]{9,11}\.[0-9]{6}$'),
  thread_ts text check (thread_ts ~ '^[0-9]{9,11}\.[0-9]{6}$'),
  -- That message in Slack, or for /hq HQ's own reply.
  permalink text check (permalink ~ '^https://slack\.com/archives/' and length(permalink) <= 200),
  ack_ts text check (ack_ts ~ '^[0-9]{9,11}\.[0-9]{6}$'),
  author_id text not null check (author_id ~ '^[UW][A-Z0-9]{2,20}$'),
  author_label text check (author_label ~ '^[a-z][a-z0-9_-]{0,29}$'),
  -- The founder's own words (the /hq text or the form's note). Empty when withheld.
  founder_text text check (length(founder_text) <= 1000),
  -- Part of what HQ was given looked like a file path or a key, so it was neither kept nor sent to the model.
  withheld boolean not null default false,
  summary text not null check (length(summary) between 1 and 200 and summary !~ '[\r\n]'),
  detail text check (length(detail) <= 800),
  -- Empty: Unfiled on Today.
  component text check (length(component) between 1 and 120),
  owner text check (owner is null or (owner ~ '^[a-z][a-z0-9_-]{0,29}$' and kind = 'todo')),
  due date check (due is null or kind = 'todo'),
  confidence text check (confidence in ('high', 'low')),
  understood text not null default 'pending' check (understood in ('pending', 'model', 'fallback')),
  status text not null default 'open' check (status in ('open', 'answered', 'done')),
  -- A job draft a founder queued in HQ. The job goes through the normal queue and both approvals.
  queued_goal uuid unique references threadflo_hq.worker_jobs(goal),
  queued_by uuid,
  queued_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  edited_by uuid,
  edited_at timestamptz,
  deleted_by uuid,
  deleted_at timestamptz,
  check (queued_goal is null or kind = 'job'),
  check (status = 'open' or kind in ('question', 'todo'))
);

create index if not exists slack_notes_component on threadflo_hq.slack_notes (component, created_at) where deleted_at is null;
create index if not exists slack_notes_open on threadflo_hq.slack_notes (status, created_at) where deleted_at is null;

revoke all on threadflo_hq.slack_notes from public, anon, authenticated, service_role;
alter table threadflo_hq.slack_notes enable row level security;

-- Who sent a note, from which message and when never changes. The app cannot delete a note: deleting in HQ hides it.
grant select, insert, update (permalink, ack_ts, withheld, summary, detail, component, owner, due, confidence, understood, status,
  queued_goal, queued_by, queued_at, updated_at, edited_by, edited_at, deleted_by, deleted_at)
  on threadflo_hq.slack_notes to threadflo_hq_writer;

drop policy if exists slack_notes_all on threadflo_hq.slack_notes;
create policy slack_notes_all on threadflo_hq.slack_notes for all to threadflo_hq_writer using (true) with check (true);

commit;
