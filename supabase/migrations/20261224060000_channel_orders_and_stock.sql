-- What a connected Shopify shop says about its orders and stock. Read-only evidence: nothing here creates a Threadflo
-- sale, reserves a piece or changes stock. No customer name, contact or address is stored; the reader never asks for one.
-- Additive only. Rollback: drop the two functions, then the two tables.

create table public.channel_orders (
  business_id uuid not null references public.businesses(id) on delete cascade,
  provider text not null check (provider in ('shopify')),
  provider_account_id text not null check (length(provider_account_id) between 1 and 200),
  external_order_id text not null check (length(external_order_id) between 1 and 200),
  order_name text not null check (length(order_name) between 1 and 100),
  placed_at timestamptz not null,
  source_updated_at timestamptz not null,
  cancelled_at timestamptz,
  is_test boolean not null default false,
  financial_status text check (length(financial_status) <= 60),
  fulfilment_status text not null check (length(fulfilment_status) between 1 and 60),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  total numeric(14,2) not null,
  outstanding numeric(14,2) not null,
  payment_methods jsonb not null default '[]'::jsonb check (jsonb_typeof(payment_methods) = 'array'),
  lines jsonb not null check (jsonb_typeof(lines) = 'array'),
  -- False when the order has more lines than one read returns. Such an order must never look fully matched.
  lines_complete boolean not null,
  first_seen_at timestamptz not null default now(),
  observed_at timestamptz not null,
  primary key (business_id, provider, provider_account_id, external_order_id)
);
create index channel_orders_recent on public.channel_orders (business_id, provider, provider_account_id, placed_at desc);

create table public.channel_stock_levels (
  business_id uuid not null references public.businesses(id) on delete cascade,
  provider text not null check (provider in ('shopify')),
  provider_account_id text not null check (length(provider_account_id) between 1 and 200),
  external_variant_id text not null check (length(external_variant_id) between 1 and 200),
  -- Null means the shop does not track this item. It is not zero.
  available integer,
  observed_at timestamptz not null,
  primary key (business_id, provider, provider_account_id, external_variant_id)
);

alter table public.channel_orders enable row level security;
alter table public.channel_stock_levels enable row level security;
revoke all on public.channel_orders, public.channel_stock_levels from public, anon, authenticated;
grant select, insert, update, delete on public.channel_orders, public.channel_stock_levels to service_role;

-- Safe to repeat. An older copy of an order never replaces a newer one, whatever order the reads finish in.
create function public.record_channel_orders(p_business uuid, p_account text, p_observed_at timestamptz, p_orders jsonb)
returns integer language plpgsql set search_path = public as $$
declare stored integer;
begin
  if coalesce(p_account, '') = '' or p_observed_at is null or jsonb_typeof(p_orders) is distinct from 'array' then raise exception 'channel_orders_invalid'; end if;
  insert into channel_orders as o (business_id, provider, provider_account_id, external_order_id, order_name, placed_at, source_updated_at, cancelled_at,
    is_test, financial_status, fulfilment_status, currency, total, outstanding, payment_methods, lines, lines_complete, observed_at)
  select p_business, 'shopify', p_account, x.id, x.name, x."placedAt", x."updatedAt", x."cancelledAt", x."isTest", x."financialStatus",
    x."fulfilmentStatus", x.currency, x.total, x.outstanding, x."paymentMethods", x.lines, x."linesComplete", p_observed_at
  from jsonb_to_recordset(p_orders) as x(id text, name text, "placedAt" timestamptz, "updatedAt" timestamptz, "cancelledAt" timestamptz, "isTest" boolean,
    "financialStatus" text, "fulfilmentStatus" text, currency text, total numeric, outstanding numeric, "paymentMethods" jsonb, lines jsonb, "linesComplete" boolean)
  on conflict (business_id, provider, provider_account_id, external_order_id) do update set
    order_name = excluded.order_name, placed_at = excluded.placed_at, source_updated_at = excluded.source_updated_at, cancelled_at = excluded.cancelled_at,
    is_test = excluded.is_test, financial_status = excluded.financial_status, fulfilment_status = excluded.fulfilment_status, currency = excluded.currency,
    total = excluded.total, outstanding = excluded.outstanding, payment_methods = excluded.payment_methods, lines = excluded.lines,
    lines_complete = excluded.lines_complete, observed_at = excluded.observed_at
  where (excluded.source_updated_at, excluded.observed_at) >= (o.source_updated_at, o.observed_at);
  get diagnostics stored = row_count;
  return stored;
end $$;

-- p_complete is passed once, after every page of one read is stored. Only then do variants the shop no longer has drop out.
create function public.record_channel_stock(p_business uuid, p_account text, p_observed_at timestamptz, p_levels jsonb, p_complete boolean)
returns integer language plpgsql set search_path = public as $$
declare stored integer;
begin
  if coalesce(p_account, '') = '' or p_observed_at is null or jsonb_typeof(p_levels) is distinct from 'array' then raise exception 'channel_stock_invalid'; end if;
  insert into channel_stock_levels as s (business_id, provider, provider_account_id, external_variant_id, available, observed_at)
  select p_business, 'shopify', p_account, x.id, x.available, p_observed_at from jsonb_to_recordset(p_levels) as x(id text, available integer)
  on conflict (business_id, provider, provider_account_id, external_variant_id) do update set available = excluded.available, observed_at = excluded.observed_at
  where excluded.observed_at >= s.observed_at;
  get diagnostics stored = row_count;
  if p_complete then
    delete from channel_stock_levels where business_id = p_business and provider = 'shopify' and provider_account_id = p_account and observed_at < p_observed_at;
  end if;
  return stored;
end $$;

revoke all on function public.record_channel_orders(uuid, text, timestamptz, jsonb), public.record_channel_stock(uuid, text, timestamptz, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.record_channel_orders(uuid, text, timestamptz, jsonb), public.record_channel_stock(uuid, text, timestamptz, jsonb, boolean) to service_role;
