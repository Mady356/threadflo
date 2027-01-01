-- "Find from a photo" (docs/integrations/photo-search.md). A customer shows a picture, or the owner sees a piece he might
-- buy, and the app shows the closest pieces the shop has. This keeps a fingerprint of each of the shop's own item photos, and
-- a short record of what was asked for. Her photo is never kept, and neither is anything made from it. Only the server reads
-- or writes these tables, and only for a business named in THREADFLO_PHOTO_SEARCH. Safe to apply before the app that uses it: nothing here changes what exists.
-- The functions are written in plpgsql and name every schema, so they can be created where pgvector is only a stand-in.
begin;

-- One item photo as a list of numbers, close for photos that look alike. 'colour' is the photo as it is. 'grey' is the same
-- photo with the colour taken out, to find a design whatever colour it comes in.
create table public.photo_fingerprints (
  product_id uuid not null references public.products(id) on delete cascade,
  -- The model that made it, its size and how the photo was prepared. Numbers from two models are never compared.
  model text not null check (length(model) between 3 and 80),
  kind text not null check (kind in ('colour', 'grey')),
  business_id uuid not null references public.businesses(id) on delete cascade,
  entity_id uuid not null references public.company_entities(id) on delete cascade,
  -- The photo it was made from. When the item's main photo changes this no longer matches, and it is made again.
  asset_id uuid not null,
  profile_id uuid not null,
  photo text not null check (length(photo) between 3 and 80),
  embedding extensions.vector not null,
  made_at timestamptz not null default now(),
  primary key (product_id, model, kind)
);
create index photo_fingerprints_branch_idx on public.photo_fingerprints(entity_id, model, kind);

-- What was asked for with a photo. No photo, no customer, no name, and nothing made from her photo: only what staff tapped
-- and how it went.
create table public.photo_asks (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  entity_id uuid not null references public.company_entities(id) on delete cascade,
  -- The member of staff who searched. Only they can say how it went.
  asked_by uuid not null,
  -- The day in India.
  asked_on date not null,
  -- What the app worked out by itself, such as the colour most of the closest pieces share: a guess. Kept apart from wish,
  -- which is what a person tapped.
  read jsonb,
  wish jsonb not null default '{}'::jsonb,
  outcome text not null default 'shown' check (outcome in ('shown', 'liked', 'nothing')),
  shown integer not null default 0 check (shown between 0 and 999),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '180 days'
);
create index photo_asks_branch_idx on public.photo_asks(entity_id, asked_on desc);
create index photo_asks_expiry_idx on public.photo_asks(expires_at);

-- The item photos of one branch closest to a picture: the closest as they are, and the closest with colour taken out.
-- Each comes back with both scores, 1 for the same picture and less the further apart. It proposes and nothing more.
create function public.photo_search_near(p_entity uuid, p_model text, p_colour text, p_grey text, p_most integer) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare v_colour extensions.vector := p_colour::extensions.vector; v_grey extensions.vector := p_grey::extensions.vector; v_most integer := least(greatest(coalesce(p_most, 1), 1), 500); v_found jsonb;
begin
  with by_colour as (
    select f.product_id from public.photo_fingerprints f where f.entity_id = p_entity and f.model = p_model and f.kind = 'colour'
    order by f.embedding operator(extensions.<=>) v_colour limit v_most
  ), by_shape as (
    select f.product_id from public.photo_fingerprints f where f.entity_id = p_entity and f.model = p_model and f.kind = 'grey'
    order by f.embedding operator(extensions.<=>) v_grey limit v_most
  ), close as (select product_id from by_colour union select product_id from by_shape)
  select coalesce(jsonb_agg(jsonb_build_object('product', s.product_id, 'asset', s.asset_id, 'profile', s.profile_id, 'near', s.near, 'shape', s.shape)), '[]'::jsonb) into v_found
  from (
    select f.product_id, (array_agg(f.asset_id))[1] as asset_id, (array_agg(f.profile_id))[1] as profile_id,
      max(case when f.kind = 'colour' then 1 - (f.embedding operator(extensions.<=>) v_colour) end) as near,
      max(case when f.kind = 'grey' then 1 - (f.embedding operator(extensions.<=>) v_grey) end) as shape
    from public.photo_fingerprints f join close c on c.product_id = f.product_id
    where f.entity_id = p_entity and f.model = p_model group by f.product_id
  ) s;
  return v_found;
end $$;

-- The same, starting from a piece the shop already has. Null when that piece has no fingerprint yet.
create function public.photo_search_like(p_entity uuid, p_model text, p_product uuid, p_most integer) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare v_colour extensions.vector; v_grey extensions.vector;
begin
  select f.embedding into v_colour from public.photo_fingerprints f where f.product_id = p_product and f.entity_id = p_entity and f.model = p_model and f.kind = 'colour';
  select f.embedding into v_grey from public.photo_fingerprints f where f.product_id = p_product and f.entity_id = p_entity and f.model = p_model and f.kind = 'grey';
  if v_colour is null or v_grey is null then return null; end if;
  return public.photo_search_near(p_entity, p_model, v_colour::text, v_grey::text, p_most);
end $$;

-- For pieces the owner is comparing with one he might buy: when each came into the records, how many sold since a day, and,
-- only when asked for by someone allowed to see it, what was paid for it last. A sale is dated by its bill, as the stock
-- agent dates it (20261207210000), and only a confirmed purchase counts as paid.
create function public.photo_check_facts(p_group uuid, p_entity uuid, p_products uuid[], p_since date, p_costs boolean) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('product', p.id, 'since', (p.created_at at time zone 'Asia/Kolkata')::date,
    'sold', coalesce((select sum(l.quantity - coalesce(l.returned, 0)) from public.sales_visit_lines l join public.sale_entries s on s.sales_visit_id = l.visit_id
      where l.product_id = p.id and s.business_group_id = p_group and s.company_entity_id = p_entity and s.status in ('confirmed', 'returned') and s.sale_date >= p_since), 0),
    'paid', case when p_costs then (select jsonb_build_object('rate', i.rate, 'on', coalesce(e.invoice_date, (i.created_at at time zone 'Asia/Kolkata')::date))
      from public.purchase_line_items i join public.purchase_entries e on e.id = i.purchase_entry_id
      where i.product_id = p.id and e.business_group_id = p_group and e.company_entity_id = p_entity and e.status = 'confirmed' and i.rate is not null
      order by coalesce(e.invoice_date, (i.created_at at time zone 'Asia/Kolkata')::date) desc, i.created_at desc limit 1) end)), '[]'::jsonb)
  from (select distinct id from unnest(p_products) id) wanted join public.products p on p.id = wanted.id and p.business_group_id = p_group and p.current_entity_id = p_entity
$$;

alter table public.photo_fingerprints enable row level security;
alter table public.photo_asks enable row level security;
revoke all on public.photo_fingerprints, public.photo_asks from public, anon, authenticated;
grant select, insert, update, delete on public.photo_fingerprints, public.photo_asks to service_role;
revoke all on function public.photo_search_near(uuid, text, text, text, integer) from public, anon, authenticated;
revoke all on function public.photo_search_like(uuid, text, uuid, integer) from public, anon, authenticated;
revoke all on function public.photo_check_facts(uuid, uuid, uuid[], date, boolean) from public, anon, authenticated;
grant execute on function public.photo_search_near(uuid, text, text, text, integer) to service_role;
grant execute on function public.photo_search_like(uuid, text, uuid, integer) to service_role;
grant execute on function public.photo_check_facts(uuid, uuid, uuid[], date, boolean) to service_role;
notify pgrst, 'reload schema';
commit;
