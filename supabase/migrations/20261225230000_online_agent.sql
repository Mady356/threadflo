-- The online agent: an assistant on a shop's own Shopify store that shoppers can ask. See docs/agents/online-agent.md.
-- Only the app's server reads these tables. No shopper is identified: there is no name, phone, email or address column,
-- and phone numbers, emails and card numbers are taken out of what was typed before it reaches this database.
-- Additive. Nothing here posts stock, sales, payments or accounting, and nothing here charges a shop.
begin;
create table public.online_agents (
 business_id uuid primary key references public.businesses(id) on delete cascade,
 -- From the shop's own Shopify connection, never typed. One store answers for one business.
 shop text not null unique check (shop ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$'),
 domains text[] not null check (cardinality(domains) between 1 and 20),
 live boolean not null default false,
 settings jsonb not null check (jsonb_typeof(settings) = 'object' and pg_column_size(settings) < 40000),
 fee_share integer not null check (fee_share between 0 and 2000), -- hundredths of a percent: 200 is 2%
 fee_most integer not null check (fee_most >= 0),                 -- paise, for one piece
 month_most integer not null check (month_most >= 0),             -- paise, for one month
 orders_to timestamptz,                                           -- the newest order change already read
 orders_cursor text check (char_length(orders_cursor) <= 2000),   -- where a reading that ran out of time carries on
 orders_at timestamptz,                                           -- when orders were last read
 updated_at timestamptz not null default now()
);
create table public.online_agent_chats (
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null references public.online_agents(business_id) on delete cascade,
 key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'), -- the shopper's browser holds the key, only its hash is here
 ref text not null check (ref ~ '^[a-z0-9]{12}$'),                  -- goes on the order line, so an order finds its chat
 trial boolean not null default false,                              -- the owner trying it: never counted, never charged
 opened_at timestamptz not null default now(), last_at timestamptz not null default now(), busy_until timestamptz,
 asks integer not null default 0, adds integer not null default 0, person boolean not null default false,
 talk jsonb not null default '[]' check (jsonb_typeof(talk) = 'array' and pg_column_size(talk) < 200000), -- emptied after 30 days
 wanted jsonb check (jsonb_typeof(wanted) = 'object'),              -- what the shop did not have
 shown text[] not null default '{}',                                -- the pieces it showed: only these can bring a fee
 cost integer not null default 0,                                   -- AI cost in millionths of a dollar. Threadflo's, never shown to the shop
 unique (business_id, ref)
);
create index online_agent_chats_recent on public.online_agent_chats(business_id, opened_at desc);
-- One row for each piece put in the bag from a chat and ordered. Settled once, and then it never changes.
create table public.online_agent_sales (
 business_id uuid not null references public.businesses(id) on delete cascade,
 line_id text not null check (char_length(line_id) between 1 and 100),
 chat_id uuid references public.online_agent_chats(id) on delete set null,
 order_id text not null, order_name text not null check (char_length(order_name) <= 60), title text not null check (char_length(title) <= 200),
 ordered_at timestamptz not null, sent_at timestamptz,
 quantity integer not null check (quantity >= 0), kept integer not null check (kept between 0 and quantity),
 each_paise bigint not null check (each_paise >= 0), paid boolean not null, coming_back boolean not null default false, cancelled boolean not null default false,
 state text not null check (state in ('waiting','kept','not_kept')), why text, settles_on date,
 fee integer not null default 0 check (fee >= 0), settled_at timestamptz,
 primary key (business_id, line_id),
 check ((settled_at is null) = (state = 'waiting')), check (fee = 0 or state = 'kept')
);
create index online_agent_sales_waiting on public.online_agent_sales(business_id) where settled_at is null;
create index online_agent_sales_settled on public.online_agent_sales(business_id, settled_at desc);
-- What each day used, so one visitor or one bad day cannot run up a cost.
create table public.online_agent_days (
 business_id uuid not null references public.online_agents(business_id) on delete cascade,
 day date not null,
 who text not null, -- '' is the whole shop. Otherwise one visitor, as a hash with a salt that is thrown away with the day
 salt text, opens integer not null default 0, asks integer not null default 0, cost integer not null default 0,
 primary key (business_id, day, who)
);
do $$ declare t text; begin
 foreach t in array array['online_agents','online_agent_chats','online_agent_sales','online_agent_days'] loop
  execute format('alter table public.%I enable row level security', t);
  execute format('revoke all on public.%I from public, anon, authenticated', t);
  execute format('grant select, insert, update, delete on public.%I to service_role', t);
 end loop;
end $$;

-- Counts one step against today's limits. Null means go on; otherwise why not. A question holds a little money before the AI is
-- asked, so many at once cannot run past the limit, and one that never finishes stays counted.
create function public.online_agent_count(p_business uuid, p_day date, p_ip text, p_open boolean, p_most jsonb) returns text
language plpgsql security invoker set search_path = '' as $$
declare today public.online_agent_days; visitor public.online_agent_days; n integer := p_open::integer;
begin
 insert into public.online_agent_days(business_id, day, who, salt) values (p_business, p_day, '', gen_random_uuid()::text) on conflict do nothing;
 select * into today from public.online_agent_days where business_id = p_business and day = p_day and who = '' for update;
 if today.cost >= (p_most->>'dayCost')::integer or (p_open and today.opens >= (p_most->>'dayOpens')::integer) then return 'resting'; end if;
 insert into public.online_agent_days as d (business_id, day, who, opens, asks)
  values (p_business, p_day, encode(sha256(convert_to(today.salt || p_ip, 'UTF8')), 'hex'), n, 1 - n)
  on conflict (business_id, day, who) do update set opens = d.opens + excluded.opens, asks = d.asks + excluded.asks returning * into visitor;
 if visitor.opens > (p_most->>'visitorOpens')::integer or visitor.asks > (p_most->>'visitorAsks')::integer then return 'slow'; end if;
 update public.online_agent_days set opens = opens + n, asks = asks + 1 - n, cost = cost + (1 - n) * (p_most->>'hold')::integer where business_id = p_business and day = p_day and who = '';
 return null;
end $$;

-- What was said goes 30 days after the last message, the owner's own tries after a day. Yesterday's visitor hashes go at once,
-- and so does the salt they were made with, so they can never be turned back into an address.
create function public.online_agent_clean(p_business uuid, p_day date) returns void
language sql security invoker set search_path = '' as $$
 delete from public.online_agent_days where business_id = p_business and ((who <> '' and day < p_day) or day < p_day - 60);
 update public.online_agent_days set salt = null where business_id = p_business and who = '' and day < p_day and salt is not null;
 delete from public.online_agent_chats where business_id = p_business and trial and last_at < now() - interval '1 day';
 update public.online_agent_chats set talk = '[]' where business_id = p_business and last_at < now() - interval '30 days' and talk <> '[]';
$$;
-- The store is no longer connected: the agent is off, and everything shoppers wrote is deleted now. The statement stays.
create function public.online_agent_stop(p_business uuid) returns void
language sql security invoker set search_path = '' as $$
 update public.online_agents set live = false, orders_cursor = null where business_id = p_business;
 delete from public.online_agent_chats where business_id = p_business and trial;
 update public.online_agent_chats set talk = '[]', wanted = null where business_id = p_business and (talk <> '[]' or wanted is not null);
 delete from public.online_agent_days where business_id = p_business and who <> '';
 update public.online_agent_days set salt = null where business_id = p_business and salt is not null;
$$;
-- Once a day, for every shop that ever had an agent, whether or not it still does.
create function public.online_agent_daily(p_day date) returns void
language plpgsql security invoker set search_path = '' as $$
declare a record;
begin
 for a in select o.business_id, exists (select 1 from public.provider_connections c where c.business_id = o.business_id and c.provider = 'shopify' and c.account_id = o.shop) connected from public.online_agents o loop
  if a.connected then perform public.online_agent_clean(a.business_id, p_day); else perform public.online_agent_stop(a.business_id); end if;
 end loop;
end $$;

-- The agent that may answer here: switched on for this business, live on this store and asked from the store's own address,
-- or the owner's own try. The store must still be connected, so disconnecting Shopify ends the agent at once.
create function public.online_agent_here(p_on uuid[], p_business uuid, p_shop text, p_host text, p_trial boolean) returns setof public.online_agents
language sql stable security invoker set search_path = '' as $$
 select o.* from public.online_agents o join public.provider_connections c on c.business_id = o.business_id and c.provider = 'shopify' and c.account_id = o.shop
  where (o.business_id = p_business or o.shop = p_shop) and o.business_id = any(p_on) and (p_trial or (o.live and p_host = any(o.domains)));
$$;
-- What the store's own pages show before anyone asks: is it on, its name and the shop's number. All of it is public.
create function public.online_agent_card(p_on uuid[], p_shop text) returns jsonb
language sql stable security invoker set search_path = '' as $$
 select jsonb_build_object('name', o.settings->>'name', 'whatsapp', o.settings->>'whatsapp') from public.online_agent_here(p_on, null, p_shop, '', true) o where o.live;
$$;
create function public.online_agent_open(p_on uuid[], p_shop text, p_host text, p_trial boolean, p_key_hash text, p_ref text, p_ip text, p_day date, p_most jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare a public.online_agents; no text;
begin
 select * into a from public.online_agent_here(p_on, null, p_shop, p_host, p_trial);
 if not found then return '{"no":"off"}'; end if;
 no := public.online_agent_count(a.business_id, p_day, p_ip, true, p_most);
 if no is not null then return jsonb_build_object('no', no); end if;
 perform public.online_agent_clean(a.business_id, p_day);
 insert into public.online_agent_chats(business_id, key_hash, ref, trial) values (a.business_id, p_key_hash, p_ref, p_trial);
 return '{}';
end $$;

-- Takes the chat for one answer. A second message while one is being answered is told to wait, so nothing is lost or paid for twice.
create function public.online_agent_ask(p_on uuid[], p_host text, p_trial boolean, p_key_hash text, p_ip text, p_day date, p_most jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare c public.online_agent_chats; a public.online_agents; no text;
begin
 select * into c from public.online_agent_chats where key_hash = p_key_hash and trial = p_trial for update;
 if not found or c.last_at < now() - interval '1 day' then return '{"no":"ended"}'; end if;
 select * into a from public.online_agent_here(p_on, c.business_id, null, p_host, p_trial);
 if not found then return '{"no":"off"}'; end if;
 if c.busy_until > now() then return '{"no":"busy"}'; end if;
 if c.asks >= (p_most->>'chatAsks')::integer then return '{"no":"long"}'; end if;
 no := public.online_agent_count(c.business_id, p_day, p_ip, false, p_most);
 if no is not null then return jsonb_build_object('no', no); end if;
 update public.online_agent_chats set asks = asks + 1, last_at = now(), busy_until = now() + interval '40 seconds' where id = c.id;
 return jsonb_build_object('chat', c.id, 'ref', c.ref, 'talk', c.talk, 'business', a.business_id, 'shop', a.shop, 'domains', a.domains, 'settings', a.settings,
  'called', (select account_name from public.provider_connections where business_id = a.business_id and provider = 'shopify'));
end $$;
-- A shopper put a piece in the bag. Only for the owner's count: a fee comes from orders alone.
create function public.online_agent_added(p_on uuid[], p_host text, p_key_hash text) returns void
language sql security invoker set search_path = '' as $$
 update public.online_agent_chats c set adds = c.adds + 1 where c.key_hash = p_key_hash and not c.trial and c.adds < 50 and c.last_at > now() - interval '1 day'
  and exists (select 1 from public.online_agent_here(p_on, c.business_id, null, p_host, false));
$$;

-- Puts down what was said and shown, and swaps the money held for what it really cost. The cost counts even when no answer came.
create function public.online_agent_said(p_chat uuid, p_lines jsonb, p_shown text[], p_wanted jsonb, p_person boolean, p_cost integer, p_hold integer, p_day date) returns void
language plpgsql security invoker set search_path = '' as $$
declare b uuid;
begin
 update public.online_agent_chats set talk = talk || p_lines, shown = array(select distinct unnest(shown || p_shown) limit 200), wanted = coalesce(p_wanted, wanted), person = person or p_person, cost = cost + p_cost, busy_until = null
  where id = p_chat returning business_id into b;
 update public.online_agent_days set cost = greatest(cost + p_cost - p_hold, 0) where business_id = b and day = p_day and who = '';
end $$;

-- Writes what Shopify says about each ordered piece. A settled piece never changes, and a month never passes the shop's limit.
-- A piece counts only if this shop's own chat showed it, and it was ordered after that chat opened and within 30 days of it. No
-- more pieces of one kind count than were put in the bag from the chat, so a line made longer later brings no extra fee.
create function public.online_agent_settle(p_business uuid, p_rows jsonb, p_month timestamptz, p_now timestamptz, p_orders_to timestamptz, p_cursor text) returns void
language plpgsql security invoker set search_path = '' as $$
declare a public.online_agents; r jsonb; c uuid; pieces integer; spent bigint; one integer;
begin
 select * into a from public.online_agents where business_id = p_business for no key update;
 if not found then return; end if;
 select coalesce(sum(fee), 0) into spent from public.online_agent_sales where business_id = p_business and settled_at >= p_month;
 for r in select value from jsonb_array_elements(p_rows) order by value->>'orderedAt', value->>'line' loop
  c := null; pieces := 1;
  select h.id, greatest(h.adds, 1) into c, pieces from public.online_agent_sales s join public.online_agent_chats h on h.id = s.chat_id where s.business_id = p_business and s.line_id = r->>'line';
  if c is null then
   select h.id, greatest(h.adds, 1) into c, pieces from public.online_agent_chats h where h.business_id = p_business and h.ref = r->>'ref' and not h.trial and r->>'product' = any(h.shown)
    and (r->>'orderedAt')::timestamptz between h.opened_at and h.last_at + interval '30 days';
  end if;
  continue when c is null;
  one := case when r->>'state' = 'kept' then greatest(least((r->>'feeEach')::bigint * least((r->>'kept')::integer, pieces), a.month_most - spent), 0) else 0 end;
  insert into public.online_agent_sales as s (business_id, line_id, chat_id, order_id, order_name, title, ordered_at, sent_at, quantity, kept, each_paise, paid, coming_back, cancelled, state, why, settles_on, fee, settled_at)
   values (p_business, r->>'line', c, r->>'order', r->>'name', r->>'title', (r->>'orderedAt')::timestamptz, (r->>'sentAt')::timestamptz, (r->>'quantity')::integer, (r->>'kept')::integer, (r->>'each')::bigint,
    (r->>'paid')::boolean, (r->>'returning')::boolean, (r->>'cancelled')::boolean, r->>'state', r->>'why', (r->>'settlesOn')::date, one, case when r->>'state' <> 'waiting' then p_now end)
   on conflict (business_id, line_id) do update set sent_at = excluded.sent_at, quantity = excluded.quantity, kept = excluded.kept, each_paise = excluded.each_paise, paid = excluded.paid, coming_back = excluded.coming_back,
    cancelled = excluded.cancelled, state = excluded.state, why = excluded.why, settles_on = excluded.settles_on, fee = excluded.fee, settled_at = excluded.settled_at
   where s.settled_at is null;
  if found then spent := spent + one; end if;
 end loop;
 update public.online_agents set orders_to = greatest(orders_to, p_orders_to), orders_cursor = p_cursor, orders_at = p_now where business_id = p_business;
end $$;
do $$ declare f regprocedure; begin
 for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'online\_agent\_%' loop
  execute format('revoke all on function %s from public, anon, authenticated', f);
  execute format('grant execute on function %s to service_role', f);
 end loop;
end $$;
notify pgrst, 'reload schema';
commit;
