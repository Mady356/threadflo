-- Apply only to the dedicated HQ project or the explicitly approved synthetic pilot.
-- Shared engineering worker, phase 1: enrolled Macs, one job row per handoff, append-only progress.
-- Take a manual backup first (Supabase Free has no scheduled backups).
begin;

create table threadflo_hq.worker_enrolments (
  code_hash text primary key check (code_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid not null,
  expires_at timestamptz not null,
  failed_attempts integer not null default 0 check (failed_attempts >= 0),
  redeemed_at timestamptz
);

create table threadflo_hq.worker_devices (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 60),
  secret_hash text not null check (secret_hash ~ '^[0-9a-f]{64}$'),
  token_version integer not null default 1 check (token_version > 0),
  enrolled_by uuid not null,
  enrolled_at timestamptz not null default clock_timestamp(),
  last_seen_at timestamptz,
  revoked_at timestamptz
);

create table threadflo_hq.worker_jobs (
  goal uuid primary key,
  -- The pinned packet is copied once when a founder queues the handoff and never changes.
  -- json, not jsonb: digests are taken over the exact key order.
  packet json not null check (octet_length(packet::text) <= 262144),
  repository text not null check (length(repository) between 1 and 200),
  state text not null default 'queued' check (state in ('queued', 'claimed', 'discovery', 'awaiting_plan_approval',
    'running', 'candidate_ready', 'awaiting_delivery', 'paused', 'stalled', 'failed', 'cancelled')),
  control text check (control in ('pause', 'cancel')),
  control_by uuid,
  fence bigint not null default 0 check (fence >= 0),
  -- The Mac holding the lease. Empty while a plan waits for approval: that wait holds no lease.
  worker uuid references threadflo_hq.worker_devices(id),
  lease_expires_at timestamptz,
  stalled_at timestamptz,
  plan json check (octet_length(plan::text) <= 32768),
  plan_sha256 text check (plan_sha256 ~ '^[0-9a-f]{64}$'),
  approved_plan_sha256 text check (approved_plan_sha256 ~ '^[0-9a-f]{64}$'),
  approved_by uuid,
  approved_at timestamptz,
  -- The Mac that reported the current plan. Only it may claim the approved job, unless a founder opens it to any Mac.
  proposed_by uuid references threadflo_hq.worker_devices(id),
  any_device boolean not null default false,
  candidate json check (octet_length(candidate::text) <= 32768),
  reason text check (reason ~ '^[a-z][a-z0-9_]{0,63}$'),
  queued_by uuid not null,
  queued_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  -- A lease exists exactly while a Mac holds the job. A job parked for approval has no holder and no lease.
  check ((lease_expires_at is not null) = (state in ('claimed', 'discovery', 'running', 'candidate_ready')
    or (state = 'awaiting_plan_approval' and worker is not null))),
  check (lease_expires_at is null or worker is not null),
  check (state <> 'awaiting_plan_approval' or (plan_sha256 is not null and proposed_by is not null)),
  check (approved_plan_sha256 is null or approved_plan_sha256 = plan_sha256),
  check ((stalled_at is not null) = (state = 'stalled'))
);

create index worker_jobs_claim on threadflo_hq.worker_jobs (queued_at) where state in ('queued', 'stalled', 'awaiting_plan_approval');

create table threadflo_hq.worker_events (
  id bigint generated always as identity primary key,
  goal uuid not null references threadflo_hq.worker_jobs(goal),
  fence bigint not null check (fence > 0),
  seq integer not null check (seq >= 0),
  worker uuid not null references threadflo_hq.worker_devices(id),
  kind text not null check (kind ~ '^[a-z][a-z0-9_.-]{0,63}$'),
  details jsonb not null default '{}' check (octet_length(details::text) <= 4096),
  at timestamptz not null default clock_timestamp(),
  -- A retried batch never records an event twice.
  unique (goal, fence, seq)
);

revoke all on threadflo_hq.worker_enrolments, threadflo_hq.worker_devices, threadflo_hq.worker_jobs, threadflo_hq.worker_events
  from public, anon, authenticated, service_role;
alter table threadflo_hq.worker_enrolments enable row level security;
alter table threadflo_hq.worker_devices enable row level security;
alter table threadflo_hq.worker_jobs enable row level security;
alter table threadflo_hq.worker_events enable row level security;

grant select, insert, update (expires_at, failed_attempts, redeemed_at) on threadflo_hq.worker_enrolments to threadflo_hq_writer;
grant select, insert, update (token_version, last_seen_at, revoked_at) on threadflo_hq.worker_devices to threadflo_hq_writer;
grant select, insert, update (state, control, control_by, fence, worker, lease_expires_at, stalled_at, plan, plan_sha256,
  approved_plan_sha256, approved_by, approved_at, proposed_by, any_device, candidate, reason, updated_at) on threadflo_hq.worker_jobs to threadflo_hq_writer;
-- Progress is append-only: the hosted app can add and read events, never change or remove them.
grant select, insert on threadflo_hq.worker_events to threadflo_hq_writer;

create policy worker_enrolments_all on threadflo_hq.worker_enrolments for all to threadflo_hq_writer using (true) with check (true);
create policy worker_devices_all on threadflo_hq.worker_devices for all to threadflo_hq_writer using (true) with check (true);
create policy worker_jobs_all on threadflo_hq.worker_jobs for all to threadflo_hq_writer using (true) with check (true);
create policy worker_events_read on threadflo_hq.worker_events for select to threadflo_hq_writer using (true);
create policy worker_events_append on threadflo_hq.worker_events for insert to threadflo_hq_writer with check (true);

commit;
