-- Merchant connections to Shopify and Razorpay (read-only). One per business and provider.
-- Tokens are AES-GCM ciphertext (PROVIDER_TOKEN_ENCRYPTION_KEY) and are reachable only through the
-- service role; no client role may read this table. Meta Ads and Zoho Books keep their own tables.
-- Immutable helper for the read-only check below. Not callable by client roles.
create function public.exists_non_read_scope(scopes text[]) returns boolean
language sql immutable set search_path = '' as
$$ select exists (select 1 from unnest(scopes) as scope where scope !~ '^read_[a-z0-9_]+$') $$;
revoke all on function public.exists_non_read_scope(text[]) from public, anon, authenticated;

create table public.provider_connections (
  business_id uuid not null references public.businesses(id) on delete cascade,
  provider text not null check (provider in ('shopify', 'razorpay')),
  connected_by uuid references auth.users(id) on delete set null,
  account_id text not null,
  account_name text,
  access_ciphertext text not null check (access_ciphertext like 'v1:%'),
  refresh_ciphertext text check (refresh_ciphertext like 'v1:%'),
  access_expires_at timestamptz,
  refresh_expires_at timestamptz,
  granted_scope text[] not null check (cardinality(granted_scope) > 0),
  last_read_at timestamptz,
  last_read_summary jsonb,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (business_id, provider),
  -- The grant must be read-only: Shopify scopes all start with read_; Razorpay is exactly read_only.
  constraint provider_connections_read_only check (
    (provider = 'shopify' and not public.exists_non_read_scope(granted_scope))
    or (provider = 'razorpay' and granted_scope = array['read_only']::text[])
  ),
  constraint provider_connections_account check (
    (provider = 'shopify' and account_id ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$')
    or (provider = 'razorpay' and account_id ~ '^acc_[a-zA-Z0-9_]+$')
  )
);
alter table public.provider_connections enable row level security;
revoke all on public.provider_connections from public, anon, authenticated;
