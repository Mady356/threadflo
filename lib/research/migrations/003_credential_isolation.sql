-- Research store v3: worker-only credential isolation (docs/integrations/research/15-credential-isolation.md).
-- Applies ONLY to the dedicated research database. Never to Supabase.
--
-- Roles after this migration:
--   research_app     (NOLOGIN) web privileges. Can request operations; cannot read or write any credential envelope.
--   research_worker  (NOLOGIN) worker privileges. Inherits research_app; opens credentials only through lease-bound functions.
--   research_web     (LOGIN)   the web process. Member of research_app only. No password is set here.
--   research_collector (LOGIN) the worker process. Member of research_worker only. No password is set here.
-- Passwords are set out of band (ALTER ROLE ... PASSWORD from psql \password), never in a migration or a log.

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'research_web') then
    create role research_web login nosuperuser nocreatedb nocreaterole nobypassrls noreplication;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'research_collector') then
    create role research_collector login nosuperuser nocreatedb nocreaterole nobypassrls noreplication;
  end if;
end $$;
grant research_app to research_web;
grant research_worker to research_collector;
-- The web login must never reach worker privileges, directly or through research_app.
revoke research_worker from research_web;
revoke research_worker from research_app;

-- ---- Connections: credential generation, pending revocation, no web access to envelopes.
alter table research.connections
  add column credential_epoch int not null default 0,
  add column revoke_state text check (revoke_state in ('pending','revoked','not_supported','failed','wiped'));

-- Legacy symmetric (v1) envelopes were openable by any holder of RESEARCH_CREDENTIAL_KEY. They are destroyed, never migrated:
-- affected connections must be re-authorized, and unconsumed OAuth states started under v1 are discarded.
update research.connections set credential_ciphertext = null,
    status = case when status = 'active' then 'authorization_required' else status end,
    status_reason = case when status = 'active' then 'credentials must be re-authorized after the credential isolation upgrade' else status_reason end
  where credential_ciphertext is not null and credential_ciphertext not like 'rs2.%';
delete from research.oauth_states where verifier_ciphertext is not null and verifier_ciphertext not like 'rs2.%';

revoke insert, update on research.connections from research_app;
-- Web may only create the credential-less file-upload connection.
grant insert (tenant_id, provider, adapter_version, contract_version, external_account_id, display_name, auth_method, created_by) on research.connections to research_app;
grant insert on research.connections to research_worker;
grant select (credential_epoch, revoke_state) on research.connections to research_app;
grant update (adapter_version, contract_version, display_name, granted_permissions, status, status_reason, credential_ciphertext, credential_expires_at,
  account_metadata, last_validated_at, last_success_at, disconnected_at, updated_at, discovered_datasets, credential_epoch, revoke_state) on research.connections to research_worker;
drop policy manage_insert on research.connections;
create policy upload_insert on research.connections for insert to research_app with check (provider = 'file.upload' and research.can(tenant_id, 'import'));
create policy worker_insert on research.connections for insert to research_worker with check (research.can(tenant_id, 'manage'));

-- A disconnected connection comes back only through a new authorization (a higher credential epoch), never while revocation is pending.
create function research.connections_guard() returns trigger language plpgsql set search_path = research, pg_temp as $$
begin
  if old.status = 'disconnected' and new.status <> 'disconnected' and (old.revoke_state = 'pending' or new.credential_epoch <= old.credential_epoch) then
    raise exception 'a disconnected connection can only be re-established by a new authorization' using errcode = '55000';
  end if;
  return new;
end $$;
create trigger connections_guard before update on research.connections for each row execute function research.connections_guard();

-- Import runs: the web tier may request, cancel and retry, never lease, re-attribute or advance a run.
revoke update on research.import_runs from research_app;
grant update (status, cancel_requested, next_attempt_at, attempt, error, finished_at, issues, versions_created) on research.import_runs to research_app;
grant update on research.import_runs to research_worker;
create policy own_request on research.import_runs as restrictive for insert to research_app with check (requested_by = research.actor());

-- The PKCE verifier is sealed to the worker; the web tier marks the state consumed but cannot read it back.
revoke select, update on research.oauth_states from research_app;
grant select (state_hash, tenant_id, provider, researcher_id, expires_at, consumed_at, created_at) on research.oauth_states to research_app;
grant update (consumed_at) on research.oauth_states to research_app;

-- The old decrypt-anything-with-import entry point is gone. Secrets are released only to a lease holder.
drop function research.connection_secret(uuid);

-- ---- Durable connection operations, executed only by the worker.
create table research.connection_ops(
  id uuid primary key,
  tenant_id uuid not null references research.tenants(id) on delete cascade,
  connection_id uuid references research.connections(id) on delete cascade,
  provider text not null,
  kind text not null check (kind in ('connect','oauth_connect','health','discover','fetch_document','refresh','revoke')),
  required_scope text not null,
  requested_by uuid not null,
  params jsonb not null default '{}',
  sealed_input text,
  connection_epoch int,
  idempotency_key text,
  status text not null default 'queued' check (status in ('queued','running','succeeded','failed','cancelled')),
  result jsonb,
  error text,
  error_code text,
  attempt int not null default 0,
  max_attempts int not null default 3,
  next_attempt_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '15 minutes',
  lease_owner text,
  lease_token uuid,
  lease_expires_at timestamptz,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  constraint scope_for_kind check (required_scope = case when kind in ('connect','oauth_connect','revoke') then 'manage' else 'import' end),
  constraint connection_for_kind check ((kind in ('connect','oauth_connect')) = (connection_id is null))
);
create index connection_ops_runnable on research.connection_ops(next_attempt_at) where status in ('queued','running');
-- Repeated clicks join the live operation instead of queuing duplicates.
create unique index connection_ops_live_key on research.connection_ops(tenant_id, idempotency_key) where status in ('queued','running') and idempotency_key is not null;

alter table research.connection_ops enable row level security;
create policy ops_read on research.connection_ops for select to research_app using (research.can(tenant_id, required_scope));
create policy ops_request on research.connection_ops for insert to research_app with check (
  requested_by = research.actor() and research.can(tenant_id, required_scope) and kind <> 'revoke' and status = 'queued'
  and (connection_id is null or exists (select 1 from research.connections c where c.id = connection_id and c.tenant_id = connection_ops.tenant_id and c.provider = connection_ops.provider)));
grant select (id, tenant_id, connection_id, provider, kind, required_scope, requested_by, params, connection_epoch, idempotency_key, status, result, error, error_code,
  attempt, max_attempts, next_attempt_at, expires_at, created_at, started_at, finished_at) on research.connection_ops to research_app;
grant insert (id, tenant_id, connection_id, provider, kind, required_scope, requested_by, params, sealed_input, idempotency_key) on research.connection_ops to research_app;

-- Claim one runnable operation. Expired or exhausted operations are failed here and never run.
create function research.claim_op(worker text, lease_seconds int)
returns setof research.connection_ops
language plpgsql security definer set search_path = research, pg_temp as $$
declare r research.connection_ops; tok uuid := gen_random_uuid();
begin
  update research.connection_ops set status = 'failed', error = 'operation expired before it could run', error_code = 'expired', sealed_input = null,
      lease_token = null, lease_expires_at = null, finished_at = now()
   where (status = 'queued' and expires_at < now())
      or (status = 'running' and lease_expires_at < now() and (expires_at < now() or attempt >= max_attempts));
  select * into r from research.connection_ops
   where (status = 'queued' and next_attempt_at <= now()) or (status = 'running' and lease_expires_at < now())
   order by next_attempt_at for update skip locked limit 1;
  if r.id is null then return; end if;
  update research.connection_ops set status = 'running', lease_owner = worker, lease_token = tok, attempt = attempt + 1,
    lease_expires_at = now() + make_interval(secs => lease_seconds), started_at = coalesce(started_at, now())
   where id = r.id returning * into r;
  -- Envelopes leave only through op_secret.
  r.sealed_input := null;
  return next r;
end $$;

-- Fenced completion: only the lease holder finishes. Sealed input is destroyed once the operation is final.
create function research.finish_op(o uuid, tok uuid, st text, res jsonb, err text, code text, retry_in_seconds int)
returns boolean language plpgsql security definer set search_path = research, pg_temp as $$
begin
  if st not in ('queued','succeeded','failed') then raise exception 'invalid operation status %', st; end if;
  update research.connection_ops set status = st, result = res, error = err, error_code = code, lease_token = null, lease_expires_at = null,
    finished_at = case when st = 'queued' then null else now() end,
    next_attempt_at = case when retry_in_seconds is null then next_attempt_at else now() + make_interval(secs => retry_in_seconds) end,
    sealed_input = case when st = 'queued' then sealed_input else null end
  where id = o and lease_token = tok and status = 'running';
  return found;
end $$;

-- Releases envelopes for exactly one leased operation, re-checking the requester's grant, the tenant/connection binding,
-- expiry and connection state at execution time. Revocation is exempt from the scope check: it only removes access.
create function research.op_secret(o uuid, tok uuid)
returns table(connection_ciphertext text, input_ciphertext text, aux_ciphertext text, connection jsonb)
language plpgsql stable security definer set search_path = research, pg_temp as $$
declare op research.connection_ops; c research.connections;
begin
  select * into op from research.connection_ops where id = o;
  if op.id is null or op.lease_token is distinct from tok or op.status <> 'running' then raise exception 'operation lease not held' using errcode = '55000'; end if;
  if op.requested_by is distinct from research.actor() then raise exception 'not authorized' using errcode = '42501'; end if;
  if op.kind <> 'revoke' and not research.can(op.tenant_id, op.required_scope) then raise exception 'not authorized' using errcode = '42501'; end if;
  if op.expires_at < now() then raise exception 'operation expired' using errcode = '55000'; end if;
  if op.connection_id is not null then
    select * into c from research.connections where id = op.connection_id;
    if c.id is null or c.tenant_id <> op.tenant_id or c.provider <> op.provider then raise exception 'connection binding mismatch' using errcode = '42501'; end if;
    if op.kind = 'revoke' then
      if c.status <> 'disconnected' or c.revoke_state is distinct from 'pending' or c.credential_epoch <> op.connection_epoch then raise exception 'revocation is no longer pending' using errcode = '55000'; end if;
    elsif c.status <> 'active' then raise exception 'connection is not active' using errcode = '55000';
    end if;
  end if;
  return query select c.credential_ciphertext, op.sealed_input,
    (select s.verifier_ciphertext from research.oauth_states s
      where op.kind = 'oauth_connect' and s.state_hash = op.params->>'state_hash' and s.researcher_id = op.requested_by
        and s.tenant_id = op.tenant_id and s.provider = op.provider and s.consumed_at is not null),
    case when c.id is null then null else to_jsonb(c) - 'credential_ciphertext' end;
end $$;

-- Releases the connection envelope to the lease holder of a running import, under the requester's current import grant.
create function research.run_secret(r uuid, tok uuid) returns text
language plpgsql stable security definer set search_path = research, pg_temp as $$
declare run research.import_runs; c research.connections;
begin
  select * into run from research.import_runs where id = r;
  if run.id is null or run.lease_token is distinct from tok or run.status <> 'running' then raise exception 'run lease not held' using errcode = '55000'; end if;
  if run.requested_by is distinct from research.actor() or not research.can(run.tenant_id, 'import') then raise exception 'not authorized' using errcode = '42501'; end if;
  select * into c from research.connections where id = run.connection_id;
  if c.id is null or c.tenant_id <> run.tenant_id then raise exception 'connection binding mismatch' using errcode = '42501'; end if;
  if c.status <> 'active' then raise exception 'connection is not active' using errcode = '55000'; end if;
  return c.credential_ciphertext;
end $$;

-- Disconnect, step two (worker): after the provider-side revoke attempt, destroy the envelope and finish the operation atomically.
create function research.complete_revoke(o uuid, tok uuid, outcome text) returns boolean
language plpgsql security definer set search_path = research, pg_temp as $$
declare op research.connection_ops;
begin
  if outcome not in ('revoked','not_supported','failed') then raise exception 'invalid revoke outcome %', outcome; end if;
  select * into op from research.connection_ops where id = o and lease_token = tok and status = 'running' and kind = 'revoke' for update;
  if op.id is null then return false; end if;
  update research.connections set credential_ciphertext = null, revoke_state = outcome, updated_at = now()
   where id = op.connection_id and status = 'disconnected' and credential_epoch = op.connection_epoch;
  update research.connection_ops set status = 'succeeded', result = jsonb_build_object('revoke', outcome), lease_token = null, lease_expires_at = null, finished_at = now() where id = o;
  insert into research.audit_events(actor, tenant_id, action, target, detail) values (op.requested_by, op.tenant_id, 'credentials_destroyed', op.connection_id::text, jsonb_build_object('revoke', outcome));
  return true;
end $$;

-- Disconnect, step one, in one transaction: stop collection, fence work, cancel queued operations, queue revocation.
-- The envelope is kept only so the worker can attempt provider-side revocation; it is unreadable for anything else.
create function research.disconnect_connection(conn uuid) returns jsonb
language plpgsql security definer set search_path = research, pg_temp as $$
declare c research.connections; op uuid;
begin
  select * into c from research.connections where id = conn for update;
  if c.id is null or not research.can(c.tenant_id, 'manage') then raise exception 'not authorized' using errcode = '42501'; end if;
  if c.status = 'disconnected' then
    return jsonb_build_object('status', 'disconnected', 'revoke', coalesce(c.revoke_state, 'wiped'), 'operation',
      (select id from research.connection_ops where connection_id = conn and kind = 'revoke' and status in ('queued','running') limit 1));
  end if;
  if c.credential_ciphertext is not null then op := gen_random_uuid(); end if;
  update research.connections set status = 'disconnected', status_reason = 'disconnected by researcher', disconnected_at = now(), updated_at = now(),
      credential_epoch = credential_epoch + 1, revoke_state = case when op is null then 'wiped' else 'pending' end
   where id = conn;
  update research.import_runs set status = 'cancelled', finished_at = now(), error = 'connection disconnected' where connection_id = conn and status = 'queued';
  update research.import_runs set cancel_requested = true where connection_id = conn and status = 'running';
  update research.connection_ops set status = 'cancelled', finished_at = now(), error = 'connection disconnected', error_code = 'connection_inactive', sealed_input = null
   where connection_id = conn and status = 'queued' and kind <> 'revoke';
  if op is not null then
    insert into research.connection_ops(id, tenant_id, connection_id, provider, kind, required_scope, requested_by, connection_epoch, expires_at, max_attempts)
    values (op, c.tenant_id, conn, c.provider, 'revoke', 'manage', research.actor(), c.credential_epoch + 1, now() + interval '30 days', 5);
  end if;
  insert into research.audit_events(actor, tenant_id, action, target, detail)
  values (research.actor(), c.tenant_id, 'connection_disconnected', conn::text, jsonb_build_object('revoke', case when op is null then 'wiped' else 'pending' end));
  return jsonb_build_object('status', 'disconnected', 'revoke', case when op is null then 'wiped' else 'pending' end, 'operation', op);
end $$;

revoke all on function research.claim_op(text, int), research.finish_op(uuid, uuid, text, jsonb, text, text, int), research.op_secret(uuid, uuid),
  research.run_secret(uuid, uuid), research.complete_revoke(uuid, uuid, text), research.disconnect_connection(uuid), research.connections_guard() from public;
grant execute on function research.claim_op(text, int), research.finish_op(uuid, uuid, text, jsonb, text, text, int), research.op_secret(uuid, uuid),
  research.run_secret(uuid, uuid), research.complete_revoke(uuid, uuid, text) to research_worker;
grant execute on function research.disconnect_connection(uuid) to research_app;

update research.store_meta set value = '3' where key = 'schema_version';
