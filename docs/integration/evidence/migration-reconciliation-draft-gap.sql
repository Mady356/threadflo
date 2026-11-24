-- DRAFT LOCAL-TEST-ONLY historical gap patch; not a versioned migration; requires target data preflight and owner approval.
begin;
do $$ begin
   if exists(select 1 from public.accounting_sync_events where entity_id is not null and status in ('pending','processing','failed','requires_review','awaiting_connection') group by business_id,event_type,entity_id having count(*)>1) then raise exception 'historical_gap_accounting_duplicates_require_review'; end if;
   if exists(select 1 from public.intelligence_training_examples where claim_id is not null and dataset_version is not null group by business_id,claim_id,dataset_version,split having count(*)>1) then raise exception 'historical_gap_training_duplicates_require_review'; end if;
  end $$;
-- Durable accounting outbox.
-- A finalized operational consequence written to accounting_transactions
-- also writes accounting_sync_events in the same database transaction.
-- Provider downtime never rolls the operational row back.
-- Demo businesses are skipped. Godown and job movements are not inserted
-- into accounting_transactions, so they do not create vouchers.

alter table accounting_connections drop constraint if exists accounting_connections_provider_check;
alter table accounting_connections
  add constraint accounting_connections_provider_check
  check (provider in ('zoho_books', 'tally_prime'));

alter table accounting_connections
  add column if not exists is_primary boolean not null default false;

create unique index if not exists accounting_connections_one_primary_idx
  on accounting_connections (business_id)
  where is_primary;

alter table accounting_sync_events drop constraint if exists accounting_sync_events_status_check;
alter table accounting_sync_events
  add constraint accounting_sync_events_status_check
  check (status in (
    'pending',
    'processing',
    'synced',
    'failed',
    'requires_review',
    'awaiting_connection',
    'dead_letter'
  ));

create unique index if not exists accounting_sync_events_open_uidx
  on accounting_sync_events (business_id, event_type, entity_id)
  where status in ('pending', 'processing', 'failed', 'requires_review', 'awaiting_connection');

create table if not exists accounting_sync_attempts (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references accounting_sync_events(id) on delete cascade,
  business_id uuid not null references businesses(id) on delete cascade,
  attempt_number integer not null,
  status text not null,
  error text,
  remote_entity_id text,
  uncertain boolean not null default false,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create index if not exists accounting_sync_attempts_event_idx
  on accounting_sync_attempts (event_id, attempt_number);

create table if not exists accounting_posting_policies (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  policy_key text not null,
  requires_approval boolean not null default true,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  unique (business_id, policy_key)
);

create table if not exists accounting_financial_cache (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  connection_id uuid references accounting_connections(id) on delete set null,
  provider text not null,
  organization_id text,
  remote_id text not null,
  remote_type text not null,
  source_updated_at timestamptz,
  retrieved_at timestamptz not null default now(),
  source_hash text,
  currency text,
  basis text,
  period_start date,
  period_end date,
  normalized jsonb not null,
  reconciliation_status text not null default 'unreviewed'
    check (reconciliation_status in ('unreviewed', 'matched', 'conflict', 'ignored')),
  unique (business_id, provider, remote_type, remote_id)
);

create index if not exists accounting_financial_cache_business_idx
  on accounting_financial_cache (business_id, remote_type, retrieved_at desc);

create table if not exists accounting_bridge_devices (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  provider text not null default 'tally_prime'
    check (provider in ('tally_prime')),
  device_label text,
  company_name text,
  paired_at timestamptz,
  revoked_at timestamptz,
  last_seen_at timestamptz,
  created_at timestamptz not null default now()
);

alter table accounting_sync_attempts enable row level security;
alter table accounting_posting_policies enable row level security;
alter table accounting_financial_cache enable row level security;
alter table accounting_bridge_devices enable row level security;

create or replace function public.accounting_outbox_from_transaction()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_demo boolean;
  v_business uuid;
  v_connection uuid;
  v_connected integer;
  v_entity_type text;
  v_event_type text;
  v_status text;
begin
  if new.related_entity_id is null or new.business_group_id is null then
    return new;
  end if;

  v_entity_type := case new.related_entity_type
    when 'sale_entry' then 'sales_invoice'
    when 'purchase_entry' then 'purchase_entry'
    when 'sales_return' then 'sales_return'
    when 'purchase_return' then 'purchase_return'
    else null
  end;
  if v_entity_type is null then
    return new;
  end if;

  v_event_type := case v_entity_type
    when 'sales_invoice' then 'SALES_INVOICE_POST'
    when 'purchase_entry' then 'PURCHASE_BILL_POST'
    when 'sales_return' then 'SALES_RETURN_POST'
    when 'purchase_return' then 'PURCHASE_RETURN_POST'
    else null
  end;

  select bg.is_demo, bg.auth_business_id
    into v_demo, v_business
  from business_groups bg
  where bg.id = new.business_group_id;

  if coalesce(v_demo, false) or v_business is null then
    return new;
  end if;

  select c.id into v_connection
  from accounting_connections c
  where c.business_id = v_business
    and c.status = 'connected'
    and c.provider_organization_id is not null
    and c.is_primary = true
  limit 1;

  select count(*) into v_connected
  from accounting_connections c
  where c.business_id = v_business
    and c.status = 'connected'
    and c.provider_organization_id is not null;

  if v_connection is not null then
    v_status := 'pending';
  elsif v_connected = 1 then
    select c.id into v_connection
    from accounting_connections c
    where c.business_id = v_business
      and c.status = 'connected'
      and c.provider_organization_id is not null
    limit 1;
    v_status := 'pending';
  elsif v_connected > 1 then
    v_status := 'requires_review';
  else
    v_status := 'awaiting_connection';
  end if;

  insert into accounting_sync_events (
    business_id,
    connection_id,
    event_type,
    entity_type,
    entity_id,
    status,
    payload_snapshot,
    metadata
  ) values (
    v_business,
    v_connection,
    v_event_type,
    v_entity_type,
    new.related_entity_id::text,
    v_status,
    jsonb_build_object(
      'id', new.related_entity_id,
      'amount', new.amount,
      'transactionDate', new.transaction_date,
      'transactionType', new.transaction_type,
      'source', 'accounting_transactions'
    ),
    jsonb_build_object(
      'accounting_transaction_id', new.id,
      'origin', 'trigger'
    )
  )
  on conflict (business_id, event_type, entity_id)
    where status in ('pending', 'processing', 'failed', 'requires_review', 'awaiting_connection')
  do nothing;

  return new;
end;
$$;

drop trigger if exists accounting_transactions_outbox on accounting_transactions;
create trigger accounting_transactions_outbox
  after insert on accounting_transactions
  for each row execute function public.accounting_outbox_from_transaction();

revoke all on function public.accounting_outbox_from_transaction() from public;

create unique index if not exists intelligence_training_example_version_idx on public.intelligence_training_examples (business_id,claim_id,dataset_version,split) where claim_id is not null and dataset_version is not null;
alter table public.intelligence_training_examples alter column data_use set default 'withheld';
commit;
