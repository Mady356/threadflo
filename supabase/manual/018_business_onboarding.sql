-- Phone onboarding: business profile fields, memberships, invitations, OTP send limits.
-- user_profiles remains the active business pointer used by existing authorization.

alter table businesses add column if not exists business_types text[] not null default '{}';
alter table businesses add column if not exists city text;
alter table businesses add column if not exists preferred_language text not null default 'en';

create table if not exists business_memberships (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in (
    'owner', 'admin', 'manager', 'purchase', 'production', 'inventory', 'sales', 'viewer'
  )),
  created_at timestamptz not null default now(),
  unique (business_id, user_id)
);

create index if not exists business_memberships_user_idx on business_memberships(user_id);

create table if not exists business_invitations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  phone_e164 text not null,
  full_name text not null,
  role text not null check (role in ('admin', 'purchase', 'production', 'sales')),
  invited_by uuid not null references auth.users(id),
  token_hash text not null unique,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'revoked', 'expired')),
  expires_at timestamptz not null,
  sms_status text not null default 'not_configured' check (sms_status in ('not_configured', 'accepted', 'failed')),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  accepted_by uuid references auth.users(id)
);

create unique index if not exists business_invitations_open_phone_idx
  on business_invitations (business_id, phone_e164)
  where status = 'pending';

create table if not exists phone_auth_attempts (
  phone_hash text primary key,
  last_sent_at timestamptz not null,
  hour_bucket timestamptz not null,
  sends_this_hour integer not null default 1
);

alter table business_memberships enable row level security;
alter table business_invitations enable row level security;
alter table phone_auth_attempts enable row level security;

revoke all on business_memberships, business_invitations, phone_auth_attempts from anon, authenticated;

create or replace function public.create_owner_workspace(
  p_user_id uuid,
  p_full_name text,
  p_business_name text,
  p_business_types text[],
  p_city text,
  p_language text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  existing public.user_profiles%rowtype;
  biz_id uuid;
  entity_id uuid;
begin
  if p_user_id is null or length(trim(p_full_name)) < 2 or length(trim(p_business_name)) < 2 then
    raise exception 'invalid onboarding payload';
  end if;

  select * into existing from public.user_profiles where user_id = p_user_id;
  if found then
    return jsonb_build_object('created', false, 'business_id', existing.business_id, 'role', existing.role);
  end if;

  insert into public.businesses (name, business_types, city, preferred_language)
  values (
    trim(p_business_name),
    coalesce(p_business_types, '{}'),
    nullif(trim(p_city), ''),
    coalesce(nullif(trim(p_language), ''), 'en')
  )
  returning id into biz_id;

  insert into public.business_groups (id, name, auth_business_id, is_demo)
  values (biz_id, trim(p_business_name), biz_id, false)
  on conflict (id) do update set name = excluded.name, auth_business_id = excluded.auth_business_id, is_demo = false;

  insert into public.user_profiles (user_id, business_id, full_name, role)
  values (p_user_id, biz_id, trim(p_full_name), 'owner');

  insert into public.business_memberships (business_id, user_id, role)
  values (biz_id, p_user_id, 'owner');

  insert into public.company_entities (name, legal_name, entity_type, business_group_id, is_active)
  values (trim(p_business_name), trim(p_business_name), 'company', biz_id, true)
  returning id into entity_id;

  insert into public.inventory_locations (company_entity_id, business_group_id, name, location_type, is_active)
  values (entity_id, biz_id, coalesce(nullif(trim(p_city), ''), 'Main godown'), 'godown', true);

  return jsonb_build_object('created', true, 'business_id', biz_id, 'role', 'owner');
exception
  when unique_violation then
    select * into existing from public.user_profiles where user_id = p_user_id;
    if found then
      return jsonb_build_object('created', false, 'business_id', existing.business_id, 'role', existing.role);
    end if;
    raise;
end;
$$;

revoke all on function public.create_owner_workspace(uuid, text, text, text[], text, text) from public, anon, authenticated;
grant execute on function public.create_owner_workspace(uuid, text, text, text[], text, text) to service_role;
