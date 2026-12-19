begin;

create function public.complete_accounting_sync_attempt(
  p_event_id uuid, p_business_id uuid, p_attempt_number integer, p_status text,
  p_remote_entity_id text, p_error text, p_next_attempt_at timestamptz, p_uncertain boolean
)
returns boolean
language sql
security invoker
set search_path = ''
as $$
  with completed as (
    update public.accounting_sync_events as event
    set status = p_status,
        remote_entity_id = p_remote_entity_id,
        last_error = p_error,
        next_attempt_at = coalesce(p_next_attempt_at, now()),
        completed_at = case when p_status in ('synced', 'requires_review', 'dead_letter') then now() end
    where event.id = p_event_id and event.business_id = p_business_id
      and event.attempt_count = p_attempt_number and event.status = 'processing'
      and p_status in ('synced', 'failed', 'requires_review', 'dead_letter')
    returning event.id, event.business_id, event.attempt_count, event.status, event.started_at
  ), history as (
    insert into public.accounting_sync_attempts (
      event_id, business_id, attempt_number, status, error, remote_entity_id, uncertain, started_at, finished_at
    )
    select id, business_id, attempt_count, status, p_error, p_remote_entity_id,
           coalesce(p_uncertain, false), coalesce(started_at, now()), now()
    from completed
    returning id
  )
  select exists (select 1 from history)
$$;

create function public.recover_stale_accounting_sync_attempts(p_started_before timestamptz, p_business_id uuid)
returns void
language sql
security invoker
set search_path = ''
as $$
  with stale as (
    update public.accounting_sync_events as event
    set status = case
          when event.event_type in ('SALES_INVOICE_POST', 'PURCHASE_BILL_POST', 'SALES_RETURN_POST', 'PURCHASE_RETURN_POST')
          then 'requires_review' else 'failed' end,
        last_error = 'Worker stopped before acknowledgement. Reconcile any remote financial document before retrying.',
        next_attempt_at = now(),
        completed_at = case
          when event.event_type in ('SALES_INVOICE_POST', 'PURCHASE_BILL_POST', 'SALES_RETURN_POST', 'PURCHASE_RETURN_POST')
          then now() end
    where event.status = 'processing' and event.started_at < p_started_before
      and (p_business_id is null or event.business_id = p_business_id)
    returning event.id, event.business_id, event.attempt_count, event.status,
              event.last_error, event.remote_entity_id, event.started_at
  )
  insert into public.accounting_sync_attempts (
    event_id, business_id, attempt_number, status, error, remote_entity_id, uncertain, started_at, finished_at
  )
  select id, business_id, attempt_count, status, last_error, remote_entity_id, true, started_at, now()
  from stale
$$;

revoke execute on function public.complete_accounting_sync_attempt(uuid, uuid, integer, text, text, text, timestamptz, boolean)
  from public, anon, authenticated;
revoke execute on function public.recover_stale_accounting_sync_attempts(timestamptz, uuid)
  from public, anon, authenticated;
grant execute on function public.complete_accounting_sync_attempt(uuid, uuid, integer, text, text, text, timestamptz, boolean)
  to service_role;
grant execute on function public.recover_stale_accounting_sync_attempts(timestamptz, uuid)
  to service_role;

commit;
