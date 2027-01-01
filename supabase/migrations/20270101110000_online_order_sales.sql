-- Which Threadflo sale was recorded for which online order, and which pieces are with a karigar.
-- PROPOSED AND UNAPPLIED. Used only by the agents "Orders that can go today", "Sent, sale not recorded" and "Why stock
-- differs" (docs/agents/connection-agents-shopify-orders.md). Needs 20270101090000_connection_agents.
-- It records no sale, changes no stock and keeps nothing about a customer: one online order, one sale, and the order's number.
-- While "Sent, sale not recorded" is off for a business, or a sale did not come from an online order, selling is as it was.
-- Additive only. Rollback: drop trigger sales_visit_online_order on sales_visits, then the functions
-- link_online_order_sale(), pieces_with_karigars(uuid, uuid, uuid[]) and counter_sales_of(uuid, uuid[], timestamptz), then the
-- table online_order_sales.

-- Not tied to channel_orders: disconnecting Shopify removes its orders, and connecting again must not ask for the same sale twice.
create table public.online_order_sales (
  business_id uuid not null references public.businesses(id) on delete cascade,
  provider text not null check (provider in ('shopify')),
  provider_account_id text not null check (length(provider_account_id) between 1 and 200),
  external_order_id text not null check (length(external_order_id) between 1 and 200),
  order_name text not null check (length(order_name) between 1 and 100),
  -- The sale staff confirmed. One sale is for one online order, and one online order has one sale.
  visit_id uuid not null unique references public.sales_visits(id) on delete cascade,
  recorded_at timestamptz not null default now(),
  primary key (business_id, provider, provider_account_id, external_order_id)
);
alter table public.online_order_sales enable row level security;
revoke all on public.online_order_sales from public, anon, authenticated;
grant select, insert, update, delete on public.online_order_sales to service_role;

-- Runs inside the transaction that confirms the sale, so there is never a sale without its link or a link without its sale.
-- online_order_id and online_order_items are put on the draft by the screen "Record sale" of an online order. A cart that no
-- longer holds any of that order's items is somebody else's sale, and is not tied to the order.
create function public.link_online_order_sale()
returns trigger language plpgsql set search_path = public as $$
declare wanted text := new.document #>> '{document,h,online_order_id}'; items text[] := string_to_array(coalesce(new.document #>> '{document,h,online_order_items}', ''), ',');
  found_order channel_orders;
begin
  if not exists (select 1 from connection_agent_switches where business_id = new.business_id and agent_key = 'sale-not-recorded' and turned_on) then return new; end if;
  if jsonb_typeof(new.document #> '{document,lines}') is distinct from 'array'
    or not exists (select 1 from jsonb_array_elements(new.document #> '{document,lines}') l where l->>'pid' <> '' and l->>'pid' = any(items)) then return new; end if;
  select o.* into found_order from channel_orders o join provider_connections c on c.business_id = o.business_id and c.provider = o.provider and c.account_id = o.provider_account_id
    where o.business_id = new.business_id and o.provider = 'shopify' and o.external_order_id = wanted;
  if not found then return new; end if;
  insert into online_order_sales (business_id, provider, provider_account_id, external_order_id, order_name, visit_id)
  values (new.business_id, 'shopify', found_order.provider_account_id, wanted, found_order.order_name, new.id)
  on conflict do nothing;
  -- Two people recording the same order: the second sale is refused whole, so the books never count one order twice.
  if not found then raise exception 'A sale is already recorded for online order %. Nothing was recorded again.', found_order.order_name; end if;
  return new;
end $$;
revoke all on function public.link_online_order_sale() from public, anon, authenticated;
create trigger sales_visit_online_order after update of status on public.sales_visits for each row
  when (new.status = 'confirmed' and old.status is distinct from new.status and new.document #>> '{document,h,online_order_id}' is not null)
  execute function public.link_online_order_sale();

-- Pieces of each item still with a karigar: with whom, and when they are due. The same counting as sold_out_facts
-- (20261226210000), which gives only a total for one item. unsaid: open orders typed by hand that name no item. While there
-- is one, "none with a karigar" is not known, and is never said. A job can only be read by the server.
create function public.pieces_with_karigars(p_business uuid, p_group uuid, p_products uuid[])
returns jsonb language sql stable security invoker set search_path = '' as $$
  with jobs as materialized (
    select j.id, j.workspace as w, coalesce(j.workspace->'orderGroups', '[]'::jsonb) as plans, j.workspace->>'status' = 'active' as is_out
    from public.production_jobs j where j.business_group_id = p_group and j.workspace->>'status' in ('active', 'completed')
  ), back as (
    select g.value->>'orderId' as plan, r.value->>'orderItemId' as item, sum((r.value->>'returned')::numeric) as pieces
    from jobs j cross join lateral jsonb_array_elements(j.plans) g cross join lateral jsonb_array_elements(coalesce(j.w->'outputs', '[]'::jsonb)) r
    where r.value->>'orderGroupId' = g.value->>'id' and r.value->>'orderItemId' is not null and r.value->>'allocationStatus' is distinct from 'unresolved' group by 1, 2
  ), lines as (
    select o.id::text as plan, d.value->>'id' as item, d.value->>'productId' as product, greatest((d.value->>'quantity')::numeric - coalesce(b.pieces, 0), 0) as still
    from public.production_orders o cross join lateral jsonb_array_elements(o.document->'items') d left join back b on b.plan = o.id::text and b.item = d.value->>'id'
    where o.business_id = p_business and o.business_group_id = p_group and o.document->>'status' is distinct from 'closed'
  ), ours as (
    select l.plan, l.item, l.product, l.still from lines l where l.product = any(p_products::text[])
  ), out_for as ( -- the jobs that are out for each line
    select distinct l.plan, l.item, l.product, l.still, j.id as job from ours l join jobs j on j.is_out
    where l.still > 0 and exists (select 1 from jsonb_array_elements(j.plans) g where g.value->>'orderId' = l.plan
      and (j.w->>'receiptWorkflowVersion' is distinct from '2' or exists (select 1 from jsonb_array_elements(j.w->'inputs') m where m.value->>'orderGroupId' = g.value->>'id' and m.value->>'orderItemId' = l.item)))
  ), held as (
    select product, still, array_agg(job) as jobs from out_for group by plan, item, product, still
    union all
    select r.value->>'productId', greatest((r.value->>'quantity')::numeric - coalesce((r.value->>'returned')::numeric, 0) - coalesce((r.value->>'lost')::numeric, 0), 0), array[j.id]
    from jobs j cross join lateral jsonb_array_elements(coalesce(j.w->'outputs', '[]'::jsonb)) r
    where j.is_out and r.value->>'productId' = any(p_products::text[])
      and not exists (select 1 from jsonb_array_elements(j.plans) g join ours o on o.plan = g.value->>'orderId' and o.product = r.value->>'productId')
  )
  select jsonb_build_object(
    'unsaid', (select count(*) from lines where coalesce(product, '') = '' and still > 0),
    'held', coalesce((select jsonb_agg(jsonb_build_object('product', h.product, 'pieces', h.still, 'with',
        (select jsonb_agg(jsonb_build_object('entity', j.w->>'entity', 'name', x.name, 'due', nullif(j.w->>'due', '')) order by j.id)
         from jobs j left join public.external_parties x on x.id::text = j.w->>'worker' and x.business_group_id = p_group where j.id = any(h.jobs))))
      from held h where h.still > 0), '[]'::jsonb))
$$;
revoke all on function public.pieces_with_karigars(uuid, uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.pieces_with_karigars(uuid, uuid, uuid[]) to service_role;

-- Pieces sold on confirmed sales since p_since, less what came back, by item and by the size and colour written on the piece.
-- A sale recorded from an online order is left out: Shopify took that piece off itself. No customer and no price is returned.
create function public.counter_sales_of(p_business uuid, p_products uuid[], p_since timestamptz)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('product', s.product_id, 'size', s.size, 'colour', s.colour, 'pieces', s.pieces) order by s.product_id, s.size, s.colour), '[]'::jsonb)
  from (
    select l.product_id, nullif(l.snapshot->>'pieceSize', '') as size, nullif(l.snapshot->>'pieceColour', '') as colour, sum(l.quantity - l.returned) as pieces
    from public.sales_visit_lines l join public.sales_visits v on v.id = l.visit_id
    where l.product_id = any(p_products) and v.business_id = p_business and v.status = 'confirmed' and coalesce(l.snapshot->>'serviceOnly', 'false') <> 'true'
      and exists (select 1 from public.sales_visit_events e where e.visit_id = v.id and e.kind in ('confirm', 'exchange') and e.created_at >= p_since)
      and not exists (select 1 from public.online_order_sales o where o.visit_id = v.id)
    group by 1, 2, 3 having sum(l.quantity - l.returned) > 0) s
$$;
revoke all on function public.counter_sales_of(uuid, uuid[], timestamptz) from public, anon, authenticated;
grant execute on function public.counter_sales_of(uuid, uuid[], timestamptz) to service_role;
