-- A separate, opt-in read queue. Only Bridge's server can access this transport.
begin;

create table public.bridge_tally_research_grants (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  approval_reference text not null check (length(approval_reference) between 1 and 300),
  research_tenant_id uuid not null,
  researcher_id uuid not null,
  business_id uuid not null references public.businesses(id) on delete cascade,
  device_id uuid not null references public.bridge_devices(id) on delete cascade,
  erp_connection_id uuid not null references public.erp_connections(id) on delete cascade,
  company_guid text not null check (company_guid ~ '^[A-Za-z0-9-]{1,100}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  check (expires_at > created_at)
);
create index bridge_tally_research_device on public.bridge_tally_research_grants(business_id, device_id) where revoked_at is null;

create table public.bridge_tally_research_reads (
  id uuid primary key default gen_random_uuid(),
  grant_id uuid not null references public.bridge_tally_research_grants(id) on delete cascade,
  requester_id uuid not null,
  idempotency_key text not null check (idempotency_key ~ '^[0-9a-f]{64}$'),
  kind text not null check (kind in ('tally.company_info', 'tally.read_summary', 'tally.read_collection')),
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 4096),
  state text not null default 'queued' check (state in ('queued', 'running', 'done', 'failed')),
  attempts int not null default 0,
  lease uuid,
  lease_until timestamptz,
  authorized boolean not null default false,
  available_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 minutes'),
  reply_xml text check (octet_length(reply_xml) <= 2097152),
  error_code text,
  unique (grant_id, requester_id, idempotency_key)
);
create index bridge_tally_research_ready on public.bridge_tally_research_reads(grant_id, available_at) where state in ('queued', 'running');
create index bridge_tally_research_expiry on public.bridge_tally_research_reads(expires_at);

alter table public.bridge_tally_research_grants enable row level security;
alter table public.bridge_tally_research_reads enable row level security;
revoke all on public.bridge_tally_research_grants, public.bridge_tally_research_reads from public, anon, authenticated, service_role;

create function public.bridge_tally_research_rpc(p_action text, p_input jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  worker_action boolean := p_action in ('describe', 'submit', 'status');
  device_action boolean := p_action in ('poll', 'authorize', 'inspect', 'complete');
  g public.bridge_tally_research_grants%rowtype;
  j public.bridge_tally_research_reads%rowtype;
  e public.erp_connections%rowtype;
  code text;
  current_timepoint timestamptz := clock_timestamp();
  grant_info jsonb;
begin
  if not (worker_action or device_action) then return null; end if;

  -- Lock the selected grant first. This serializes claims, duplicate submissions, and revocation.
  select a.* into g
  from public.bridge_tally_research_grants a
  join public.erp_connections c on
    c.id = a.erp_connection_id and c.business_id = a.business_id and c.device_id = a.device_id
  join public.bridge_devices d on d.id = a.device_id and d.business_id = a.business_id
  where a.revoked_at is null and a.expires_at > current_timepoint
    and a.approval_reference = p_input->>'approvalReference'
    and d.revoked_at is null
    and c.provider = 'tally' and c.connection_mode = 'bridge_local_http'
    and c.status = 'connected' and c.disconnected_at is null
    and nullif(btrim(c.config->>'company'), '') is not null
    and c.config->>'companyGuid' = a.company_guid
    and coalesce(c.config->>'expectedCompanyGuid', a.company_guid) = a.company_guid
    and (
      (worker_action and a.token_hash = p_input->>'tokenHash'
        and a.research_tenant_id::text = p_input->>'tenantId' and a.business_id::text = p_input->>'businessId'
        and a.device_id::text = p_input->>'deviceId' and a.erp_connection_id::text = p_input->>'erpConnectionId'
        and a.company_guid = p_input->>'companyGuid')
      or
      (device_action and a.business_id::text = p_input->>'businessId' and a.device_id::text = p_input->>'deviceId'
        and d.token_version::text = p_input->>'tokenVersion'
        and exists (
          select 1 from public.bridge_tally_research_reads w where w.grant_id = a.id
            and w.expires_at > current_timepoint
            and (case when p_action = 'poll' then w.attempts < 5 and (
              (w.state = 'queued' and w.available_at <= current_timepoint)
              or (w.state = 'running' and w.lease_until <= current_timepoint)
            ) else w.id::text = p_input->>'jobId' end)
        ))
    )
  order by a.created_at, a.id limit 1 for update of a for share of c, d;
  if not found then return null; end if;

  select * into e from public.erp_connections where id = g.erp_connection_id;
  grant_info := jsonb_build_object(
    'tenantId', g.research_tenant_id, 'researcherId', g.researcher_id,
    'businessId', g.business_id, 'erpConnectionId', g.erp_connection_id,
    'deviceId', g.device_id, 'companyGuid', g.company_guid, 'company', e.config->>'company'
  );

  -- Give the Bridge service enough context for its separate research-store grant check.
  if p_action = 'describe' then return grant_info; end if;

  if p_action = 'submit' then
    delete from public.bridge_tally_research_reads where grant_id = g.id and expires_at <= current_timepoint;
    select * into j from public.bridge_tally_research_reads where grant_id = g.id and requester_id::text = p_input->>'actorId' and idempotency_key = p_input->>'idempotencyKey';
    if found then
      if j.kind <> p_input->>'kind' or j.payload <> p_input->'payload' then return null; end if;
      -- A resumed read can reuse its idempotency key after its previous attempt budget is exhausted.
      if (j.state = 'failed' and j.error_code in ('device_offline', 'tally_unavailable'))
        or (j.state = 'running' and j.attempts >= 5 and j.lease_until <= current_timepoint) then
        update public.bridge_tally_research_reads set state = 'queued', attempts = 0, lease = null, lease_until = null,
          authorized = false, error_code = null, available_at = current_timepoint,
          expires_at = current_timepoint + interval '30 minutes' where id = j.id returning * into j;
      end if;
    else
      if (select count(*) from public.bridge_tally_research_reads
        where grant_id = g.id and state in ('queued', 'running') and attempts < 5) >= 16
        then return jsonb_build_object('queueFull', true); end if;
      insert into public.bridge_tally_research_reads(grant_id, requester_id, idempotency_key, kind, payload)
      values (g.id, (p_input->>'actorId')::uuid, p_input->>'idempotencyKey', p_input->>'kind', p_input->'payload')
      returning * into j;
    end if;
    return jsonb_build_object('jobId', j.id);
  end if;

  if p_action = 'poll' then
    select * into j from public.bridge_tally_research_reads
      where grant_id = g.id and expires_at > current_timepoint and attempts < 5
        and ((state = 'queued' and available_at <= current_timepoint) or (state = 'running' and lease_until <= current_timepoint))
      order by available_at, id limit 1 for update;
    if not found then return null; end if;
    update public.bridge_tally_research_reads set state = 'running', attempts = attempts + 1, lease = gen_random_uuid(),
      lease_until = least(expires_at, current_timepoint + interval '120 seconds'), authorized = false
      where id = j.id returning * into j;
    return jsonb_build_object('jobId', j.id, 'lease', j.lease);
  end if;

  select * into j from public.bridge_tally_research_reads
    where grant_id = g.id and id::text = p_input->>'jobId' for update;
  if not found then return null; end if;

  grant_info := grant_info || jsonb_build_object('requesterId', j.requester_id);

  if p_action = 'status' then
    if j.requester_id::text is distinct from p_input->>'actorId' then return null; end if;
    if j.kind is distinct from p_input->>'kind' or j.payload is distinct from p_input->'payload' then return null; end if;
    if j.expires_at <= current_timepoint or (j.state = 'running' and j.attempts >= 5 and j.lease_until <= current_timepoint)
      then return jsonb_build_object('state', 'failed', 'errorCode', 'device_offline'); end if;
    return jsonb_build_object('state', j.state, 'xml', j.reply_xml, 'errorCode', j.error_code);
  end if;

  if j.lease::text is distinct from p_input->>'lease' or j.expires_at <= current_timepoint then return null; end if;
  if j.state in ('done', 'failed') then
    if p_action = 'inspect' then return grant_info; end if;
    if p_action = 'complete' then return jsonb_build_object('ok', true); end if;
  end if;
  if j.state <> 'running' or j.lease_until <= current_timepoint then return null; end if;

  if p_action = 'authorize' then
    if j.authorized then return null; end if;
    update public.bridge_tally_research_reads set authorized = true where id = j.id;
    return grant_info || jsonb_build_object('kind', j.kind, 'payload', j.payload);
  end if;

  if not j.authorized then return null; end if;
  if p_action = 'inspect' then return grant_info; end if;
  code := p_input->>'errorCode';
  if p_input->>'xml' is not null and code is null then
    update public.bridge_tally_research_reads set state = 'done', reply_xml = p_input->>'xml' where id = j.id;
  elsif code in ('device_offline', 'tally_unavailable') and j.attempts < 5 then
    update public.bridge_tally_research_reads set state = 'queued', authorized = false, lease = null, lease_until = null,
      available_at = current_timepoint + make_interval(secs => 5 * j.attempts) where id = j.id;
  else
    update public.bridge_tally_research_reads set state = 'failed', error_code = coalesce(code, 'invalid_reply') where id = j.id;
  end if;
  return jsonb_build_object('ok', true);
end
$$;
revoke all on function public.bridge_tally_research_rpc(text, jsonb) from public, anon, authenticated;
grant execute on function public.bridge_tally_research_rpc(text, jsonb) to service_role;

-- Retention can be called by Bridge deployment tooling even if all devices are offline.
create function public.bridge_tally_research_prune() returns void
language sql security definer set search_path = pg_catalog, public as $$
  delete from public.bridge_tally_research_reads r using public.bridge_tally_research_grants g
  where r.grant_id = g.id and (r.expires_at <= now() or g.revoked_at is not null or g.expires_at <= now());
$$;
revoke all on function public.bridge_tally_research_prune() from public, anon, authenticated;
grant execute on function public.bridge_tally_research_prune() to service_role;
commit;
