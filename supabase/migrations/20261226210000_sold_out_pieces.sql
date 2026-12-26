-- Sold out pieces: a shopper on a shop's own Shopify page asks for one that is sold out. See docs/agents/sold-out-pieces.md.
-- Two things are kept. How often a sold out size was picked, or its page opened, in a day, with nothing about who did it. And the
-- WhatsApp number of a shopper who typed it herself, for one size of one piece, for 60 days after she last did.
-- Only the app's server reads these tables. Additive. Nothing here posts stock, sales, payments or accounting, or messages anyone.
begin;
create table public.sold_out_shops (
 business_id uuid primary key references public.businesses(id) on delete cascade,
 -- From the shop's own Shopify connection, never typed. One store answers for one business.
 shop text not null unique check (shop ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$'),
 domains text[] not null check (cardinality(domains) between 1 and 20),
 live boolean not null default false,
 used_at timestamptz, -- when a page of the store first used it, so the block is really there
 updated_at timestamptz not null default now()
);
-- One size of one piece, by Shopify's own number for it. A row is made only for a size that Shopify says this store has. Its words, and
-- whether it is on sale, come from the shop's Shopify connection. Nothing that a browser sent is ever shown to the owner as a name.
create table public.sold_out_pieces (
 business_id uuid not null references public.sold_out_shops(business_id) on delete cascade,
 variant_id text not null check (variant_id ~ '^[0-9]{1,20}$'),
 product_id text not null check (product_id ~ '^[0-9]{1,20}$'),
 handle text not null check (char_length(handle) <= 255), title text not null check (char_length(title) <= 200),
 choice text not null check (char_length(choice) <= 120), -- 'XL'. Blank when the piece comes one way only, like a cap
 by_size boolean not null,                       -- the choice is a size or a colour, so "in XL" reads right. "in Custom" does not
 on_sale boolean not null, pieces integer,       -- what Shopify said when it was last read
 missing boolean not null default false,         -- Shopify no longer has this size
 read_at timestamptz not null default now(),
 stopped boolean not null default false,         -- the owner is not making it again: shoppers are no longer asked
 whole boolean not null default false,           -- and not in any other size either
 primary key (business_id, variant_id)
);
create index sold_out_pieces_product on public.sold_out_pieces(business_id, product_id);
create table public.sold_out_taps (
 business_id uuid not null, variant_id text not null, day date not null,
 taps integer not null default 0 check (taps >= 0),   -- a shopper picked this size
 opens integer not null default 0 check (opens >= 0), -- the page opened with this size on it, which nobody had picked
 primary key (business_id, variant_id, day),
 foreign key (business_id, variant_id) references public.sold_out_pieces(business_id, variant_id) on delete cascade
);
create table public.sold_out_asks (
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null, variant_id text not null,
 phone text not null check (phone ~ '^[1-9][0-9]{9,14}$'),
 -- Each browser she asked from holds its own key. Any one of them takes the number back.
 key_hashes text[] not null check (cardinality(key_hashes) between 1 and 50),
 asked_at timestamptz not null default now(), -- her place in the line
 last_at timestamptz not null default now(),  -- when she last typed it. The 60 days she was promised run from here
 messaged_at timestamptz,
 unique (business_id, variant_id, phone),
 foreign key (business_id, variant_id) references public.sold_out_pieces(business_id, variant_id) on delete cascade
);
create index sold_out_asks_oldest on public.sold_out_asks(business_id, last_at);
create index sold_out_asks_phone on public.sold_out_asks(business_id, phone);
create index sold_out_asks_keys on public.sold_out_asks using gin (key_hashes);
-- What each day used, so one visitor or one bad day cannot fill the shop's list.
create table public.sold_out_days (
 business_id uuid not null references public.sold_out_shops(business_id) on delete cascade,
 day date not null,
 who text not null, -- '' is the whole shop. Otherwise one visitor, as a hash with a salt that is thrown away with the day
 salt text, taps integer not null default 0, asks integer not null default 0,
 looks integer not null default 0, -- sizes met for the first time, which Shopify was asked about
 primary key (business_id, day, who)
);
do $$ declare t text; begin
 foreach t in array array['sold_out_shops','sold_out_pieces','sold_out_taps','sold_out_asks','sold_out_days'] loop
  execute format('alter table public.%I enable row level security', t);
  execute format('revoke all on public.%I from public, anon, authenticated', t);
  execute format('grant select, insert, update, delete on public.%I to service_role', t);
 end loop;
end $$;

-- Counts one step against today's limits: a tap, an ask, or a look at Shopify. Null means go on; otherwise why not.
create function public.sold_out_count(p_business uuid, p_day date, p_ip text, p_what text, p_most jsonb) returns text
language plpgsql security invoker set search_path = '' as $$
declare today public.sold_out_days; visitor public.sold_out_days; tap integer := (p_what = 'tap')::integer; ask integer := (p_what = 'ask')::integer; look integer := (p_what = 'look')::integer;
begin
 insert into public.sold_out_days(business_id, day, who, salt) values (p_business, p_day, '', gen_random_uuid()::text) on conflict do nothing;
 select * into today from public.sold_out_days where business_id = p_business and day = p_day and who = '' for update;
 -- Each kind has its own limit: a visitor who tapped too often can still ask.
 if (case p_what when 'tap' then today.taps >= (p_most->>'dayTaps')::integer when 'ask' then today.asks >= (p_most->>'dayAsks')::integer else today.looks >= (p_most->>'dayLooks')::integer end) then return 'resting'; end if;
 insert into public.sold_out_days as d (business_id, day, who, taps, asks, looks)
  values (p_business, p_day, encode(sha256(convert_to(today.salt || p_ip, 'UTF8')), 'hex'), tap, ask, look)
  on conflict (business_id, day, who) do update set taps = d.taps + tap, asks = d.asks + ask, looks = d.looks + look returning * into visitor;
 if (case p_what when 'tap' then visitor.taps > (p_most->>'visitorTaps')::integer when 'ask' then visitor.asks > (p_most->>'visitorAsks')::integer else visitor.looks > (p_most->>'visitorLooks')::integer end) then return 'slow'; end if;
 update public.sold_out_days set taps = taps + tap, asks = asks + ask, looks = looks + look where business_id = p_business and day = p_day and who = '';
 return null;
end $$;

-- Every step of a shopper first holds the shop's row a little (key share), and the steps below hold it alone. So nothing a shopper
-- does can land in the middle of a clean-up, a piece being given up, or a store being disconnected, and none waits on another in a ring.
create function public.sold_out_alone(p_business uuid) returns void
language sql security invoker set search_path = '' as $$ select 1 from public.sold_out_shops where business_id = p_business for update $$;
-- A shopper's number goes 60 days after she last gave it, and so do the counts. Yesterday's visitor hashes go at once with the salt they
-- were made with, so they can never be turned back into an address. A size nobody has asked about or tapped since is forgotten, unless
-- the owner gave it up: shoppers must not be asked again, for as long as Shopify has it. One put down this very hour may be about to get
-- its first number, so it is left alone.
create function public.sold_out_clean(p_business uuid, p_day date) returns void
language plpgsql security invoker set search_path = '' as $$
begin
 perform public.sold_out_alone(p_business);
 delete from public.sold_out_days where business_id = p_business and ((who <> '' and day < p_day) or day < p_day - 60);
 update public.sold_out_days set salt = null where business_id = p_business and who = '' and day < p_day and salt is not null;
 delete from public.sold_out_asks where business_id = p_business and last_at < now() - interval '60 days';
 delete from public.sold_out_taps where business_id = p_business and day < p_day - 60;
 delete from public.sold_out_pieces p where p.business_id = p_business and (not p.stopped or p.missing) and p.read_at < now() - interval '1 hour'
  and not exists (select 1 from public.sold_out_asks a where a.business_id = p.business_id and a.variant_id = p.variant_id)
  and not exists (select 1 from public.sold_out_taps t where t.business_id = p.business_id and t.variant_id = p.variant_id);
end $$;
-- The store is no longer connected: every number, count and name is deleted now, and the store is free for whoever connects it next.
create function public.sold_out_stop(p_business uuid) returns void
language sql security invoker set search_path = '' as $$ delete from public.sold_out_shops where business_id = p_business $$;
-- Once a day, for every shop that ever switched it on, whether or not it still does. The owner's own look at the list does it for that shop too.
create function public.sold_out_daily(p_day date) returns void
language plpgsql security invoker set search_path = '' as $$
declare s record;
begin
 for s in select o.business_id, exists (select 1 from public.provider_connections c where c.business_id = o.business_id and c.provider = 'shopify' and c.account_id = o.shop) connected from public.sold_out_shops o order by o.business_id loop
  if s.connected then perform public.sold_out_clean(s.business_id, p_day); else perform public.sold_out_stop(s.business_id); end if;
 end loop;
end $$;

-- The shop this may be asked at: named for this server, switched on by its owner, asked from the store's own address, and still
-- connected, so disconnecting Shopify ends it at once.
create function public.sold_out_here(p_on uuid[], p_shop text, p_host text) returns setof public.sold_out_shops
language sql security invoker set search_path = '' as $$
 select s.* from public.sold_out_shops s join public.provider_connections c on c.business_id = s.business_id and c.provider = 'shopify' and c.account_id = s.shop
  where s.shop = p_shop and s.live and s.business_id = any(p_on) and p_host = any(s.domains) for key share of s;
$$;
-- What the store's own pages need before anyone asks: that it is on, and the sizes and whole pieces it is not making again. A whole piece
-- is one number here, not one for each size, so a shop that gives up many still answers in a few bytes.
create function public.sold_out_card(p_on uuid[], p_shop text) returns jsonb
language sql stable security invoker set search_path = '' as $$
 select jsonb_build_object('stopped', coalesce((select jsonb_agg(p.variant_id order by p.variant_id) from public.sold_out_pieces p where p.business_id = s.business_id and p.stopped and not p.whole), '[]'::jsonb),
   'whole', coalesce((select jsonb_agg(distinct p.product_id) from public.sold_out_pieces p where p.business_id = s.business_id and p.whole), '[]'::jsonb))
  from public.sold_out_shops s join public.provider_connections c on c.business_id = s.business_id and c.provider = 'shopify' and c.account_id = s.shop
  where s.shop = p_shop and s.live and s.business_id = any(p_on);
$$;
-- One sold out size was picked, or its page was opened. A number goes up, and that is all that is written.
-- A size met for the first time answers 'new' and the business: the server asks the shop's Shopify whether there is such a size, puts it
-- down with sold_out_add, and comes back. So a made-up number never gets a row, and cannot crowd out a real one.
create function public.sold_out_tap(p_on uuid[], p_shop text, p_host text, p_variant text, p_open boolean, p_ip text, p_day date, p_most jsonb) returns text
language plpgsql security invoker set search_path = '' as $$
declare s public.sold_out_shops; no text;
begin
 select * into s from public.sold_out_here(p_on, p_shop, p_host);
 if not found then return 'off'; end if;
 if not exists (select 1 from public.sold_out_pieces where business_id = s.business_id and variant_id = p_variant) then return coalesce(public.sold_out_count(s.business_id, p_day, p_ip, 'look', p_most), 'new ' || s.business_id); end if;
 no := public.sold_out_count(s.business_id, p_day, p_ip, 'tap', p_most);
 if no is not null then return no; end if;
 insert into public.sold_out_taps as t (business_id, variant_id, day, taps, opens) values (s.business_id, p_variant, p_day, (not p_open)::integer, p_open::integer)
  on conflict (business_id, variant_id, day) do update set taps = t.taps + excluded.taps, opens = t.opens + excluded.opens;
 return null;
end $$;
-- A shopper left her number for one size. Asking twice keeps her place; asking again after she was messaged puts her back in line.
create function public.sold_out_ask(p_on uuid[], p_shop text, p_host text, p_variant text, p_phone text, p_key_hash text, p_ip text, p_day date, p_most jsonb) returns text
language plpgsql security invoker set search_path = '' as $$
declare s public.sold_out_shops; no text; given_up boolean;
begin
 select * into s from public.sold_out_here(p_on, p_shop, p_host);
 if not found then return 'off'; end if;
 select stopped into given_up from public.sold_out_pieces where business_id = s.business_id and variant_id = p_variant;
 if not found then return coalesce(public.sold_out_count(s.business_id, p_day, p_ip, 'look', p_most), 'new ' || s.business_id); end if;
 no := public.sold_out_count(s.business_id, p_day, p_ip, 'ask', p_most);
 if no is not null then return no; end if;
 if given_up then return 'stopped'; end if;
 if (select count(*) from public.sold_out_asks where business_id = s.business_id and phone = p_phone and variant_id <> p_variant) >= (p_most->>'phoneAsks')::integer
  or exists (select 1 from public.sold_out_asks where business_id = s.business_id and phone = p_phone and variant_id = p_variant and cardinality(key_hashes) >= 50) then return 'slow'; end if;
 insert into public.sold_out_asks as a (business_id, variant_id, phone, key_hashes) values (s.business_id, p_variant, p_phone, array[p_key_hash])
  on conflict (business_id, variant_id, phone) do update set key_hashes = a.key_hashes || excluded.key_hashes, last_at = excluded.last_at, asked_at = case when a.messaged_at is null then a.asked_at else excluded.asked_at end, messaged_at = null;
 return null;
end $$;
-- She takes her number back, from any browser she asked in. This works whether or not the shop still has it switched on.
create function public.sold_out_take_back(p_key_hash text) returns void
language sql security invoker set search_path = '' as $$ delete from public.sold_out_asks where key_hashes @> array[p_key_hash] $$;
-- Whether her number is still here. The shop may have given the piece up, or disconnected, and her browser must not go on saying it has it.
create function public.sold_out_kept(p_key_hash text) returns boolean
language sql stable security invoker set search_path = '' as $$ select exists (select 1 from public.sold_out_asks where key_hashes @> array[p_key_hash]) $$;
-- A size that Shopify says this store has, with Shopify's own words for it.
create function public.sold_out_add(p_business uuid, p_size jsonb) returns void
language sql security invoker set search_path = '' as $$
 select 1 from public.sold_out_shops where business_id = p_business for key share;
 insert into public.sold_out_pieces(business_id, variant_id, product_id, handle, title, choice, by_size, on_sale, pieces, stopped, whole)
  select p_business, p_size->>'variant', p_size->>'product', p_size->>'handle', p_size->>'title', p_size->>'choice', (p_size->>'bySize')::boolean, (p_size->>'onSale')::boolean, (p_size->>'pieces')::integer, w.gone, w.gone
  from (select exists (select 1 from public.sold_out_pieces where business_id = p_business and product_id = p_size->>'product' and whole) as gone) w on conflict do nothing;
 update public.sold_out_shops set used_at = now() where business_id = p_business and used_at is null;
$$;

-- The owner messages somebody because it is on the store again. Writing to her before that keeps her place, so she is still told.
create function public.sold_out_messaged(p_business uuid, p_id uuid) returns void
language sql security invoker set search_path = '' as $$
 update public.sold_out_asks a set messaged_at = now() where a.business_id = p_business and a.id = p_id and a.messaged_at is null
  and exists (select 1 from public.sold_out_pieces p where p.business_id = a.business_id and p.variant_id = a.variant_id and p.on_sale);
$$;
-- The owner is not making a piece again, in one size or in any. Its numbers go at once and shoppers are no longer asked.
create function public.sold_out_give_up(p_business uuid, p_variant text, p_stopped boolean, p_whole boolean) returns void
language plpgsql security invoker set search_path = '' as $$
declare these text[];
begin
 perform public.sold_out_alone(p_business);
 select array_agg(p.variant_id) into these from public.sold_out_pieces p where p.business_id = p_business and (p.variant_id = p_variant
  or (p_whole and p.product_id = (select product_id from public.sold_out_pieces where business_id = p_business and variant_id = p_variant)));
 update public.sold_out_pieces set stopped = p_stopped, whole = p_stopped and p_whole where business_id = p_business and variant_id = any(these);
 if p_stopped then delete from public.sold_out_asks where business_id = p_business and variant_id = any(these); end if;
end $$;
-- Puts down what Shopify said about the sizes it was asked for. One it no longer has keeps its name and is marked. Two screens may do this at
-- once, or one while a piece is given up, so they take turns. Shoppers do not wait for it.
create function public.sold_out_read(p_business uuid, p_asked text[], p_found jsonb) returns void
language sql security invoker set search_path = '' as $$
 select 1 from public.sold_out_shops where business_id = p_business for no key update;
 update public.sold_out_pieces p set read_at = now(), missing = f.value is null, product_id = coalesce(f.value->>'product', p.product_id), handle = coalesce(f.value->>'handle', p.handle), title = coalesce(f.value->>'title', p.title),
  choice = coalesce(f.value->>'choice', p.choice), by_size = coalesce((f.value->>'bySize')::boolean, p.by_size), on_sale = coalesce((f.value->>'onSale')::boolean, false), pieces = (f.value->>'pieces')::integer
  from unnest(p_asked) a(id) left join jsonb_array_elements(p_found) f on f.value->>'variant' = a.id
  where p.business_id = p_business and p.variant_id = a.id;
$$;
-- What the owner sees: each size with something to say, the most waited for first and those given up last, and who is waiting, oldest first.
create function public.sold_out_board(p_business uuid, p_day date) returns jsonb
language sql stable security invoker set search_path = '' as $$
 select coalesce(jsonb_agg(board.entry order by board.stopped, board.waiting desc, board.week desc, board.opens desc, board.variant_id), '[]'::jsonb) from (
  select p.variant_id, p.stopped, coalesce(t.week, 0) week, coalesce(t.opens, 0) opens, coalesce(a.waiting, 0) waiting,
   jsonb_build_object('variant', p.variant_id, 'product', p.product_id, 'handle', p.handle, 'title', p.title, 'choice', p.choice, 'onSale', p.on_sale, 'pieces', p.pieces, 'missing', p.missing,
    'bySize', p.by_size, 'readAt', p.read_at, 'stopped', p.stopped, 'whole', p.whole, 'week', coalesce(t.week, 0), 'opens', coalesce(t.opens, 0), 'asks', coalesce(a.asks, '[]'::jsonb)) as entry
  from public.sold_out_pieces p
  left join lateral (select sum(taps)::integer week, sum(opens)::integer opens from public.sold_out_taps where business_id = p.business_id and variant_id = p.variant_id and day > p_day - 7) t on true
  left join lateral (select count(*) filter (where messaged_at is null)::integer waiting, jsonb_agg(jsonb_build_object('id', id, 'phone', phone, 'askedAt', asked_at, 'messagedAt', messaged_at) order by asked_at, id) asks
   from public.sold_out_asks where business_id = p.business_id and variant_id = p.variant_id) a on true
  where p.business_id = p_business and (p.stopped or a.asks is not null or (t.week is not null and not p.missing))
  order by p.stopped, waiting desc, week desc, opens desc, p.variant_id limit 200) board;
$$;
-- What Threadflo already knows about the item a size is matched to, so the owner can decide: what is planned, what is with a
-- karigar, and how the last batch came in. Read only. A shop that makes nothing, or buys nothing, gets a blank for that part.
-- An order line may be typed by hand and name no item. Nobody can say whose pieces those are, so they are counted apart ('unsaid').
-- An item that has been archived is no longer a match, as on the matching screen.
create function public.sold_out_facts(p_business uuid, p_group uuid, p_product uuid) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare entity uuid; planned numeric; making numeric; unsaid integer; made jsonb; bought jsonb;
begin
 select c.current_entity_id into entity from public.products c left join public.products d on d.id = c.parent_product_id
  where c.id = p_product and c.business_group_id = p_group and c.status is distinct from 'archived' and d.status is distinct from 'archived';
 if entity is null then return null; end if;
 with jobs as materialized (
  select j.workspace as w, coalesce(j.workspace->'orderGroups', '[]'::jsonb) as plans, j.workspace->>'status' = 'active' as is_out from public.production_jobs j where j.business_group_id = p_group and j.workspace->>'status' in ('active', 'completed')
 ), back as ( -- what has come back for each line of an order, counted as production_order_progress_page counts it
  select g.value->>'orderId' as plan, r.value->>'orderItemId' as item, sum((r.value->>'returned')::numeric) as pieces
   from jobs j cross join lateral jsonb_array_elements(j.plans) g cross join lateral jsonb_array_elements(coalesce(j.w->'outputs', '[]'::jsonb)) r
   where r.value->>'orderGroupId' = g.value->>'id' and r.value->>'orderItemId' is not null and r.value->>'allocationStatus' is distinct from 'unresolved' group by 1, 2
 ), lines as ( -- what is still to come, on every open order in every branch
  select o.id::text as plan, d.value->>'id' as item, d.value->>'productId' as product, greatest((d.value->>'quantity')::numeric - coalesce(b.pieces, 0), 0) as still
   from public.production_orders o cross join lateral jsonb_array_elements(o.document->'items') d left join back b on b.plan = o.id::text and b.item = d.value->>'id'
   where o.business_id = p_business and o.business_group_id = p_group and o.document->>'status' is distinct from 'closed'
 ), ours as ( -- a line is with a karigar when a job that is out has material for that very line. Older jobs name only the order
  select l.plan, l.still, exists (select 1 from jobs j cross join lateral jsonb_array_elements(j.plans) g where j.is_out and g.value->>'orderId' = l.plan
   and (j.w->>'receiptWorkflowVersion' is distinct from '2' or exists (select 1 from jsonb_array_elements(j.w->'inputs') m where m.value->>'orderGroupId' = g.value->>'id' and m.value->>'orderItemId' = l.item))) as is_out
   from lines l where l.product = p_product::text
 ), direct as ( -- jobs handed over without an order that names it
  select greatest((r.value->>'quantity')::numeric - coalesce((r.value->>'returned')::numeric, 0) - coalesce((r.value->>'lost')::numeric, 0), 0) as still
   from jobs j cross join lateral jsonb_array_elements(coalesce(j.w->'outputs', '[]'::jsonb)) r
   where j.is_out and r.value->>'productId' = p_product::text and not exists (select 1 from jsonb_array_elements(j.plans) g join ours o on o.plan = g.value->>'orderId')
 )
 select coalesce((select sum(still) from ours where not is_out), 0), coalesce((select sum(still) from ours where is_out), 0) + coalesce((select sum(still) from direct), 0), (select count(*) from lines where coalesce(product, '') = '' and still > 0) into planned, making, unsaid;
 -- A piece that only went out and came back, for a repair or one more step, was not made then.
 select jsonb_build_object('pieces', b.pieces, 'began', b.began, 'done', b.done) into made from (
  select sum((l.value->>'returned')::numeric) pieces, coalesce(nullif(j.workspace->>'issueDate', ''), j.workspace->>'createdAt') began, coalesce(j.workspace->>'completedAt', j.workspace->>'finalizedAt') done
   from public.production_jobs j cross join lateral jsonb_array_elements(coalesce(j.workspace->'outputs', '[]'::jsonb)) l
   where j.business_group_id = p_group and j.workspace->>'status' = 'completed' and l.value->>'productId' = p_product::text and (j.workspace->>'mode' is distinct from 'same' or j.workspace->>'receiptMode' = 'grouped')
   group by j.id, j.workspace having sum((l.value->>'returned')::numeric) > 0 order by 3 desc nulls last limit 1) b;
 select jsonb_build_object('pieces', b.pieces, 'day', b.invoice_date, 'supplier', b.name) into bought from (
  select sum(l.quantity) pieces, e.invoice_date, x.name from public.purchase_line_items l join public.purchase_entries e on e.id = l.purchase_entry_id left join public.external_parties x on x.id = e.supplier_id
   where l.product_id = p_product and e.business_group_id = p_group and e.status = 'confirmed' group by e.id, e.invoice_date, x.name order by e.invoice_date desc nulls last limit 1) b;
 return jsonb_build_object('entity', entity, 'planned', planned, 'making', making, 'unsaid', unsaid, 'made', made, 'bought', bought);
end $$;
do $$ declare f regprocedure; begin
 for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'sold\_out\_%' loop
  execute format('revoke all on function %s from public, anon, authenticated', f);
  execute format('grant execute on function %s to service_role', f);
 end loop;
end $$;
notify pgrst, 'reload schema';
commit;
