begin;
-- Follows 072_observability_foundation.sql, which is already applied.
-- Tightens retention so unresolved reports keep their evidence, records each
-- cleanup attempt, and refuses overlapping runs. Issues and business audit
-- tables are not deleted.

create table if not exists public.ops_maintenance_runs (
  id uuid primary key default gen_random_uuid(),
  job text not null,
  outcome text not null check (outcome in ('success', 'failed', 'skipped')),
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists ops_maintenance_runs_time_idx
  on public.ops_maintenance_runs (created_at desc);

alter table public.ops_maintenance_runs enable row level security;
revoke all on public.ops_maintenance_runs from public, anon, authenticated;
grant select, insert, update, delete on public.ops_maintenance_runs to service_role;

create index if not exists support_issue_occurrences_event_idx
  on public.support_issue_occurrences (event_id)
  where event_id is not null;

create index if not exists support_issues_open_fingerprint_idx
  on public.support_issues (error_fingerprint)
  where status in ('open', 'investigating') and error_fingerprint is not null;

create or replace function public.ops_note_signal(
  p_fingerprint text,
  p_classification text,
  p_message text,
  p_workflow text,
  p_business uuid
) returns void
language plpgsql
security definer
set search_path = pg_catalog, public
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

  -- sharing_lock keeps an operator decision. This function never writes confirmed_shared.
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
set search_path = pg_catalog, public
as $$
declare events_deleted integer := 0;
declare errors_deleted integer := 0;
declare locked boolean := false;
begin
  if p_event_days < 7 or p_error_days < 7 then
    insert into public.ops_maintenance_runs (job, outcome, detail)
    values ('ops_prune_telemetry', 'failed', jsonb_build_object('reason', 'retention_too_short'));
    return jsonb_build_object('ok', false, 'error', 'retention_too_short');
  end if;

  locked := pg_try_advisory_lock(872072073);
  if not locked then
    insert into public.ops_maintenance_runs (job, outcome, detail)
    values ('ops_prune_telemetry', 'skipped', jsonb_build_object('reason', 'overlap'));
    return jsonb_build_object('ok', true, 'skipped', true, 'reason', 'overlap');
  end if;

  begin
    delete from public.ops_events e
    where e.occurred_at < now() - make_interval(days => p_event_days)
      and not exists (
        select 1
        from public.support_issue_occurrences o
        join public.support_issues i on i.id = o.issue_id
        where o.event_id = e.id
          and i.status in ('open', 'investigating')
      )
      and not exists (
        select 1
        from public.support_issues i
        where i.status in ('open', 'investigating')
          and i.business_id = e.business_id
          and (
            (i.correlation_id is not null and i.correlation_id = e.correlation_id)
            or (i.operation_id is not null and i.operation_id = e.operation_id)
            or (i.error_fingerprint is not null and i.error_fingerprint = e.error_fingerprint)
          )
      );
    get diagnostics events_deleted = row_count;

    delete from public.ops_errors err
    where err.occurred_at < now() - make_interval(days => p_error_days)
      and not exists (
        select 1
        from public.support_issues i
        where i.status in ('open', 'investigating')
          and i.error_fingerprint is not null
          and i.error_fingerprint = err.fingerprint
          and (err.business_id is null or i.business_id = err.business_id)
      );
    get diagnostics errors_deleted = row_count;

    delete from public.ops_maintenance_runs
    where created_at < now() - interval '180 days';

    insert into public.ops_maintenance_runs (job, outcome, detail)
    values (
      'ops_prune_telemetry',
      'success',
      jsonb_build_object('events_deleted', events_deleted, 'errors_deleted', errors_deleted)
    );
    perform pg_advisory_unlock(872072073);
    return jsonb_build_object(
      'ok', true,
      'skipped', false,
      'events_deleted', events_deleted,
      'errors_deleted', errors_deleted
    );
  exception when others then
    perform pg_advisory_unlock(872072073);
    insert into public.ops_maintenance_runs (job, outcome, detail)
    values ('ops_prune_telemetry', 'failed', jsonb_build_object('sqlstate', SQLSTATE));
    return jsonb_build_object('ok', false, 'error', 'cleanup_failed');
  end;
end;
$$;

revoke all on function public.ops_note_signal(text, text, text, text, uuid) from public, anon, authenticated;
revoke all on function public.ops_prune_telemetry(integer, integer) from public, anon, authenticated;
grant execute on function public.ops_note_signal(text, text, text, text, uuid) to service_role;
grant execute on function public.ops_prune_telemetry(integer, integer) to service_role;

notify pgrst, 'reload schema';
commit;
