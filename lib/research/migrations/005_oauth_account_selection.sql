-- Dedicated research store only. Authenticated multi-account grants remain sealed until one authorized account is selected.
create table research.oauth_account_selections (
  id uuid primary key,
  tenant_id uuid not null references research.tenants(id) on delete cascade,
  provider text not null,
  researcher_id uuid not null,
  choices jsonb not null check (jsonb_typeof(choices) = 'array' and jsonb_array_length(choices) between 1 and 500),
  credential_ciphertext text,
  expires_at timestamptz not null default now() + interval '10 minutes',
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
alter table research.oauth_account_selections enable row level security;
create policy oauth_selection_read on research.oauth_account_selections for select to research_app
  using (researcher_id = research.actor() and research.can(tenant_id, 'manage'));
create policy oauth_selection_worker_insert on research.oauth_account_selections for insert to research_worker
  with check (researcher_id = research.actor() and research.can(tenant_id, 'manage'));
create policy oauth_selection_worker_update on research.oauth_account_selections for update to research_worker
  using (researcher_id = research.actor() and research.can(tenant_id, 'manage'))
  with check (researcher_id = research.actor() and research.can(tenant_id, 'manage'));
grant select (id, tenant_id, provider, researcher_id, choices, expires_at, consumed_at, created_at) on research.oauth_account_selections to research_app;
grant insert on research.oauth_account_selections to research_worker;
grant update (credential_ciphertext, consumed_at) on research.oauth_account_selections to research_worker;

alter table research.connection_ops drop constraint connection_ops_kind_check;
alter table research.connection_ops add constraint connection_ops_kind_check check (kind in ('connect','oauth_connect','oauth_select','health','discover','fetch_document','refresh','revoke'));
alter table research.connection_ops drop constraint scope_for_kind;
alter table research.connection_ops add constraint scope_for_kind check (required_scope = case when kind in ('connect','oauth_connect','oauth_select','revoke') then 'manage' else 'import' end);
alter table research.connection_ops drop constraint connection_for_kind;
alter table research.connection_ops add constraint connection_for_kind check ((kind in ('connect','oauth_connect','oauth_select')) = (connection_id is null));
-- A revocation remains runnable after the requester's grant is revoked (ops_read RLS would hide it).
-- Lock the leased operation during a worker transaction so replacement claims cannot race its writes.
create function research.operation_lease_current(o uuid, tok uuid) returns boolean
language plpgsql security definer set search_path = research, pg_temp as $$
begin
  perform 1 from research.connection_ops where id=o and lease_token=tok and requested_by=research.actor() and
    status='running' and lease_expires_at > now() and expires_at > now() for share;
  return found;
end $$;
revoke all on function research.operation_lease_current(uuid,uuid) from public;
grant execute on function research.operation_lease_current(uuid,uuid) to research_worker;

-- The web and collector logins have no direct SELECT privilege on the envelope column.
create function research.oauth_selection_secret(o uuid, tok uuid)
returns table(id uuid, tenant_id uuid, provider text, researcher_id uuid, choices jsonb, credential_ciphertext text)
language plpgsql stable security definer set search_path = research, pg_temp as $$
declare op research.connection_ops; s research.oauth_account_selections;
begin
  select * into op from research.connection_ops where connection_ops.id = o;
  if op.kind is distinct from 'oauth_select' or op.status <> 'running' or op.lease_token is distinct from tok or op.lease_expires_at <= now() or op.expires_at <= now() then
    raise exception 'selection operation lease not held' using errcode = '55000';
  end if;
  if op.requested_by is distinct from research.actor() or not research.can(op.tenant_id, 'manage') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select * into s from research.oauth_account_selections where oauth_account_selections.id::text = op.params->>'selection_id';
  if s.id is null or s.tenant_id <> op.tenant_id or s.provider <> op.provider or s.researcher_id <> op.requested_by or
     s.consumed_at is not null or s.expires_at <= now() or s.credential_ciphertext is null or
     not exists (select 1 from jsonb_array_elements(s.choices) c where c->>'id' = op.params->>'choice_id') then
    raise exception 'selection is unavailable or not authorized' using errcode = '42501';
  end if;
  return query select s.id, s.tenant_id, s.provider, s.researcher_id, s.choices, s.credential_ciphertext;
end $$;

create function research.expire_oauth_selections() returns int
language plpgsql security definer set search_path = research, pg_temp as $$
declare n int;
begin
  insert into research.audit_events(actor,tenant_id,action,target,detail)
    select researcher_id, tenant_id, 'oauth_grant_abandoned', id::text,
      jsonb_build_object('provider',provider,'reason','account selection expired; provider-side grant may require manual revocation')
    from research.oauth_account_selections where credential_ciphertext is not null and consumed_at is null and expires_at <= now();
  update research.oauth_account_selections set credential_ciphertext = null
    where credential_ciphertext is not null and (expires_at <= now() or consumed_at is not null);
  get diagnostics n = row_count;
  update research.oauth_states s set verifier_ciphertext = null where verifier_ciphertext is not null and
    (s.expires_at <= now() or exists (select 1 from research.connection_ops o where o.kind='oauth_connect' and
      o.params->>'state_hash'=s.state_hash and o.status in ('succeeded','failed','cancelled')));
  return n;
end $$;
revoke all on function research.oauth_selection_secret(uuid,uuid), research.expire_oauth_selections() from public;
grant execute on function research.oauth_selection_secret(uuid,uuid), research.expire_oauth_selections() to research_worker;
update research.store_meta set value = '5' where key = 'schema_version';
