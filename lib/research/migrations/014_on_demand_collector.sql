-- Research database only. A heartbeat conveys availability, never tenant/work details.
create table research.collector_heartbeats (
  session_id uuid primary key,
  expires_at timestamptz not null
);
alter table research.collector_heartbeats enable row level security;
revoke all on research.collector_heartbeats from public, research_app, research_worker;

create function research.collector_heartbeat(s uuid, ready boolean) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if ready then
    delete from research.collector_heartbeats where expires_at <= statement_timestamp();
    insert into research.collector_heartbeats values (s, statement_timestamp() + interval '12 seconds')
      on conflict (session_id) do update set expires_at = excluded.expires_at;
  else
    delete from research.collector_heartbeats where session_id=s;
  end if;
end $$;

create function research.collector_available(t uuid) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select research.can(t,'read') and exists (
    select from research.collector_heartbeats where expires_at > statement_timestamp())
$$;

-- Only the collector needs to know when to wake. Do not return rows, actors or tenant IDs.
create function research.collector_next_due() returns timestamptz
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select min(wake_at) from (
    select min(next_attempt_at) as wake_at from research.import_runs where status='queued'
    union all select min(lease_expires_at) from research.import_runs where status='running'
    union all select min(least(next_attempt_at,expires_at)) from research.connection_ops where status='queued'
    union all select min(lease_expires_at) from research.connection_ops where status='running'
  ) deadlines
$$;

-- Voluntary shutdown releases only the worker's current lease. The run's authorized intent,
-- checkpoint, pending async task and retry history stay in the same durable row.
create function research.pause_session_run(rid uuid, tok uuid) returns boolean
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  update research.import_runs
     set status=case when cancel_requested then 'cancelled' else 'queued' end,
         finished_at=case when cancel_requested then statement_timestamp() else null end,
         next_attempt_at=statement_timestamp(), lease_owner=null, lease_token=null, lease_expires_at=null,
         attempt=greatest(0,attempt-1)
   where id=rid and lease_token=tok and lease_expires_at > statement_timestamp() and status='running';
  return found;
end $$;
revoke all on function research.collector_heartbeat(uuid,boolean), research.collector_available(uuid),
  research.collector_next_due(), research.pause_session_run(uuid,uuid) from public;
grant execute on function research.collector_heartbeat(uuid,boolean), research.collector_next_due(),
  research.pause_session_run(uuid,uuid) to research_worker;
grant execute on function research.collector_available(uuid) to research_app;
grant select (lease_expires_at) on research.connection_ops to research_app;

-- Expired evidence becomes inaccessible even between maintenance jobs.
create or replace function research.can(t uuid, s text) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists(
    select 1 from research.grants g join research.researchers r on r.id = g.researcher_id
      join research.tenants tenant on tenant.id = g.tenant_id
    where g.tenant_id = t and g.researcher_id = research.actor() and r.disabled_at is null
      and g.revoked_at is null and (g.expires_at is null or g.expires_at > statement_timestamp()) and s = any(g.scopes)
      and (s = 'delete' or (tenant.consent_revoked_at is null
        and (tenant.consent_expires_at is null or tenant.consent_expires_at > statement_timestamp())
        and (tenant.retention_until is null or tenant.retention_until >= current_date))))
$$;

do $$ begin
  if not exists (select from pg_roles where rolname='research_retention') then
    create role research_retention nologin nosuperuser nocreatedb nocreaterole nobypassrls noreplication;
  end if;
end $$;
grant usage on schema research to research_retention;
create or replace function research.apply_retention() returns int
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare t uuid; n int := 0;
begin
  perform pg_advisory_xact_lock(367101819, 8);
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
-- The maintenance login cannot read evidence or assume any application role.
create function research.purge_expired_evidence() returns int
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if to_regclass('public.businesses') is not null
     or not exists (select from research.store_meta where key='store' and value='threadflo_research')
  then raise exception 'Not an isolated research store'; end if;
  return research.apply_retention();
end $$;
revoke all on function research.purge_expired_evidence() from public;
grant execute on function research.purge_expired_evidence() to research_retention;
update research.store_meta set value='14' where key='schema_version';
