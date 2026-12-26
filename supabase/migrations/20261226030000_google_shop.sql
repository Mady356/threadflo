-- "Show your shop on Google" (docs/integrations/google-shop.md): the items a merchant picked, and what Google needs to know
-- about the shop. Google reads two private links once a day; nothing here is sent anywhere. Only the server reads or writes
-- these tables. Off for everyone unless THREADFLO_GOOGLE_SHOP names the business.
begin;

create table public.google_shops (
  entity_id uuid primary key references public.company_entities(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  -- In the two links the merchant gives Google. Whoever has it can read what the merchant put on Google, and nothing else.
  token text not null unique check (token ~ '^[A-Za-z0-9_-]{43}$'),
  -- The same code the merchant typed in their Google Business Profile.
  store_code text not null default '' check (length(store_code) <= 64),
  -- The places a customer can walk into. Only pieces there count as "in the shop".
  places uuid[] not null default '{}' check (cardinality(places) <= 50),
  paused_at timestamptz,
  looked_at timestamptz,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.google_listings (
  entity_id uuid not null references public.google_shops(entity_id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  -- Google's own name for the item, and the address of its photo. Random, so it says nothing about the shop's codes.
  key text not null unique default replace(gen_random_uuid()::text, '-', '') check (key ~ '^[0-9a-f]{32}$'),
  -- What a buyer reads. The merchant saw it before it went out.
  name text not null check (length(btrim(name)) between 3 and 70),
  stopped_at timestamptz,
  added_by uuid not null,
  added_at timestamptz not null default now(),
  primary key (entity_id, product_id)
);
create index google_listings_product_idx on public.google_listings(product_id);

alter table public.google_shops enable row level security;
alter table public.google_listings enable row level security;
revoke all on public.google_shops, public.google_listings from public, anon, authenticated;
grant select, insert, update, delete on public.google_shops, public.google_listings to service_role;

commit;
