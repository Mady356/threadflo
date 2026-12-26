-- Sold out pieces: a shopper on a shop's own Shopify page asks for one that is sold out. See docs/agents/sold-out-pieces.md.
-- Two things are kept. How often a sold out size was picked, or its page opened, in a day, with nothing about who did it. And the
-- WhatsApp number of a shopper who typed it herself, for one size of one piece, for 60 days at most.
-- Only the app's server reads these tables. Additive. Nothing here posts stock, sales, payments or accounting, or messages anyone.
begin;
create table public.sold_out_shops (
 business_id uuid primary key references public.businesses(id) on delete cascade,
 -- From the shop's own Shopify connection, never typed. One store answers for one business.
 shop text not null unique check (shop ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$'),
 domains text[] not null check (cardinality(domains) between 1 and 20),
 live boolean not null default false,
 updated_at timestamptz not null default now()
);
-- One size of one piece, by Shopify's own number for it. Its words, and whether it is on sale, are read from the shop's Shopify
-- connection. Nothing that a browser sent is ever shown to the owner as a name.
create table public.sold_out_pieces (
 business_id uuid not null references public.sold_out_shops(business_id) on delete cascade,
 variant_id text not null check (variant_id ~ '^[0-9]{1,20}$'),
 product_id text check (product_id ~ '^[0-9]{1,20}$'),
 handle text check (char_length(handle) <= 255), title text check (char_length(title) <= 200),
 choice text check (char_length(choice) <= 120), -- 'XL'. Blank when the piece comes one way only, like a cap
 by_size boolean not null default true,          -- the choice is a size or a colour, so "in XL" reads right. "in Custom" does not
 on_sale boolean, pieces integer,                -- what Shopify said when it was last read
 missing boolean not null default false,         -- Shopify does not know this number: deleted, or never real
 read_at timestamptz,
 stopped boolean not null default false,         -- the owner is not making it again: shoppers are no longer asked
 whole boolean not null default false,           -- and not in any other size either
 first_at timestamptz not null default now(),
 primary key (business_id, variant_id)
);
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
 key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'), -- the shopper's browser holds the key, so she can take her number back
 asked_at timestamptz not null default now(), messaged_at timestamptz,
 unique (business_id, variant_id, phone),
 foreign key (business_id, variant_id) references public.sold_out_pieces(business_id, variant_id) on delete cascade
);
create index sold_out_asks_oldest on public.sold_out_asks(business_id, asked_at);
create index sold_out_asks_phone on public.sold_out_asks(business_id, phone);
-- What each day used, so one visitor or one bad day cannot fill the shop's list.
create table public.sold_out_days (
 business_id uuid not null references public.sold_out_shops(business_id) on delete cascade,
 day date not null,
 who text not null, -- '' is the whole shop. Otherwise one visitor, as a hash with a salt that is thrown away with the day
 salt text, taps integer not null default 0, asks integer not null default 0,
 primary key (business_id, day, who)
);
do $$ declare t text; begin
 foreach t in array array['sold_out_shops','sold_out_pieces','sold_out_taps','sold_out_asks','sold_out_days'] loop
  execute format('alter table public.%I enable row level security', t);
  execute format('revoke all on public.%I from public, anon, authenticated', t);
  execute format('grant select, insert, update, delete on public.%I to service_role', t);
 end loop;
end $$;

-- Counts one step against today's limits. Null means go on; otherwise why not.
create function public.sold_out_count(p_business uuid, p_day date, p_ip text, p_asking boolean, p_most jsonb) returns text
language plpgsql security invoker set search_path = '' as $$
declare today public.sold_out_days; visitor public.sold_out_days; n integer := p_asking::integer;
begin
 insert into public.sold_out_days(business_id, day, who, salt) values (p_business, p_day, '', gen_random_uuid()::text) on conflict do nothing;
 select * into today from public.sold_out_days where business_id = p_business and day = p_day and who = '' for update;
 if (p_asking and today.asks >= (p_most->>'dayAsks')::integer) or (not p_asking and today.taps >= (p_most->>'dayTaps')::integer) then return 'resting'; end if;
 insert into public.sold_out_days as d (business_id, day, who, asks, taps)
  values (p_business, p_day, encode(sha256(convert_to(today.salt || p_ip, 'UTF8')), 'hex'), n, 1 - n)
  on conflict (business_id, day, who) do update set asks = d.asks + excluded.asks, taps = d.taps + excluded.taps returning * into visitor;
 if visitor.asks > (p_most->>'visitorAsks')::integer or visitor.taps > (p_most->>'visitorTaps')::integer then return 'slow'; end if;
 update public.sold_out_days set asks = asks + n, taps = taps + 1 - n where business_id = p_business and day = p_day and who = '';
 return null;
end $$;

-- A shopper's number goes 60 days after she gave it, and so do the counts. Yesterday's visitor hashes go at once with the salt they
-- were made with, so they can never be turned back into an address. A size nobody has asked about or tapped since is forgotten.
create function public.sold_out_clean(p_business uuid, p_day date) returns void
language sql security invoker set search_path = '' as $$
 delete from public.sold_out_days where business_id = p_business and ((who <> '' and day < p_day) or day < p_day - 60);
 update public.sold_out_days set salt = null where business_id = p_business and who = '' and day < p_day and salt is not null;
 delete from public.sold_out_asks where business_id = p_business and asked_at < now() - interval '60 days';
 delete from public.sold_out_taps where business_id = p_business and day < p_day - 60;
 delete from public.sold_out_pieces p where p.business_id = p_business and not p.stopped
  and not exists (select 1 from public.sold_out_asks a where a.business_id = p.business_id and a.variant_id = p.variant_id)
  and not exists (select 1 from public.sold_out_taps t where t.business_id = p.business_id and t.variant_id = p.variant_id);
$$;
-- The store is no longer connected: it is off, and every number, count and name is deleted now.
create function public.sold_out_stop(p_business uuid) returns void
language sql security invoker set search_path = '' as $$
 update public.sold_out_shops set live = false, updated_at = now() where business_id = p_business;
 delete from public.sold_out_pieces where business_id = p_business;
 delete from public.sold_out_days where business_id = p_business;
$$;
-- Once a day, for every shop that ever switched it on, whether or not it still does.
create function public.sold_out_daily(p_day date) returns void
language plpgsql security invoker set search_path = '' as $$
declare s record;
begin
 for s in select o.business_id, exists (select 1 from public.provider_connections c where c.business_id = o.business_id and c.provider = 'shopify' and c.account_id = o.shop) connected from public.sold_out_shops o loop
  if s.connected then perform public.sold_out_clean(s.business_id, p_day); else perform public.sold_out_stop(s.business_id); end if;
 end loop;
end $$;

-- The shop this may be asked at: named for this server, switched on by its owner, asked from the store's own address, and still
-- connected, so disconnecting Shopify ends it at once.
create function public.sold_out_here(p_on uuid[], p_shop text, p_host text) returns setof public.sold_out_shops
language sql stable security invoker set search_path = '' as $$
 select s.* from public.sold_out_shops s join public.provider_connections c on c.business_id = s.business_id and c.provider = 'shopify' and c.account_id = s.shop
  where s.shop = p_shop and s.live and s.business_id = any(p_on) and p_host = any(s.domains);
$$;
-- What the store's own pages need before anyone asks: that it is on, and the sizes and whole pieces it is not making again.
create function public.sold_out_card(p_on uuid[], p_shop text) returns jsonb
language sql stable security invoker set search_path = '' as $$
 select jsonb_build_object('stopped', coalesce((select jsonb_agg(p.variant_id order by p.variant_id) from public.sold_out_pieces p where p.business_id = s.business_id and p.stopped), '[]'::jsonb),
   'whole', coalesce((select jsonb_agg(distinct p.product_id) from public.sold_out_pieces p where p.business_id = s.business_id and p.whole and p.product_id is not null), '[]'::jsonb))
  from public.sold_out_shops s join public.provider_connections c on c.business_id = s.business_id and c.provider = 'shopify' and c.account_id = s.shop
  where s.shop = p_shop and s.live and s.business_id = any(p_on);
$$;
-- Makes room for a size the first time it is met. A flood of invented numbers stops at the limit.
create function public.sold_out_piece(p_business uuid, p_variant text, p_most jsonb) returns boolean
language plpgsql security invoker set search_path = '' as $$
begin
 if exists (select 1 from public.sold_out_pieces where business_id = p_business and variant_id = p_variant) then return true; end if;
 if (select count(*) from public.sold_out_pieces where business_id = p_business) >= (p_most->>'pieces')::integer then return false; end if;
 insert into public.sold_out_pieces(business_id, variant_id) values (p_business, p_variant) on conflict do nothing;
 return true;
end $$;
-- One sold out size was picked, or its page was opened. A number goes up, and that is all that is written.
create function public.sold_out_tap(p_on uuid[], p_shop text, p_host text, p_variant text, p_open boolean, p_ip text, p_day date, p_most jsonb) returns text
language plpgsql security invoker set search_path = '' as $$
declare s public.sold_out_shops; no text;
begin
 select * into s from public.sold_out_here(p_on, p_shop, p_host);
 if not found then return 'off'; end if;
 no := public.sold_out_count(s.business_id, p_day, p_ip, false, p_most);
 if no is not null then return no; end if;
 if not public.sold_out_piece(s.business_id, p_variant, p_most) then return 'resting'; end if;
 insert into public.sold_out_taps as t (business_id, variant_id, day, taps, opens) values (s.business_id, p_variant, p_day, (not p_open)::integer, p_open::integer)
  on conflict (business_id, variant_id, day) do update set taps = t.taps + excluded.taps, opens = t.opens + excluded.opens;
 return null;
end $$;
-- A shopper left her number for one size. Asking twice keeps her place; asking again after she was messaged puts her back in line.
create function public.sold_out_ask(p_on uuid[], p_shop text, p_host text, p_variant text, p_phone text, p_key_hash text, p_ip text, p_day date, p_most jsonb) returns text
language plpgsql security invoker set search_path = '' as $$
declare s public.sold_out_shops; no text;
begin
 select * into s from public.sold_out_here(p_on, p_shop, p_host);
 if not found then return 'off'; end if;
 no := public.sold_out_count(s.business_id, p_day, p_ip, true, p_most);
 if no is not null then return no; end if;
 if not public.sold_out_piece(s.business_id, p_variant, p_most) then return 'resting'; end if;
 if (select stopped from public.sold_out_pieces where business_id = s.business_id and variant_id = p_variant) then return 'stopped'; end if;
 if (select count(*) from public.sold_out_asks where business_id = s.business_id and phone = p_phone and variant_id <> p_variant) >= (p_most->>'phoneAsks')::integer then return 'slow'; end if;
 insert into public.sold_out_asks as a (business_id, variant_id, phone, key_hash) values (s.business_id, p_variant, p_phone, p_key_hash)
  on conflict (business_id, variant_id, phone) do update set key_hash = excluded.key_hash, asked_at = case when a.messaged_at is null then a.asked_at else excluded.asked_at end, messaged_at = null;
 return null;
end $$;
-- She takes her number back. This works whether or not the shop still has it switched on.
create function public.sold_out_take_back(p_key_hash text) returns boolean
language sql security invoker set search_path = '' as $$
 with gone as (delete from public.sold_out_asks where key_hash = p_key_hash returning 1) select exists (select 1 from gone);
$$;

-- The owner messages somebody, or says a piece is not being made again. Then its numbers go at once and shoppers are not asked.
create function public.sold_out_messaged(p_business uuid, p_id uuid) returns void
language sql security invoker set search_path = '' as $$
 update public.sold_out_asks set messaged_at = now() where business_id = p_business and id = p_id and messaged_at is null;
$$;
create function public.sold_out_give_up(p_business uuid, p_variant text, p_stopped boolean, p_whole boolean) returns void
language sql security invoker set search_path = '' as $$
 with these as (select p.variant_id from public.sold_out_pieces p where p.business_id = p_business and (p.variant_id = p_variant
  or (p_whole and p.product_id = (select product_id from public.sold_out_pieces where business_id = p_business and variant_id = p_variant)))),
 gone as (delete from public.sold_out_asks a using these t where p_stopped and a.business_id = p_business and a.variant_id = t.variant_id)
 update public.sold_out_pieces p set stopped = p_stopped, whole = p_stopped and p_whole from these t where p.business_id = p_business and p.variant_id = t.variant_id;
$$;
-- Puts down what Shopify said about the sizes it was asked for. One it did not know is marked, and never shown.
create function public.sold_out_read(p_business uuid, p_asked text[], p_found jsonb) returns void
language sql security invoker set search_path = '' as $$
 update public.sold_out_pieces p set read_at = now(), missing = f.value is null, product_id = coalesce(f.value->>'product', p.product_id), handle = coalesce(f.value->>'handle', p.handle), title = coalesce(f.value->>'title', p.title),
  choice = coalesce(f.value->>'choice', p.choice), by_size = coalesce((f.value->>'bySize')::boolean, p.by_size), on_sale = coalesce((f.value->>'onSale')::boolean, false), pieces = (f.value->>'pieces')::integer
  from unnest(p_asked) a(id) left join jsonb_array_elements(p_found) f on f.value->>'variant' = a.id
  where p.business_id = p_business and p.variant_id = a.id;
$$;
-- What the owner sees: each size with something to say, the most waited for first, and who is waiting, oldest first.
create function public.sold_out_board(p_business uuid, p_day date) returns jsonb
language sql stable security invoker set search_path = '' as $$
 select coalesce(jsonb_agg(board.entry order by board.waiting desc, board.week desc, board.opens desc, board.variant_id), '[]'::jsonb) from (
  select p.variant_id, coalesce(t.week, 0) week, coalesce(t.opens, 0) opens, coalesce(a.waiting, 0) waiting,
   jsonb_build_object('variant', p.variant_id, 'product', p.product_id, 'handle', p.handle, 'title', p.title, 'choice', p.choice, 'onSale', p.on_sale, 'pieces', p.pieces, 'missing', p.missing,
    'bySize', p.by_size, 'readAt', p.read_at, 'stopped', p.stopped, 'whole', p.whole, 'week', coalesce(t.week, 0), 'opens', coalesce(t.opens, 0), 'asks', coalesce(a.asks, '[]'::jsonb)) as entry
  from public.sold_out_pieces p
  left join lateral (select sum(taps)::integer week, sum(opens)::integer opens from public.sold_out_taps where business_id = p.business_id and variant_id = p.variant_id and day > p_day - 7) t on true
  left join lateral (select count(*) filter (where messaged_at is null)::integer waiting, jsonb_agg(jsonb_build_object('id', id, 'phone', phone, 'askedAt', asked_at, 'messagedAt', messaged_at) order by asked_at, id) asks
   from public.sold_out_asks where business_id = p.business_id and variant_id = p.variant_id) a on true
  where p.business_id = p_business and (p.stopped or a.asks is not null or (t.week is not null and not p.missing))
  order by waiting desc, week desc, opens desc, p.variant_id limit 200) board;
$$;
-- What Threadflo already knows about the item a size is matched to, so the owner can decide: what is planned, what is with a
-- karigar, and how the last batch came in. Read only. A shop that makes nothing, or buys nothing, gets a blank for that part.
create function public.sold_out_facts(p_business uuid, p_group uuid, p_product uuid) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare entity uuid; planned numeric; making numeric; made jsonb; bought jsonb;
begin
 select current_entity_id into entity from public.products where id = p_product and business_group_id = p_group;
 if entity is null then return null; end if;
 with plans as ( -- what is still to come of this item on the 26 newest production orders that have it
  select o.document->>'id' as plan, d.value->>'id' as item, (i.value->>'remaining')::numeric as still
   from public.production_order_progress_page(p_business, p_group, entity, null, p_product::text, 'active', 0) o
   cross join lateral jsonb_array_elements(o.document->'items') d join lateral jsonb_array_elements(o.progress->'items') i on i.value->>'itemId' = d.value->>'id'
   where d.value->>'productId' = p_product::text
 ), jobs as (
  select j.workspace as w, coalesce(j.workspace->'orderGroups', '[]'::jsonb) as plans from public.production_jobs j where j.business_group_id = p_group and j.workspace->>'status' = 'active'
 ), handed as ( -- a line of an order is with a karigar when a job that is out has material for that very line. Older jobs name only the order
  select p.still, exists (select 1 from jobs j cross join lateral jsonb_array_elements(j.plans) g where g.value->>'orderId' = p.plan
   and (j.w->>'receiptWorkflowVersion' is distinct from '2' or exists (select 1 from jsonb_array_elements(j.w->'inputs') m where m.value->>'orderGroupId' = g.value->>'id' and m.value->>'orderItemId' = p.item))) as is_out from plans p
 ), direct as ( -- jobs handed over without an order for it
  select greatest((l.value->>'quantity')::numeric - coalesce((l.value->>'returned')::numeric, 0) - coalesce((l.value->>'lost')::numeric, 0), 0) as still
   from jobs j cross join lateral jsonb_array_elements(coalesce(j.w->'outputs', '[]'::jsonb)) l
   where l.value->>'productId' = p_product::text and not exists (select 1 from jsonb_array_elements(j.plans) g join plans p on p.plan = g.value->>'orderId')
 )
 select coalesce((select sum(still) from handed where not is_out), 0), coalesce((select sum(still) from handed where is_out), 0) + coalesce((select sum(still) from direct), 0) into planned, making;
 -- A piece that only went out and came back, for a repair or one more step, was not made then.
 select jsonb_build_object('pieces', b.pieces, 'began', b.began, 'done', b.done) into made from (
  select sum((l.value->>'returned')::numeric) pieces, coalesce(nullif(j.workspace->>'issueDate', ''), j.workspace->>'createdAt') began, coalesce(j.workspace->>'completedAt', j.workspace->>'finalizedAt') done
   from public.production_jobs j cross join lateral jsonb_array_elements(coalesce(j.workspace->'outputs', '[]'::jsonb)) l
   where j.business_group_id = p_group and j.workspace->>'status' = 'completed' and l.value->>'productId' = p_product::text and (j.workspace->>'mode' is distinct from 'same' or j.workspace->>'receiptMode' = 'grouped')
   group by j.id, j.workspace having sum((l.value->>'returned')::numeric) > 0 order by 3 desc nulls last limit 1) b;
 select jsonb_build_object('pieces', b.pieces, 'day', b.invoice_date, 'supplier', b.name) into bought from (
  select sum(l.quantity) pieces, e.invoice_date, x.name from public.purchase_line_items l join public.purchase_entries e on e.id = l.purchase_entry_id left join public.external_parties x on x.id = e.supplier_id
   where l.product_id = p_product and e.business_group_id = p_group and e.status = 'confirmed' group by e.id, e.invoice_date, x.name order by e.invoice_date desc nulls last limit 1) b;
 return jsonb_build_object('entity', entity, 'planned', planned, 'making', making, 'made', made, 'bought', bought);
end $$;
do $$ declare f regprocedure; begin
 for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'sold\_out\_%' loop
  execute format('revoke all on function %s from public, anon, authenticated', f);
  execute format('grant execute on function %s to service_role', f);
 end loop;
end $$;
notify pgrst, 'reload schema';
commit;
