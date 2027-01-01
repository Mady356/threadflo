-- Delhivery parcels that are known before they are read (lib/server/connection-agents/readers/delhivery.ts).
-- PROPOSED, NOT APPLIED ANYWHERE, NOT APPROVED. Needs 20270101090000_connection_agents, and changes one function of it.
--
-- Staff add a waybill number at noon; Delhivery then says "delivered yesterday". The base function compared yesterday with
-- noon and kept "unknown" for good. A parcel nothing is known of has no news to protect, so the first news is now always
-- taken. Delhivery's own word for a status Threadflo does not know is kept too. Everything else is word for word the base's.
--
-- Additive only: no table, column or right changes, and no stored row is touched. If another migration also replaces
-- record_courier_parcels, whichever runs last must hold both changes.
-- Rollback: run record_courier_parcels from 20270101090000_connection_agents again, with "create or replace".
create or replace function public.record_courier_parcels(p_business uuid, p_provider text, p_account text, p_observed_at timestamptz, p_source text, p_parcels jsonb)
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
    state = case when excluded.state <> 'unknown' and (o.state = 'unknown' or coalesce(excluded.state_at, excluded.observed_at) >= coalesce(o.state_at, o.observed_at)) then excluded.state else o.state end,
    state_words = case when excluded.state <> 'unknown' and (o.state = 'unknown' or coalesce(excluded.state_at, excluded.observed_at) >= coalesce(o.state_at, o.observed_at)) then excluded.state_words
      when excluded.state = 'unknown' and o.state = 'unknown' then coalesce(excluded.state_words, o.state_words) else o.state_words end,
    state_at = case when excluded.state <> 'unknown' and (o.state = 'unknown' or coalesce(excluded.state_at, excluded.observed_at) >= coalesce(o.state_at, o.observed_at)) then coalesce(excluded.state_at, excluded.observed_at) else o.state_at end,
    failure_reason = case when excluded.state <> 'unknown' and (o.state = 'unknown' or coalesce(excluded.state_at, excluded.observed_at) >= coalesce(o.state_at, o.observed_at)) then excluded.failure_reason else o.failure_reason end,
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
