begin;

-- Pairing a printer or a Tally agent does not grant access to cloud books.
create table bridge_zoho_device_grants (
  device_id uuid primary key references bridge_devices(id) on delete cascade,
  id uuid not null unique default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  connection_id uuid not null references accounting_connections(id) on delete cascade,
  company_entity_id uuid not null references company_entities(id),
  organization_id text,
  organizations jsonb not null default '[]' check(jsonb_typeof(organizations)='array'),
  currency text,
  connected_at timestamptz not null,
  granted_by uuid not null references auth.users(id),
  confirmed_at timestamptz
);
alter table bridge_zoho_device_grants enable row level security;
revoke all on bridge_zoho_device_grants from public, anon, authenticated;
grant select, insert, update, delete on bridge_zoho_device_grants to service_role;

-- Scope and revision are checked inside the same transaction as the underlying
-- accounting write. In particular an OAuth reconnect invalidates old approvals.
create function bridge_zoho_device_review(p_business uuid, p_actor uuid, p_device uuid,
  p_grant uuid, p_action text, p_input jsonb default '{}'::jsonb) returns jsonb
language plpgsql security invoker set search_path=public as $$
declare
  g bridge_zoho_device_grants%rowtype;
  c accounting_connections%rowtype;
  s bridge_cloud_settings%rowtype;
  revision text;
  choices jsonb;
begin
  select * into g from bridge_zoho_device_grants where device_id=p_device and business_id=p_business
    and granted_by=p_actor and (id=p_grant or (p_grant is null and p_action='session')) for update;
  if not found then
    if p_action='session' then return null; end if;
    raise exception 'device_grant_changed';
  end if;
  select * into c from accounting_connections where id=g.connection_id and business_id=p_business
    and provider='zoho_books' and status='connected' and connected_at=g.connected_at
    and (provider_organization_id=g.organization_id or (g.organization_id is null and
      (provider_organization_id is null or exists(select 1 from jsonb_array_elements(g.organizations) o where o->>'id'=provider_organization_id))))
    for update;
  if c.id is null or not exists (
    select 1 from bridge_devices d join user_profiles u on u.user_id=d.paired_by and u.business_id=d.business_id
      join company_entities e on e.id=g.company_entity_id and e.is_active
      join business_groups b on b.id=e.business_group_id and b.auth_business_id=d.business_id
      left join inventory_locations l on l.id=d.location_id
      where d.id=p_device and d.business_id=p_business and d.paired_by=p_actor and d.revoked_at is null
      and u.role in ('owner','admin') and not coalesce(b.is_demo,false)
      and (d.location_id is null or l.company_entity_id=e.id) for share of d,u,e,b
    ) then
    if p_action='session' then return null; end if;
    raise exception 'device_scope_changed';
  end if;
  select * into s from bridge_cloud_settings where connection_id=c.id;
  if s.connection_id is not null and (s.company_entity_id<>g.company_entity_id or s.organization_id is distinct from c.provider_organization_id) then
    if p_action='session' then return null; end if;
    raise exception 'accounting_store_changed';
  end if;
  choices := case when c.provider_organization_id is null then g.organizations else
    jsonb_build_array(jsonb_build_object('id',c.provider_organization_id,'name',c.provider_organization_name,
      'currency',coalesce(g.currency,(select o->>'currency' from jsonb_array_elements(g.organizations) o where o->>'id'=c.provider_organization_id)))) end;
  -- The existing cloud mapping writers lock this same connection.
  select md5(jsonb_build_array(
    (select jsonb_agg(jsonb_build_array(mapping_kind,local_key,remote_id) order by mapping_kind,local_key)
       from accounting_field_mappings where connection_id=c.id),
    (select jsonb_agg(jsonb_build_array(local_entity_type,local_entity_id,remote_entity_id) order by local_entity_type,local_entity_id)
       from accounting_entity_links where connection_id=c.id),
    s.updated_at,g.confirmed_at,c.provider_organization_id)::text) into revision;
  if p_action='session' then
    return jsonb_build_object('grant',g.id,'connectionId',c.id,'organizationId',coalesce(c.provider_organization_id,''),'organizations',choices,
      'organization',c.provider_organization_name,'region',c.api_domain,'currency',g.currency,'entity',g.company_entity_id,
      'confirmed',g.confirmed_at is not null,'enabled',coalesce(s.enabled,false),
      'reviewed',s.reviewed_at is not null,'reviewedAt',s.reviewed_at,'revision',revision);
  end if;
  if (p_input->>'revision') is distinct from revision then raise exception 'accounting_review_changed'; end if;
  if p_action='select' then
    if not exists(select 1 from jsonb_array_elements(choices) o where o->>'id'=p_input->>'organization') then raise exception 'organization_not_granted'; end if;
    if c.provider_organization_id is null then
      if s.connection_id is not null or exists(select 1 from accounting_entity_links where connection_id=c.id)
        or exists(select 1 from bridge_cloud_outbox where connection_id=c.id)
        or exists(select 1 from accounting_field_mappings where connection_id=c.id) then raise exception 'existing_books_require_owner_review'; end if;
      update accounting_connections set provider_organization_id=p_input->>'organization',
        provider_organization_name=p_input->>'name',last_error_message=null,updated_at=now() where id=c.id;
    end if;
    update bridge_zoho_device_grants set confirmed_at=coalesce(confirmed_at,now()),organization_id=p_input->>'organization',
      currency=p_input->>'currency' where id=g.id;
  elsif g.confirmed_at is null then raise exception 'choose_organization_first';
  elsif p_action='bridge_cloud_save_mapping' then
    perform bridge_cloud_save_mapping(p_business,p_actor,c.id,p_input->>'p_kind',p_input->>'p_key',p_input->>'p_remote',p_input->>'p_label');
  elsif p_action='bridge_cloud_save_link' and p_input->>'p_kind' in ('customer','supplier','item') then
    perform bridge_cloud_save_link(p_business,p_actor,c.id,p_input->>'p_kind',(p_input->>'p_local')::uuid,p_input->>'p_remote');
  elsif p_action='bridge_cloud_configure' then
    perform bridge_cloud_configure(p_business,p_actor,c.id,g.company_entity_id,(p_input->>'p_enabled')::boolean,(p_input->>'p_reviewed')::boolean);
  elsif p_action='bridge_cloud_retry' then
    perform 1 from bridge_cloud_outbox where id=(p_input->>'p_job')::uuid and business_id=p_business
      and company_entity_id=g.company_entity_id and organization_id=g.organization_id and connection_id=c.id
      and status in ('blocked','uncertain') and (status='uncertain' or coalesce(error,'') !~* 'mapp(ing|ed)'
        or s.reviewed_at > coalesce(claimed_at,created_at)) for update;
    if not found then raise exception 'job_changed'; end if;
    perform bridge_cloud_retry(p_business,p_actor,(p_input->>'p_job')::uuid);
  else raise exception 'unsupported_review'; end if;
  return bridge_zoho_device_review(p_business,p_actor,p_device,p_grant,'session','{}'::jsonb);
end$$;
revoke all on function bridge_zoho_device_review(uuid,uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function bridge_zoho_device_review(uuid,uuid,uuid,uuid,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
