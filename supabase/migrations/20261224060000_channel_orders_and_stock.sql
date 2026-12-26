-- What a connected Shopify shop says about its orders and stock. Read-only evidence: nothing here creates a Threadflo
-- sale, reserves a piece or changes stock. No customer name, contact or address is stored; the reader never asks for one.
-- Everything here goes with the connection (forget_channel). Additive only. Rollback: drop the ten functions, then the two tables.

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
  -- When Shopify was asked for this order and no longer had it. A deleted order sends no change, so it would stay "to send" for ever.
  gone_at timestamptz,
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
  -- False for an archived or draft product. Nobody can buy it, so its count is not compared and it needs no match.
  on_sale boolean not null,
  observed_at timestamptz not null,
  primary key (business_id, provider, provider_account_id, external_variant_id)
);

alter table public.channel_orders enable row level security;
alter table public.channel_stock_levels enable row level security;
revoke all on public.channel_orders, public.channel_stock_levels from public, anon, authenticated;
grant select, insert, update, delete on public.channel_orders, public.channel_stock_levels to service_role;

-- A read can outlive its connection. Holding the connection's row until this save is done means a disconnect waits for it and then
-- removes what it saved, and a save after the disconnect is refused.
create function public.channel_connected(p_business uuid, p_account text)
returns void language plpgsql set search_path = public as $$
begin
  perform 1 from provider_connections where business_id = p_business and provider = 'shopify' and account_id = p_account for share;
  if not found then raise exception 'channel_not_connected'; end if;
end $$;

-- Safe to repeat. An older copy of an order never replaces a newer one, whatever order the reads finish in.
create function public.record_channel_orders(p_business uuid, p_account text, p_observed_at timestamptz, p_orders jsonb)
returns integer language plpgsql set search_path = public as $$
declare stored integer;
begin
  if coalesce(p_account, '') = '' or p_observed_at is null or jsonb_typeof(p_orders) is distinct from 'array' then raise exception 'channel_orders_invalid'; end if;
  perform channel_connected(p_business, p_account);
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
    lines_complete = excluded.lines_complete, gone_at = null, observed_at = excluded.observed_at
  where (excluded.source_updated_at, excluded.observed_at) >= (o.source_updated_at, o.observed_at);
  get diagnostics stored = row_count;
  return stored;
end $$;

-- Whether something is left to send. Shopify gives an app the last 60 days only, so an older order can never be seen to be sent. It
-- stays listed, marked, for as long as a made-to-order piece may take, and then leaves.
create function public.channel_order_open(o public.channel_orders)
returns boolean language sql stable set search_path = public as $$
  select o.cancelled_at is null and o.gone_at is null and o.fulfilment_status not in ('FULFILLED', 'RESTOCKED') and o.placed_at > now() - interval '180 days'
    and (not o.lines_complete or exists (select 1 from jsonb_array_elements(o.lines) l where (l->>'toSend')::integer > 0))
$$;

-- The orders to ask Shopify about by name: unsent, recent enough for it to answer, and not in the read that just finished.
create function public.channel_orders_to_check(p_business uuid, p_account text, p_before timestamptz)
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(o.external_order_id order by o.placed_at), '[]'::jsonb) from channel_orders o
  where o.business_id = p_business and o.provider = 'shopify' and o.provider_account_id = p_account and o.observed_at < p_before
    and o.placed_at > now() - interval '55 days' and (o.gone_at is not null or channel_order_open(o))
$$;
create function public.record_channel_orders_checked(p_business uuid, p_account text, p_checked_at timestamptz, p_there jsonb, p_gone jsonb)
returns void language plpgsql set search_path = public as $$
begin
  perform channel_connected(p_business, p_account);
  update channel_orders o set gone_at = case when p_gone ? o.external_order_id then p_checked_at end
  where o.business_id = p_business and o.provider = 'shopify' and o.provider_account_id = p_account and o.observed_at < p_checked_at
    and (p_gone ? o.external_order_id or (o.gone_at is not null and p_there ? o.external_order_id));
end $$;

-- p_complete is passed once, after every page of one read is stored. Only then do variants the shop no longer has drop out.
create function public.record_channel_stock(p_business uuid, p_account text, p_observed_at timestamptz, p_levels jsonb, p_complete boolean)
returns integer language plpgsql set search_path = public as $$
declare stored integer;
begin
  if coalesce(p_account, '') = '' or p_observed_at is null or jsonb_typeof(p_levels) is distinct from 'array' then raise exception 'channel_stock_invalid'; end if;
  perform channel_connected(p_business, p_account);
  insert into channel_stock_levels as s (business_id, provider, provider_account_id, external_variant_id, available, on_sale, observed_at)
  select p_business, 'shopify', p_account, x.id, x.available, x."onSale", p_observed_at from jsonb_to_recordset(p_levels) as x(id text, available integer, "onSale" boolean)
  on conflict (business_id, provider, provider_account_id, external_variant_id) do update set available = excluded.available, on_sale = excluded.on_sale, observed_at = excluded.observed_at
  where excluded.observed_at >= s.observed_at;
  get diagnostics stored = row_count;
  if p_complete then
    delete from channel_stock_levels where business_id = p_business and provider = 'shopify' and provider_account_id = p_account and observed_at < p_observed_at;
  end if;
  return stored;
end $$;

-- One page of a shop's orders for the Sales screens, newest first. to_send: something is left to send.
-- done: everything else, sent and cancelled alike, so no order is missing from both. p_query looks in the order name, item
-- titles and SKUs; p_variants adds the variants behind a scanned Threadflo code.
create function public.channel_orders_page(p_business uuid, p_account text, p_view text, p_query text, p_variants text[], p_offset integer, p_limit integer)
returns jsonb language sql stable set search_path = public as $$
  with found as (
    select o.* from channel_orders o
    where o.business_id = p_business and o.provider = 'shopify' and o.provider_account_id = p_account
      and channel_order_open(o) = (p_view = 'to_send')
      and (coalesce(p_query, '') = '' or position(lower(p_query) in lower(o.order_name)) > 0
        or exists (select 1 from jsonb_array_elements(o.lines) l where position(lower(p_query) in lower(coalesce(l->>'title', '') || ' ' || coalesce(l->>'option', ''))) > 0
          or position(lower(p_query) in lower(coalesce(l->>'sku', ''))) > 0 or l->>'variant' = any(coalesce(p_variants, '{}'))))
  ), page as (select * from found order by placed_at desc, external_order_id desc offset greatest(p_offset, 0) limit least(greatest(p_limit, 1), 50))
  select jsonb_build_object('total', (select count(*) from found),
    'orders', coalesce((select jsonb_agg(to_jsonb(page) - 'business_id' order by placed_at desc, external_order_id desc) from page), '[]'::jsonb))
$$;

-- One row for each of the shop's items, or for the ones named. product: the Threadflo item a person matched it to, while that match
-- holds as on the matching screen: Shopify still has the item, nothing that was confirmed has changed, and ours is not archived.
-- decided: matched, or refused as not ours, and nothing has changed since. size and colour: what our item says of itself, because one
-- item can hold several sizes, written on each piece (lib/threadflo/shop-choice.ts).
-- Every look-up is a lateral of its own, so each row is found by its whole key. As plain joins, just after a shop's first read, when
-- Postgres has not counted its new rows yet, 5,000 items took 34 seconds; this way half of one.
create function public.channel_matches(p_business uuid, p_account text, p_variants text[] default null)
returns table (variant text, title text, options jsonb, live boolean, on_sale boolean, decided boolean, product uuid, size text, colour text, available integer, counted_at timestamptz)
language sql stable set search_path = public as $$
  select o.external_variant_id, o.product_title, o.options, o.deleted_at is null, o.deleted_at is null and coalesce(s.on_sale, true),
    coalesce(o.deleted_at is null and m.decided_fingerprint = o.fingerprint and (m.decision = 'rejected' or p.active), false),
    case when o.deleted_at is null and m.decision = 'confirmed' and m.decided_fingerprint = o.fingerprint and p.active then m.product_id end,
    p.size, p.colour, s.available, s.observed_at
  from channel_variant_observations o
  left join lateral (select x.decision, x.product_id, x.decided_fingerprint from channel_variant_mappings x
    where x.business_id = o.business_id and x.provider = o.provider and x.provider_account_id = o.provider_account_id
      and x.external_variant_id = o.external_variant_id limit 1) m on true
  left join lateral (select c.status is distinct from 'archived' and d.status is distinct from 'archived' as active,
      nullif(c.metadata->>'size', '') as size, coalesce(nullif(c.metadata->>'colour', ''), c.color) as colour
    from products c join products d on d.id = c.parent_product_id where c.id = m.product_id limit 1) p on true
  left join lateral (select x.available, x.on_sale, x.observed_at from channel_stock_levels x
    where x.business_id = o.business_id and x.provider = o.provider and x.provider_account_id = o.provider_account_id
      and x.external_variant_id = o.external_variant_id limit 1) s on true
  where o.business_id = p_business and o.provider = 'shopify' and o.provider_account_id = p_account and (p_variants is null or o.external_variant_id = any(p_variants))
$$;

-- What can be compared: matched items on sale, with what the shop says it can sell (null: it does not count that item) and the pieces
-- waiting in orders not sent yet, as far back as Shopify can still say. unmatched: items on sale that need a decision, which is what the
-- matching screen lists. offSale: items not on sale, which that screen leaves out. readAt: the oldest stock count held.
create function public.channel_stock_matches(p_business uuid, p_account text)
returns jsonb language sql stable set search_path = public as $$
  with waiting as (
    -- One object to look items up in, for the same reason as above.
    select coalesce(jsonb_object_agg(id, pieces), '{}'::jsonb) as pieces from (
      select l->>'variant' as id, sum((l->>'toSend')::integer) as pieces
      from channel_orders o cross join lateral jsonb_array_elements(o.lines) l
      where o.business_id = p_business and o.provider = 'shopify' and o.provider_account_id = p_account
        and o.placed_at > now() - interval '60 days' and channel_order_open(o) and l->>'variant' is not null
      group by 1) w
  ), seen as materialized (select * from channel_matches(p_business, p_account))
  select jsonb_build_object(
    'readAt', (select min(observed_at) from channel_stock_levels where business_id = p_business and provider = 'shopify' and provider_account_id = p_account),
    'unmatched', (select count(*) from seen where on_sale and not decided),
    'offSale', coalesce((select jsonb_agg(variant) from seen where live and not on_sale), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(jsonb_build_object('product', seen.product, 'title', seen.title, 'options', seen.options,
        'size', seen.size, 'colour', seen.colour, 'available', seen.available, 'waiting', coalesce((waiting.pieces->>seen.variant)::integer, 0)) order by seen.variant)
      from seen cross join waiting where seen.product is not null and seen.on_sale and seen.counted_at is not null), '[]'::jsonb))
$$;

-- Ends the connection and removes what it brought, together or not at all. The product list and a person's matches stay.
create function public.forget_channel(p_business uuid)
returns void language plpgsql set search_path = public as $$
begin
  delete from provider_connections where business_id = p_business and provider = 'shopify';
  delete from channel_orders where business_id = p_business and provider = 'shopify';
  delete from channel_stock_levels where business_id = p_business and provider = 'shopify';
end $$;

revoke all on function public.channel_connected(uuid, text), public.record_channel_orders(uuid, text, timestamptz, jsonb), public.channel_order_open(public.channel_orders),
  public.channel_orders_to_check(uuid, text, timestamptz), public.record_channel_orders_checked(uuid, text, timestamptz, jsonb, jsonb),
  public.record_channel_stock(uuid, text, timestamptz, jsonb, boolean), public.channel_orders_page(uuid, text, text, text, text[], integer, integer),
  public.channel_matches(uuid, text, text[]), public.channel_stock_matches(uuid, text), public.forget_channel(uuid) from public, anon, authenticated;
grant execute on function public.channel_connected(uuid, text), public.record_channel_orders(uuid, text, timestamptz, jsonb), public.channel_order_open(public.channel_orders),
  public.channel_orders_to_check(uuid, text, timestamptz), public.record_channel_orders_checked(uuid, text, timestamptz, jsonb, jsonb),
  public.record_channel_stock(uuid, text, timestamptz, jsonb, boolean), public.channel_orders_page(uuid, text, text, text, text[], integer, integer),
  public.channel_matches(uuid, text, text[]), public.channel_stock_matches(uuid, text), public.forget_channel(uuid) to service_role;
