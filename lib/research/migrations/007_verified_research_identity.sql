-- Apply only to the dedicated research store. The broker is provisioned separately.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'research_identity_broker') then
    create role research_identity_broker nologin nosuperuser nocreatedb nocreaterole nobypassrls noreplication;
  end if;
end $$;
grant usage on schema research to research_identity_broker;

create table research.actor_tickets (
  digest text primary key check (digest ~ '^[0-9a-f]{64}$'),
  researcher_id uuid not null references research.researchers(id) on delete cascade,
  expires_at timestamptz not null
);
create index actor_tickets_expiration on research.actor_tickets(expires_at);
create table research.actor_transactions (
  transaction_id xid8 primary key,
  backend_id int not null,
  researcher_id uuid not null references research.researchers(id) on delete cascade,
  expires_at timestamptz not null
);
create index actor_transactions_expiration on research.actor_transactions(expires_at);
alter table research.actor_tickets enable row level security;
alter table research.actor_transactions enable row level security;
revoke all on research.actor_tickets, research.actor_transactions from public, research_app, research_worker, research_identity_broker;

create function research.issue_actor_ticket(subject uuid, digest text, expires timestamptz)
returns uuid language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare researcher uuid;
begin
  if expires <= clock_timestamp() or expires > clock_timestamp() + interval '30 seconds' then
    raise exception 'invalid research ticket lifetime' using errcode = '22023';
  end if;
  select id into researcher from research.researchers where external_user_id = subject::text and disabled_at is null;
  if researcher is null then return null; end if;
  delete from research.actor_tickets where expires_at <= clock_timestamp();
  delete from research.actor_transactions where expires_at <= clock_timestamp();
  insert into research.actor_tickets values (digest, researcher, expires);
  return researcher;
end $$;

create function research.activate_actor_ticket(ticket text)
returns uuid language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare identity research.actor_tickets%rowtype;
begin
  if ticket is null or ticket !~ '^[A-Za-z0-9_-]{43}$' then return null; end if;
  delete from research.actor_tickets t
    where t.digest = encode(sha256(convert_to(ticket, 'UTF8')), 'hex') and t.expires_at > clock_timestamp()
      and exists (select 1 from research.researchers r where r.id = t.researcher_id and r.disabled_at is null)
    returning * into identity;
  if not found then return null; end if;
  insert into research.actor_transactions values (pg_current_xact_id(), pg_backend_pid(), identity.researcher_id, identity.expires_at);
  return identity.researcher_id;
end $$;
revoke all on function research.issue_actor_ticket(uuid,text,timestamptz), research.activate_actor_ticket(text) from public;
grant execute on function research.issue_actor_ticket(uuid,text,timestamptz) to research_identity_broker;
grant execute on function research.activate_actor_ticket(text) to research_app;

create or replace function research.actor() returns uuid
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select case
    when pg_has_role(session_user, 'research_worker', 'MEMBER')
       or exists (select 1 from research.store_meta where key = 'fixture_identity' and value = 'enabled')
      then nullif(current_setting('research.actor', true), '')::uuid
    else (select a.researcher_id from research.actor_transactions a
      join research.researchers r on r.id = a.researcher_id and r.disabled_at is null
      where a.transaction_id = pg_current_xact_id_if_assigned() and a.backend_id = pg_backend_pid()
        and a.expires_at > statement_timestamp())
  end
$$;

create or replace function research.researcher_for(external text) returns uuid
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select id from research.researchers where external_user_id = external and disabled_at is null
    and exists (select 1 from research.store_meta where key = 'fixture_identity' and value = 'enabled')
$$;

alter table research.tenants add column consent_expires_at timestamptz, add column consent_revoked_at timestamptz;
create or replace function research.can(t uuid, s text) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists(
    select 1 from research.grants g join research.researchers r on r.id = g.researcher_id
      join research.tenants tenant on tenant.id = g.tenant_id
    where g.tenant_id = t and g.researcher_id = research.actor() and r.disabled_at is null
      and g.revoked_at is null and (g.expires_at is null or g.expires_at > statement_timestamp()) and s = any(g.scopes)
      and (s = 'delete' or (tenant.consent_revoked_at is null
        and (tenant.consent_expires_at is null or tenant.consent_expires_at > statement_timestamp()))))
$$;
-- For live collection the owner must separately record current provider consent per tenant.
create table research.live_provider_approvals (
  tenant_id uuid not null references research.tenants(id) on delete cascade,
  provider text not null,
  approval_reference text not null,
  adapter_version text not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  primary key (tenant_id, provider)
);
alter table research.live_provider_approvals enable row level security;
revoke all on research.live_provider_approvals from public, research_app, research_worker;
create function research.live_provider_approved(t uuid, p text, ref text, version text) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (select 1 from research.live_provider_approvals a join research.tenants tnt on tnt.id = a.tenant_id
    where a.tenant_id = t and a.provider = p and a.approval_reference = ref and a.adapter_version = version and a.revoked_at is null
      and a.expires_at > statement_timestamp() and tnt.consent_revoked_at is null
      and tnt.consent_expires_at > statement_timestamp() and tnt.retention_until >= current_date)
$$;
revoke all on function research.live_provider_approved(uuid,text,text,text) from public;
grant execute on function research.live_provider_approved(uuid,text,text,text) to research_worker;
