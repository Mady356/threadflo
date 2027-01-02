-- Agents that run on a shop's connections (lib/connection-agents). PROPOSED, NOT APPROVED: no screen reads any of this
-- until THREADFLO_CONNECTION_AGENTS names the business and an owner or admin switches an agent on.
-- What couriers and the payment gateway say is kept as evidence beside channel_orders. No customer's name, phone number,
-- e-mail address, street address or PIN code is stored, and the readers never keep one. Nothing here creates a sale,
-- marks anything paid, or changes stock.
-- Additive only. Rollback: restore record_channel_orders from 20261224060000, drop the other functions here, then the
-- four tables, then channel_orders.tracking.

-- The owner's own switch for each agent, and the numbers a shop changed. Off unless a row says on.
create table public.connection_agent_switches (
  business_id uuid not null references public.businesses(id) on delete cascade,
  agent_key text not null check (agent_key ~ '^[a-z][a-z-]{2,40}$'),
  turned_on boolean not null default false,
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
  changed_by uuid,
  changed_at timestamptz not null default now(),
  primary key (business_id, agent_key)
);

-- One row for each parcel a courier connection knows. The courier's words are kept as the courier's, never as fact:
-- "delivered" here means the courier says so. Money fields are what the courier says it charged or paid out.
create table public.courier_parcels (
  business_id uuid not null references public.businesses(id) on delete cascade,
  provider text not null check (provider in ('shiprocket', 'delhivery')),
  provider_account_id text not null check (length(provider_account_id) between 1 and 200),
  -- The courier's own id for the parcel. For Delhivery it is the waybill number.
  parcel_ref text not null check (length(parcel_ref) between 1 and 100),
  waybill text check (length(waybill) <= 60),
  courier text check (length(courier) <= 80),
  -- The shop's own order number, as the courier holds it. This is what joins a parcel to an online order.
  order_ref text check (length(order_ref) <= 100),
  cash_on_delivery boolean,
  collect numeric(14,2),
  state text not null check (state in ('booked', 'picked_up', 'moving', 'out_for_delivery', 'delivered', 'failed', 'returning', 'returned', 'lost', 'damaged', 'cancelled', 'unknown')),
  state_words text check (length(state_words) <= 120),
  state_at timestamptz,
  booked_at timestamptz,
  picked_up_at timestamptz,
  delivered_at timestamptz,
  return_started_at timestamptz,
  returned_at timestamptz,
  last_scan_at timestamptz,
  tries integer check (tries between 0 and 20),
  -- The courier's stated reason for a failed delivery, attributed to the courier wherever it is shown.
  failure_reason text check (length(failure_reason) <= 120),
  -- The provider's own risk band for the order. Threadflo does not make one.
  risk text check (length(risk) <= 40),
  charged_grams integer check (charged_grams between 0 and 1000000),
  entered_grams integer check (entered_grams between 0 and 1000000),
  freight numeric(14,2),
  cash_fee numeric(14,2),
  return_freight numeric(14,2),
  payout_state text check (payout_state in ('paid', 'due')),
  payout_at timestamptz,
  payout_reference text check (length(payout_reference) <= 80),
  payout_amount numeric(14,2),
  -- read: asked for by Threadflo. push: sent by the courier. scan: a waybill staff added. file: from a file the shop chose.
  source text not null check (source in ('read', 'push', 'scan', 'file')),
  observed_at timestamptz not null,
  first_seen_at timestamptz not null default now(),
  primary key (business_id, provider, provider_account_id, parcel_ref)
);
create index courier_parcels_order on public.courier_parcels (business_id, order_ref);
create index courier_parcels_state on public.courier_parcels (business_id, state, state_at desc);

-- Parcels a courier charged at a higher weight than the shop entered, as the courier lists them.
create table public.courier_weight_differences (
  business_id uuid not null references public.businesses(id) on delete cascade,
  provider text not null check (provider in ('shiprocket', 'delhivery')),
  provider_account_id text not null check (length(provider_account_id) between 1 and 200),
  parcel_ref text not null check (length(parcel_ref) between 1 and 100),
  waybill text check (length(waybill) <= 60),
  order_ref text check (length(order_ref) <= 100),
  charged_grams integer not null check (charged_grams between 0 and 1000000),
  entered_grams integer check (entered_grams between 0 and 1000000),
  extra numeric(14,2),
  raised_at timestamptz,
  state text check (length(state) <= 60),
  observed_at timestamptz not null,
  primary key (business_id, provider, provider_account_id, parcel_ref)
);

-- Payments, refunds and questioned payments as the gateway reports them. A payment's own line says when it was sent to
-- the bank and under which reference. No payer's name, phone number or e-mail address is stored.
create table public.gateway_lines (
  business_id uuid not null references public.businesses(id) on delete cascade,
  provider text not null check (provider in ('razorpay')),
  provider_account_id text not null check (length(provider_account_id) between 1 and 200),
  line_ref text not null check (length(line_ref) between 1 and 100),
  kind text not null check (kind in ('payment', 'refund', 'dispute')),
  -- For a refund or a questioned payment: the payment it belongs to.
  payment_ref text check (length(payment_ref) <= 100),
  -- The shop's own order number, when the gateway holds it.
  order_ref text check (length(order_ref) <= 100),
  amount numeric(14,2) not null,
  fee numeric(14,2),
  tax numeric(14,2),
  method text check (length(method) <= 40),
  state text not null check (length(state) between 1 and 40),
  happened_at timestamptz not null,
  settlement_ref text check (length(settlement_ref) <= 100),
  settled_at timestamptz,
  bank_reference text check (length(bank_reference) <= 80),
  -- A questioned payment only: the date to answer by, and the bank's stated reason.
  answer_by timestamptz,
  reason text check (length(reason) <= 200),
  observed_at timestamptz not null,
  first_seen_at timestamptz not null default now(),
  primary key (business_id, provider, provider_account_id, line_ref)
);
create index gateway_lines_order on public.gateway_lines (business_id, order_ref);
create index gateway_lines_recent on public.gateway_lines (business_id, kind, happened_at desc);

-- The tracking numbers Shopify holds for a sent order: [{ "number": "...", "company": "...", "at": "..." }]. Delhivery cannot
-- list a shop's parcels, so this is one way Threadflo learns a waybill number.
alter table public.channel_orders add column tracking jsonb not null default '[]'::jsonb check (jsonb_typeof(tracking) = 'array');

alter table public.connection_agent_switches enable row level security;
alter table public.courier_parcels enable row level security;
alter table public.courier_weight_differences enable row level security;
alter table public.gateway_lines enable row level security;
revoke all on public.connection_agent_switches, public.courier_parcels, public.courier_weight_differences, public.gateway_lines from public, anon, authenticated;
grant select, insert, update, delete on public.connection_agent_switches, public.courier_parcels, public.courier_weight_differences, public.gateway_lines to service_role;

create function public.connection_agent_switches_of(p_business uuid)
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_object_agg(agent_key, jsonb_build_object('on', turned_on, 'settings', settings)), '{}'::jsonb)
  from connection_agent_switches where business_id = p_business
$$;

-- p_settings null leaves the shop's numbers as they are.
create function public.set_connection_agent(p_business uuid, p_user uuid, p_key text, p_on boolean, p_settings jsonb)
returns void language plpgsql set search_path = public as $$
begin
  if p_on is null or p_key is null or (p_settings is not null and jsonb_typeof(p_settings) is distinct from 'object') then raise exception 'connection_agent_invalid'; end if;
  insert into connection_agent_switches as s (business_id, agent_key, turned_on, settings, changed_by)
  values (p_business, p_key, p_on, coalesce(p_settings, '{}'::jsonb), p_user)
  on conflict (business_id, agent_key) do update set turned_on = excluded.turned_on, settings = coalesce(p_settings, s.settings), changed_by = excluded.changed_by, changed_at = now();
end $$;

-- As for a shop (channel_connected): a save waits for a disconnect, and a save after the disconnect is refused.
create function public.provider_still_connected(p_business uuid, p_provider text, p_account text)
returns void language plpgsql set search_path = public as $$
begin
  perform 1 from provider_connections where business_id = p_business and provider = p_provider and account_id = p_account for share;
  if not found then raise exception 'provider_not_connected'; end if;
end $$;

-- Safe to repeat, and safe in any order. One call may know only part of a parcel: a push knows where it is, a read knows
-- what it cost, a file knows what was paid out. So nothing that is known is ever replaced by nothing, and where the parcel
-- is changes only when the news is not older than what is held.
create function public.record_courier_parcels(p_business uuid, p_provider text, p_account text, p_observed_at timestamptz, p_source text, p_parcels jsonb)
returns integer language plpgsql set search_path = public as $$
declare stored integer;
begin
  if coalesce(p_account, '') = '' or p_observed_at is null or jsonb_typeof(p_parcels) is distinct from 'array' then raise exception 'courier_parcels_invalid'; end if;
  perform provider_still_connected(p_business, p_provider, p_account);
  insert into courier_parcels as o (business_id, provider, provider_account_id, parcel_ref, waybill, courier, order_ref, cash_on_delivery, collect, state, state_words, state_at,
    booked_at, picked_up_at, delivered_at, return_started_at, returned_at, last_scan_at, tries, failure_reason, risk, charged_grams, entered_grams, freight, cash_fee, return_freight,
    payout_state, payout_at, payout_reference, payout_amount, source, observed_at)
  select p_business, p_provider, p_account, x.ref, x.waybill, x.courier, x."orderRef", x."cashOnDelivery", x.collect, coalesce(x.state, 'unknown'), x."stateWords", x."stateAt",
    x."bookedAt", x."pickedUpAt", x."deliveredAt", x."returnStartedAt", x."returnedAt", x."lastScanAt", x.tries, x."failureReason", x.risk, x."chargedGrams", x."enteredGrams", x.freight, x."cashFee", x."returnFreight",
    x."payoutState", x."payoutAt", x."payoutReference", x."payoutAmount", p_source, p_observed_at
  from jsonb_to_recordset(p_parcels) as x(ref text, waybill text, courier text, "orderRef" text, "cashOnDelivery" boolean, collect numeric, state text, "stateWords" text, "stateAt" timestamptz,
    "bookedAt" timestamptz, "pickedUpAt" timestamptz, "deliveredAt" timestamptz, "returnStartedAt" timestamptz, "returnedAt" timestamptz, "lastScanAt" timestamptz, tries integer, "failureReason" text, risk text,
    "chargedGrams" integer, "enteredGrams" integer, freight numeric, "cashFee" numeric, "returnFreight" numeric, "payoutState" text, "payoutAt" timestamptz, "payoutReference" text, "payoutAmount" numeric)
  where coalesce(x.ref, '') <> ''
  on conflict (business_id, provider, provider_account_id, parcel_ref) do update set
    waybill = coalesce(excluded.waybill, o.waybill), courier = coalesce(excluded.courier, o.courier), order_ref = coalesce(excluded.order_ref, o.order_ref),
    cash_on_delivery = coalesce(excluded.cash_on_delivery, o.cash_on_delivery), collect = coalesce(excluded.collect, o.collect),
    state = case when excluded.state <> 'unknown' and coalesce(excluded.state_at, excluded.observed_at) >= coalesce(o.state_at, o.observed_at) then excluded.state else o.state end,
    state_words = case when excluded.state <> 'unknown' and coalesce(excluded.state_at, excluded.observed_at) >= coalesce(o.state_at, o.observed_at) then excluded.state_words else o.state_words end,
    state_at = case when excluded.state <> 'unknown' and coalesce(excluded.state_at, excluded.observed_at) >= coalesce(o.state_at, o.observed_at) then coalesce(excluded.state_at, excluded.observed_at) else o.state_at end,
    failure_reason = case when excluded.state <> 'unknown' and coalesce(excluded.state_at, excluded.observed_at) >= coalesce(o.state_at, o.observed_at) then excluded.failure_reason else o.failure_reason end,
    tries = greatest(coalesce(excluded.tries, o.tries), coalesce(o.tries, excluded.tries)),
    booked_at = coalesce(o.booked_at, excluded.booked_at), picked_up_at = coalesce(o.picked_up_at, excluded.picked_up_at), delivered_at = coalesce(excluded.delivered_at, o.delivered_at),
    return_started_at = coalesce(o.return_started_at, excluded.return_started_at), returned_at = coalesce(excluded.returned_at, o.returned_at),
    last_scan_at = greatest(coalesce(excluded.last_scan_at, o.last_scan_at), coalesce(o.last_scan_at, excluded.last_scan_at)),
    risk = coalesce(excluded.risk, o.risk), charged_grams = coalesce(excluded.charged_grams, o.charged_grams), entered_grams = coalesce(excluded.entered_grams, o.entered_grams),
    freight = coalesce(excluded.freight, o.freight), cash_fee = coalesce(excluded.cash_fee, o.cash_fee), return_freight = coalesce(excluded.return_freight, o.return_freight),
    -- Once a payout is known to be paid it is not turned back into "due" by a later, poorer answer.
    payout_state = case when o.payout_state = 'paid' then 'paid' else coalesce(excluded.payout_state, o.payout_state) end,
    payout_at = coalesce(excluded.payout_at, o.payout_at), payout_reference = coalesce(excluded.payout_reference, o.payout_reference), payout_amount = coalesce(excluded.payout_amount, o.payout_amount),
    source = excluded.source, observed_at = greatest(excluded.observed_at, o.observed_at);
  get diagnostics stored = row_count;
  return stored;
end $$;

-- p_complete is passed once, after the courier's whole list is stored. Only then do differences it no longer lists drop out.
create function public.record_courier_weight_differences(p_business uuid, p_provider text, p_account text, p_observed_at timestamptz, p_rows jsonb, p_complete boolean)
returns integer language plpgsql set search_path = public as $$
declare stored integer;
begin
  if coalesce(p_account, '') = '' or p_observed_at is null or jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'courier_weights_invalid'; end if;
  perform provider_still_connected(p_business, p_provider, p_account);
  insert into courier_weight_differences as w (business_id, provider, provider_account_id, parcel_ref, waybill, order_ref, charged_grams, entered_grams, extra, raised_at, state, observed_at)
  select p_business, p_provider, p_account, x.ref, x.waybill, x."orderRef", x."chargedGrams", x."enteredGrams", x.extra, x."raisedAt", x.state, p_observed_at
  from jsonb_to_recordset(p_rows) as x(ref text, waybill text, "orderRef" text, "chargedGrams" integer, "enteredGrams" integer, extra numeric, "raisedAt" timestamptz, state text)
  where coalesce(x.ref, '') <> '' and x."chargedGrams" is not null
  on conflict (business_id, provider, provider_account_id, parcel_ref) do update set waybill = coalesce(excluded.waybill, w.waybill), order_ref = coalesce(excluded.order_ref, w.order_ref),
    charged_grams = excluded.charged_grams, entered_grams = coalesce(excluded.entered_grams, w.entered_grams), extra = coalesce(excluded.extra, w.extra),
    raised_at = coalesce(excluded.raised_at, w.raised_at), state = excluded.state, observed_at = excluded.observed_at
  where excluded.observed_at >= w.observed_at;
  get diagnostics stored = row_count;
  if p_complete then
    delete from courier_weight_differences where business_id = p_business and provider = p_provider and provider_account_id = p_account and observed_at < p_observed_at;
  end if;
  return stored;
end $$;

-- Safe to repeat. A line read later replaces the one held, whole: the gateway is the only source of each line.
create function public.record_gateway_lines(p_business uuid, p_account text, p_observed_at timestamptz, p_lines jsonb)
returns integer language plpgsql set search_path = public as $$
declare stored integer;
begin
  if coalesce(p_account, '') = '' or p_observed_at is null or jsonb_typeof(p_lines) is distinct from 'array' then raise exception 'gateway_lines_invalid'; end if;
  perform provider_still_connected(p_business, 'razorpay', p_account);
  insert into gateway_lines as g (business_id, provider, provider_account_id, line_ref, kind, payment_ref, order_ref, amount, fee, tax, method, state, happened_at,
    settlement_ref, settled_at, bank_reference, answer_by, reason, observed_at)
  select p_business, 'razorpay', p_account, x.ref, x.kind, x."paymentRef", x."orderRef", x.amount, x.fee, x.tax, x.method, x.state, x."happenedAt",
    x."settlementRef", x."settledAt", x."bankReference", x."answerBy", x.reason, p_observed_at
  from jsonb_to_recordset(p_lines) as x(ref text, kind text, "paymentRef" text, "orderRef" text, amount numeric, fee numeric, tax numeric, method text, state text, "happenedAt" timestamptz,
    "settlementRef" text, "settledAt" timestamptz, "bankReference" text, "answerBy" timestamptz, reason text)
  where coalesce(x.ref, '') <> ''
  on conflict (business_id, provider, provider_account_id, line_ref) do update set kind = excluded.kind, payment_ref = excluded.payment_ref, order_ref = coalesce(excluded.order_ref, g.order_ref),
    amount = excluded.amount, fee = coalesce(excluded.fee, g.fee), tax = coalesce(excluded.tax, g.tax), method = coalesce(excluded.method, g.method), state = excluded.state, happened_at = excluded.happened_at,
    -- A payment list says nothing of the bank; the settlement list does. Neither wipes what the other brought.
    settlement_ref = coalesce(excluded.settlement_ref, g.settlement_ref), settled_at = coalesce(excluded.settled_at, g.settled_at), bank_reference = coalesce(excluded.bank_reference, g.bank_reference),
    answer_by = coalesce(excluded.answer_by, g.answer_by), reason = coalesce(excluded.reason, g.reason), observed_at = excluded.observed_at
  where excluded.observed_at >= g.observed_at;
  get diagnostics stored = row_count;
  return stored;
end $$;

-- Ends a courier or gateway connection and removes what it brought, together or not at all.
create function public.forget_courier(p_business uuid, p_provider text)
returns void language plpgsql set search_path = public as $$
begin
  if p_provider not in ('shiprocket', 'delhivery') then raise exception 'courier_unknown'; end if;
  delete from provider_connections where business_id = p_business and provider = p_provider;
  delete from courier_parcels where business_id = p_business and provider = p_provider;
  delete from courier_weight_differences where business_id = p_business and provider = p_provider;
end $$;
create function public.forget_gateway(p_business uuid)
returns void language plpgsql set search_path = public as $$
begin
  delete from provider_connections where business_id = p_business and provider = 'razorpay';
  delete from gateway_lines where business_id = p_business and provider = 'razorpay';
end $$;

-- As before (20261224060000), and now also keeps the tracking numbers of a sent order when the reader passes them.
create or replace function public.record_channel_orders(p_business uuid, p_account text, p_observed_at timestamptz, p_orders jsonb)
returns integer language plpgsql set search_path = public as $$
declare stored integer;
begin
  if coalesce(p_account, '') = '' or p_observed_at is null or jsonb_typeof(p_orders) is distinct from 'array' then raise exception 'channel_orders_invalid'; end if;
  perform channel_connected(p_business, p_account);
  insert into channel_orders as o (business_id, provider, provider_account_id, external_order_id, order_name, placed_at, source_updated_at, cancelled_at,
    is_test, financial_status, fulfilment_status, currency, total, outstanding, payment_methods, lines, lines_complete, tracking, observed_at)
  select p_business, 'shopify', p_account, x.id, x.name, x."placedAt", x."updatedAt", x."cancelledAt", x."isTest", x."financialStatus",
    x."fulfilmentStatus", x.currency, x.total, x.outstanding, x."paymentMethods", x.lines, x."linesComplete", coalesce(x.tracking, '[]'::jsonb), p_observed_at
  from jsonb_to_recordset(p_orders) as x(id text, name text, "placedAt" timestamptz, "updatedAt" timestamptz, "cancelledAt" timestamptz, "isTest" boolean,
    "financialStatus" text, "fulfilmentStatus" text, currency text, total numeric, outstanding numeric, "paymentMethods" jsonb, lines jsonb, "linesComplete" boolean, tracking jsonb)
  on conflict (business_id, provider, provider_account_id, external_order_id) do update set
    order_name = excluded.order_name, placed_at = excluded.placed_at, source_updated_at = excluded.source_updated_at, cancelled_at = excluded.cancelled_at,
    is_test = excluded.is_test, financial_status = excluded.financial_status, fulfilment_status = excluded.fulfilment_status, currency = excluded.currency,
    total = excluded.total, outstanding = excluded.outstanding, payment_methods = excluded.payment_methods, lines = excluded.lines,
    lines_complete = excluded.lines_complete, tracking = excluded.tracking, gone_at = null, observed_at = excluded.observed_at
  where (excluded.source_updated_at, excluded.observed_at) >= (o.source_updated_at, o.observed_at);
  get diagnostics stored = row_count;
  return stored;
end $$;

revoke all on function public.connection_agent_switches_of(uuid), public.set_connection_agent(uuid, uuid, text, boolean, jsonb), public.provider_still_connected(uuid, text, text),
  public.record_courier_parcels(uuid, text, text, timestamptz, text, jsonb), public.record_courier_weight_differences(uuid, text, text, timestamptz, jsonb, boolean),
  public.record_gateway_lines(uuid, text, timestamptz, jsonb), public.forget_courier(uuid, text), public.forget_gateway(uuid) from public, anon, authenticated;
grant execute on function public.connection_agent_switches_of(uuid), public.set_connection_agent(uuid, uuid, text, boolean, jsonb), public.provider_still_connected(uuid, text, text),
  public.record_courier_parcels(uuid, text, text, timestamptz, text, jsonb), public.record_courier_weight_differences(uuid, text, text, timestamptz, jsonb, boolean),
  public.record_gateway_lines(uuid, text, timestamptz, jsonb), public.forget_courier(uuid, text), public.forget_gateway(uuid) to service_role;
