-- Apply only to the dedicated HQ project or the explicitly approved synthetic pilot, after 003 and 008.
-- HQ in Claude chats (docs/architecture/hq-chat-connector.md): founders' connections, their short-lived credentials
-- (only SHA-256 hashes, never a token), the drafts and notes a chat adds, and a small counter for the rate limit.
-- A chat can add a draft or a note and read. Only a connection its founder allowed to (`runs`) can also queue, approve,
-- pause, resume or cancel a job, and each time is recorded in chat_actions. No chat can confirm a job on a Mac.
-- Additive and safe to run again. It adds tables, and lets a to-do say it came from a chat. Until it is applied the
-- connector and its card in HQ say "Not set up yet", and everything else works without it.
-- Take a manual backup first (Supabase Free has no scheduled backups).
begin;

do $$ begin
  if to_regclass('threadflo_hq.worker_jobs') is null or to_regclass('threadflo_hq.todos') is null then
    raise exception 'Apply 003_worker.sql and 008_todos.sql first.';
  end if;
end $$;

-- One founder, one Claude app, one HQ address. Revoking it ends every credential below it at once.
create table if not exists threadflo_hq.chat_connections (
  id uuid primary key,
  founder uuid not null,
  -- The founder's label when they connected ("mady"), shown as "From a chat · Mady".
  label text check (label ~ '^[a-z][a-z0-9_-]{0,29}$'),
  client text not null check (client in ('claude', 'claude-code')),
  -- The exact connector address its credentials are for.
  resource text not null check (resource ~ '^https://' and length(resource) <= 200),
  -- The founder chose "Allow, with queue and approve". It never changes: connect again to change it.
  runs boolean not null default false,
  created_at timestamptz not null default clock_timestamp(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid,
  -- founder: Revoke in HQ. code_reused, refresh_reused: an old credential was used again, so HQ ended the connection.
  revoked_reason text check (revoked_reason in ('founder', 'code_reused', 'refresh_reused')),
  check ((revoked_at is null) = (revoked_reason is null))
);

-- A code lives two minutes and is used once.
create table if not exists threadflo_hq.chat_codes (
  code_hash text primary key check (code_hash ~ '^[0-9a-f]{64}$'),
  founder uuid not null,
  label text check (label ~ '^[a-z][a-z0-9_-]{0,29}$'),
  client text not null check (client in ('claude', 'claude-code')),
  redirect_uri text not null check (length(redirect_uri) <= 200),
  challenge text not null check (challenge ~ '^[A-Za-z0-9_-]{43}$'),
  resource text not null check (length(resource) <= 200),
  runs boolean not null default false,
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  used_at timestamptz,
  connection uuid references threadflo_hq.chat_connections(id)
);

create table if not exists threadflo_hq.chat_tokens (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  connection uuid not null references threadflo_hq.chat_connections(id),
  kind text not null check (kind in ('access', 'refresh')),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  -- A refresh token is replaced each time it is used. Seen again later, it ends the connection.
  replaced_at timestamptz
);
create index if not exists chat_tokens_connection on threadflo_hq.chat_tokens (connection);

create table if not exists threadflo_hq.chat_notes (
  id uuid primary key,
  connection uuid not null references threadflo_hq.chat_connections(id),
  author uuid not null,
  author_label text check (author_label ~ '^[a-z][a-z0-9_-]{0,29}$'),
  -- The chat's own key for this entry. A repeated call finds it here and saves nothing new.
  key text not null check (key ~ '^[A-Za-z0-9_-]{8,100}$'),
  -- What was asked for, so the same key with other words is refused instead of silently ignored.
  request_sha256 text not null check (request_sha256 ~ '^[0-9a-f]{64}$'),
  kind text not null check (kind in ('decision', 'question', 'todo', 'job')),
  summary text not null check (length(summary) between 1 and 200 and summary !~ '[\r\n]'),
  detail text check (length(detail) <= 800),
  component text check (length(component) between 1 and 120),
  owner text check (owner is null or (owner ~ '^[a-z][a-z0-9_-]{0,29}$' and kind = 'todo')),
  due date check (due is null or kind = 'todo'),
  status text not null default 'open' check (status in ('open', 'answered', 'done')),
  -- Set only when a founder presses "Queue this job" in HQ. The job then needs both approvals like any other.
  queued_goal uuid unique references threadflo_hq.worker_jobs(goal),
  queued_by uuid,
  queued_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  edited_by uuid,
  edited_at timestamptz,
  deleted_by uuid,
  deleted_at timestamptz,
  unique (author, key),
  check (queued_goal is null or kind = 'job'),
  check (status = 'open' or kind in ('question', 'todo'))
);
create index if not exists chat_notes_component on threadflo_hq.chat_notes (component, created_at) where deleted_at is null;
create index if not exists chat_notes_open on threadflo_hq.chat_notes (status, created_at) where deleted_at is null;

-- What a chat did to a job for its founder. Written before it happens; `done_at` says that it did.
create table if not exists threadflo_hq.chat_actions (
  id uuid primary key,
  connection uuid not null references threadflo_hq.chat_connections(id),
  founder uuid not null,
  goal uuid,
  action text not null check (action in ('queue', 'approve_plan', 'pause', 'resume', 'cancel')),
  plan_sha256 text check (plan_sha256 ~ '^[0-9a-f]{64}$'),
  at timestamptz not null default clock_timestamp(),
  done_at timestamptz,
  check ((action = 'approve_plan') = (plan_sha256 is not null)),
  check (action = 'queue' or goal is not null)
);
create index if not exists chat_actions_goal on threadflo_hq.chat_actions (goal, at);

-- One row per founder and kind of call: how many in the current window.
create table if not exists threadflo_hq.chat_limits (
  founder uuid not null,
  action text not null check (action in ('add', 'read', 'run')),
  window_start timestamptz not null default clock_timestamp(),
  used integer not null default 1 check (used >= 1),
  primary key (founder, action)
);

-- A to-do added from a chat. The three earlier sources stay valid.
alter table threadflo_hq.todos drop constraint if exists todos_source_check;
alter table threadflo_hq.todos add constraint todos_source_check check (source in ('slack', 'hq', 'job', 'chat'));

revoke all on threadflo_hq.chat_connections, threadflo_hq.chat_codes, threadflo_hq.chat_tokens, threadflo_hq.chat_notes,
  threadflo_hq.chat_actions, threadflo_hq.chat_limits from public, anon, authenticated, service_role;
alter table threadflo_hq.chat_connections enable row level security;
alter table threadflo_hq.chat_codes enable row level security;
alter table threadflo_hq.chat_tokens enable row level security;
alter table threadflo_hq.chat_notes enable row level security;
alter table threadflo_hq.chat_actions enable row level security;
alter table threadflo_hq.chat_limits enable row level security;

-- Who connected, for which app and address, and who added a note never change. The app cannot delete a row.
grant select, insert, update (last_used_at, revoked_at, revoked_by, revoked_reason) on threadflo_hq.chat_connections to threadflo_hq_writer;
grant select, insert, update (used_at, connection) on threadflo_hq.chat_codes to threadflo_hq_writer;
grant select, insert, update (replaced_at) on threadflo_hq.chat_tokens to threadflo_hq_writer;
grant select, insert, update (summary, detail, component, owner, due, status, queued_goal, queued_by, queued_at, updated_at,
  edited_by, edited_at, deleted_by, deleted_at) on threadflo_hq.chat_notes to threadflo_hq_writer;
grant select, insert, update (goal, done_at) on threadflo_hq.chat_actions to threadflo_hq_writer;
grant select, insert, update (window_start, used) on threadflo_hq.chat_limits to threadflo_hq_writer;

drop policy if exists chat_connections_all on threadflo_hq.chat_connections;
create policy chat_connections_all on threadflo_hq.chat_connections for all to threadflo_hq_writer using (true) with check (true);
drop policy if exists chat_codes_all on threadflo_hq.chat_codes;
create policy chat_codes_all on threadflo_hq.chat_codes for all to threadflo_hq_writer using (true) with check (true);
drop policy if exists chat_tokens_all on threadflo_hq.chat_tokens;
create policy chat_tokens_all on threadflo_hq.chat_tokens for all to threadflo_hq_writer using (true) with check (true);
drop policy if exists chat_notes_all on threadflo_hq.chat_notes;
create policy chat_notes_all on threadflo_hq.chat_notes for all to threadflo_hq_writer using (true) with check (true);
drop policy if exists chat_actions_all on threadflo_hq.chat_actions;
create policy chat_actions_all on threadflo_hq.chat_actions for all to threadflo_hq_writer using (true) with check (true);
drop policy if exists chat_limits_all on threadflo_hq.chat_limits;
create policy chat_limits_all on threadflo_hq.chat_limits for all to threadflo_hq_writer using (true) with check (true);

commit;
