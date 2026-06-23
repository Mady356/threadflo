-- Auth business model for Supabase-backed production access.
-- Links auth.users to businesses via user_profiles.

create table if not exists businesses (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
);

create table if not exists user_profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  business_id uuid not null references businesses(id) on delete cascade,
  full_name text not null,
  role text not null check (role in (
    'owner', 'admin', 'manager', 'purchase', 'production', 'inventory', 'sales', 'viewer'
  )),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists user_profiles_business_id_idx on user_profiles(business_id);

alter table businesses enable row level security;
alter table user_profiles enable row level security;

-- Users can read their own business.
create policy businesses_select_member on businesses
  for select to authenticated
  using (
    exists (
      select 1 from user_profiles up
      where up.business_id = businesses.id
        and up.user_id = auth.uid()
    )
  );

-- Users can read profiles in their business.
create policy user_profiles_select_same_business on user_profiles
  for select to authenticated
  using (
    business_id in (
      select business_id from user_profiles where user_id = auth.uid()
    )
  );

-- Users can read their own profile even before business membership is visible elsewhere.
create policy user_profiles_select_self on user_profiles
  for select to authenticated
  using (user_id = auth.uid());

-- Service role bypasses RLS. Initial signup provisioning uses SUPABASE_SERVICE_ROLE_KEY server-side.
-- For direct client inserts (optional future path), authenticated users may insert only their own owner profile once:
create policy user_profiles_insert_self_owner on user_profiles
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and role = 'owner'
    and not exists (select 1 from user_profiles where user_id = auth.uid())
  );

create policy businesses_insert_authenticated on businesses
  for insert to authenticated
  with check (true);

-- Block updates/deletes from anon/authenticated clients for now; use service role or admin tooling.
revoke all on table businesses from anon;
revoke all on table user_profiles from anon;
grant select, insert on table businesses to authenticated;
grant select, insert on table user_profiles to authenticated;
