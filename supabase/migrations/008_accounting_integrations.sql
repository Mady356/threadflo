-- Accounting integration infrastructure (Zoho Books first; provider-agnostic schema).
-- Satvaseekr remains operational system of record; accounting providers receive consequences.

create table if not exists accounting_connections (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  provider text not null check (provider in ('zoho_books')),
  status text not null default 'disconnected'
    check (status in ('disconnected', 'connected', 'error', 'reconnect_required')),

  provider_account_id text,
  provider_organization_id text,
  provider_organization_name text,

  api_domain text,
  accounts_server text,
  data_center text,

  encrypted_refresh_token text,
  access_token_ciphertext text,
  access_token_expires_at timestamptz,
  granted_scopes text[],

  connected_by uuid references auth.users(id) on delete set null,
  connected_at timestamptz,
  last_successful_sync_at timestamptz,
  last_error_at timestamptz,
  last_error_message text,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  unique (business_id, provider)
);

create index if not exists accounting_connections_business_idx
  on accounting_connections(business_id);

create table if not exists accounting_entity_links (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  connection_id uuid not null references accounting_connections(id) on delete cascade,

  local_entity_type text not null,
  local_entity_id text not null,

  remote_entity_type text not null,
  remote_entity_id text not null,
  remote_reference text,

  last_synced_at timestamptz,
  last_local_version text,
  last_remote_version text,
  sync_status text not null default 'synced'
    check (sync_status in ('pending', 'synced', 'failed', 'requires_review')),

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  unique (connection_id, local_entity_type, local_entity_id)
);

create index if not exists accounting_entity_links_local_idx
  on accounting_entity_links(business_id, local_entity_type, local_entity_id);

create index if not exists accounting_entity_links_remote_idx
  on accounting_entity_links(connection_id, remote_entity_type, remote_entity_id);

create table if not exists accounting_sync_events (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  connection_id uuid references accounting_connections(id) on delete set null,

  event_type text not null,
  entity_type text not null,
  entity_id text not null,

  status text not null default 'pending'
    check (status in ('pending', 'processing', 'synced', 'failed', 'requires_review')),

  attempt_count integer not null default 0,
  next_attempt_at timestamptz not null default now(),

  payload_snapshot jsonb,
  metadata jsonb,

  last_error text,
  remote_entity_id text,

  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz
);

create index if not exists accounting_sync_events_queue_idx
  on accounting_sync_events(status, next_attempt_at)
  where status in ('pending', 'failed');

create index if not exists accounting_sync_events_entity_idx
  on accounting_sync_events(business_id, entity_type, entity_id);

create table if not exists accounting_field_mappings (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  connection_id uuid not null references accounting_connections(id) on delete cascade,

  mapping_kind text not null
    check (mapping_kind in ('tax', 'account', 'location')),
  local_key text not null,
  remote_id text not null,
  remote_label text,
  metadata jsonb,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  unique (connection_id, mapping_kind, local_key)
);

create table if not exists accounting_webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  business_id uuid references businesses(id) on delete set null,
  connection_id uuid references accounting_connections(id) on delete set null,

  event_id text,
  entity_type text,
  event_type text,
  payload jsonb not null,

  received_at timestamptz not null default now(),
  processed_at timestamptz,
  status text not null default 'received'
    check (status in ('received', 'processed', 'ignored', 'rejected', 'error')),
  error text,

  unique (provider, event_id)
);

create index if not exists accounting_webhook_events_status_idx
  on accounting_webhook_events(status, received_at);

-- RLS: only owners/admins of the business may read accounting connection metadata.
-- Secrets (encrypted tokens) are never selectable via anon/authenticated policies —
-- server uses service role. Authenticated members can see non-secret status fields
-- through a limited view if needed later; for V1, all access is server-side.

alter table accounting_connections enable row level security;
alter table accounting_entity_links enable row level security;
alter table accounting_sync_events enable row level security;
alter table accounting_field_mappings enable row level security;
alter table accounting_webhook_events enable row level security;

-- No policies for authenticated role on credential tables = deny by default.
-- Service role bypasses RLS for server-side AccountingService.

create or replace function accounting_connections_touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists accounting_connections_updated_at on accounting_connections;
create trigger accounting_connections_updated_at
  before update on accounting_connections
  for each row execute function accounting_connections_touch_updated_at();

drop trigger if exists accounting_entity_links_updated_at on accounting_entity_links;
create trigger accounting_entity_links_updated_at
  before update on accounting_entity_links
  for each row execute function accounting_connections_touch_updated_at();

drop trigger if exists accounting_field_mappings_updated_at on accounting_field_mappings;
create trigger accounting_field_mappings_updated_at
  before update on accounting_field_mappings
  for each row execute function accounting_connections_touch_updated_at();
