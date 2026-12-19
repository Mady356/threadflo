-- Merchant Meta Ads connection (read-only, ads_read). One per business. The token is AES-GCM ciphertext
-- (META_TOKEN_ENCRYPTION_KEY) and is reachable only through the service role; no client role may read it.
create table public.meta_ads_connections (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  connected_by uuid references auth.users(id) on delete set null,
  meta_user_id text not null,
  token_ciphertext text not null check (token_ciphertext like 'v1:%'),
  token_expires_at timestamptz,
  granted_permissions text[] not null check (granted_permissions <@ array['ads_read','public_profile']::text[] and 'ads_read' = any(granted_permissions)),
  ad_account_id text check (ad_account_id ~ '^act_[0-9]{1,20}$'),
  ad_account_name text,
  currency text,
  timezone_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.meta_ads_connections enable row level security;
revoke all on public.meta_ads_connections from public, anon, authenticated;
