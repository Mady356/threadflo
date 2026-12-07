# Product & Stock Agent V1

This workstream starts from Phase 1 PR [#79](https://github.com/Mady356/threadflo/pull/79) at `05a88e5cfe4a776b8d59ba3776d6beea622a35cf`. INT-AGT-002 defines the Product & Stock role. INT-AGT-007 leaves authority with the domain services that own execution. The branch follows existing Intelligence navigation and uses the shared capability registry and existing canonical reports. The Advertising review request is a small case event with an empty authority list. It needs no Advertising branch, creative store, or advertising account.

## Merchant workflow

Open **Intelligence → Product & Stock**. Choose the store and stock location, then select one or more exact product-and-unit scopes. **Check stock** runs up to 12 selected scopes at one location and saves deduplicated cases. A single scope can also be inspected without creating a case. **Investigate evidence** compares the available deterministic options. Open **Calculations and source records** to see each formula, covered window, source identity, and coverage gap. The product link opens the Item Master. Sales visits and recorded purchases link to the same detail routes used by Intelligence.

Managers can approve, reject with a reason, dismiss, snooze for seven days, reopen, or resolve. A review rechecks the source and current case revision. If material evidence has changed, use **Check stock** and review the new recommendation. Decisions, prior recommendations, and later outcomes stay in the timeline. A new observation with unchanged evidence keeps the same case and revision. Cases with a new material basis can reopen, and a seven-day snooze suppresses changes until it expires.

For approved exposure or stock-risk cases, **Request Advertising review** saves product, exact variant, location, available units, timestamp, and the reason to review exposure. **Measure outcome** records subsequent evidence and retains the original prediction. In the fixture it verifies the recorded review request and observes later sales separately. When fresh evidence refreshes the same case, the latest comparable outcome adds a review note about prior overestimation, underestimation or missing coverage. The original forecast and merchant policy stay intact. A sale after a request does not establish its effect.

## Evidence and calculations

| Area | Definition and boundary |
| --- | --- |
| Identity | Exact Threadflo product and design IDs with separately selected SKU and recorded unit. Shopify uses an owner-reviewed account, variant and location tuple, plus an established catalogue-to-inventory-item link. Names and photos serve as evidence for investigation only. The product links to reviewed passport evidence when permitted. |
| Stock | Physical on hand sums in-stock, reserved and damaged rows when this scope has an operational balance. Available on hand requires positive in-stock units without reservation or condition holds. Production custody and dated purchase commitments stay separate. Shopify availability is a current, tracked channel observation with a two-day freshness limit. Conflict or missing mapping suppresses the number. |
| Age | Days since the oldest receipt still represented in available operational stock. A receipt date alone cannot prove continuous availability. |
| Recorded sales | Gross quantities are summed once per distinct recorded sale line, in one selected unit and authority. Returns are matched to the selected cohort where supported. Net units subtract those returns. Velocity is recorded gross divided by the covered calendar days. A branch bill without an exact location or line identity reduces coverage. Account-wide Shopify sales require explicit scope, and overlapping Threadflo and Shopify totals are never added. |
| Financials | Available recorded line and refund amounts stay in one currency and are expressed in minor units. Valuation requires reviewed currency and receipt-cost coverage. Gross margin, sell-through and turnover stay unavailable when reconciled per-sale cost, opening stock, or complete receipts are missing. |
| Demand | Forecast from the trailing 56 days of reviewed daily evidence. Require 28 classified days, at least 21 available days with sales, over half available, and a verified available observation within three days. Exclude unavailable and unclassified days and all observations that were late for the forecast origin. The mean available-day gross sales rate multiplied by the 1–30 day horizon is the point estimate. Current inventory balances never fill past dates. |
| Forecast validation | Rolling origin compares the 56-day rate with the trailing-seven-available-day rate. Evaluation uses only fully available, completed test windows of the same horizon. After 12 earlier settled errors, use rank `ceil(0.8 × (n+1))` of absolute error for a symmetric empirical range, bounded below by zero. Report MAE, signed bias and observed coverage. A separate diagnostic uses labelled availability and actual historical opening balances when both exist. Live risk compares present available balance with the range. There is no calibrated stockout probability. |
| Replenishment | Show a warning on a supported stock shortfall. Numeric quantities require a usable range, at least three observed delivery lead times, a complete dated incoming list, reviewed cost/currency, safety stock, order minimum and multiple. Consider expected demand plus safety minus current and horizon arrivals. Round positive shortfalls up to minimum and order multiple. Check the computed spend against the reviewed cap when present. Estimate the review date by finding the first projected daily balance at or below safety stock and subtracting the longest reviewed lead time. Dated arrivals are credited only as they fall due. |
| Slow and excess stock | The review defaults look for at least three available units, oldest receipt at least 45 days ago, and at most two recorded sales in the 56-day window. Managers can review placement, photography, variant mix and the next purchase. Excess also requires sufficient historical availability and stock above the upper forecast range. Missing margins make discount effects uncertain. |
| Later outcomes | Preserve original evidence. Record comparable later sales, availability, age and monetary observations only where covered. Evaluate the original forecast over its exact completed horizon when all days were available and measured. Supplier lead-time and causal effects stay unavailable without attributable evidence. |

Recorded online orders and stock reporting reuse the canonical reports. Physical records reuse the existing product, inventory, Sales and Purchase tables and the availability predicate used by slow/unsold reports. Production movements and current stock alone have no reliable per-day continuous sellability signal. V1 also leaves customer questions, unmet demand, exposure, return reasons, supplier reliability and matched margin unavailable when the scoped source is missing.

## Operator and future scheduling contract

Use the same Intelligence UI for manual runs. The same authenticated `POST /api/intelligence/product-stock` with `action: "monitor"` accepts up to 12 exact scopes belonging to one location. Each scope contains `entity`, `location`, `subject` and `unit`. The server derives the actor and rechecks Inventory and Sales permission. The remaining calls are scoped profile, case review and history. No scheduler is active. A future authorized job can call the same bounded server function after resolving a currently authorized merchant principal, with one location per batch, current permissions, and safe retries. The case uniqueness key and lock protect duplicate and concurrent runs.

The new application migration installs private tables and service-only RPCs. Browser roles have no direct table or RPC grant. The canonical installation stays separate. If a connected merchant is approved, use an independently authenticated `canon_report_reader` principal granted only that merchant's current business scope. Its server-only connection variable is `PRODUCT_STOCK_CANONICAL_DATABASE_URL`. A current consent check is required again when reading a stored case or event. Access failures withhold that evidence. The optional `INTELLIGENCE_PRODUCT_STOCK_MODEL_ENABLED=1` path makes one bounded existing structured provider call from explicit manager investigation. It receives only evidence aliases, date, source class, and enumerated investigation kinds. Its result is validated against deterministic options and authority. Leave the variable unset for deterministic use.

Owner-reviewed policy and evidence are seeded out of band in `product_stock_policies`. The entry keys a business, branch, location and exact subject, with per-field stock/sales authority and review timestamp. `reviewed_inputs` carries one exact unit, a bounded list of day observations with source record IDs and finality timestamps, and optional dated purchase commitments. `salesComplete` explicitly authorizes the reviewed day sales series for an account-wide channel forecast. `incomingComplete` certifies that the supplied list represents the outstanding commitments in this scope. Neither flag supplies missing records. Only the isolated fixture installs synthetic policy and data. There is no hosted scheduling, migration, store connection, or paid service in this workstream.

## Reproduce locally

Run with Node 22, installed workspace dependencies, Chromium from Playwright, and PostgreSQL 17 executables on `PATH`. The database harness reconstructs the schema in a disposable loopback cluster. Its browser authentication uses the repository's local owner fixture.

```sh
node --import tsx scripts/product-stock-forecast-tests.ts
env PATH="/opt/homebrew/opt/postgresql@17/bin:$PATH" node --import tsx scripts/product-stock-db-tests.mts --browser --regressions
node --import tsx scripts/intelligence-tests.ts
npm run test:intelligence:v4
npm run lint
npx tsc --noEmit --incremental false
npm run build
```

The cap fixture has exact Shopify mappings for Slate and Sand, with 37 versus 8 recorded units, an observed unavailable period, three available units and 12 committed units due in four days. It demonstrates a reviewed replenishment proposal and a saved Advertising stock-risk review request. The boutique uses design-first products and piece stock, with different receipt ages, matched returns, blocked stock and production custody. It demonstrates sparse-history abstention, a slow-stock review, a verified synthetic review request and a later recorded sale. The conflict fixture combines a bad mapping, incompatible current stock observations and subsequent source revocation.

The synthetic 14-day history returned a point estimate of 72.75 units and range 68.89–76.61. Across 119 fully available test origins, MAE was 2.00 units versus 6.13 for the trailing-seven-day baseline, with −0.11 units signed bias. Observed interval coverage was 87.2% over 94 origins. The opening-stock diagnostic had 3 true positives, 0 false positives, 119 true negatives and 13 false negatives over 135 labelled origins. These figures describe the authored fixture. Merchant accuracy, realized savings and revenue effects require real outcomes.

## Decisions before a hosted pilot

- Confirm availability and supplier evidence for the first merchant, including exact unit, source authority, order limits, verified costs, arrival dates and delivery history.
- Approve the application migration, and independently approve any canonical installation and its read-only, tenant-scoped principal. Assign an owner for merchant policy review and consumer rollout of the Advertising review requests.
- Confirm data policy for daily history, policy review, retention and deletion of saved case snapshots. Decide separately whether to enable model calls or recurring monitoring.
- Keep purchase execution with the existing Purchase workflow. A future proposal capable of drafting an order needs a separately reviewed domain capability. Transfers, pricing, storefront, fulfillment, campaign and payment execution remain owned by their domain services.
