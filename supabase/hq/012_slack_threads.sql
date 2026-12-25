-- Apply only to the dedicated HQ project or the explicitly approved synthetic pilot, after 003–006.
-- Tasks founders give HQ in Slack (docs/architecture/hq-slack.md, "Tasks"): which Slack thread a task lives in, the
-- founder's own words and the changes they asked for, and HQ's message with the plan and its buttons.
-- The task itself is a job note (slack_notes); its current job is that note's queued_goal.
-- Additive and safe to run again. It changes nothing from 001–011. Until it is applied, @HQ and /hq job only save a
-- draft, as before.
-- Take a manual backup first (Supabase Free has no scheduled backups).
begin;

do $$ begin
  if to_regclass('threadflo_hq.worker_jobs') is null or to_regclass('threadflo_hq.slack_notes') is null then
    raise exception 'Apply 003_worker.sql and 006_slack_notes.sql first.';
  end if;
end $$;

create table if not exists threadflo_hq.slack_threads (
  channel text not null check (channel ~ '^C[A-Z0-9]{6,20}$'),
  root_ts text not null check (root_ts ~ '^[0-9]{9,11}\.[0-9]{6}$'),
  note uuid not null unique references threadflo_hq.slack_notes(id),
  -- The founder's words, whole. Never Slack text of anybody else, and never a model's summary.
  task text not null check (length(task) between 1 and 850),
  -- What founders asked to change, oldest first: [{"by": "mady", "text": "..."}].
  changes jsonb not null default '[]' check (jsonb_typeof(changes) = 'array' and octet_length(changes::text) <= 8192),
  -- How many of those the plan in `outline` was already made with.
  applied integer not null default 0 check (applied >= 0),
  -- The last plan the founders read, shortened: what "skip the second part" is about.
  outline text check (length(outline) <= 1200),
  revision integer not null default 0 check (revision between 0 and 5),
  -- HQ's message with the current plan, and the exact plan its buttons are for.
  plan_ts text check (plan_ts ~ '^[0-9]{9,11}\.[0-9]{6}$'),
  plan_goal uuid references threadflo_hq.worker_jobs(goal),
  plan_sha256 text check (plan_sha256 ~ '^[0-9a-f]{64}$'),
  -- HQ's "approved" message, which becomes "started" for this job.
  status_ts text check (status_ts ~ '^[0-9]{9,11}\.[0-9]{6}$'),
  started_goal uuid references threadflo_hq.worker_jobs(goal),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  primary key (channel, root_ts),
  check ((plan_ts is null) = (plan_goal is null) and (plan_ts is null) = (plan_sha256 is null))
);

revoke all on threadflo_hq.slack_threads from public, anon, authenticated, service_role;
alter table threadflo_hq.slack_threads enable row level security;
-- Which thread and note a task belongs to never changes, and the app cannot delete one.
grant select, insert, update (task, changes, applied, outline, revision, plan_ts, plan_goal, plan_sha256, status_ts, started_goal, updated_at)
  on threadflo_hq.slack_threads to threadflo_hq_writer;
drop policy if exists slack_threads_all on threadflo_hq.slack_threads;
create policy slack_threads_all on threadflo_hq.slack_threads for all to threadflo_hq_writer using (true) with check (true);

commit;
