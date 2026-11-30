alter table research.connections add column credential_revision int not null default 0;
grant select (credential_revision) on research.connections to research_worker;

-- An uncertain provider rotation survives a worker crash. It cannot be retried
-- merely because the worker or originating lease disappeared.
create table research.refresh_attempts (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null, -- reconciliation history survives evidence purge
  tenant_id uuid not null,
  provider_family text not null,
  external_account_id text not null,
  epoch int not null,
  revision int not null,
  grant_digest text not null check (grant_digest ~ '^[0-9a-f]{64}$'),
  intent_kind text not null check (intent_kind in ('run','operation')),
  intent_id uuid not null,
  lease_token uuid not null,
  status text not null default 'started' check (status in ('started','stored','uncertain')),
  started_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  unique(connection_id, epoch, revision)
);
create index refresh_attempts_grant on research.refresh_attempts(provider_family,grant_digest);
create index refresh_attempts_account on research.refresh_attempts(provider_family,external_account_id);
alter table research.refresh_attempts enable row level security;
revoke all on research.refresh_attempts from public,research_app,research_worker;

create function research.refresh_allowed(c uuid, intent_kind text, intent uuid, lease uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select case intent_kind
    when 'run' then exists (select from research.import_runs r where r.id=intent and r.connection_id=c
      and r.lease_token=lease and r.status='running' and r.lease_expires_at>statement_timestamp()
      and not r.cancel_requested and r.requested_by=research.actor() and research.can(r.tenant_id,'import'))
    when 'operation' then exists (select from research.connection_ops o where o.id=intent and o.connection_id=c and o.kind='refresh'
      and o.lease_token=lease and research.operation_lease_current(o.id,lease) and o.requested_by=research.actor()
      and research.can(o.tenant_id,o.required_scope))
    else false end
$$;

create function research.reserve_refresh(c uuid,e int,rev int,kind text,intent uuid,lease uuid, fingerprint text) returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare conn research.connections%rowtype; a research.refresh_attempts%rowtype; family text;
begin
  if not research.refresh_allowed(c,kind,intent,lease) then return jsonb_build_object('state','inactive'); end if;
  select * into conn from research.connections where id=c;
  if not found or conn.status <> 'active' or conn.credential_epoch <> e then return jsonb_build_object('state','inactive'); end if;
  family := case when conn.provider like 'zoho.books.%' then 'zoho.books' else conn.provider end;
  -- Both workers sharing a token and workers holding separate tokens for one
  -- known account serialize while deciding whether another refresh is safe.
  perform pg_advisory_xact_lock(hashtextextended(family||'/account/'||conn.external_account_id,0));
  perform pg_advisory_xact_lock(hashtextextended(family||'/grant/'||fingerprint,1));
  select * into conn from research.connections where id=c for update;
  if not found or conn.status <> 'active' or conn.credential_epoch <> e
     or not research.refresh_allowed(c,kind,intent,lease) then return jsonb_build_object('state','inactive'); end if;
  if conn.credential_revision <> rev then return jsonb_build_object('state','updated'); end if;
  if exists (select from research.refresh_attempts x where x.provider_family=family and x.connection_id <> c
       and (x.grant_digest=fingerprint or x.external_account_id=conn.external_account_id)) then
    insert into research.audit_events(actor,tenant_id,action,target)
      values (research.actor(),conn.tenant_id,'shared_provider_refresh_refused',c::text);
    return jsonb_build_object('state','shared');
  end if;
  select * into a from research.refresh_attempts where connection_id=c and epoch=e and revision=rev;
  if found then
    if a.status='started' and a.started_at > clock_timestamp()-interval '2 minutes' then return jsonb_build_object('state','busy'); end if;
    if a.status='started' then
      update research.refresh_attempts set status='uncertain',finished_at=clock_timestamp() where id=a.id;
      insert into research.audit_events(actor,tenant_id,action,target)
        values (research.actor(),conn.tenant_id,'provider_refresh_outcome_unknown',a.id::text);
    end if;
    return jsonb_build_object('state','uncertain');
  end if;
  insert into research.refresh_attempts(connection_id,tenant_id,provider_family,external_account_id,epoch,revision,grant_digest,intent_kind,intent_id,lease_token)
    values(c,conn.tenant_id,family,conn.external_account_id,e,rev,fingerprint,kind,intent,lease) returning * into a;
  return jsonb_build_object('state','reserved','id',a.id);
end $$;

create function research.finish_refresh(aid uuid, lease uuid, ciphertext text, expires timestamptz) returns boolean
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare a research.refresh_attempts%rowtype; stored boolean := false;
begin
  select * into a from research.refresh_attempts where id=aid and lease_token=lease and status='started' for update;
  if not found then return false; end if;
  if ciphertext is not null and research.refresh_allowed(a.connection_id,a.intent_kind,a.intent_id,lease) then
    update research.connections set credential_ciphertext=ciphertext,credential_expires_at=expires,credential_revision=credential_revision+1,updated_at=clock_timestamp()
      where id=a.connection_id and tenant_id=a.tenant_id and status='active' and credential_epoch=a.epoch and credential_revision=a.revision;
    stored := found;
  end if;
  update research.refresh_attempts set status=case when stored then 'stored' else 'uncertain' end,finished_at=clock_timestamp() where id=a.id;
  insert into research.audit_events(actor,tenant_id,action,target)
    values (research.actor(),a.tenant_id,case when stored then 'provider_refresh_stored' else 'provider_refresh_outcome_unknown' end,a.id::text);
  return stored;
end $$;
revoke all on function research.refresh_allowed(uuid,text,uuid,uuid),research.reserve_refresh(uuid,int,int,text,uuid,uuid,text),
  research.finish_refresh(uuid,uuid,text,timestamptz) from public;
grant execute on function research.reserve_refresh(uuid,int,int,text,uuid,uuid,text),research.finish_refresh(uuid,uuid,text,timestamptz) to research_worker;


-- Both credential release and terminal state changes require a live lease.
create or replace function research.finish_run(r uuid, tok uuid, st text, err text, issue jsonb, retry_in_seconds int)
returns boolean language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if st not in ('queued','failed','interrupted','cancelled','authorization_required') then raise exception 'invalid terminal status %', st; end if;
  update research.import_runs set status = st, error = err, lease_token = null, lease_expires_at = null,
    finished_at = case when st = 'queued' then null else now() end,
    next_attempt_at = case when retry_in_seconds is null then next_attempt_at else now() + make_interval(secs => retry_in_seconds) end,
    issues = issues || jsonb_build_array(issue)
  where id = r and lease_token = tok and status='running' and lease_expires_at > clock_timestamp();
  return found;
end $$;

create or replace function research.run_secret(r uuid, tok uuid) returns text
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare run research.import_runs; c research.connections;
begin
  select * into run from research.import_runs where id = r;
  if run.id is null or run.lease_token is distinct from tok or run.status <> 'running' or run.lease_expires_at <= statement_timestamp() or run.cancel_requested then raise exception 'run lease not held' using errcode = '55000'; end if;
  if run.requested_by is distinct from research.actor() or not research.can(run.tenant_id, 'import') then raise exception 'not authorized' using errcode = '42501'; end if;
  select * into c from research.connections where id = run.connection_id;
  if c.id is null or c.tenant_id <> run.tenant_id then raise exception 'connection binding mismatch' using errcode = '42501'; end if;
  if c.status <> 'active' then raise exception 'connection is not active' using errcode = '55000'; end if;
  return c.credential_ciphertext;
end $$;

create or replace function research.op_secret(o uuid, tok uuid)
returns table(connection_ciphertext text, input_ciphertext text, aux_ciphertext text, connection jsonb)
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare op research.connection_ops; c research.connections;
begin
  select * into op from research.connection_ops where id = o;
  if op.id is null or op.lease_token is distinct from tok or op.status <> 'running' or op.lease_expires_at <= statement_timestamp() then raise exception 'operation lease not held' using errcode = '55000'; end if;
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

-- A reviewed adapter can identify an explicit throttle from the token endpoint.
-- Before any replacement was returned, the exact lease can release its reservation.
create function research.release_throttled_refresh(aid uuid,lease uuid) returns void
language sql security definer set search_path=pg_catalog,pg_temp as $$
  delete from research.refresh_attempts where id=aid and lease_token=lease and status='started'
$$;
revoke all on function research.release_throttled_refresh(uuid,uuid) from public;
grant execute on function research.release_throttled_refresh(uuid,uuid) to research_worker;
