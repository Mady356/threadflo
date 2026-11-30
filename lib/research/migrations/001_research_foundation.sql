-- Threadflo integration research store, v1.
-- Applies ONLY to the dedicated research database named by RESEARCH_DATABASE_URL.
-- It is deliberately not part of supabase/migrations: research evidence never shares
-- a database with operational stock, sales, purchase or accounting records.

create schema if not exists research;

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'research_app') then create role research_app nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'research_worker') then create role research_worker nologin; end if;
end $$;
grant research_app to research_worker;
revoke all on schema research from public;
grant usage on schema research to research_app;

-- Marker checked by the application before every pool is used (see lib/research/db.ts).
create table research.store_meta(key text primary key, value text not null);
insert into research.store_meta values ('store', 'threadflo_research'), ('schema_version', '1');

create table research.researchers(
  id uuid primary key default gen_random_uuid(),
  external_user_id text not null unique,
  display_name text not null,
  disabled_at timestamptz,
  created_at timestamptz not null default now()
);

create table research.tenants(
  id uuid primary key default gen_random_uuid(),
  label text not null,
  operational_business_id text,
  consent_reference text not null check (length(consent_reference) > 0),
  consent_recorded_at timestamptz not null,
  retention_until date,
  created_at timestamptz not null default now()
);

create table research.grants(
  id uuid primary key default gen_random_uuid(),
  researcher_id uuid not null references research.researchers(id) on delete cascade,
  tenant_id uuid not null references research.tenants(id) on delete cascade,
  scopes text[] not null check (scopes <@ array['read','import','export','sensitive','manage','delete']::text[] and cardinality(scopes) > 0),
  granted_by text not null,
  reason text not null,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  unique (researcher_id, tenant_id)
);

create function research.actor() returns uuid language sql stable as
$$ select nullif(current_setting('research.actor', true), '')::uuid $$;

-- Deny by default: a scope exists only through an explicit, unexpired, unrevoked grant.
create function research.can(t uuid, s text) returns boolean
language sql stable security definer set search_path = research, pg_temp as $$
  select exists(
    select 1 from research.grants g join research.researchers r on r.id = g.researcher_id
    where g.tenant_id = t and g.researcher_id = research.actor() and r.disabled_at is null
      and g.revoked_at is null and (g.expires_at is null or g.expires_at > now()) and s = any(g.scopes))
$$;

create table research.connections(
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references research.tenants(id) on delete cascade,
  provider text not null,
  adapter_version text not null,
  contract_version text not null,
  external_account_id text not null,
  display_name text not null,
  auth_method text not null,
  granted_permissions text[] not null default '{}',
  status text not null default 'active' check (status in ('active','authorization_required','disconnected','revoked')),
  status_reason text,
  credential_ciphertext text,
  credential_expires_at timestamptz,
  account_metadata jsonb not null default '{}',
  last_validated_at timestamptz,
  last_success_at timestamptz,
  disconnected_at timestamptz,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, provider, external_account_id)
);

create table research.oauth_states(
  state_hash text primary key,
  tenant_id uuid not null references research.tenants(id) on delete cascade,
  provider text not null,
  researcher_id uuid not null,
  verifier_ciphertext text,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create table research.datasets(
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references research.tenants(id) on delete cascade,
  connection_id uuid not null references research.connections(id) on delete cascade,
  dataset_key text not null,
  descriptor jsonb not null,
  sync_token jsonb,
  last_run_id uuid,
  last_complete_run_id uuid,
  last_complete_at timestamptz,
  created_at timestamptz not null default now(),
  unique (connection_id, dataset_key)
);

create table research.import_runs(
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references research.tenants(id) on delete cascade,
  connection_id uuid not null references research.connections(id) on delete cascade,
  dataset_id uuid not null references research.datasets(id) on delete cascade,
  mode text not null check (mode in ('full','incremental','range','single','file')),
  params jsonb not null default '{}',
  status text not null default 'queued' check (status in ('queued','running','completed','partially_completed','failed','interrupted','cancelled','authorization_required')),
  attempt int not null default 0,
  max_attempts int not null default 5,
  next_attempt_at timestamptz not null default now(),
  lease_owner text,
  lease_token uuid,
  lease_expires_at timestamptz,
  heartbeat_at timestamptz,
  expected_count bigint,
  retrieved_count bigint not null default 0,
  distinct_count bigint not null default 0,
  pages bigint not null default 0,
  versions_created bigint not null default 0,
  issues jsonb not null default '[]',
  error text,
  cancel_requested boolean not null default false,
  requested_by uuid not null,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
-- One live collection per dataset; prevents two workers or two clicks from racing a dataset.
create unique index import_runs_one_live on research.import_runs(dataset_id) where status in ('queued','running');
create index import_runs_claim on research.import_runs(next_attempt_at) where status in ('queued','running');
create index import_runs_dataset on research.import_runs(dataset_id, created_at desc);

create table research.import_checkpoints(
  run_id uuid not null references research.import_runs(id) on delete cascade,
  tenant_id uuid not null,
  seq int not null,
  cursor_in jsonb,
  cursor_out jsonb,
  cursor_hash text not null,
  page_number int,
  record_count int not null,
  page_hash text not null,
  committed_at timestamptz not null default now(),
  primary key (run_id, seq),
  unique (run_id, cursor_hash)
);

create table research.source_records(
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references research.tenants(id) on delete cascade,
  connection_id uuid not null references research.connections(id) on delete cascade,
  dataset_id uuid not null references research.datasets(id) on delete cascade,
  object_type text not null,
  external_id text not null,
  current_version_id uuid,
  source_state text not null default 'present' check (source_state in ('present','deleted','cancelled')),
  state_version_id uuid,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  last_seen_run_id uuid,
  -- Identity is scoped by dataset, which belongs to exactly one tenant/provider/account connection.
  unique (dataset_id, object_type, external_id)
);
create index source_records_dataset_page on research.source_records(dataset_id, id);
create index source_records_external on research.source_records(tenant_id, external_id);

create table research.record_versions(
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  record_id uuid not null references research.source_records(id) on delete cascade,
  version_no int not null,
  completeness text not null check (completeness in ('partial','summary','detail','document')),
  completeness_rank smallint not null,
  payload jsonb not null,
  payload_hash text not null,
  payload_bytes int not null,
  source_state text not null default 'present' check (source_state in ('present','deleted','cancelled')),
  source_created_at timestamptz,
  source_updated_at timestamptz,
  source_version text,
  api_version text,
  changed_paths text[],
  previous_version_id uuid,
  out_of_order boolean not null default false,
  first_run_id uuid,
  first_observed_at timestamptz not null default now(),
  provenance jsonb not null default '{}',
  unique (record_id, version_no)
);
create index record_versions_record on research.record_versions(record_id, completeness_rank, version_no desc);

create table research.record_observations(
  id bigserial primary key,
  tenant_id uuid not null,
  record_id uuid not null references research.source_records(id) on delete cascade,
  version_id uuid not null references research.record_versions(id) on delete cascade,
  run_id uuid,
  observed_at timestamptz not null default now(),
  unique (version_id, run_id)
);
create index record_observations_run on research.record_observations(run_id, record_id);

create table research.documents(
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references research.tenants(id) on delete cascade,
  connection_id uuid not null references research.connections(id) on delete cascade,
  record_id uuid references research.source_records(id) on delete set null,
  filename text not null,
  media_type text not null,
  sha256 text not null,
  byte_size bigint not null,
  content bytea not null,
  origin text not null check (origin in ('upload','provider')),
  provenance jsonb not null default '{}',
  extraction_status text not null check (extraction_status in ('not_extracted','tabular_parsed','json_parsed','failed','rejected')),
  extraction_notes jsonb not null default '[]',
  uploaded_by uuid not null,
  created_at timestamptz not null default now(),
  unique (connection_id, sha256)
);

create table research.field_profiles(
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references research.tenants(id) on delete cascade,
  dataset_id uuid not null references research.datasets(id) on delete cascade,
  coverage text not null check (coverage in ('full','sample')),
  records_scanned bigint not null,
  total_records bigint not null,
  dataset_marker jsonb not null,
  paths jsonb not null,
  schema_diff jsonb,
  duration_ms int,
  created_by uuid not null,
  created_at timestamptz not null default now()
);
create index field_profiles_dataset on research.field_profiles(dataset_id, created_at desc);

create table research.comparisons(
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references research.tenants(id) on delete cascade,
  left_dataset_id uuid not null references research.datasets(id) on delete cascade,
  right_dataset_id uuid not null references research.datasets(id) on delete cascade,
  config jsonb not null,
  left_marker jsonb not null,
  right_marker jsonb not null,
  summary jsonb not null,
  duration_ms int,
  created_by uuid not null,
  created_at timestamptz not null default now()
);

create table research.comparison_results(
  comparison_id uuid not null references research.comparisons(id) on delete cascade,
  tenant_id uuid not null,
  seq int not null,
  category text not null check (category in ('one_to_one','one_to_many','many_to_one','many_to_many','left_only','right_only','left_missing_key','right_missing_key')),
  match_key text,
  left_record_ids uuid[] not null default '{}',
  right_record_ids uuid[] not null default '{}',
  discrepancies jsonb,
  primary key (comparison_id, seq)
);
create index comparison_results_category on research.comparison_results(comparison_id, category, seq);

-- Audit rows outlive a tenant purge on purpose and carry no payload content.
create table research.audit_events(
  id bigserial primary key,
  at timestamptz not null default now(),
  actor uuid,
  tenant_id uuid,
  action text not null,
  target text,
  detail jsonb not null default '{}'
);
create index audit_events_tenant on research.audit_events(tenant_id, at desc);

-- Evidence immutability: versions, checkpoints and audit rows cannot be edited; they are removed only by the purge functions.
create function research.guard_immutable() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and current_setting('research.purge', true) = 'on' then return old; end if;
  raise exception 'research evidence in % is immutable', tg_table_name using errcode = '42501';
end $$;
create trigger record_versions_immutable before update or delete on research.record_versions for each row execute function research.guard_immutable();
create trigger import_checkpoints_immutable before update or delete on research.import_checkpoints for each row execute function research.guard_immutable();
create trigger audit_events_immutable before update or delete on research.audit_events for each row execute function research.guard_immutable();

-- Row level security: every tenant table is visible only through an explicit grant.
do $$ declare t text; begin
  foreach t in array array['connections','datasets','import_runs','import_checkpoints','source_records','record_versions','record_observations','documents','field_profiles','comparisons','comparison_results'] loop
    execute format('alter table research.%I enable row level security', t);
    execute format('create policy read_scope on research.%I for select to research_app using (research.can(tenant_id, ''read''))', t);
  end loop;
  foreach t in array array['datasets','import_runs','import_checkpoints','source_records','record_versions','record_observations','documents'] loop
    execute format('create policy import_insert on research.%I for insert to research_app with check (research.can(tenant_id, ''import''))', t);
  end loop;
  foreach t in array array['datasets','import_runs','source_records'] loop
    execute format('create policy import_update on research.%I for update to research_app using (research.can(tenant_id, ''import'')) with check (research.can(tenant_id, ''import''))', t);
  end loop;
  foreach t in array array['field_profiles','comparisons','comparison_results'] loop
    execute format('create policy read_insert on research.%I for insert to research_app with check (research.can(tenant_id, ''read''))', t);
  end loop;
end $$;
create policy manage_insert on research.connections for insert to research_app with check (research.can(tenant_id, 'manage') or (provider = 'file.upload' and research.can(tenant_id, 'import')));
create policy manage_update on research.connections for update to research_app using (research.can(tenant_id, 'manage') or research.can(tenant_id, 'import')) with check (research.can(tenant_id, 'manage') or research.can(tenant_id, 'import'));

alter table research.tenants enable row level security;
create policy granted on research.tenants for select to research_app using (research.can(id, 'read'));
alter table research.grants enable row level security;
create policy own_grants on research.grants for select to research_app using (researcher_id = research.actor());
alter table research.researchers enable row level security;
create policy self on research.researchers for select to research_app using (id = research.actor());
alter table research.audit_events enable row level security;
create policy audit_append on research.audit_events for insert to research_app with check (actor = research.actor());
create policy audit_read on research.audit_events for select to research_app using (research.can(tenant_id, 'manage'));
alter table research.oauth_states enable row level security;
create policy oauth_own on research.oauth_states for all to research_app using (researcher_id = research.actor() and research.can(tenant_id, 'manage')) with check (researcher_id = research.actor() and research.can(tenant_id, 'manage'));

-- Table privileges. No DELETE anywhere: removal happens only through the audited purge functions.
grant select on research.store_meta, research.researchers, research.tenants, research.grants to research_app;
grant select, insert, update on research.datasets, research.import_runs, research.source_records, research.oauth_states to research_app;
grant select, insert on research.import_checkpoints, research.record_versions, research.record_observations, research.documents,
  research.field_profiles, research.comparisons, research.comparison_results, research.audit_events to research_app;
grant usage on sequence research.record_observations_id_seq, research.audit_events_id_seq to research_app;
-- Credentials are writable by the web process but never readable by it; only research_worker can decrypt them through connection_secret().
grant select (id, tenant_id, provider, adapter_version, contract_version, external_account_id, display_name, auth_method, granted_permissions,
  status, status_reason, credential_expires_at, account_metadata, last_validated_at, last_success_at, disconnected_at, created_by, created_at, updated_at)
  on research.connections to research_app;
grant insert on research.connections to research_app;
grant update (adapter_version, contract_version, display_name, granted_permissions, status, status_reason, credential_ciphertext, credential_expires_at,
  account_metadata, last_validated_at, last_success_at, disconnected_at, updated_at) on research.connections to research_app;

create function research.connection_secret(conn uuid) returns text
language plpgsql stable security definer set search_path = research, pg_temp as $$
declare r record;
begin
  select tenant_id, status, credential_ciphertext into r from research.connections where id = conn;
  if r is null or not research.can(r.tenant_id, 'import') then raise exception 'not authorized' using errcode = '42501'; end if;
  if r.status <> 'active' then raise exception 'connection is not active' using errcode = '55000'; end if;
  return r.credential_ciphertext;
end $$;
revoke all on function research.connection_secret(uuid) from public;
grant execute on function research.connection_secret(uuid) to research_worker;

-- Claim one runnable import across tenants (the only cross-tenant read, and it returns ids only).
-- Stale running jobs whose lease expired are recovered here.
create function research.claim_run(worker text, lease_seconds int)
returns table(run_id uuid, requested_by uuid, lease_token uuid, recovered boolean)
language plpgsql security definer set search_path = research, pg_temp as $$
declare r research.import_runs; tok uuid := gen_random_uuid(); stale boolean;
begin
  select * into r from research.import_runs
   where (status = 'queued' and next_attempt_at <= now()) or (status = 'running' and lease_expires_at < now())
   order by next_attempt_at for update skip locked limit 1;
  if r.id is null then return; end if;
  stale := r.status = 'running';
  update research.import_runs set status = 'running', lease_owner = worker, lease_token = tok,
    lease_expires_at = now() + make_interval(secs => lease_seconds), heartbeat_at = now(), attempt = attempt + 1,
    started_at = coalesce(started_at, now()),
    issues = case when stale then issues || jsonb_build_array(jsonb_build_object('code','lease_expired_recovered','at',now(),'previous_owner',r.lease_owner)) else issues end
   where id = r.id;
  return query select r.id, r.requested_by, tok, stale;
end $$;
revoke all on function research.claim_run(text, int) from public;
grant execute on function research.claim_run(text, int) to research_worker;

-- Audited deletion. Scope: every research row for the tenant (or one connection), including documents and versions.
-- Audit events are retained without payload content.
create function research.purge(t uuid, conn uuid default null)
returns jsonb language plpgsql security definer set search_path = research, pg_temp as $$
declare n_records bigint; n_versions bigint; n_docs bigint;
begin
  if not research.can(t, 'delete') then raise exception 'not authorized' using errcode = '42501'; end if;
  select count(*) into n_records from research.source_records where tenant_id = t and (conn is null or connection_id = conn);
  select count(*) into n_versions from research.record_versions v join research.source_records s on s.id = v.record_id where s.tenant_id = t and (conn is null or s.connection_id = conn);
  select count(*) into n_docs from research.documents where tenant_id = t and (conn is null or connection_id = conn);
  perform set_config('research.purge', 'on', true);
  if conn is null then
    delete from research.import_checkpoints where tenant_id = t;
    delete from research.tenants where id = t;
  else
    delete from research.import_checkpoints c using research.import_runs r where c.run_id = r.id and r.connection_id = conn and r.tenant_id = t;
    delete from research.connections where id = conn and tenant_id = t;
  end if;
  perform set_config('research.purge', 'off', true);
  insert into research.audit_events(actor, tenant_id, action, target, detail)
  values (research.actor(), t, case when conn is null then 'purge_tenant' else 'purge_connection' end, coalesce(conn::text, t::text),
    jsonb_build_object('records', n_records, 'versions', n_versions, 'documents', n_docs));
  return jsonb_build_object('records', n_records, 'versions', n_versions, 'documents', n_docs);
end $$;
revoke all on function research.purge(uuid, uuid) from public;
grant execute on function research.purge(uuid, uuid) to research_app;

-- Retention: tenants past retention_until are purged by the worker. Recorded with a null actor.
create function research.apply_retention() returns int
language plpgsql security definer set search_path = research, pg_temp as $$
declare t uuid; n int := 0;
begin
  for t in select id from research.tenants where retention_until is not null and retention_until < current_date loop
    perform set_config('research.purge', 'on', true);
    delete from research.import_checkpoints where tenant_id = t;
    delete from research.tenants where id = t;
    perform set_config('research.purge', 'off', true);
    insert into research.audit_events(actor, tenant_id, action, target, detail) values (null, t, 'retention_purge', t::text, '{}');
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function research.apply_retention() from public;
grant execute on function research.apply_retention() to research_worker;

revoke all on all functions in schema research from public;
grant execute on function research.actor(), research.can(uuid, text) to research_app;
grant execute on function research.connection_secret(uuid), research.claim_run(text, int), research.apply_retention() to research_worker;
grant execute on function research.purge(uuid, uuid) to research_app;

-- Fenced terminal/requeue transition for the worker. Only the lease holder can finish a run.
create function research.finish_run(r uuid, tok uuid, st text, err text, issue jsonb, retry_in_seconds int)
returns boolean language plpgsql security definer set search_path = research, pg_temp as $$
begin
  if st not in ('queued','failed','interrupted','cancelled','authorization_required') then raise exception 'invalid terminal status %', st; end if;
  update research.import_runs set status = st, error = err, lease_token = null, lease_expires_at = null,
    finished_at = case when st = 'queued' then null else now() end,
    next_attempt_at = case when retry_in_seconds is null then next_attempt_at else now() + make_interval(secs => retry_in_seconds) end,
    issues = issues || jsonb_build_array(issue)
  where id = r and lease_token = tok;
  return found;
end $$;
revoke all on function research.finish_run(uuid, uuid, text, text, jsonb, int) from public;
grant execute on function research.finish_run(uuid, uuid, text, text, jsonb, int) to research_worker;

-- Maps an authenticated Threadflo user to a research identity. Returns null when none exists; grants are still required for any data.
create function research.researcher_for(external text) returns uuid
language sql stable security definer set search_path = research, pg_temp as
$$ select id from research.researchers where external_user_id = external and disabled_at is null $$;
revoke all on function research.researcher_for(text) from public;
grant execute on function research.researcher_for(text) to research_app;
