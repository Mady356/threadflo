# Order and cash capabilities: RTO risk, service jobs, COD cash calendar, payment claims

Status: **build for review** (Brain INT-AGT-008, requested by the owner on 20 Dec 2026). These four capabilities are not part of the six approved agents and are not accepted scope. They are pure engines with synthetic fixtures. No route, worker, screen or schedule calls them, so they are off by default.

Two belong to Order Operations ([guide](../intelligence/order-operations-v1.md)) and two to Cash & Reconciliation ([Cash V2 sample](../CASH_V2_PALITU_SAMPLE.md)).

| Capability | Module | Test script |
| --- | --- | --- |
| RTO risk before dispatch | `lib/intelligence/order-operations/rto-risk.ts` (+ `pin-places.ts`) | `npm run test:agents:rto-risk` |
| Alteration and stitching tracker | `lib/intelligence/order-operations/alterations.ts` | `npm run test:agents:alterations` |
| COD cash calendar | `lib/intelligence/cash-reconciliation/cod-calendar.ts` | `npm run test:agents:cod-calendar` |
| Payment-claim matching | `lib/intelligence/cash-reconciliation/payment-claims.ts` | `npm run test:agents:payment-claims` |

`npm run test:agents:order-cash` runs all four. Fixtures are in `scripts/fixtures/order-cash-capabilities/`. Every name, number, AWB, UTR and PIN in them is fictional.

## Rules that hold for all four

- They read a snapshot and propose. They never write, send, publish or call the network. Every result and every case carries `authorizedActions: []`.
- Customer-facing text is a draft for staff to review, edit and send themselves. Every draft has `[Staff to confirm: …]` slots for anything the engine cannot know (customer name, dates, links, store name). Drafts never contain an address, phone number or full payment reference.
- Free text (addresses, tailoring instructions, staff notes, import file names) is untrusted data. It is never read as instructions and never copied into output. Each test file has an injection test.
- Each case has a stable `fingerprint` (the subject: order, job, courier or claim) and a `revision` that changes when the evidence or proposal changes.
- Money is integer paise; dates are `YYYY-MM-DD`; day arithmetic is in UTC calendar days with no locale APIs. Shared helpers are in `lib/intelligence/proposal-identity.ts`.
- Unknown is never zero. Caveat codes used: `source_missing`, `source_stale`, `source_conflict`, `unverified`, `insufficient_history`, plus the capability-specific codes listed below.
- No forecasts and no profit or margin. The COD calendar is labelled as a schedule from observed lags.

## 11. RTO risk before dispatch

**What it does.** For each COD order awaiting dispatch, it adds up documented points from four factor groups and gives a band (`low`, `medium`, `high` or `abstain`), the reasons with their points, and a proposed staff action. `high` proposes a prepaid-nudge draft plus a call checklist. `medium` proposes a confirmation call. `abstain` with address problems still proposes a call. It never holds, blocks or cancels an order (`effect: "advisory_only"`).

**Inputs (proposed adapter contracts).**
- `PendingCodOrder`: from `sales_orders` (id, reference, revision, `customer_id` with a verified flag), the Order Operations `payment_method` observation, the dispatch state and the delivery address held by the owning order workflow. The address is checked by rules and never copied into the output.
- `PastShipment`: Order Operations shipments with their final delivery or return outcome (`delivered`, `rto`, `refused`, …), PIN and verified customer id.
- `PastOrder`: earlier `sales_orders` for the same verified customers (value, status).
- `shipmentsThrough`: the date the shipment history is complete through.

**Factors and default weights** (`RTO_RISK_CONFIG`; this agent's choice, not calibrated on real data):

| Factor group | Rule | Points |
| --- | --- | ---: |
| PIN history | RTO + refused share of closed shipments to the PIN ≥ 30%, with at least 8 closed shipments | +30 |
| | the same share ≥ 15% | +15 |
| Customer history (verified id only) | 2 or more past refusals or RTOs | +40 |
| | 1 past refusal or RTO | +25 |
| | first recorded order | +10 |
| | first order at or above ₹10,000 | +10 |
| | 2 or more delivered and none returned | −10 |
| Address | no digit in the address lines (no house, flat or plot number) | +10 |
| | no landmark field and no "near/opp/behind…" in the lines | +5 |
| | address lines under 15 characters | +15 |
| | PIN missing or not a valid 6-digit PIN | +20 |
| | PIN cannot belong to the stated state, or to the city's state | +20 |
| | the city belongs to a different state than the one stated | +10 |
| Order value | more than 3× the customer's median completed order, with at least 3 completed orders | +15 |

Bands: `medium` from 25 points, `high` from 50. The score floors at 0.

**PIN and place checks.** City and state labels resolve through the GeoNames gazetteer already in the repo (`lib/intelligence/india-places.json`), by exact alias match only. A city name shared by more than one state does not resolve. The repo has no PIN directory, so a PIN resolves only to the plausible states for its first two digits (India Post postal circles). That table in `pin-places.ts` is deliberately permissive where circles span states, so a mismatch means the PIN *cannot* belong to that state.

**Abstains on.**
- Fewer than 2 of the 4 factor groups known → `band: "abstain"`, `score: null`, with `insufficient_history`.
- A PIN with fewer than 8 closed shipments: that factor is unknown, not zero.
- An unverified customer: past refusals and order history are not used (`unverified`). Customers are matched by verified id only, never by name or phone.
- Unresolved place labels (`place_unresolved`) or an unknown PIN prefix (`pin_prefix_unknown`): the check is skipped.
- `paymentMethod: "unknown"` is skipped, never treated as COD. Shipment rows that disagree are excluded (`source_conflict`). History older than 14 days is flagged `source_stale`.

**Open questions for the owner.**
- Are these weights reasonable for Palitu? They should be checked against a few months of the merchant's real RTO outcomes before anyone relies on the bands.
- Which customer identity counts as verified (OTP-verified passport, or saved customer record)?
- Should the prepaid nudge mention a benefit (for example free shipping)? The draft leaves that as a slot.
- Courier PIN serviceability and NDR history are not used yet.

## 12. Alteration and stitching tracker

**What it does.** Tracks customer-facing service jobs (blouse stitching, fall-pico, alterations, saree pre-pleating) linked to a sales order or line. It flags jobs as `overdue`, `at_risk` (the stage-duration estimate lands after the promise), `due_soon`, `stalled`, `no_promise_date`, `measurements_missing`, `ready_not_handed_over` or `promise_after_ship_by`. Each case has a staff follow-up list and, where useful, a customer update draft. It lists shipping orders that cannot ship until a linked job is done (`shipHolds`, advisory only).

**Inputs (proposed adapter contracts).**
- `alteration_requests` (migration 065): `sale_line_id`, `ready_by` → promised date, `measurements` → presence of a measurements reference, `status` (`not_started`, `in_progress`, `ready`), and the latest `status_history[].at` → `statusSince`.
- `sales_customer_custody`: `order_id`, `service_line_id`, `karigar_id` → tailor, and `stage`, mapped as received → `not_started`, with_karigar → `with_tailor`, ready → `ready`, handed_over → `delivered`. Custody has no promise-date column, so the promise comes from the order line or stays null.
- `OrderForService`: `sales_orders` plus the Order Operations fulfilment (shipping or collection), dispatch state and any ship-by date.

**Thresholds** (this agent's choice, not calibrated on real data):
- Remaining days to ready by kind and status (`SERVICE_STAGE_DAYS`): blouse stitching 7 / 5 / 4 / 2 (not started / with tailor / in progress / trial); fall-pico 3 / 2 / 1 / 1; alteration 4 / 3 / 2 / 1; pre-pleating 2 / 1 / 1 / 1.
- Due soon: promised within 2 days. Ready reminder: 3 days after ready. Stalled: more than 3 days not started, 7 with the tailor or in progress, 3 at trial.
- Measurements are required for blouse stitching and alterations.

**Abstains on.** Kind `other` has no stage durations, so at-risk is not computed (`stage_duration_unknown`). There is no at-risk or overdue without a valid promise date; the job asks for one instead. If the linked order is missing from the snapshot, the job still shows with `source_missing` and the draft uses a slot for the order reference. Orders with unknown fulfilment get no ship hold (`source_missing`). Instructions text is never read or echoed.

**Open questions.** Are the turnaround days right for Palitu's tailors? Should custody gain a promise-date column? Should a ship hold distinguish a job on the same line from one on another line of the order (both are listed now)?

## 13. COD cash calendar

**What it does.** For delivered COD shipments not yet remitted, it lays out when that cash usually arrives, per courier. It learns each courier's lag from past remittances in the same input: delivery date to the payout date of the completion that cleared the shipment's balance. It gives the median and spread, a date window per shipment, and a cumulative calendar ("by 22 Dec, between ₹2,200 and ₹4,200"). Shipments past the courier's usual lag are flagged `late`. The result is labelled `basis: "schedule_from_observed_lags"`, not a forecast.

**Inputs (proposed adapter contracts).**
- `DeliveredCodShipment`: Order Operations shipments with a COD `payment_method` and a verified delivered observation (AWB, courier account, delivery date, COD amount).
- `CourierRemittances`: the existing `cod_allocations` import rows (`CodAllocation`, the shape `readCodPayout` reads), grouped by the import's courier account, plus that account's latest report date.

Shipment state comes from the allocation rows. With no rows it is `not_remitted` and the outstanding amount is the COD collected. With only pending rows it is `courier_pending`. With a latest completion showing a positive awaiting balance it is `partly_remitted`, with the courier's awaiting amount outstanding. With a zero balance it is remitted and becomes a lag sample.

**Thresholds** (`COD_CALENDAR_CONFIG`; this agent's choice, not calibrated on real data): at least 8 fully remitted shipments per courier, delivered within the last 180 days. Window between the 25th and 75th percentile of lag (nearest rank). Late after the 90th percentile. Courier report stale after 7 days. Lags are calendar days, not business days.

**Abstains on.** A courier with fewer than 8 samples gets `status: "insufficient_history"`, no windows and no late flags, but still shows its outstanding total. A blank or disagreeing courier balance is `unverified` and is counted neither as paid nor as unpaid. A stale or missing report keeps the schedule but withholds late flags (`source_stale` / `source_missing`). The same AWB with different delivery facts is excluded (`source_conflict`), as are remittances dated before delivery. Unremitted amounts are gross COD, before courier deductions (`gross_before_deductions`).

**Open questions.** Does Palitu's courier pay on fixed weekdays? If so, a weekday cadence may describe it better than a lag. Should deductions be estimated from past remittances? They are not now, which avoids implying a net figure. Does one bank transfer ever cover several couriers' remittances? That is the same open question as in the Cash V2 sample.

## 14. Payment-claim matching

**What it does.** Staff type in the UTR or UPI reference, amount and date a customer quoted. This is staff entry; no message or screenshot is ever ingested. It checks the claim against imported bank credits (the existing `BankRow` shape from `parseCashFile("bank", …)`):

1. **Exact reference.** One bank credit with the same normalised reference and the same amount gives `verified`. A different amount gives `candidate` with `amount_mismatch`. Several credits with the reference give `candidate` with `reference_conflict`.
2. **Amount and date window.** Credits of the same amount from 1 day before to 3 days after the claimed date are listed as candidates (`isMatch: false`), never matches. Credits whose reference another claim quotes exactly are not offered.
3. **Not found yet.** When the bank data does not reach the end of the window, the claim is flagged `source_stale`; when coverage is unknown, `source_missing`.

A reference quoted on two different orders gives `duplicate_claim` on both, and neither is verified. A claim amount that differs from the order's balance due is flagged `amount_differs_from_due`. Each outcome has a staff note and a reply draft that shows only the last four characters of the reference. Every review carries `marksOrderPaid: false`: recording the payment stays in Sales.

**Reference rule.** After removing spaces and dashes and upper-casing: 8–35 letters or digits, with at least 6 digits. Anything else is `invalid_entry` and is not matched.

**Thresholds** (`PAYMENT_CLAIM_CONFIG`; this agent's choice): window −1 / +3 days, at most 5 candidates.

**Abstains on.** Invalid entries; conflicting statement rows (excluded, `source_conflict`); duplicate claims (never verified); window-only evidence (candidates only).

**Open questions.** Does Palitu's bank export carry the UPI RRN in the reference column, or only in the narration? Narration parsing is not built. Who resolves a duplicate claim, and where is that recorded? Should a re-entered claim for the same order be merged? It is not treated as a duplicate now.
