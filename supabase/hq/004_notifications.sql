-- Apply only to the dedicated HQ project or the explicitly approved synthetic pilot.
-- HQ notifications: the browsers a founder asked to be notified on, and which notices have already gone out.
-- Additive and safe to run again. It changes nothing from 001–003. Until it is applied HQ sends no browser
-- notification and says so; the queue, the Macs and the count in HQ work without it.
-- Take a manual backup first (Supabase Free has no scheduled backups).
begin;

create table if not exists threadflo_hq.push_subscriptions (
  -- SHA-256 of the address the browser's push service gave this device.
  endpoint_hash text primary key check (endpoint_hash ~ '^[0-9a-f]{64}$'),
  founder uuid not null,
  endpoint text not null check (endpoint ~ '^https://' and length(endpoint) <= 1000),
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{22}$'),
  created_at timestamptz not null default clock_timestamp()
);

create index if not exists push_subscriptions_founder on threadflo_hq.push_subscriptions (founder, created_at);

-- One row per notice that has been handed to the push services. The key is the plan fingerprint or the claim
-- fence, so a retried request and a second server never send the same notice twice.
create table if not exists threadflo_hq.worker_notices (
  goal uuid not null references threadflo_hq.worker_jobs(goal),
  kind text not null check (kind in ('plan_ready', 'confirm', 'result', 'failed')),
  key text not null check (key ~ '^[0-9a-f]{1,64}$'),
  at timestamptz not null default clock_timestamp(),
  primary key (goal, kind, key)
);

revoke all on threadflo_hq.push_subscriptions, threadflo_hq.worker_notices from public, anon, authenticated, service_role;
alter table threadflo_hq.push_subscriptions enable row level security;
alter table threadflo_hq.worker_notices enable row level security;

grant select, insert, delete, update (founder, p256dh, auth, created_at) on threadflo_hq.push_subscriptions to threadflo_hq_writer;
-- A sent notice is never rewritten or removed.
grant select, insert on threadflo_hq.worker_notices to threadflo_hq_writer;

drop policy if exists push_subscriptions_all on threadflo_hq.push_subscriptions;
create policy push_subscriptions_all on threadflo_hq.push_subscriptions for all to threadflo_hq_writer using (true) with check (true);
drop policy if exists worker_notices_read on threadflo_hq.worker_notices;
create policy worker_notices_read on threadflo_hq.worker_notices for select to threadflo_hq_writer using (true);
drop policy if exists worker_notices_append on threadflo_hq.worker_notices;
create policy worker_notices_append on threadflo_hq.worker_notices for insert to threadflo_hq_writer with check (true);

commit;
