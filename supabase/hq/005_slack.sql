-- Apply only to the dedicated HQ project or the explicitly approved synthetic pilot.
-- HQ and Slack (docs/architecture/hq-slack.md): the messages people wrote in the founders' channel, which Slack
-- events were already handled, and HQ's own posts about jobs.
-- Additive and safe to run again. It changes nothing from 001–004. Until it is applied HQ neither posts to Slack nor
-- keeps messages, and says so; the queue, the Macs, notifications and the rest of HQ work without it.
-- Take a manual backup first (Supabase Free has no scheduled backups).
begin;

-- One row per Slack event handled. Slack retries an event it thinks was missed; the retry finds its id here.
create table if not exists threadflo_hq.slack_events (
  event_id text primary key check (event_id ~ '^Ev[A-Za-z0-9]{6,40}$'),
  received_at timestamptz not null default clock_timestamp()
);

-- A message a person wrote in the configured channel. Display only: nothing reads it to decide or run anything.
create table if not exists threadflo_hq.slack_messages (
  channel text not null check (channel ~ '^C[A-Z0-9]{6,20}$'),
  ts text not null check (ts ~ '^[0-9]{9,11}\.[0-9]{6}$'),
  thread_ts text check (thread_ts ~ '^[0-9]{9,11}\.[0-9]{6}$'),
  user_id text not null check (user_id ~ '^[UW][A-Z0-9]{2,20}$'),
  user_name text check (length(user_name) between 1 and 80),
  -- Empty when withheld: the text looked like it held a file path or a key.
  text text check (length(text) <= 4000),
  withheld boolean not null default false,
  -- The message had files. HQ never fetches them.
  files boolean not null default false,
  permalink text not null check (permalink ~ '^https://slack\.com/archives/' and length(permalink) <= 200),
  posted_at timestamptz not null,
  received_at timestamptz not null default clock_timestamp(),
  edited_at timestamptz,
  -- Where it is shown. Both empty: Unfiled on Today.
  component text check (length(component) between 1 and 120),
  goal uuid references threadflo_hq.worker_jobs(goal),
  filed_by text check (filed_by in ('auto', 'founder')),
  filed_reason text check (length(filed_reason) <= 200),
  filed_founder uuid,
  filed_at timestamptz,
  dismissed_at timestamptz,
  primary key (channel, ts),
  check (not withheld or text is null)
);

create index if not exists slack_messages_goal on threadflo_hq.slack_messages (goal, posted_at) where goal is not null;
create index if not exists slack_messages_component on threadflo_hq.slack_messages (component, posted_at) where component is not null;
create index if not exists slack_messages_user on threadflo_hq.slack_messages (user_id, received_at);

-- HQ's own post about a job notice, so a reply in its thread is shown on that job.
create table if not exists threadflo_hq.slack_posts (
  channel text not null check (channel ~ '^C[A-Z0-9]{6,20}$'),
  ts text not null check (ts ~ '^[0-9]{9,11}\.[0-9]{6}$'),
  goal uuid not null references threadflo_hq.worker_jobs(goal),
  kind text not null check (kind in ('plan_ready', 'confirm', 'result', 'failed')),
  key text not null check (key ~ '^[0-9a-f]{1,64}$'),
  posted_at timestamptz not null default clock_timestamp(),
  primary key (channel, ts)
);

revoke all on threadflo_hq.slack_events, threadflo_hq.slack_messages, threadflo_hq.slack_posts from public, anon, authenticated, service_role;
alter table threadflo_hq.slack_events enable row level security;
alter table threadflo_hq.slack_messages enable row level security;
alter table threadflo_hq.slack_posts enable row level security;

-- Handled events and HQ's posts are never rewritten or removed by the app.
grant select, insert on threadflo_hq.slack_events to threadflo_hq_writer;
grant select, insert on threadflo_hq.slack_posts to threadflo_hq_writer;
-- A message's author, channel, time and address never change. Its words change on a Slack edit; where it is shown
-- changes when a founder files it. The app cannot delete a message (see "Retention" in the doc).
grant select, insert, update (user_name, text, withheld, edited_at, component, goal, filed_by, filed_reason, filed_founder, filed_at, dismissed_at)
  on threadflo_hq.slack_messages to threadflo_hq_writer;

drop policy if exists slack_events_read on threadflo_hq.slack_events;
create policy slack_events_read on threadflo_hq.slack_events for select to threadflo_hq_writer using (true);
drop policy if exists slack_events_append on threadflo_hq.slack_events;
create policy slack_events_append on threadflo_hq.slack_events for insert to threadflo_hq_writer with check (true);
drop policy if exists slack_posts_read on threadflo_hq.slack_posts;
create policy slack_posts_read on threadflo_hq.slack_posts for select to threadflo_hq_writer using (true);
drop policy if exists slack_posts_append on threadflo_hq.slack_posts;
create policy slack_posts_append on threadflo_hq.slack_posts for insert to threadflo_hq_writer with check (true);
drop policy if exists slack_messages_all on threadflo_hq.slack_messages;
create policy slack_messages_all on threadflo_hq.slack_messages for all to threadflo_hq_writer using (true) with check (true);

commit;
