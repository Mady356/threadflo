-- What the Shiprocket reader needs beside 20270101090000_connection_agents. PROPOSED, NOT APPLIED: nothing uses any of this
-- until THREADFLO_CONNECTION_AGENTS names the business and an owner or admin switches an agent on.
-- The wallet balance, which parcels were last asked about one by one, and the address a courier may push parcel news to.
-- No customer's name, phone number, e-mail address, street address or PIN code is stored. The token for the address is
-- stored only as a hash.
-- Additive only. Rollback: drop the functions here, then the three tables, then the constraints
-- courier_parcels_connection and courier_weight_differences_connection.

-- Everything a courier connection brought goes when its row goes, whichever way it goes. Until now that hung on forget_courier alone.
alter table public.courier_parcels add constraint courier_parcels_connection
  foreign key (business_id, provider) references public.provider_connections(business_id, provider) on delete cascade;
alter table public.courier_weight_differences add constraint courier_weight_differences_connection
  foreign key (business_id, provider) references public.provider_connections(business_id, provider) on delete cascade;

-- The balance as the courier states it, in rupees. Below nothing when the shop owes the courier.
create table public.courier_wallets (
  business_id uuid not null,
  provider text not null check (provider in ('shiprocket', 'delhivery')),
  provider_account_id text not null check (length(provider_account_id) between 1 and 200),
  balance numeric(14,2) not null,
  observed_at timestamptz not null,
  primary key (business_id, provider),
  foreign key (business_id, provider) references public.provider_connections(business_id, provider) on delete cascade
);

-- When each parcel was last asked about on its own. Only so many can be asked about in one run, so everyone gets a turn.
create table public.courier_parcel_asks (
  business_id uuid not null,
  provider text not null,
  provider_account_id text not null,
  parcel_ref text not null,
  asked_at timestamptz not null,
  primary key (business_id, provider, provider_account_id, parcel_ref),
  foreign key (business_id, provider, provider_account_id, parcel_ref)
    references public.courier_parcels(business_id, provider, provider_account_id, parcel_ref) on delete cascade
);

-- The address the shop pastes into the courier's own panel. The id is in the address; the token comes in a header.
create table public.courier_news_addresses (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  provider text not null check (provider in ('shiprocket')),
  provider_account_id text not null check (length(provider_account_id) between 1 and 200),
  token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  made_at timestamptz not null default now(),
  last_news_at timestamptz,
  unique (business_id, provider),
  foreign key (business_id, provider) references public.provider_connections(business_id, provider) on delete cascade
);

alter table public.courier_wallets enable row level security;
alter table public.courier_parcel_asks enable row level security;
alter table public.courier_news_addresses enable row level security;
revoke all on public.courier_wallets, public.courier_parcel_asks, public.courier_news_addresses from public, anon, authenticated;
grant select, insert, update, delete on public.courier_wallets, public.courier_parcel_asks, public.courier_news_addresses to service_role;

-- An older balance never replaces a newer one of the same account.
create function public.record_courier_wallet(p_business uuid, p_provider text, p_account text, p_observed_at timestamptz, p_balance numeric)
returns void language plpgsql set search_path = public as $$
begin
  if coalesce(p_account, '') = '' or p_observed_at is null or p_balance is null then raise exception 'courier_wallet_invalid'; end if;
  perform provider_still_connected(p_business, p_provider, p_account);
  insert into courier_wallets as w (business_id, provider, provider_account_id, balance, observed_at) values (p_business, p_provider, p_account, p_balance, p_observed_at)
  on conflict (business_id, provider) do update set provider_account_id = excluded.provider_account_id, balance = excluded.balance, observed_at = excluded.observed_at
  where excluded.observed_at >= w.observed_at or w.provider_account_id <> excluded.provider_account_id;
end $$;

-- Parcels with something only a question about that one order can tell: delivered cash on delivery with no payout known, sent with
-- no cost known, come back with no cost of coming back known, or booked with no day known. The one waiting longest first.
-- A parcel whose own number is not an order's own number (a second parcel of one order) cannot be asked about.
create function public.courier_parcels_to_ask(p_business uuid, p_provider text, p_account text, p_asked_before timestamptz, p_since timestamptz, p_limit integer)
returns setof text language sql stable set search_path = public as $$
  select p.parcel_ref from courier_parcels p
  left join courier_parcel_asks a using (business_id, provider, provider_account_id, parcel_ref)
  where p.business_id = p_business and p.provider = p_provider and p.provider_account_id = p_account
    and p.waybill is not null and p.parcel_ref ~ '^[0-9]{1,20}$'
    and coalesce(p.state_at, p.observed_at) >= p_since
    and (a.asked_at is null or a.asked_at < p_asked_before)
    and ((p.state = 'delivered' and p.cash_on_delivery and p.payout_state is distinct from 'paid')
      or (p.freight is null and p.return_freight is null and p.state not in ('booked', 'cancelled', 'unknown'))
      or (p.return_freight is null and p.state = 'returned')
      or (p.booked_at is null and p.state = 'booked'))
  order by a.asked_at nulls first, coalesce(p.delivered_at, p.returned_at, p.picked_up_at, p.booked_at, p.first_seen_at), p.parcel_ref
  limit least(greatest(coalesce(p_limit, 0), 0), 1000)
$$;

create function public.courier_parcels_asked(p_business uuid, p_provider text, p_account text, p_asked_at timestamptz, p_refs text[])
returns void language sql set search_path = public as $$
  insert into courier_parcel_asks as a (business_id, provider, provider_account_id, parcel_ref, asked_at)
  select business_id, provider, provider_account_id, parcel_ref, p_asked_at from courier_parcels
  where business_id = p_business and provider = p_provider and provider_account_id = p_account and parcel_ref = any(p_refs)
  on conflict (business_id, provider, provider_account_id, parcel_ref) do update set asked_at = greatest(a.asked_at, excluded.asked_at)
$$;

-- Makes the address, or gives the one that is there a new token. The old token stops working at once.
create function public.make_courier_news_address(p_business uuid, p_provider text, p_account text, p_token_hash text)
returns uuid language plpgsql set search_path = public as $$
declare address uuid;
begin
  perform provider_still_connected(p_business, p_provider, p_account);
  insert into courier_news_addresses as n (business_id, provider, provider_account_id, token_hash) values (p_business, p_provider, p_account, p_token_hash)
  on conflict (business_id, provider) do update set provider_account_id = excluded.provider_account_id, token_hash = excluded.token_hash, made_at = now()
  returning n.id into address;
  return address;
end $$;

revoke all on function public.record_courier_wallet(uuid, text, text, timestamptz, numeric), public.courier_parcels_to_ask(uuid, text, text, timestamptz, timestamptz, integer),
  public.courier_parcels_asked(uuid, text, text, timestamptz, text[]), public.make_courier_news_address(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.record_courier_wallet(uuid, text, text, timestamptz, numeric), public.courier_parcels_to_ask(uuid, text, text, timestamptz, timestamptz, integer),
  public.courier_parcels_asked(uuid, text, text, timestamptz, text[]), public.make_courier_news_address(uuid, text, text, text) to service_role;
