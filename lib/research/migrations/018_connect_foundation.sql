-- Connect foundation on the research store. Research deployments keep integration_environment = research.
-- Connect deployments flip that marker only on their own database. See deploy/connect-local/mark-environment.sql.

insert into research.store_meta(key, value) values ('integration_environment', 'research')
on conflict (key) do nothing;
insert into research.store_meta(key, value) values ('connect_tenant_run_cap', '4')
on conflict (key) do nothing;

create or replace function research.integration_environment() returns text
language sql stable security definer set search_path = research, pg_temp as $$
  select coalesce((select value from research.store_meta where key = 'integration_environment'), 'research')
$$;

create table research.merchant_consents(
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references research.tenants(id) on delete cascade,
  business_id text not null check (business_id ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'),
  provider text not null,
  account_id text,
  connection_id uuid references research.connections(id) on delete cascade,
  datasets text[] not null default '{}',
  capabilities text[] not null default '{}',
  history_start date,
  history_end date,
  purpose text not null check (length(purpose) > 0),
  retention_until date not null,
  subprocessors text[] not null default '{}',
  sensitive_restricted boolean not null default true,
  cross_tenant_use boolean not null default false check (cross_tenant_use = false),
  model_training boolean not null default false check (model_training = false),
  third_party_ai boolean not null default false,
  consent_version text not null,
  granted_by text not null,
  granted_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  revoked_by text
);
create index merchant_consents_lookup on research.merchant_consents(tenant_id, provider) where revoked_at is null;

-- Keep aligned with consentDecision in lib/research/consent.ts. Research skips the table.
create function research.collection_consent_ok(p_tenant uuid, p_connection uuid, p_dataset text, p_since text, p_until text) returns boolean
language plpgsql stable security definer set search_path = research, pg_temp as $$
declare c research.merchant_consents%rowtype; conn research.connections%rowtype;
begin
  if research.integration_environment() <> 'connect' then return true; end if;
  select * into conn from research.connections where id = p_connection and tenant_id = p_tenant;
  if not found then return false; end if;
  select * into c from research.merchant_consents
   where tenant_id = p_tenant and provider = conn.provider and revoked_at is null
     and (connection_id is null or connection_id = p_connection)
     and (account_id is null or account_id = conn.external_account_id)
     and (expires_at is null or expires_at > statement_timestamp())
     and cross_tenant_use = false and model_training = false
     and (cardinality(datasets) = 0 or p_dataset = any(datasets))
   order by granted_at desc limit 1;
  if not found then return false; end if;
  if p_since ~ '^\d{4}-\d{2}-\d{2}' and c.history_start is not null and left(p_since, 10) < c.history_start::text then return false; end if;
  if p_until ~ '^\d{4}-\d{2}-\d{2}' and c.history_end is not null and left(p_until, 10) > c.history_end::text then return false; end if;
  return true;
end $$;

create function research.connection_consent_ok(p_tenant uuid, p_provider text) returns boolean
language plpgsql stable security definer set search_path = research, pg_temp as $$
begin
  if research.integration_environment() <> 'connect' then return true; end if;
  return exists (
    select 1 from research.merchant_consents c
     where c.tenant_id = p_tenant and c.provider = p_provider and c.revoked_at is null
       and (c.expires_at is null or c.expires_at > statement_timestamp())
       and c.cross_tenant_use = false and c.model_training = false);
end $$;

-- Binds the tenant to the business id stored on the consent row. Client input is not a second source.
create function research.bind_consent_business(p_consent uuid) returns text
language plpgsql security definer set search_path = research, pg_temp as $$
declare c research.merchant_consents%rowtype; current_id text;
begin
  if research.actor() is null or not research.can((select tenant_id from research.merchant_consents where id = p_consent), 'manage') then
    raise exception 'consent bind denied' using errcode = '42501';
  end if;
  select * into c from research.merchant_consents where id = p_consent;
  if not found or c.revoked_at is not null then raise exception 'consent is not active' using errcode = '42501'; end if;
  select operational_business_id into current_id from research.tenants where id = c.tenant_id for update;
  if current_id is not null and current_id <> c.business_id then
    raise exception 'tenant is bound to a different business' using errcode = '42501';
  end if;
  update research.tenants set operational_business_id = c.business_id where id = c.tenant_id;
  return c.business_id;
end $$;

create table research.sync_schedules(
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references research.tenants(id) on delete cascade,
  connection_id uuid not null references research.connections(id) on delete cascade,
  dataset_key text not null,
  kind text not null check (kind in ('backfill','incremental','poll','reconcile','manual')),
  mode text not null check (mode in ('full','incremental','range')),
  cadence_seconds int not null check (cadence_seconds >= 60),
  window_start date,
  window_end date,
  priority int not null,
  next_run_at timestamptz not null default now(),
  paused boolean not null default false,
  requested_by uuid not null,
  unique (connection_id, dataset_key, kind)
);

-- A schedule row is a standing order created under a verified researcher. Materializing the next
-- occurrence does not mint a new provider intent. Direct inserts still have to match that row.
create or replace function research.capture_trial_intent() returns trigger
language plpgsql security definer set search_path = pg_catalog, research, pg_temp as $$
declare provider_id text; standing boolean := false;
begin
  if tg_table_name='import_runs' then
    select c.provider,c.credential_epoch into provider_id,new.intent_credential_epoch
      from research.connections c where c.id=new.connection_id and c.tenant_id=new.tenant_id;
    -- dataset_id exists only on import_runs. Do not read it on connection_ops.
    standing := exists (
      select 1 from research.sync_schedules s
       where s.id = nullif(new.params->>'schedule_id','')::uuid
         and s.requested_by = new.requested_by and s.connection_id = new.connection_id and s.tenant_id = new.tenant_id
         and s.dataset_key = (select dataset_key from research.datasets d where d.id = new.dataset_id)
         and not s.paused);
  else
    provider_id := new.provider;
    if new.kind='revoke' then return new; end if;
  end if;
  if (provider_id in ('tally.bridge','shopify.research','razorpay.research','shiprocket','delhivery.staging','meta.ads')
      or provider_id like 'zoho.books.%')
    and not standing
    and not exists (select from research.store_meta where key='fixture_identity')
    and not exists (select from pg_namespace n where n.nspname='research' and pg_has_role(session_user,n.nspowner,'MEMBER'))
    and not exists (select from research.actor_transactions a where a.transaction_id=pg_current_xact_id_if_assigned()
      and a.backend_id=pg_backend_pid() and a.researcher_id=new.requested_by and a.expires_at > statement_timestamp())
  then raise exception 'research provider intent requires a verified researcher' using errcode='42501';
  end if;
  return new;
end $$;
revoke all on function research.capture_trial_intent() from public;

create function research.enqueue_due_schedules(p_limit int) returns int
language plpgsql security definer set search_path = research, pg_temp as $$
declare s research.sync_schedules%rowtype; n int := 0; cap int; live int; ds uuid; mode text; params jsonb;
begin
  select coalesce(value::int, 4) into cap from research.store_meta where key = 'connect_tenant_run_cap';
  cap := coalesce(cap, 4);
  for s in
    select * from research.sync_schedules
     where not paused and next_run_at <= statement_timestamp()
     order by priority, next_run_at
     limit greatest(p_limit, 0)
     for update skip locked
  loop
    if not exists (select 1 from research.connections c where c.id = s.connection_id and c.status = 'active' and c.tenant_id = s.tenant_id) then
      update research.sync_schedules set next_run_at = statement_timestamp() + interval '15 minutes' where id = s.id;
      continue;
    end if;
    select id into ds from research.datasets where connection_id = s.connection_id and dataset_key = s.dataset_key;
    if ds is null or not research.collection_consent_ok(s.tenant_id, s.connection_id, s.dataset_key, s.window_start::text, s.window_end::text) then
      update research.sync_schedules set next_run_at = statement_timestamp() + interval '15 minutes' where id = s.id;
      continue;
    end if;
    if exists (select 1 from research.import_runs r where r.dataset_id = ds and r.status in ('queued','running')) then
      continue;
    end if;
    select count(*) into live from research.import_runs r where r.tenant_id = s.tenant_id and r.status in ('queued','running');
    if live >= cap then continue; end if;
    mode := s.mode;
    params := jsonb_strip_nulls(jsonb_build_object('since', s.window_start, 'until', s.window_end, 'schedule_id', s.id, 'schedule_kind', s.kind));
    insert into research.import_runs(tenant_id, connection_id, dataset_id, mode, params, requested_by, max_attempts)
    values (s.tenant_id, s.connection_id, ds, mode, params, s.requested_by, 5);
    update research.sync_schedules set next_run_at = statement_timestamp() + make_interval(secs => s.cadence_seconds) where id = s.id;
    n := n + 1;
  end loop;
  return n;
end $$;

create table research.evidence_outbox(
  id bigserial primary key,
  tenant_id uuid references research.tenants(id) on delete set null,
  event_type text not null check (event_type in ('observation','deletion','revocation','tenant_purge')),
  dedupe_key text not null unique,
  envelope jsonb not null,
  available_at timestamptz not null default now(),
  delivered_at timestamptz,
  ack_receipt text,
  attempts int not null default 0
);
create index evidence_outbox_pending on research.evidence_outbox(available_at) where delivered_at is null;

create function research.enqueue_observation_evidence() returns trigger
language plpgsql security definer set search_path = research, pg_temp as $$
declare env jsonb;
begin
  select jsonb_build_object(
    'contractVersion','1.1','schemaVersion','1.1','event','observation',
    'tenantId', new.tenant_id, 'businessId', t.operational_business_id,
    'connectionId', c.id, 'provider', c.provider, 'providerAccountId', c.external_account_id,
    'datasetKey', d.dataset_key, 'nativeId', r.external_id, 'identityScope', d.descriptor #>> '{identity,scope}',
    'versionId', v.id, 'sourceVersion', v.source_version, 'observationId', new.id,
    'runId', new.run_id, 'observedAt', new.observed_at, 'completeness', v.completeness,
    'sourceState', v.source_state, 'outOfOrder', v.out_of_order,
    'evidenceClass', case when c.provider = 'file.upload' then 'uploaded' else 'provider' end,
    'verifiedProvider', c.provider <> 'file.upload'
  ) into env
  from research.record_versions v
  join research.source_records r on r.id = v.record_id
  join research.datasets d on d.id = r.dataset_id
  join research.connections c on c.id = r.connection_id
  join research.tenants t on t.id = r.tenant_id
  where v.id = new.version_id;
  if env is null then return null; end if;
  insert into research.evidence_outbox(tenant_id, event_type, dedupe_key, envelope)
  values (new.tenant_id, 'observation', 'observation:' || new.id::text, env)
  on conflict (dedupe_key) do nothing;
  return null;
end $$;

create trigger record_observations_evidence
  after insert on research.record_observations
  for each row execute function research.enqueue_observation_evidence();

create function research.enqueue_deletion_evidence() returns trigger
language plpgsql security definer set search_path = research, pg_temp as $$
begin
  if new.source_state is not distinct from old.source_state or new.source_state not in ('deleted','cancelled') then
    return null;
  end if;
  insert into research.evidence_outbox(tenant_id, event_type, dedupe_key, envelope)
  select new.tenant_id, 'deletion', 'deletion:' || new.id::text || ':' || new.source_state,
    jsonb_build_object('contractVersion','1.1','schemaVersion','1.1','event','deletion','tenantId', new.tenant_id,
      'connectionId', new.connection_id, 'datasetKey', d.dataset_key, 'nativeId', new.external_id,
      'versionId', new.state_version_id, 'sourceState', new.source_state, 'verifiedProvider', c.provider <> 'file.upload',
      'evidenceClass', case when c.provider = 'file.upload' then 'uploaded' else 'provider' end,
      'absenceIsNotDeletion', false)
  from research.datasets d, research.connections c
  where d.id = new.dataset_id and c.id = new.connection_id
  on conflict (dedupe_key) do nothing;
  return null;
end $$;

create trigger source_records_deletion_evidence
  after update of source_state on research.source_records
  for each row execute function research.enqueue_deletion_evidence();

create function research.revoke_merchant_consent(p_consent uuid, p_actor text) returns void
language plpgsql security definer set search_path = research, pg_temp as $$
declare c research.merchant_consents%rowtype;
begin
  if research.actor() is null or not research.can((select tenant_id from research.merchant_consents where id = p_consent), 'manage') then
    raise exception 'consent revoke denied' using errcode = '42501';
  end if;
  update research.merchant_consents set revoked_at = statement_timestamp(), revoked_by = p_actor
   where id = p_consent and revoked_at is null
   returning * into c;
  if not found then return; end if;
  insert into research.evidence_outbox(tenant_id, event_type, dedupe_key, envelope)
  values (c.tenant_id, 'revocation', 'revocation:' || c.id::text,
    jsonb_build_object('contractVersion','1.1','schemaVersion','1.1','event','revocation','tenantId', c.tenant_id,
      'businessId', c.business_id, 'provider', c.provider, 'connectionId', c.connection_id,
      'verifiedProvider', false, 'evidenceClass', 'provider'));
  update research.import_runs r set cancel_requested = true,
    status = case when r.status = 'queued' then 'cancelled' else r.status end,
    finished_at = case when r.status = 'queued' then statement_timestamp() else r.finished_at end
   where r.tenant_id = c.tenant_id and r.status in ('queued','running')
     and exists (select 1 from research.connections x where x.id = r.connection_id and x.provider = c.provider
       and (c.connection_id is null or x.id = c.connection_id));
end $$;

create function research.pending_evidence(p_limit int) returns jsonb
language sql stable security definer set search_path = research, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'envelope', envelope) order by id), '[]'::jsonb)
  from (
    select id, envelope from research.evidence_outbox
     where delivered_at is null order by id limit greatest(p_limit, 0)
  ) q
$$;

create function research.acknowledge_evidence(p_id bigint, p_receipt text) returns text
language plpgsql security definer set search_path = research, pg_temp as $$
declare row research.evidence_outbox%rowtype;
begin
  if p_receipt is null or length(p_receipt) < 8 or length(p_receipt) > 200 then
    raise exception 'receipt invalid' using errcode = '22023';
  end if;
  select * into row from research.evidence_outbox where id = p_id for update;
  if not found then return 'missing'; end if;
  if row.delivered_at is not null then
    return case when row.ack_receipt = p_receipt then 'replay' else 'conflict' end;
  end if;
  update research.evidence_outbox set delivered_at = statement_timestamp(), ack_receipt = p_receipt where id = p_id;
  return 'ack';
end $$;

create or replace function research.apply_retention() returns int
language plpgsql security definer set search_path = pg_catalog, research, pg_temp as $$
declare t uuid; n int := 0;
begin
  perform pg_advisory_xact_lock(367101819, 8);
  for t in select id from research.tenants where retention_until is not null and retention_until < current_date loop
    insert into research.evidence_outbox(tenant_id, event_type, dedupe_key, envelope)
    values (t, 'tenant_purge', 'tenant_purge:' || t::text,
      jsonb_build_object('contractVersion','1.1','schemaVersion','1.1','event','tenant_purge','tenantId', t,
        'note', 'Delete operational projections for this tenant. Backup media expires on its own schedule and must not be restored over this event.'))
    on conflict (dedupe_key) do nothing;
    perform set_config('research.purge', 'on', true);
    delete from research.import_checkpoints where tenant_id = t;
    delete from research.tenants where id = t;
    perform set_config('research.purge', 'off', true);
    insert into research.audit_events(actor, tenant_id, action, target, detail) values (null, t, 'retention_purge', t::text, '{}');
    n := n + 1;
  end loop;
  return n;
end $$;

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'connect_projection') then
    create role connect_projection nologin nosuperuser nocreatedb nocreaterole nobypassrls noreplication;
  end if;
end $$;
revoke all on function research.pending_evidence(int), research.acknowledge_evidence(bigint, text) from public;
revoke all on function research.collection_consent_ok(uuid, uuid, text, text, text), research.connection_consent_ok(uuid, text), research.bind_consent_business(uuid), research.revoke_merchant_consent(uuid, text) from public;
revoke all on function research.enqueue_due_schedules(int), research.integration_environment(), research.enqueue_observation_evidence(), research.enqueue_deletion_evidence() from public;
grant execute on function research.pending_evidence(int), research.acknowledge_evidence(bigint, text) to connect_projection;
grant execute on function research.collection_consent_ok(uuid, uuid, text, text, text), research.connection_consent_ok(uuid, text), research.bind_consent_business(uuid), research.revoke_merchant_consent(uuid, text) to research_app, research_worker;
grant execute on function research.enqueue_due_schedules(int), research.integration_environment() to research_app, research_worker;

update research.store_meta set value = '18' where key = 'schema_version';
