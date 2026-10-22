begin;
-- Diagnostics and in-app reports.
-- activity_log / raw_data_events remain the business audit.
-- operational_mutation_log remains the posted-operation failure log.
-- Writes go through the service role. Tenant policies cover a later grant.
-- Stack traces are not granted to authenticated users.
-- Number 071 leaves 070 for the in-progress bridge guided-setup migration.

create table if not exists public.ops_events (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null,
  actor_user_id uuid,
  occurred_at timestamptz not null default now(),
  workflow text not null,
  request_id text,
  correlation_id text,
  operation_id text,
  entity_type text,
  entity_id text,
  status text not null check (status in ('started', 'success', 'failure', 'recovered')),
  error_code text,
  error_fingerprint text,
  app_version text,
  device_category text check (device_category is null or device_category in ('desktop', 'mobile', 'unknown')),
  metadata jsonb not null default '{}'::jsonb,
  idempotency_key text
);

create unique index if not exists ops_events_idempotency_uidx
  on public.ops_events (business_id, idempotency_key)
  where idempotency_key is not null;
create index if not exists ops_events_business_time_idx
  on public.ops_events (business_id, occurred_at desc);
create index if not exists ops_events_time_idx
  on public.ops_events (occurred_at desc);

create table if not exists public.ops_errors (
  id uuid primary key default gen_random_uuid(),
  business_id uuid references public.businesses(id) on delete cascade,
  fingerprint text not null,
  classification text not null,
  message text not null,
  stack text,
  request_id text,
  correlation_id text,
  operation_id text,
  workflow text,
  app_version text,
  source text not null check (source in ('frontend', 'api', 'worker', 'integration')),
  retry_count integer,
  retry_exhausted boolean,
  occurred_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb
);

create index if not exists ops_errors_time_idx on public.ops_errors (occurred_at desc);
create index if not exists ops_errors_fingerprint_idx on public.ops_errors (fingerprint, occurred_at desc);

create table if not exists public.support_issues (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  reporter_user_id uuid not null,
  description text not null check (char_length(description) between 1 and 2000),
  module text not null check (module in ('purchase', 'sales', 'production', 'inventory', 'invoice', 'search', 'other')),
  route text,
  app_version text,
  device_category text check (device_category is null or device_category in ('desktop', 'mobile', 'unknown')),
  status text not null default 'open' check (status in ('open', 'investigating', 'resolved', 'closed')),
  severity text not null default 'normal' check (severity in ('low', 'normal', 'high')),
  operation_id text,
  error_fingerprint text,
  correlation_id text,
  resolution text check (resolution is null or char_length(resolution) <= 2000),
  client_submission_id text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, client_submission_id)
);

create index if not exists support_issues_business_time_idx
  on public.support_issues (business_id, created_at desc);
create index if not exists support_issues_status_idx
  on public.support_issues (status, created_at desc);
create index if not exists support_issues_fingerprint_idx
  on public.support_issues (business_id, error_fingerprint)
  where error_fingerprint is not null;

create table if not exists public.support_issue_occurrences (
  id uuid primary key default gen_random_uuid(),
  issue_id uuid not null references public.support_issues(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  kind text not null check (kind in ('user_report', 'repeated')),
  route text,
  app_version text,
  device_category text,
  correlation_id text,
  error_fingerprint text,
  event_id uuid references public.ops_events(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists support_issue_occurrences_issue_idx
  on public.support_issue_occurrences (issue_id, created_at desc);

create table if not exists public.ops_issue_signals (
  fingerprint text primary key,
  classification text not null,
  sanitized_message text,
  workflow text,
  occurrence_count integer not null default 1,
  business_count integer not null default 0,
  sharing text not null default 'individual' check (sharing in ('individual', 'suspected_shared', 'confirmed_shared')),
  sharing_lock boolean not null default false,
  resolution_note text,
  updated_at timestamptz not null default now()
);

create table if not exists public.ops_signal_tenants (
  fingerprint text not null references public.ops_issue_signals(fingerprint) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  first_seen timestamptz not null default now(),
  primary key (fingerprint, business_id)
);

create table if not exists public.ops_agent_records (
  id uuid primary key default gen_random_uuid(),
  interface_version integer not null default 1,
  business_id uuid references public.businesses(id) on delete cascade,
  issue_id uuid references public.support_issues(id) on delete set null,
  agent_role text not null check (agent_role in ('helper', 'investigation', 'engineering', 'verification', 'product')),
  kind text not null check (kind in ('diagnosis', 'decision', 'approved_action', 'outcome')),
  summary text not null check (char_length(summary) between 1 and 500),
  body jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists ops_agent_records_issue_idx
  on public.ops_agent_records (issue_id, created_at desc);

alter table public.ops_events enable row level security;
alter table public.ops_errors enable row level security;
alter table public.support_issues enable row level security;
alter table public.support_issue_occurrences enable row level security;
alter table public.ops_issue_signals enable row level security;
alter table public.ops_signal_tenants enable row level security;
alter table public.ops_agent_records enable row level security;

drop policy if exists support_issues_select on public.support_issues;
create policy support_issues_select on public.support_issues
  for select to authenticated
  using (business_id in (select public.current_auth_business_ids()));

drop policy if exists support_issue_occurrences_select on public.support_issue_occurrences;
create policy support_issue_occurrences_select on public.support_issue_occurrences
  for select to authenticated
  using (business_id in (select public.current_auth_business_ids()));

revoke all on public.ops_events from public, anon, authenticated;
revoke all on public.ops_errors from public, anon, authenticated;
revoke all on public.support_issues from public, anon, authenticated;
revoke all on public.support_issue_occurrences from public, anon, authenticated;
revoke all on public.ops_issue_signals from public, anon, authenticated;
revoke all on public.ops_signal_tenants from public, anon, authenticated;
revoke all on public.ops_agent_records from public, anon, authenticated;

grant select on public.support_issues to authenticated;
grant select on public.support_issue_occurrences to authenticated;
grant select, insert, update, delete on public.ops_events to service_role;
grant select, insert, update, delete on public.ops_errors to service_role;
grant select, insert, update, delete on public.support_issues to service_role;
grant select, insert, update, delete on public.support_issue_occurrences to service_role;
grant select, insert, update, delete on public.ops_issue_signals to service_role;
grant select, insert, update, delete on public.ops_signal_tenants to service_role;
grant select, insert, update, delete on public.ops_agent_records to service_role;

create or replace function public.ops_note_signal(
  p_fingerprint text,
  p_classification text,
  p_message text,
  p_workflow text,
  p_business uuid
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare tenant_count integer;
begin
  if p_fingerprint is null or char_length(p_fingerprint) < 8 then
    return;
  end if;
  insert into public.ops_issue_signals as s (
    fingerprint, classification, sanitized_message, workflow, occurrence_count, business_count, sharing
  ) values (
    p_fingerprint,
    left(coalesce(p_classification, 'unexpected'), 80),
    left(coalesce(p_message, ''), 180),
    left(coalesce(p_workflow, 'system'), 40),
    1, 0, 'individual'
  )
  on conflict (fingerprint) do update set
    occurrence_count = s.occurrence_count + 1,
    sanitized_message = coalesce(s.sanitized_message, excluded.sanitized_message),
    updated_at = now();

  if p_business is not null then
    insert into public.ops_signal_tenants (fingerprint, business_id)
    values (p_fingerprint, p_business)
    on conflict do nothing;
  end if;

  select count(*)::integer into tenant_count
  from public.ops_signal_tenants where fingerprint = p_fingerprint;

  update public.ops_issue_signals set
    business_count = tenant_count,
    sharing = case
      when sharing_lock then sharing
      when tenant_count >= 2 then 'suspected_shared'
      else 'individual'
    end,
    updated_at = now()
  where fingerprint = p_fingerprint;
end;
$$;

create or replace function public.ops_prune_telemetry(
  p_event_days integer default 90,
  p_error_days integer default 45
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare events_deleted integer;
declare errors_deleted integer;
begin
  if p_event_days < 7 or p_error_days < 7 then
    raise exception 'retention_too_short';
  end if;
  delete from public.ops_events e
  where e.occurred_at < now() - make_interval(days => p_event_days)
    and not exists (
      select 1 from public.support_issue_occurrences o where o.event_id = e.id
    );
  get diagnostics events_deleted = row_count;
  delete from public.ops_errors
  where occurred_at < now() - make_interval(days => p_error_days);
  get diagnostics errors_deleted = row_count;
  return jsonb_build_object('events_deleted', events_deleted, 'errors_deleted', errors_deleted);
end;
$$;

revoke all on function public.ops_note_signal(text, text, text, text, uuid) from public, anon, authenticated;
revoke all on function public.ops_prune_telemetry(integer, integer) from public, anon, authenticated;
grant execute on function public.ops_note_signal(text, text, text, text, uuid) to service_role;
grant execute on function public.ops_prune_telemetry(integer, integer) to service_role;

notify pgrst, 'reload schema';
commit;
