-- Threadflo Bridge (print.threadflo.in)
--
-- Bridge connects Threadflo to printers, local computers and ERP/accounting
-- systems. It never owns business data: SKU, barcode and item identity stay in
-- Threadflo. These tables hold only device identity, hardware configuration,
-- connector configuration and the job queues the local agent consumes.
--
-- Tenant scoping: every row carries business_id -> businesses(id). Location
-- scoping uses inventory_locations(id), the same table Threadflo already uses.
-- All writes go through server routes using the service role; RLS is enabled on
-- every table, and authenticated members may only read non-secret rows of their
-- own business.

create or replace function bridge_touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Organisation settings and onboarding
-- ---------------------------------------------------------------------------

create table if not exists bridge_settings (
  business_id uuid primary key references businesses(id) on delete cascade,
  settings jsonb not null default '{}'::jsonb,
  onboarding_selection text[] not null default '{}',
  onboarding_completed_at timestamptz,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Devices (one row per paired Bridge agent install)
-- ---------------------------------------------------------------------------

create table if not exists bridge_devices (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  location_id uuid references inventory_locations(id) on delete set null,
  name text not null,
  os text not null default 'windows' check (os in ('windows', 'macos', 'linux')),
  os_version text,
  bridge_version text,
  -- sha256 of the device secret. The secret itself only ever lives in the
  -- agent's OS keychain.
  secret_hash text not null,
  token_version integer not null default 1,
  paired_by uuid references auth.users(id) on delete set null,
  paired_at timestamptz not null default now(),
  last_seen_at timestamptz,
  last_ip text,
  health jsonb not null default '{}'::jsonb,
  discovered_printers jsonb not null default '[]'::jsonb,
  discovered_at timestamptz,
  discovery_requested_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists bridge_devices_business_idx on bridge_devices(business_id) where revoked_at is null;

create table if not exists bridge_capabilities (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  device_id uuid not null references bridge_devices(id) on delete cascade,
  -- printing | barcode_printing | erp_local_http | erp_odbc | folders
  capability text not null,
  status text not null default 'available' check (status in ('available', 'unavailable', 'disabled')),
  detail jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  unique (device_id, capability)
);

-- One row per continuous online session of a device (audit + diagnostics).
create table if not exists bridge_connections (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  device_id uuid not null references bridge_devices(id) on delete cascade,
  connected_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  ip text,
  bridge_version text
);

create index if not exists bridge_connections_device_idx on bridge_connections(device_id, last_seen_at desc);

-- Short-lived single-use pairing codes. Only the hash is stored.
create table if not exists bridge_pairing_codes (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  location_id uuid references inventory_locations(id) on delete set null,
  code_hash text not null unique,
  created_by uuid references auth.users(id) on delete set null,
  expires_at timestamptz not null,
  redeemed_at timestamptz,
  device_id uuid references bridge_devices(id) on delete set null,
  failed_attempts integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists bridge_pairing_codes_business_idx on bridge_pairing_codes(business_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Printers and label templates
-- ---------------------------------------------------------------------------

create table if not exists printer_profiles (
  id text primary key,
  name text not null,
  -- zpl (Zebra) | tspl (TSC and most Indian barcode printers) | escpos (receipt) | driver (OS driver / PDF)
  language text not null check (language in ('zpl', 'tspl', 'escpos', 'driver')),
  dpi integer not null default 203,
  match_pattern text,
  created_at timestamptz not null default now()
);

insert into printer_profiles (id, name, language, dpi, match_pattern) values
  ('zebra-zpl-203', 'Zebra (ZPL, 203 dpi)', 'zpl', 203, '(?i)zebra|zd\d|gk4|gx4|zt\d'),
  ('zebra-zpl-300', 'Zebra (ZPL, 300 dpi)', 'zpl', 300, null),
  ('tsc-tspl-203', 'TSC / TSPL (203 dpi)', 'tspl', 203, '(?i)tsc|te2\d\d|ttp|tvs lp|honeywell'),
  ('escpos-80', 'Receipt printer (ESC/POS, 80 mm)', 'escpos', 203, '(?i)epson tm|tm-t|rugtek|pos-?80|thermal receipt'),
  ('driver-document', 'Document printer (system driver)', 'driver', 600, '(?i)laserjet|deskjet|canon|brother|epson l|xerox|ricoh|kyocera')
on conflict (id) do nothing;

create table if not exists printers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  location_id uuid references inventory_locations(id) on delete set null,
  device_id uuid not null references bridge_devices(id) on delete cascade,
  -- Name the operating system exposes; the agent prints to it by this name.
  system_name text not null,
  display_name text not null,
  -- labels | documents | receipts | shipping | other
  purpose text not null check (purpose in ('labels', 'documents', 'receipts', 'shipping', 'other')),
  profile_id text references printer_profiles(id),
  language text not null check (language in ('zpl', 'tspl', 'escpos', 'driver')),
  dpi integer not null default 203,
  status text not null default 'unknown' check (status in ('online', 'offline', 'error', 'unknown')),
  status_detail text,
  last_status_at timestamptz,
  archived_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists printers_device_system_name_idx
  on printers(device_id, system_name) where archived_at is null;
create index if not exists printers_business_idx on printers(business_id) where archived_at is null;

create table if not exists label_templates (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  name text not null,
  kind text not null default 'custom' check (kind in ('product', 'carton', 'price', 'custom')),
  width_mm numeric(6, 1) not null check (width_mm between 10 and 220),
  height_mm numeric(6, 1) not null check (height_mm between 10 and 300),
  gap_mm numeric(4, 1) not null default 3,
  -- Array of positioned elements (barcode, qr, text, line). See lib/bridge/labels.ts.
  elements jsonb not null default '[]'::jsonb,
  version integer not null default 1,
  archived_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists label_templates_business_idx on label_templates(business_id) where archived_at is null;

-- ---------------------------------------------------------------------------
-- Print queue
-- ---------------------------------------------------------------------------

create table if not exists print_jobs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  location_id uuid references inventory_locations(id) on delete set null,

  kind text not null default 'labels' check (kind in ('labels', 'document', 'receipt', 'test')),
  title text not null,

  requested_by uuid references auth.users(id) on delete set null,
  requested_by_name text,
  requested_from text not null default 'threadflo_web'
    check (requested_from in ('threadflo_web', 'threadflo_mobile', 'bridge_web', 'api', 'system')),

  printer_id uuid not null references printers(id) on delete restrict,
  template_id uuid references label_templates(id) on delete set null,
  -- Template as it was when the job was created, so later edits never change a queued job.
  template_snapshot jsonb,

  entity_type text,
  entity_id text,

  -- Resolved label rows from Threadflo: [{ copies, fields: { sku, barcode, item_name, ... } }].
  -- Threadflo owns these values; Bridge only renders them.
  payload jsonb not null default '[]'::jsonb,
  quantity integer not null check (quantity > 0 and quantity <= 20000),
  labels_printed integer not null default 0 check (labels_printed >= 0),

  status text not null default 'queued'
    check (status in ('held', 'queued', 'claimed', 'printing', 'completed', 'failed', 'cancelled')),
  held_reason text,

  -- Caller supplied. A repeated request with the same key returns the existing job.
  idempotency_key text,

  claimed_by_device_id uuid references bridge_devices(id) on delete set null,
  claimed_at timestamptz,
  lease_expires_at timestamptz,
  attempt_count integer not null default 0,
  started_at timestamptz,
  completed_at timestamptz,

  error_code text,
  error_message text,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists print_jobs_idempotency_idx
  on print_jobs(business_id, idempotency_key) where idempotency_key is not null;
create index if not exists print_jobs_queue_idx
  on print_jobs(printer_id, created_at) where status = 'queued';
create index if not exists print_jobs_lease_idx
  on print_jobs(lease_expires_at) where status in ('claimed', 'printing');
create index if not exists print_jobs_business_recent_idx on print_jobs(business_id, created_at desc);

create table if not exists print_job_attempts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  job_id uuid not null references print_jobs(id) on delete cascade,
  device_id uuid references bridge_devices(id) on delete set null,
  attempt_no integer not null,
  -- What this attempt was asked to print (all labels, or only the remainder after an interruption).
  labels_from integer not null default 0,
  labels_printed integer not null default 0,
  status text not null default 'claimed'
    check (status in ('claimed', 'printing', 'completed', 'failed', 'abandoned')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  error_code text,
  error_detail text,
  unique (job_id, attempt_no)
);

-- ---------------------------------------------------------------------------
-- ERP / accounting connections (many per business, one primary)
-- ---------------------------------------------------------------------------

create table if not exists erp_connections (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  provider text not null,
  display_name text not null,
  is_primary boolean not null default false,
  status text not null default 'pending_setup'
    check (status in ('pending_setup', 'checking', 'connected', 'needs_attention', 'disconnected')),
  -- bridge_local_http | bridge_odbc | bridge_files | vendor_api | custom
  connection_mode text not null,
  -- Bridge device that executes work for this connection (null for cloud connectors).
  device_id uuid references bridge_devices(id) on delete set null,
  -- Non-secret configuration (port, company name, server, database, folders).
  config jsonb not null default '{}'::jsonb,
  -- Connector-specific credentials, AES-256-GCM encrypted. Never returned to clients.
  secret_ciphertext text,
  last_sync_at timestamptz,
  last_health_at timestamptz,
  last_error_code text,
  last_error_message text,
  created_by uuid references auth.users(id) on delete set null,
  disconnected_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists erp_connections_one_primary_idx
  on erp_connections(business_id) where is_primary and disconnected_at is null;
create index if not exists erp_connections_business_idx on erp_connections(business_id) where disconnected_at is null;

create table if not exists erp_capabilities (
  connection_id uuid not null references erp_connections(id) on delete cascade,
  business_id uuid not null references businesses(id) on delete cascade,
  capability text not null,
  supported boolean not null default false,
  primary key (connection_id, capability)
);

create table if not exists erp_mappings (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  connection_id uuid not null references erp_connections(id) on delete cascade,
  kind text not null check (kind in (
    'sales_ledger', 'purchase_ledger', 'gst_ledger', 'customer_account', 'supplier_account', 'inventory_location'
  )),
  local_key text not null default 'default',
  remote_value text not null,
  remote_label text,
  updated_at timestamptz not null default now(),
  unique (connection_id, kind, local_key)
);

-- ---------------------------------------------------------------------------
-- Sync queue (ERP push/pull, imports, exports, connection checks)
-- ---------------------------------------------------------------------------

create table if not exists sync_jobs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  connection_id uuid references erp_connections(id) on delete cascade,
  device_id uuid references bridge_devices(id) on delete set null,

  category text not null check (category in ('erp', 'import', 'export')),
  operation text not null,
  direction text not null check (direction in ('push', 'pull', 'check')),
  title text not null,
  entity_type text,
  entity_id text,

  -- Transport-level instruction for the agent (e.g. a Tally XML envelope). The
  -- agent executes it without interpreting business meaning.
  request jsonb not null default '{}'::jsonb,
  result jsonb,
  -- True when re-running cannot create a duplicate in the ERP (checks, reads).
  is_idempotent boolean not null default false,

  status text not null default 'queued'
    check (status in ('queued', 'running', 'completed', 'failed', 'paused', 'cancelled')),
  idempotency_key text,
  attempt_count integer not null default 0,
  max_attempts integer not null default 3,
  next_attempt_at timestamptz not null default now(),

  claimed_by_device_id uuid references bridge_devices(id) on delete set null,
  claimed_at timestamptz,
  lease_expires_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,

  error_code text,
  error_message text,
  error_detail text,

  requested_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists sync_jobs_idempotency_idx
  on sync_jobs(business_id, idempotency_key) where idempotency_key is not null;
create index if not exists sync_jobs_queue_idx
  on sync_jobs(device_id, next_attempt_at) where status = 'queued';
create index if not exists sync_jobs_business_recent_idx on sync_jobs(business_id, created_at desc);

create table if not exists sync_attempts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  job_id uuid not null references sync_jobs(id) on delete cascade,
  device_id uuid references bridge_devices(id) on delete set null,
  attempt_no integer not null,
  status text not null default 'running' check (status in ('running', 'completed', 'failed', 'abandoned')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  error_code text,
  error_detail text,
  unique (job_id, attempt_no)
);

create table if not exists sync_cursors (
  connection_id uuid not null references erp_connections(id) on delete cascade,
  business_id uuid not null references businesses(id) on delete cascade,
  stream text not null,
  cursor text,
  updated_at timestamptz not null default now(),
  primary key (connection_id, stream)
);

-- ---------------------------------------------------------------------------
-- Logs and audit
-- ---------------------------------------------------------------------------

create table if not exists connector_logs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  connection_id uuid references erp_connections(id) on delete cascade,
  device_id uuid references bridge_devices(id) on delete set null,
  level text not null default 'info' check (level in ('debug', 'info', 'warn', 'error')),
  event text not null,
  message text not null,
  detail jsonb,
  created_at timestamptz not null default now()
);

create index if not exists connector_logs_connection_idx on connector_logs(connection_id, created_at desc);

-- Human-readable activity feed and security audit trail in one place.
create table if not exists bridge_events (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  kind text not null,
  title text not null,
  tone text not null default 'neutral' check (tone in ('neutral', 'healthy', 'watch', 'urgent')),
  audit boolean not null default false,
  actor_user_id uuid references auth.users(id) on delete set null,
  device_id uuid references bridge_devices(id) on delete set null,
  ref_type text,
  ref_id text,
  detail jsonb,
  created_at timestamptz not null default now()
);

create index if not exists bridge_events_business_idx on bridge_events(business_id, created_at desc);

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array['bridge_settings', 'bridge_devices', 'printers', 'label_templates', 'print_jobs', 'erp_connections', 'sync_jobs']
  loop
    execute format('drop trigger if exists %I on %I', t || '_touch', t);
    execute format('create trigger %I before update on %I for each row execute function bridge_touch_updated_at()', t || '_touch', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Atomic job claiming
--
-- Two Bridge devices can never hold the same job: claims run under
-- FOR UPDATE SKIP LOCKED and a job is only claimable by the device its printer
-- (print jobs) or connection (sync jobs) is attached to. attempt_count doubles
-- as a fencing token: progress and result reports must quote it.
-- ---------------------------------------------------------------------------

-- Expired leases. A print job that never started printing is safe to requeue.
-- A job that may have printed some labels is failed as "interrupted" so a person
-- chooses between printing the remainder or everything again — never silently
-- duplicated.
create or replace function bridge_release_expired_print_leases(p_business_id uuid)
returns integer language plpgsql as $$
declare affected integer;
begin
  with expired as (
    select id, status, labels_printed, attempt_count
    from print_jobs
    where business_id = p_business_id
      and status in ('claimed', 'printing')
      and lease_expires_at < now()
    for update skip locked
  ), updated as (
    update print_jobs j set
      status = case when e.status = 'claimed' and e.labels_printed = 0 then 'queued' else 'failed' end,
      error_code = case when e.status = 'claimed' and e.labels_printed = 0 then null else 'interrupted' end,
      error_message = case when e.status = 'claimed' and e.labels_printed = 0 then null
        else 'Printing stopped before every label was printed.' end,
      claimed_by_device_id = case when e.status = 'claimed' and e.labels_printed = 0 then null else j.claimed_by_device_id end,
      lease_expires_at = null
    from expired e
    where j.id = e.id
    returning j.id, e.attempt_count
  )
  update print_job_attempts a set status = 'abandoned', finished_at = now()
  from updated u
  where a.job_id = u.id and a.attempt_no = u.attempt_count and a.status in ('claimed', 'printing');
  get diagnostics affected = row_count;
  return affected;
end;
$$;

create or replace function bridge_claim_print_jobs(
  p_business_id uuid,
  p_device_id uuid,
  p_limit integer default 5,
  p_lease_seconds integer default 120
)
returns setof print_jobs language plpgsql as $$
begin
  perform bridge_release_expired_print_leases(p_business_id);

  return query
  with candidates as (
    select j.id
    from print_jobs j
    join printers p on p.id = j.printer_id
    where j.business_id = p_business_id
      and j.status = 'queued'
      and p.business_id = p_business_id
      and p.device_id = p_device_id
      and p.archived_at is null
      and exists (
        select 1 from bridge_devices d
        where d.id = p_device_id and d.business_id = p_business_id and d.revoked_at is null
      )
    order by case when j.kind = 'test' then 0 else 1 end, j.created_at
    for update of j skip locked
    limit greatest(1, least(p_limit, 25))
  ), claimed as (
    update print_jobs j set
      status = 'claimed',
      claimed_by_device_id = p_device_id,
      claimed_at = now(),
      lease_expires_at = now() + make_interval(secs => p_lease_seconds),
      attempt_count = j.attempt_count + 1,
      error_code = null,
      error_message = null
    from candidates c
    where j.id = c.id
    returning j.*
  ), attempts as (
    insert into print_job_attempts (business_id, job_id, device_id, attempt_no, labels_from)
    select business_id, id, p_device_id, attempt_count, labels_printed from claimed
    returning job_id
  )
  select c.* from claimed c;
end;
$$;

create or replace function bridge_claim_sync_jobs(
  p_business_id uuid,
  p_device_id uuid,
  p_limit integer default 5,
  p_lease_seconds integer default 180
)
returns setof sync_jobs language plpgsql as $$
begin
  -- Expired sync leases: reads and checks are requeued; writes are failed as
  -- "interrupted" because the ERP may already have accepted them.
  update sync_jobs set
    status = case when is_idempotent then 'queued' else 'failed' end,
    error_code = case when is_idempotent then null else 'interrupted' end,
    error_message = case when is_idempotent then null
      else 'The connection dropped while this was being sent. Check the ERP before retrying.' end,
    lease_expires_at = null
  where business_id = p_business_id
    and status = 'running'
    and lease_expires_at < now();

  return query
  with candidates as (
    select s.id
    from sync_jobs s
    where s.business_id = p_business_id
      and s.device_id = p_device_id
      and s.status = 'queued'
      and s.next_attempt_at <= now()
      and exists (
        select 1 from bridge_devices d
        where d.id = p_device_id and d.business_id = p_business_id and d.revoked_at is null
      )
    order by case when s.direction = 'check' then 0 else 1 end, s.next_attempt_at, s.created_at
    for update of s skip locked
    limit greatest(1, least(p_limit, 25))
  ), claimed as (
    update sync_jobs s set
      status = 'running',
      claimed_by_device_id = p_device_id,
      claimed_at = now(),
      started_at = coalesce(s.started_at, now()),
      lease_expires_at = now() + make_interval(secs => p_lease_seconds),
      attempt_count = s.attempt_count + 1
    from candidates c
    where s.id = c.id
    returning s.*
  ), attempts as (
    insert into sync_attempts (business_id, job_id, device_id, attempt_no)
    select business_id, id, p_device_id, attempt_count from claimed
    returning job_id
  )
  select c.* from claimed c;
end;
$$;

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

create or replace function bridge_is_member(p_business_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from user_profiles up where up.business_id = p_business_id and up.user_id = auth.uid()
  );
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'bridge_settings', 'bridge_devices', 'bridge_capabilities', 'bridge_connections', 'bridge_pairing_codes',
    'printers', 'label_templates', 'print_jobs', 'print_job_attempts',
    'erp_connections', 'erp_capabilities', 'erp_mappings',
    'sync_jobs', 'sync_attempts', 'sync_cursors', 'connector_logs', 'bridge_events'
  ]
  loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on table %I from anon', t);
  end loop;

  -- Read-only member access to rows without secrets. bridge_devices
  -- (secret_hash), bridge_pairing_codes and erp_connections (secret_ciphertext)
  -- have no policy: they are reachable only through server routes.
  foreach t in array array[
    'bridge_settings', 'bridge_capabilities', 'printers', 'label_templates', 'print_jobs', 'print_job_attempts',
    'erp_capabilities', 'erp_mappings', 'sync_jobs', 'sync_attempts', 'bridge_events'
  ]
  loop
    execute format('drop policy if exists %I on %I', t || '_member_read', t);
    execute format('create policy %I on %I for select to authenticated using (bridge_is_member(business_id))', t || '_member_read', t);
    execute format('grant select on table %I to authenticated', t);
  end loop;
end;
$$;

alter table printer_profiles enable row level security;
drop policy if exists printer_profiles_read on printer_profiles;
create policy printer_profiles_read on printer_profiles for select to authenticated using (true);
grant select on table printer_profiles to authenticated;
