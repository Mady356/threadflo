-- Adverts for sold-out pieces, and the card inside Shopify (lib/connection-agents, 27 and 9).
-- PROPOSED, NOT APPROVED, NOT APPLIED. Nothing writes here until THREADFLO_CONNECTION_AGENTS names the business and an owner or
-- admin switches one of the two on. Needs 20270101090000_connection_agents and 20261224060000_channel_orders_and_stock.
-- Of an advert only its id, its name as the shop wrote it, one day's spend, the currency and the product page it opens are kept.
-- Nothing about who saw it. Nothing here changes an advert, a listing, stock or a sale.
-- Additive only. Rollback: drop the functions here, then the three tables.

-- Yesterday's spend of each advert that was running when Meta was last asked. Each read replaces the one before.
create table public.meta_adverts (
  business_id uuid not null references public.meta_ads_connections(business_id) on delete cascade,
  ad_account_id text not null check (ad_account_id ~ '^act_[0-9]{1,20}$'),
  ad_id text not null check (ad_id ~ '^[0-9]{1,40}$'),
  -- The day the money was spent, as the advert account counts days.
  day date not null,
  name text not null check (length(name) between 1 and 200),
  spend numeric(14,2) not null check (spend >= 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  -- The one product page it opens, on whichever shop that is. An advert that opens anything else is not stored.
  product_host text not null check (length(product_host) between 1 and 253),
  product_handle text not null check (length(product_handle) between 1 and 255),
  observed_at timestamptz not null,
  primary key (business_id, ad_account_id, ad_id, day)
);

-- The address of each product a connected shop shows on its website: the last part of it, and the shop's own domain without "www.".
create table public.channel_product_pages (
  business_id uuid not null,
  provider text not null check (provider in ('shopify')),
  provider_account_id text not null check (length(provider_account_id) between 1 and 200),
  external_product_id text not null check (length(external_product_id) between 1 and 200),
  host text not null check (length(host) between 1 and 253),
  handle text not null check (length(handle) between 1 and 255),
  observed_at timestamptz not null,
  primary key (business_id, provider, provider_account_id, external_product_id),
  foreign key (business_id, provider) references public.provider_connections (business_id, provider) on delete cascade
);
create index channel_product_pages_handle on public.channel_product_pages (business_id, provider, provider_account_id, handle);

-- When Shopify last asked for the card. Not who asked, and not for which product.
create table public.shopify_card_asks (
  business_id uuid primary key,
  provider text not null default 'shopify' check (provider = 'shopify'),
  provider_account_id text not null check (length(provider_account_id) between 1 and 200),
  last_asked_at timestamptz not null,
  foreign key (business_id, provider) references public.provider_connections (business_id, provider) on delete cascade
);

alter table public.meta_adverts enable row level security;
alter table public.channel_product_pages enable row level security;
alter table public.shopify_card_asks enable row level security;
revoke all on public.meta_adverts, public.channel_product_pages, public.shopify_card_asks from public, anon, authenticated;
grant select, insert, update, delete on public.meta_adverts, public.channel_product_pages, public.shopify_card_asks to service_role;

-- p_adverts: [{ "id", "day", "name", "spend", "currency", "host", "handle" }], all of one read. An older read never replaces a newer one,
-- and a read that outlives its connection, or the choice of another advert account, is refused.
create function public.record_meta_adverts(p_business uuid, p_account text, p_observed_at timestamptz, p_adverts jsonb)
returns integer language plpgsql set search_path = public as $$
declare stored integer;
begin
  if coalesce(p_account, '') = '' or p_observed_at is null or jsonb_typeof(p_adverts) is distinct from 'array' then raise exception 'meta_adverts_invalid'; end if;
  -- Held for the whole step, so two reads that end together take turns.
  perform 1 from meta_ads_connections where business_id = p_business and ad_account_id = p_account for update;
  if not found then raise exception 'meta_ads_not_connected'; end if;
  if exists (select 1 from meta_adverts where business_id = p_business and ad_account_id = p_account and observed_at > p_observed_at) then return 0; end if;
  delete from meta_adverts where business_id = p_business;
  insert into meta_adverts (business_id, ad_account_id, ad_id, day, name, spend, currency, product_host, product_handle, observed_at)
  select p_business, p_account, x.id, x.day, x.name, x.spend, x.currency, x.host, x.handle, p_observed_at
  from jsonb_to_recordset(p_adverts) as x(id text, day date, name text, spend numeric, currency text, host text, handle text);
  get diagnostics stored = row_count;
  return stored;
end $$;

-- p_pages: [{ "id", "host", "handle" }]. p_complete is passed once, after every page of one read is stored. Only then do products
-- the shop took off its website drop out.
create function public.record_channel_product_pages(p_business uuid, p_account text, p_observed_at timestamptz, p_pages jsonb, p_complete boolean)
returns integer language plpgsql set search_path = public as $$
declare stored integer;
begin
  if coalesce(p_account, '') = '' or p_observed_at is null or jsonb_typeof(p_pages) is distinct from 'array' then raise exception 'channel_product_pages_invalid'; end if;
  perform channel_connected(p_business, p_account);
  insert into channel_product_pages as s (business_id, provider, provider_account_id, external_product_id, host, handle, observed_at)
  select p_business, 'shopify', p_account, x.id, x.host, x.handle, p_observed_at from jsonb_to_recordset(p_pages) as x(id text, host text, handle text)
  on conflict (business_id, provider, provider_account_id, external_product_id) do update set host = excluded.host, handle = excluded.handle, observed_at = excluded.observed_at
  where excluded.observed_at >= s.observed_at;
  get diagnostics stored = row_count;
  if p_complete then delete from channel_product_pages where business_id = p_business and provider = 'shopify' and provider_account_id = p_account and observed_at < p_observed_at; end if;
  return stored;
end $$;

-- One day's adverts that open a product page of the connected shop, each with that product. p_item null: every one. Otherwise only
-- those for a product matched to that item, or to one of its colours and sizes.
create function public.meta_adverts_of(p_business uuid, p_account text, p_ads_account text, p_day date, p_item uuid)
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('ad', a.ad_id, 'name', a.name, 'spend', a.spend, 'currency', a.currency, 'observedAt', a.observed_at, 'product', g.external_product_id)
    order by a.spend desc, a.ad_id, g.external_product_id), '[]'::jsonb)
  from meta_adverts a
  join channel_product_pages g on g.business_id = a.business_id and g.provider = 'shopify' and g.provider_account_id = p_account
    and g.handle = a.product_handle and a.product_host in (g.host, p_account)
  where a.business_id = p_business and a.ad_account_id = p_ads_account and a.day = p_day
    and (p_item is null or g.external_product_id in (select v.external_product_id from channel_matches(p_business, p_account) m
      join products p on p.id = m.product
      join channel_variant_observations v on v.business_id = p_business and v.provider = 'shopify' and v.provider_account_id = p_account and v.external_variant_id = m.variant
      where p.id = p_item or p.parent_product_id = p_item))
$$;

-- Every choice of these products that the shop still has, with the item it is matched to, if any. p_products null: every product
-- with at least one matched choice. Which match holds is decided in one place, channel_matches.
create function public.channel_choices_of(p_business uuid, p_account text, p_products text[])
returns jsonb language sql stable set search_path = public as $$
  with seen as materialized (
    select v.external_product_id as of_product, m.* from channel_matches(p_business, p_account) m
    join channel_variant_observations v on v.business_id = p_business and v.provider = 'shopify' and v.provider_account_id = p_account and v.external_variant_id = m.variant
    where m.live and v.external_product_id is not null and (p_products is null or v.external_product_id = any(p_products))
  )
  select coalesce(jsonb_agg(jsonb_build_object('product', of_product, 'choice', variant, 'title', title, 'options', options, 'onSale', on_sale, 'item', product, 'size', size, 'colour', colour)
    order by of_product, variant), '[]'::jsonb)
  from seen where p_products is not null or of_product in (select of_product from seen where product is not null)
$$;

create function public.shopify_card_asked(p_business uuid, p_account text, p_at timestamptz)
returns void language plpgsql set search_path = public as $$
begin
  perform channel_connected(p_business, p_account);
  insert into shopify_card_asks as s (business_id, provider_account_id, last_asked_at) values (p_business, p_account, p_at)
  on conflict (business_id) do update set provider_account_id = excluded.provider_account_id, last_asked_at = greatest(s.last_asked_at, excluded.last_asked_at);
end $$;

revoke all on function public.record_meta_adverts(uuid, text, timestamptz, jsonb), public.record_channel_product_pages(uuid, text, timestamptz, jsonb, boolean),
  public.meta_adverts_of(uuid, text, text, date, uuid), public.channel_choices_of(uuid, text, text[]), public.shopify_card_asked(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.record_meta_adverts(uuid, text, timestamptz, jsonb), public.record_channel_product_pages(uuid, text, timestamptz, jsonb, boolean),
  public.meta_adverts_of(uuid, text, text, date, uuid), public.channel_choices_of(uuid, text, text[]), public.shopify_card_asked(uuid, text, timestamptz) to service_role;
