# Handoff Worker schema: proposal only

**Status: proposal. Not a migration. Not applied anywhere.** It is kept in `docs/` on purpose so it can't be mistaken for a file in `supabase/hq/` or `supabase/migrations/`.

[`docs/architecture/hq-shared-worker.md`](../architecture/hq-shared-worker.md) (phase 1) names the eventual file `supabase/hq/003_worker.sql`. Creating that file needs its own review. The founders' 18 December 2026 decision 4 also requires a manual backup of the HQ project before every HQ migration, because Supabase Free has no scheduled backups.

This SQL mirrors the pure engine in `lib/living-map/agents/handoff-worker/engine.ts`. The engine is the specification. If the two disagree, the engine's tests decide.

```sql
-- PROPOSAL for supabase/hq/003_worker.sql. Do not apply without founder review and a manual backup.
begin;

create table threadflo_hq.worker_enrolment_codes (
  code_hash text primary key check (code_hash ~ '^[0-9a-f]{64}$'),   -- sha256 of the 6-character code
  founder text not null,
  expires_at timestamptz not null,                                    -- created_at + 10 minutes
  used_at timestamptz
);

create table threadflo_hq.worker_devices (
  id text primary key check (id ~ '^[a-z0-9][a-z0-9-]{2,62}$'),
  label text not null check (length(label) <= 80),
  enrolled_by text not null,
  enrolled_at timestamptz not null default clock_timestamp(),
  secret_hash text not null check (secret_hash ~ '^[0-9a-f]{64}$'),   -- the server never stores the secret
  token_version integer not null default 1 check (token_version >= 1),
  revoked_at timestamptz,
  baselines text[] not null default '{}',
  max_active_claims integer not null default 1 check (max_active_claims between 1 and 2)
);

-- One job row per handoff. The handoff context itself stays in the ledger snapshot (#133).
create table threadflo_hq.worker_jobs (
  id text primary key check (id ~ '^[a-z0-9][a-z0-9-]{2,62}$'),
  source text not null check (source in ('local_fixture', 'hosted')),
  handoff_session uuid not null,
  baseline text check (baseline ~ '^[0-9a-f]{40}$'),
  state text not null check (state in ('queued','claimed','discovery','awaiting_plan_approval','running',
    'candidate_ready','awaiting_delivery','delivered','paused','stalled','failed','cancelled')),
  fence bigint not null default 0 check (fence >= 0),
  claim_device text references threadflo_hq.worker_devices(id),
  lease_expires_at timestamptz,
  control text check (control in ('pause', 'cancel')),
  plan_digest text, approved_plan_digest text,
  candidate_digest text, verifier_receipt text, review text check (review in ('pass', 'needs_human')),
  delivery_authorized_by text, delivery_authorized_digest text,
  delivery_branch text, delivery_commit text,
  stalled_device text, stalled_at timestamptz, stalled_reason text check (stalled_reason in ('lease_lapsed','device_revoked')),
  reason text,
  check ((claim_device is null) = (lease_expires_at is null)),
  check (state not in ('claimed','discovery','awaiting_plan_approval','running','candidate_ready') or claim_device is not null)
);

-- Append-only progress. Never updated or deleted.
create table threadflo_hq.worker_events (
  seq bigint generated always as identity primary key,
  at timestamptz not null default clock_timestamp(),
  job_id text references threadflo_hq.worker_jobs(id),
  kind text not null check (kind ~ '^[a-z][a-z0-9_.]{1,60}$'),
  actor text not null,
  fence bigint,
  detail jsonb not null default '{}' check (pg_column_size(detail) <= 4096)
);

-- Idempotent replay: same (actor, key) with the same fingerprint returns the stored result.
create table threadflo_hq.worker_requests (
  actor text not null,
  key text not null check (key ~ '^[A-Za-z0-9_.:-]{8,120}$'),
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  result jsonb not null,
  primary key (actor, key)
);

revoke all on all tables in schema threadflo_hq from public, anon, authenticated, service_role;
alter table threadflo_hq.worker_enrolment_codes enable row level security;
alter table threadflo_hq.worker_devices enable row level security;
alter table threadflo_hq.worker_jobs enable row level security;
alter table threadflo_hq.worker_events enable row level security;
alter table threadflo_hq.worker_requests enable row level security;
-- Only the hosted app's writer role touches these tables. Workers never get Postgres credentials.
grant select, insert, update on threadflo_hq.worker_enrolment_codes, threadflo_hq.worker_devices,
  threadflo_hq.worker_jobs to threadflo_hq_writer;
grant select, insert on threadflo_hq.worker_events, threadflo_hq.worker_requests to threadflo_hq_writer;
-- RLS policies for threadflo_hq_writer go here, mirroring 001_private_ledger.sql.

-- Claim: at most one eligible job, new fence, 90 s lease. Mirrors engine.ts `claim` and `eligibility`.
create function threadflo_hq.worker_claim(p_device text, p_token_version integer)
returns threadflo_hq.worker_jobs language plpgsql as $$
declare d threadflo_hq.worker_devices; j threadflo_hq.worker_jobs;
begin
  select * into d from threadflo_hq.worker_devices
    where id = p_device and revoked_at is null and token_version = p_token_version;
  if not found then raise exception 'device_revoked'; end if;
  if (select count(*) from threadflo_hq.worker_jobs where claim_device = p_device) >= d.max_active_claims then
    return null;
  end if;
  select * into j from threadflo_hq.worker_jobs
    where source = 'local_fixture'                     -- hosted pickup stays off until approved
      and baseline = any(d.baselines)
      and (state = 'queued' or (state = 'stalled' and stalled_reason = 'lease_lapsed'
           and stalled_device = p_device and stalled_at > clock_timestamp() - interval '10 minutes'))
    order by (state = 'stalled') desc, id
    limit 1 for update skip locked;
  if not found then return null; end if;
  update threadflo_hq.worker_jobs set state = 'claimed', fence = fence + 1, claim_device = p_device,
    lease_expires_at = clock_timestamp() + interval '90 seconds',
    stalled_device = null, stalled_at = null, stalled_reason = null, reason = null
    where id = j.id returning * into j;
  insert into threadflo_hq.worker_events(job_id, kind, actor, fence) values (j.id, 'dispatch.claimed', 'device:' || p_device, j.fence);
  return j;
end $$;

commit;
```

Not in this proposal:

- Session status and the pinned context come from the ledger snapshot when the hosted app builds the job row.
- The lease-expiry sweep, fenced reports, founder controls and delivery recording are statements in the hosted app. Each checks `fence`, `claim_device` and `lease_expires_at` the way `engine.ts` `held()` does.
- GitHub App delivery belongs to phase 2.
