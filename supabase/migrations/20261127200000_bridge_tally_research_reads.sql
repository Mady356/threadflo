-- Transport-only schema. Login provisioning and scheduler installation are separate trial steps.
begin;

-- PostgreSQL 16+ automatically grants ADMIN to the creator of a role, with
-- the bootstrap superuser as grantor. A non-superuser cannot revoke that row.
-- Use a disposable NOLOGIN creator so that dropping it removes the automatic
-- memberships. The migration login only borrows ownership for this transaction.
do $$
declare
  migration_role name := current_user;
  superuser boolean := (select rolsuper from pg_roles where rolname = migration_role);
begin
  if not superuser then
    create role bridge_research_migration_installer nologin noinherit createrole;
    execute format('grant bridge_research_migration_installer to %I with inherit false, set true', migration_role);
    set local role bridge_research_migration_installer;
  end if;

  create role bridge_research_owner nologin noinherit;
  create role bridge_research_runtime nologin noinherit;
  create role bridge_research_cleanup nologin noinherit;

  if not superuser then
    -- Use identifiers throughout: CURRENT_USER in GRANT/REVOKE crashes the
    -- role command hook on the original Supabase image (postgres#2348).
    execute format('grant bridge_research_owner to %I with inherit true, set true', migration_role);
    execute format('set local role %I', migration_role);
  end if;
end $$;
create schema bridge_research authorization bridge_research_owner;
revoke all on schema bridge_research from public, anon, authenticated, service_role;
grant usage on schema bridge_research to bridge_research_runtime, bridge_research_cleanup;
grant usage on schema public to bridge_research_owner;
grant select (id, business_id, token_version, revoked_at) on public.bridge_devices to bridge_research_owner;
grant select (id, business_id, device_id, provider, connection_mode, status, disconnected_at, config)
  on public.erp_connections to bridge_research_owner;

create table bridge_research.grants (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  approval_reference text not null check (length(approval_reference) between 1 and 300),
  tenant_id uuid not null,
  business_id uuid not null references public.businesses(id) on delete cascade,
  device_id uuid not null references public.bridge_devices(id) on delete cascade,
  erp_connection_id uuid not null references public.erp_connections(id) on delete cascade,
  company_guid text not null check (company_guid ~ '^[A-Za-z0-9-]{1,100}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null check (expires_at > created_at),
  revoked_at timestamptz
);
create index bridge_research_grants_device on bridge_research.grants(business_id, device_id) where revoked_at is null;

create table bridge_research.jobs (
  id uuid primary key default gen_random_uuid(),
  grant_id uuid not null references bridge_research.grants(id) on delete cascade,
  binding jsonb not null check (jsonb_typeof(binding) = 'object' and octet_length(binding::text) <= 2048),
  intent_id uuid not null,
  idempotency_key text not null check (idempotency_key ~ '^[0-9a-f]{64}$'),
  kind text not null check (kind in ('tally.company_info', 'tally.read_summary', 'tally.read_collection')),
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 4096),
  state text not null default 'queued' check (state in ('queued', 'running', 'done', 'failed')),
  attempts int not null default 0 check (attempts between 0 and 5),
  lease uuid,
  lease_until timestamptz,
  device_version int,
  dispatched boolean not null default false,
  available_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  reply_xml text check (octet_length(reply_xml) <= 2000000),
  reply_sha256 text check (reply_sha256 ~ '^[0-9a-f]{64}$'),
  error_code text,
  unique (grant_id, intent_id, idempotency_key),
  check ((reply_xml is null) = (reply_sha256 is null)),
  check ((state = 'done') = (reply_xml is not null))
);
create index bridge_research_ready on bridge_research.jobs (grant_id, available_at, id) where state in ('queued', 'running');
create index bridge_research_expiration on bridge_research.jobs(expires_at);

create policy bridge_research_read_device on public.bridge_devices for select to bridge_research_owner
  using (exists (select from bridge_research.grants g where g.device_id = bridge_devices.id and g.business_id = bridge_devices.business_id));
create policy bridge_research_read_connection on public.erp_connections for select to bridge_research_owner
  using (exists (select from bridge_research.grants g where g.erp_connection_id = erp_connections.id and g.business_id = erp_connections.business_id and g.device_id = erp_connections.device_id));

create table bridge_research.cleanup_status (singleton boolean primary key default true check (singleton), checked_at timestamptz not null);
alter table bridge_research.grants owner to bridge_research_owner;
alter table bridge_research.jobs owner to bridge_research_owner;
alter table bridge_research.cleanup_status owner to bridge_research_owner;
alter table bridge_research.grants enable row level security;
alter table bridge_research.jobs enable row level security;
alter table bridge_research.cleanup_status enable row level security;
revoke all on all tables in schema bridge_research from public, anon, authenticated, service_role, bridge_research_runtime, bridge_research_cleanup;

-- The definer has queue ownership and read-only access to specific operational
-- columns. It has no UPDATE, INSERT or DELETE grant on operational tables.
create function bridge_research.queue(p_action text, p jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  w boolean := p_action in ('describe', 'submit', 'status');
  a bridge_research.grants%rowtype;
  j bridge_research.jobs%rowtype;
  company text;
  device_epoch int;
  t timestamptz;
  bound jsonb;
  code text;
begin
  if p_action not in ('describe','submit','status','poll','inspect','dispatch','complete','discard') then return null; end if;
  if not exists (select from bridge_research.cleanup_status where checked_at > clock_timestamp() - interval '3 minutes')
    then return jsonb_build_object('cleanupUnavailable', true); end if;

  select g.* into a from bridge_research.grants g
  where g.revoked_at is null and g.expires_at > clock_timestamp()
    and g.approval_reference = p->>'approvalReference'
    and g.business_id::text = p->>'businessId'
    and g.device_id::text = p->>'deviceId'
    and exists (select from public.erp_connections c join public.bridge_devices d on d.id = g.device_id
      where c.id = g.erp_connection_id and c.business_id = g.business_id and c.device_id = g.device_id
        and d.business_id = g.business_id and d.revoked_at is null and (w or d.token_version::text = p->>'tokenVersion')
        and c.provider = 'tally' and c.connection_mode = 'bridge_local_http' and c.status = 'connected' and c.disconnected_at is null
        and c.config->>'companyGuid' = g.company_guid and coalesce(c.config->>'expectedCompanyGuid', g.company_guid) = g.company_guid
        and nullif(btrim(c.config->>'company'), '') is not null)
    and (
      (w and g.token_hash = p->>'tokenHash' and g.tenant_id::text = p->'binding'->>'tenantId'
        and g.erp_connection_id::text = p->>'erpConnectionId' and g.company_guid = p->>'companyGuid')
      or (not w and exists (select from bridge_research.jobs q
        where q.grant_id = g.id and q.expires_at > clock_timestamp()
          and case when p_action = 'poll' then q.attempts < 5 and
            ((q.state = 'queued' and q.available_at <= clock_timestamp()) or (q.state = 'running' and q.lease_until <= clock_timestamp()))
          else q.id::text = p->>'jobId' end))
    )
  order by g.created_at, g.id limit 1 for update of g;
  if not found then return null; end if;
  t := clock_timestamp();
  if a.expires_at <= t or a.revoked_at is not null then return null; end if;

  -- Read operational configuration after taking the queue's ownership lock.
  -- No row lock or write privilege on either operational relation.
  select c.config->>'company', d.token_version into company, device_epoch
  from public.erp_connections c join public.bridge_devices d on d.id = a.device_id
  where c.id = a.erp_connection_id and c.business_id = a.business_id and c.device_id = a.device_id
    and d.business_id = a.business_id and d.revoked_at is null and (w or d.token_version::text = p->>'tokenVersion')
    and c.provider = 'tally' and c.connection_mode = 'bridge_local_http' and c.status = 'connected' and c.disconnected_at is null
    and nullif(btrim(c.config->>'company'), '') is not null
    and c.config->>'companyGuid' = a.company_guid
    and coalesce(c.config->>'expectedCompanyGuid', a.company_guid) = a.company_guid;
  if not found then return null; end if;
  bound := jsonb_build_object('businessId', a.business_id, 'deviceId', a.device_id, 'erpConnectionId', a.erp_connection_id,
    'company', company, 'companyGuid', a.company_guid);

  if p_action = 'describe' then return bound; end if;
  if p_action = 'submit' then
    delete from bridge_research.jobs where grant_id = a.id and expires_at <= t;
    select * into j from bridge_research.jobs where grant_id = a.id and intent_id = (p->'binding'->>'intentId')::uuid
      and idempotency_key = p->>'idempotencyKey';
    if found then
      if j.kind is distinct from p->>'kind' or j.payload is distinct from p->'payload' or j.binding is distinct from p->'binding' then return null; end if;
      if (j.state = 'failed' and j.error_code = 'tally_unavailable')
        or (j.state = 'running' and j.attempts = 5 and j.lease_until <= t) then
        update bridge_research.jobs set state = 'queued', attempts = 0, lease = null, lease_until = null, device_version = null,
          dispatched = false, error_code = null, available_at = t where id = j.id returning * into j;
      end if;
    else
      if (select count(*) from bridge_research.jobs where grant_id = a.id) >= 64 then return jsonb_build_object('queueFull', true); end if;
      insert into bridge_research.jobs(grant_id, binding, intent_id, idempotency_key, kind, payload, expires_at)
      values (a.id, p->'binding', (p->'binding'->>'intentId')::uuid, p->>'idempotencyKey', p->>'kind', p->'payload',
        least(a.expires_at, t + interval '30 minutes')) returning * into j;
    end if;
    return jsonb_build_object('jobId', j.id);
  end if;

  if p_action = 'poll' then
    select * into j from bridge_research.jobs where grant_id = a.id and attempts < 5 and expires_at > t
      and ((state = 'queued' and available_at <= t) or (state = 'running' and lease_until <= t))
      order by available_at, id limit 1 for update;
    if not found then return null; end if;
    update bridge_research.jobs set state = 'running', attempts = attempts + 1, lease = gen_random_uuid(), device_version = (p->>'tokenVersion')::int,
      lease_until = least(expires_at, t + interval '120 seconds'), dispatched = false where id = j.id returning * into j;
    return jsonb_build_object('jobId', j.id, 'lease', j.lease);
  end if;

  select * into j from bridge_research.jobs where grant_id = a.id and id::text = p->>'jobId' for update;
  if not found then return null; end if;
  t := clock_timestamp();
  if j.expires_at <= t or a.expires_at <= t then return null; end if;
  if p_action = 'status' then
    if j.binding is distinct from p->'binding' or j.kind is distinct from p->>'kind' or j.payload is distinct from p->'payload' then return null; end if;
    if j.state = 'running' and j.attempts = 5 and j.lease_until <= t then return jsonb_build_object('state','failed','errorCode','device_offline'); end if;
    if j.state = 'done' then
      if j.device_version is distinct from device_epoch then return null; end if;
      update bridge_research.jobs set expires_at = least(expires_at, t + interval '2 minutes') where id = j.id;
    end if;
    return jsonb_build_object('state', j.state, 'xml', j.reply_xml, 'sha256', j.reply_sha256, 'errorCode', j.error_code);
  end if;

  if j.lease::text is distinct from p->>'lease' or j.device_version::text is distinct from p->>'tokenVersion' then return null; end if;
  if p_action in ('inspect','complete') and j.state = 'done' then
    if p_action = 'inspect' then
      return bound || jsonb_build_object('binding',j.binding,'kind',j.kind,'payload',j.payload);
    end if;
    if j.reply_sha256 = p->>'sha256' then return jsonb_build_object('ok', true); end if;
    return null;
  end if;
  if j.state <> 'running' or j.lease_until <= t then return null; end if;
  if p_action = 'inspect' then
    return bound || jsonb_build_object('binding',j.binding,'kind',j.kind,'payload',j.payload);
  end if;
  if p_action = 'discard' then
    update bridge_research.jobs set state = 'failed', error_code = 'scope_mismatch' where id = j.id;
    return jsonb_build_object('ok', true);
  end if;
  if p_action = 'dispatch' then
    if j.dispatched then return null; end if;
    update bridge_research.jobs set dispatched = true where id = j.id;
    return jsonb_build_object('ok', true);
  end if;
  if not j.dispatched then return null; end if;
  code := p->>'errorCode';
  if p->>'xml' is not null and code is null and p->>'sha256' ~ '^[0-9a-f]{64}$' then
    update bridge_research.jobs set state = 'done', reply_xml = p->>'xml', reply_sha256 = p->>'sha256' where id = j.id;
  elsif code = 'tally_unavailable' and j.attempts < 5 then
    update bridge_research.jobs set state = 'queued', dispatched = false, lease = null, lease_until = null, device_version = null,
      available_at = t + make_interval(secs => 5 * j.attempts) where id = j.id;
  elsif code in ('tally_unavailable','tally_company_mismatch','source_changed','oversized','malformed','invalid_reply') then
    update bridge_research.jobs set state = 'failed', error_code = code where id = j.id;
  else return null;
  end if;
  return jsonb_build_object('ok', true);
end
$$;
alter function bridge_research.queue(text, jsonb) owner to bridge_research_owner;
revoke all on function bridge_research.queue(text, jsonb) from public, anon, authenticated, service_role, bridge_research_cleanup;
grant execute on function bridge_research.queue(text, jsonb) to bridge_research_runtime;

create function bridge_research.prune() returns integer
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare removed integer;
begin
  delete from bridge_research.jobs j using bridge_research.grants g
  where g.id = j.grant_id and (j.expires_at <= clock_timestamp() or g.revoked_at is not null or g.expires_at <= clock_timestamp());
  get diagnostics removed = row_count;
  insert into bridge_research.cleanup_status(singleton,checked_at) values (true,clock_timestamp())
    on conflict(singleton) do update set checked_at = excluded.checked_at;
  return removed;
end
$$;
alter function bridge_research.prune() owner to bridge_research_owner;
revoke all on function bridge_research.prune() from public, anon, authenticated, service_role, bridge_research_runtime;
grant execute on function bridge_research.prune() to bridge_research_cleanup;
do $$
declare
  migration_role name := current_user;
begin
  if not (select rolsuper from pg_roles where rolname = migration_role) then
    set local role bridge_research_migration_installer;
    execute format('revoke bridge_research_owner from %I granted by bridge_research_migration_installer', migration_role);
    execute format('set local role %I', migration_role);
    drop role bridge_research_migration_installer;
    if pg_has_role(migration_role, 'bridge_research_owner', 'member') then
      raise exception 'Migration login retains Bridge Research owner membership';
    end if;
  end if;
end $$;
commit;
