-- Let provider_connections hold a merchant's Delhivery or Shiprocket token (encrypted, service role only, as before).
-- Neither courier has a read-only token, so the row says 'unscoped_token' instead of claiming a read scope.
alter table public.provider_connections
  drop constraint provider_connections_provider_check,
  drop constraint provider_connections_read_only,
  drop constraint provider_connections_account,
  add constraint provider_connections_provider_check check (provider in ('shopify', 'razorpay', 'delhivery', 'shiprocket')),
  add constraint provider_connections_read_only check (
    (provider = 'shopify' and not public.exists_non_read_scope(granted_scope))
    or (provider = 'razorpay' and granted_scope = array['read_only']::text[])
    or (provider in ('delhivery', 'shiprocket') and granted_scope = array['unscoped_token']::text[])
  ),
  add constraint provider_connections_account check (
    (provider = 'shopify' and account_id ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$')
    or (provider = 'razorpay' and account_id ~ '^acc_[a-zA-Z0-9_]+$')
    or (provider = 'delhivery' and length(account_id) between 1 and 128)
    or (provider = 'shiprocket' and account_id ~ '^[0-9]{1,20}$')
  );
