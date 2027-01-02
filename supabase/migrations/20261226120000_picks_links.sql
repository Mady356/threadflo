-- "Picks" (docs/integrations/picks-link.md): a private page of the pieces a customer liked. The shop sends her the link itself.
-- Nobody signs in on that page, so nothing here says who opened it or who tapped: only totals, and when it was last opened.
-- The privacy page lists what is kept (app/legal/privacy). Only the server reads or writes these tables. Off for everyone
-- unless THREADFLO_PICKS names the business.
begin;

-- What the page says about the shop. An owner or admin wrote it for the public, so it is kept apart from the business records.
create table public.picks_shops (
  entity_id uuid primary key references public.company_entities(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null check (length(btrim(name)) between 2 and 80),
  -- Ten digits, as in customers. Replies open in WhatsApp with this number.
  whatsapp text not null check (whatsapp ~ '^[6-9][0-9]{9}$'),
  address text not null check (length(btrim(address)) between 5 and 200),
  updated_by uuid not null,
  updated_at timestamptz not null default now()
);

create table public.picks_links (
  -- Chosen by the phone that sends, so sending twice after a lost answer makes one link.
  id uuid primary key,
  -- The only key to the page. Whoever has it can open the page and nothing else.
  code text not null unique check (code ~ '^[a-hjkmnp-z2-9]{12}$'),
  business_id uuid not null references public.businesses(id) on delete cascade,
  entity_id uuid not null references public.company_entities(id) on delete cascade,
  -- Where she would come. Pieces elsewhere are not "here today".
  location_id uuid not null references public.inventory_locations(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  prices boolean not null default true,
  video boolean not null default true,
  opens integer not null default 0 check (opens between 0 and 9999),
  last_opened_at timestamptz,
  coming_on date,
  coming_part text check (coming_part in ('morning', 'afternoon', 'evening', 'later')),
  coming_at timestamptz,
  stopped_at timestamptz,
  expires_at timestamptz not null default now() + interval '30 days',
  created_by uuid not null,
  created_at timestamptz not null default now()
);
create index picks_links_branch_idx on public.picks_links(entity_id, created_at desc);
create index picks_links_customer_idx on public.picks_links(customer_id);
create index picks_links_location_idx on public.picks_links(location_id);

create table public.picks_items (
  link_id uuid not null references public.picks_links(id) on delete cascade,
  position smallint not null check (position between 1 and 12),
  product_id uuid not null references public.products(id) on delete cascade,
  -- What she reads. Never a code or a supplier's name.
  name text not null check (length(btrim(name)) between 1 and 80),
  hearts integer not null default 0 check (hearts between 0 and 99),
  primary key (link_id, position),
  unique (link_id, product_id)
);
create index picks_items_product_idx on public.picks_items(product_id);

-- Counting in one step, so two people tapping at once are two hearts. Answers null when the page is closed.
create function public.picks_answer(p_code text, p_kind text, p_item integer default null) returns integer
language plpgsql security invoker set search_path = '' as $$
declare v_link uuid; v_total integer;
begin
  select l.id into v_link from public.picks_links l where l.code = p_code and l.stopped_at is null and l.expires_at > now();
  if v_link is null then return null; end if;
  if p_kind = 'open' then
    update public.picks_links l set opens = least(l.opens + 1, 9999), last_opened_at = now() where l.id = v_link returning l.opens into v_total;
  elsif p_kind in ('heart', 'unheart') then
    update public.picks_items i set hearts = case when p_kind = 'heart' then least(i.hearts + 1, 99) else greatest(i.hearts - 1, 0) end where i.link_id = v_link and i.position = p_item returning i.hearts into v_total;
  end if;
  return v_total;
end $$;

alter table public.picks_shops enable row level security;
alter table public.picks_links enable row level security;
alter table public.picks_items enable row level security;
revoke all on public.picks_shops, public.picks_links, public.picks_items from public, anon, authenticated;
grant select, insert, update, delete on public.picks_shops, public.picks_links, public.picks_items to service_role;
revoke all on function public.picks_answer(text, text, integer) from public, anon, authenticated;
grant execute on function public.picks_answer(text, text, integer) to service_role;

commit;
