-- A little more from a connected Shopify shop, for four of the agents on a shop's connections (lib/connection-agents, 4, 6, 7, 8).
-- PROPOSED, NOT APPROVED, NOT APPLIED. Nothing writes here until THREADFLO_CONNECTION_AGENTS names the business and an owner or
-- admin switches one of them on. Needs 20270101090000_connection_agents.
-- What a customer asked for on a custom piece is kept only while the piece is still to send. No customer's name, phone number,
-- e-mail address or street address is asked for, and a customer's note on a return never is.
-- Additive only. Rollback: drop the two triggers, the functions here, then the three tables. Everything in them came from Shopify.

-- What was asked for on one line of an order that is still to send: [{ "name": "Text", "value": "..." }]. A customer typed it, so it is
-- shown on that order's own page only, and it goes the moment the line is sent, taken off or cancelled (trigger below).
create table public.channel_custom_lines (
  business_id uuid not null,
  provider text not null,
  provider_account_id text not null,
  external_order_id text not null,
  line_id text not null,
  asked jsonb not null,
  -- Some of it was left out: too long, too many, or it looked like a phone number or an e-mail address.
  cut boolean not null default false,
  observed_at timestamptz not null,
  primary key (business_id, provider, provider_account_id, external_order_id, line_id),
  foreign key (business_id, provider, provider_account_id, external_order_id) references public.channel_orders on delete cascade
);

-- What a listing has, one row for each of the shop's products. The words of a description are not kept, only how long it is.
create table public.channel_listings (
  business_id uuid not null,
  provider text not null check (provider in ('shopify')),
  provider_account_id text not null check (length(provider_account_id) between 1 and 200),
  external_product_id text not null check (length(external_product_id) between 1 and 200),
  status text not null check (length(status) between 1 and 40),
  -- Null: not known. It is not none. Counted up to ten.
  photos integer check (photos between 0 and 10),
  description_length integer not null check (description_length >= 0),
  -- The choices nobody can buy now: counted by Shopify, none left, and not sold beyond that.
  sold_out jsonb not null default '[]'::jsonb check (jsonb_typeof(sold_out) = 'array'),
  observed_at timestamptz not null,
  primary key (business_id, provider, provider_account_id, external_product_id),
  foreign key (business_id, provider) references public.provider_connections (business_id, provider) on delete cascade
);

-- The reason chosen for each returned line, in Shopify's own words. Never the customer's note.
create table public.channel_return_reasons (
  business_id uuid not null,
  provider text not null,
  provider_account_id text not null,
  external_order_id text not null,
  return_line_id text not null check (length(return_line_id) between 1 and 200),
  line_id text check (length(line_id) <= 200),
  external_variant_id text check (length(external_variant_id) <= 200),
  reason text not null check (length(reason) between 1 and 80),
  reason_name text not null check (length(reason_name) between 1 and 80),
  quantity integer not null check (quantity > 0),
  returned_at timestamptz not null,
  observed_at timestamptz not null,
  primary key (business_id, provider, provider_account_id, external_order_id, return_line_id),
  foreign key (business_id, provider, provider_account_id, external_order_id) references public.channel_orders on delete cascade
);

alter table public.channel_custom_lines enable row level security;
alter table public.channel_listings enable row level security;
alter table public.channel_return_reasons enable row level security;
revoke all on public.channel_custom_lines, public.channel_listings, public.channel_return_reasons from public, anon, authenticated;
grant select, insert, update, delete on public.channel_custom_lines, public.channel_listings, public.channel_return_reasons to service_role;

-- p_orders: [{ "id", "lines": [{ "id", "asked", "cut" }] }], every unsent order of one page, also those with nothing asked for. What was
-- held for each is replaced. Each order is locked, so a send saved at the same moment is seen here, or removes what this saved.
-- An order that is not waiting any more is never given words, however late this arrives. Errors never repeat the words.
create function public.record_channel_custom_lines(p_business uuid, p_account text, p_observed_at timestamptz, p_orders jsonb)
returns integer language plpgsql set search_path = public as $$
declare o channel_orders%rowtype; given jsonb; stored integer := 0; n integer;
begin
  if coalesce(p_account, '') = '' or p_observed_at is null or jsonb_typeof(p_orders) is distinct from 'array' then raise exception 'channel_custom_invalid'; end if;
  perform channel_connected(p_business, p_account);
  for given in select value from jsonb_array_elements(p_orders) loop
    if exists (select 1 from jsonb_array_elements(given->'lines') l where jsonb_typeof(l->'asked') is distinct from 'array' or jsonb_array_length(l->'asked') not between 1 and 10
        or exists (select 1 from jsonb_array_elements(l->'asked') a where length(a->>'name') not between 1 and 200 or length(a->>'value') not between 1 and 200 or a->>'name' is null or a->>'value' is null))
      then raise exception 'channel_custom_invalid'; end if;
    select * into o from channel_orders where business_id = p_business and provider = 'shopify' and provider_account_id = p_account and external_order_id = given->>'id' for update;
    continue when not found;
    continue when exists (select 1 from channel_custom_lines c where c.business_id = p_business and c.provider = 'shopify' and c.provider_account_id = p_account and c.external_order_id = o.external_order_id and c.observed_at > p_observed_at);
    delete from channel_custom_lines c where c.business_id = p_business and c.provider = 'shopify' and c.provider_account_id = p_account and c.external_order_id = o.external_order_id;
    if channel_order_open(o) then
      insert into channel_custom_lines (business_id, provider, provider_account_id, external_order_id, line_id, asked, cut, observed_at)
      select distinct on (l->>'id') p_business, 'shopify', p_account, o.external_order_id, l->>'id', l->'asked', coalesce((l->>'cut')::boolean, false), p_observed_at
      from jsonb_array_elements(given->'lines') l
      where exists (select 1 from jsonb_array_elements(o.lines) held where held->>'id' = l->>'id' and (held->>'toSend')::integer > 0);
      get diagnostics n = row_count; stored := stored + n;
    end if;
  end loop;
  -- An order too old for Shopify to answer for leaves the list by its age, which changes no row. Its words go here.
  delete from channel_custom_lines c using channel_orders x where c.business_id = p_business and x.business_id = c.business_id and x.provider = c.provider
    and x.provider_account_id = c.provider_account_id and x.external_order_id = c.external_order_id and not channel_order_open(x);
  return stored;
end $$;

create function public.forget_channel_custom_lines(p_business uuid)
returns void language sql set search_path = public as $$ delete from channel_custom_lines where business_id = p_business $$;

-- Sent, cancelled, deleted in Shopify or taken off the order: the words go in the same step as the news, whoever reads it.
create function public.channel_custom_lines_done()
returns trigger language plpgsql set search_path = public as $$
begin
  delete from channel_custom_lines c where c.business_id = new.business_id and c.provider = new.provider and c.provider_account_id = new.provider_account_id and c.external_order_id = new.external_order_id
    and (not channel_order_open(new) or not exists (select 1 from jsonb_array_elements(new.lines) l where l->>'id' = c.line_id and (l->>'toSend')::integer > 0));
  return null;
end $$;
create trigger channel_custom_lines_done after update on public.channel_orders for each row execute function public.channel_custom_lines_done();

-- Switched off: what only it needed goes at once.
create function public.channel_custom_lines_off()
returns trigger language plpgsql set search_path = public as $$
begin
  perform forget_channel_custom_lines(new.business_id);
  return null;
end $$;
create trigger channel_custom_lines_off after update on public.connection_agent_switches for each row
  when (new.agent_key = 'custom-orders' and not new.turned_on) execute function public.channel_custom_lines_off();

-- p_complete is passed once, after every page of one read is stored. Only then do products the shop no longer has drop out.
create function public.record_channel_listings(p_business uuid, p_account text, p_observed_at timestamptz, p_listings jsonb, p_complete boolean)
returns integer language plpgsql set search_path = public as $$
declare stored integer;
begin
  if coalesce(p_account, '') = '' or p_observed_at is null or jsonb_typeof(p_listings) is distinct from 'array' then raise exception 'channel_listings_invalid'; end if;
  perform channel_connected(p_business, p_account);
  insert into channel_listings as s (business_id, provider, provider_account_id, external_product_id, status, photos, description_length, sold_out, observed_at)
  select p_business, 'shopify', p_account, x.id, x.status, x.photos, x."descriptionLength", x."soldOut", p_observed_at
  from jsonb_to_recordset(p_listings) as x(id text, status text, photos integer, "descriptionLength" integer, "soldOut" jsonb)
  on conflict (business_id, provider, provider_account_id, external_product_id) do update set status = excluded.status, photos = excluded.photos,
    description_length = excluded.description_length, sold_out = excluded.sold_out, observed_at = excluded.observed_at
  where excluded.observed_at >= s.observed_at;
  get diagnostics stored = row_count;
  if p_complete then delete from channel_listings where business_id = p_business and provider = 'shopify' and provider_account_id = p_account and observed_at < p_observed_at; end if;
  return stored;
end $$;

-- p_orders: [{ "id", "returns": [{ "id", "line", "variant", "reason", "name", "quantity", "at" }] }]. What was held for each order is replaced.
create function public.record_channel_return_reasons(p_business uuid, p_account text, p_observed_at timestamptz, p_orders jsonb)
returns integer language plpgsql set search_path = public as $$
declare stored integer;
begin
  if coalesce(p_account, '') = '' or p_observed_at is null or jsonb_typeof(p_orders) is distinct from 'array' then raise exception 'channel_returns_invalid'; end if;
  perform channel_connected(p_business, p_account);
  delete from channel_return_reasons r using jsonb_array_elements(p_orders) g
  where r.business_id = p_business and r.provider = 'shopify' and r.provider_account_id = p_account and r.external_order_id = g->>'id' and r.observed_at <= p_observed_at;
  insert into channel_return_reasons (business_id, provider, provider_account_id, external_order_id, return_line_id, line_id, external_variant_id, reason, reason_name, quantity, returned_at, observed_at)
  select p_business, 'shopify', p_account, o.external_order_id, x.id, x.line, x.variant, x.reason, x.name, x.quantity, x.at, p_observed_at
  from jsonb_array_elements(p_orders) g
  join channel_orders o on o.business_id = p_business and o.provider = 'shopify' and o.provider_account_id = p_account and o.external_order_id = g->>'id'
  cross join lateral jsonb_to_recordset(g->'returns') as x(id text, line text, variant text, reason text, name text, quantity integer, at timestamptz)
  on conflict do nothing;
  get diagnostics stored = row_count;
  return stored;
end $$;

-- The orders with something custom still to make, oldest first. It does not return the words: only the order's own page reads those.
create function public.channel_custom_orders(p_business uuid, p_account text)
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', o.external_order_id, 'name', o.order_name, 'placedAt', o.placed_at, 'lines', c.lines) order by o.placed_at, o.external_order_id), '[]'::jsonb)
  from (select external_order_id, jsonb_agg(line_id order by line_id) as lines from channel_custom_lines
    where business_id = p_business and provider = 'shopify' and provider_account_id = p_account group by 1) c
  join channel_orders o on o.business_id = p_business and o.provider = 'shopify' and o.provider_account_id = p_account and o.external_order_id = c.external_order_id
  where channel_order_open(o)
$$;

-- The unit each item's catalogue record gives, as text. That table is older than these migrations, so it is asked only where it is (as 20261206235247 does).
create function public.channel_item_units(p_group uuid)
returns table (master text, unit text) language plpgsql stable set search_path = public as $$
begin
  if to_regclass('public.item_masters') is not null then
    return query execute 'select m.id::text, to_jsonb(m)->>''default_unit'' from public.item_masters m where m.business_group_id = $1' using p_group;
  end if;
end $$;

-- Finished pieces in one store whose item no Shopify listing is matched to. matched: how many items are matched at all. unmatched: how many of
-- the shop's own choices on sale still need a decision, because an item may be behind one of those.
-- Which pieces count is the rule Sell uses (saleableUnit, lib/threadflo/retail-workflow.ts) and which places, storeStock's (lib/server/online-orders.ts).
-- Only an item that can be matched is listed: one with a design above it, counted in pieces or sets, and not a material.
-- photo: a photo is kept for the item or for its design.
create function public.channel_unlisted_items(p_business uuid, p_account text, p_group uuid, p_entity uuid, p_limit integer)
returns jsonb language sql stable set search_path = public as $$
  with seen as materialized (select product, on_sale, decided from channel_matches(p_business, p_account)),
  pieces as (
    select u.product_id, sum(u.quantity) as n from inventory_units u join inventory_locations l on l.id = u.location_id
    where l.company_entity_id = p_entity and coalesce(l.location_type, '') not in ('external_party', 'transit') and u.status = 'in_stock' and u.quantity > 0
      and coalesce(u.metadata->>'reservation', '') in ('', 'false', '0') and coalesce(u.metadata->>'condition', '') in ('', 'false', '0')
      and coalesce(u.metadata->>'inventoryStage', '') <> 'wip' and coalesce(u.metadata->>'ownership', '') <> 'customer'
    group by 1
  ), found as (
    select p.id, coalesce(nullif(btrim(p.title), ''), d.title, 'Item') as title, coalesce(nullif(p.metadata->>'colour', ''), p.color) as colour, nullif(p.metadata->>'size', '') as size, floor(x.n)::integer as pieces, d.id as design
    from pieces x join products p on p.id = x.product_id and p.business_group_id = p_group join products d on d.id = p.parent_product_id
      left join channel_item_units(p_group) m on m.master = to_jsonb(p)->>'item_master_id'
    where exists (select 1 from seen where product is not null) and x.n >= 1 and p.status is distinct from 'archived' and d.status is distinct from 'archived'
      and not exists (select 1 from seen where product = p.id)
      and coalesce(p.category, d.category, '') !~* '^(fabric|raw_material|material|trim|yarn|purchased_material)$'
      and lower(btrim(coalesce(nullif(m.unit, ''), nullif(p.metadata->>'unit', ''), nullif(d.metadata->>'unit', ''), 'pcs'))) in ('pc', 'pcs', 'piece', 'pieces', 'set', 'sets')
  ), page as (select * from found order by pieces desc, title, id limit least(greatest(p_limit, 1), 200))
  select jsonb_build_object('matched', (select count(*) from seen where product is not null), 'unmatched', (select count(*) from seen where on_sale and not decided),
    'items', (select count(*) from found), 'pieces', (select coalesce(sum(pieces), 0) from found),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'title', f.title, 'colour', f.colour, 'size', f.size, 'pieces', f.pieces,
      'photo', exists (select 1 from product_media i where i.product_id in (f.id, f.design) and i.media_type = 'image' and i.component_id is null and i.purpose in ('product_photo', 'catalog', 'inward_photo'))
        or exists (select 1 from media_links k join media_assets a on a.id = k.media_id where k.linked_entity_type = 'product' and k.linked_entity_id in (f.id, f.design) and a.business_group_id = p_group and a.media_type = 'image' and a.purpose in ('product_photo', 'catalog', 'inward_photo'))
        or exists (select 1 from clothing_profiles c where c.business_id = p_business and c.entity_id = p_entity and c.target_type = 'product' and c.target_id in (f.id::text, f.design::text) and jsonb_typeof(c.document->'assets') = 'array' and jsonb_array_length(c.document->'assets') > 0))
      order by f.pieces desc, f.title, f.id) from page f), '[]'::jsonb))
$$;

-- The listings matched to one item or to any of its colours and sizes, each with all its choices. Empty until the listings were read.
create function public.channel_listings_of(p_business uuid, p_account text, p_item uuid, p_entities uuid[])
returns jsonb language sql stable set search_path = public as $$
  with mine as (select distinct v.external_product_id from channel_matches(p_business, p_account) m join products p on p.id = m.product
    join channel_variant_observations v on v.business_id = p_business and v.provider = 'shopify' and v.provider_account_id = p_account and v.external_variant_id = m.variant
    where (p.id = p_item or p.parent_product_id = p_item) and (p.current_entity_id is null or p.current_entity_id = any(p_entities)))
  select coalesce(jsonb_agg(jsonb_build_object('id', l.external_product_id, 'status', l.status, 'photos', l.photos, 'descriptionLength', l.description_length, 'soldOut', l.sold_out, 'observedAt', l.observed_at,
      'title', (select min(v.product_title) from channel_variant_observations v where v.business_id = p_business and v.provider = 'shopify' and v.provider_account_id = p_account and v.external_product_id = l.external_product_id and v.deleted_at is null),
      'choices', coalesce((select jsonb_agg(jsonb_build_object('id', v.external_variant_id, 'options', v.options) order by v.external_variant_id) from channel_variant_observations v
        where v.business_id = p_business and v.provider = 'shopify' and v.provider_account_id = p_account and v.external_product_id = l.external_product_id and v.deleted_at is null), '[]'::jsonb)) order by l.external_product_id), '[]'::jsonb)
  from mine join channel_listings l on l.business_id = p_business and l.provider = 'shopify' and l.provider_account_id = p_account and l.external_product_id = mine.external_product_id
$$;

-- The reasons given online for orders placed since p_since. p_item null: every item, also those not matched to one of ours.
create function public.channel_return_reasons_of(p_business uuid, p_account text, p_item uuid, p_entities uuid[], p_since timestamptz)
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('order', o.order_name, 'reason', r.reason, 'name', r.reason_name, 'quantity', r.quantity, 'at', r.returned_at, 'product', m.product,
    'title', coalesce(m.title, l.title), 'options', coalesce(m.options, '{}'::jsonb)) order by r.returned_at desc, r.return_line_id), '[]'::jsonb)
  from channel_return_reasons r
  join channel_orders o on o.business_id = r.business_id and o.provider = r.provider and o.provider_account_id = r.provider_account_id and o.external_order_id = r.external_order_id
  left join lateral (select x->>'title' as title from jsonb_array_elements(o.lines) x where x->>'id' = r.line_id limit 1) l on true
  left join channel_matches(p_business, p_account) m on m.variant = r.external_variant_id
  left join products p on p.id = m.product
  where r.business_id = p_business and r.provider = 'shopify' and r.provider_account_id = p_account and o.placed_at >= p_since and not o.is_test
    and (p_item is null or ((p.id = p_item or p.parent_product_id = p_item) and (p.current_entity_id is null or p.current_entity_id = any(p_entities))))
$$;

revoke all on function public.record_channel_custom_lines(uuid, text, timestamptz, jsonb), public.forget_channel_custom_lines(uuid), public.channel_custom_lines_done(), public.channel_custom_lines_off(),
  public.record_channel_listings(uuid, text, timestamptz, jsonb, boolean), public.record_channel_return_reasons(uuid, text, timestamptz, jsonb), public.channel_custom_orders(uuid, text),
  public.channel_item_units(uuid), public.channel_unlisted_items(uuid, text, uuid, uuid, integer), public.channel_listings_of(uuid, text, uuid, uuid[]), public.channel_return_reasons_of(uuid, text, uuid, uuid[], timestamptz) from public, anon, authenticated;
grant execute on function public.record_channel_custom_lines(uuid, text, timestamptz, jsonb), public.forget_channel_custom_lines(uuid), public.channel_custom_lines_done(), public.channel_custom_lines_off(),
  public.record_channel_listings(uuid, text, timestamptz, jsonb, boolean), public.record_channel_return_reasons(uuid, text, timestamptz, jsonb), public.channel_custom_orders(uuid, text),
  public.channel_item_units(uuid), public.channel_unlisted_items(uuid, text, uuid, uuid, integer), public.channel_listings_of(uuid, text, uuid, uuid[]), public.channel_return_reasons_of(uuid, text, uuid, uuid[], timestamptz) to service_role;
