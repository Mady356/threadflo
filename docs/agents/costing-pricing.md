# Costing & pricing agent

**Status: build-for-review only (INT-AGT-008). Off. Not one of the six approved agents (INT-AGT-001–006).**
The founder asked for a first version in chat on 19 Dec 2026. This design was **not checked against the Threadflo Brain from this environment**. The Brain rules used here come from a summary supplied by the coordinating session:

- INT-AGT-007 and INT-AGT-002 (slow stock);
- the `finance.profit` capability, which is disabled;
- INT-EXP-002 (offer and bundle experiments);
- DEC-019 / DEC-025 (production);
- INT-AGT-004;
- MAP-001.

## Purpose

This agent builds a cost per piece for a design from explicit merchant inputs and shows where each line came from. From that cost it proposes:

- a price at the merchant's target markup, rounded to the merchant's price points;
- channel-fee-aware price floors;
- for slow stock, markdown or bundle proposals that never go below cost.

It only proposes. It never changes a price, a listing, a tax profile, a production rate or a Tally entry.

## Profit is not stated

`finance.profit` is disabled in `lib/intelligence/capabilities.ts` because cost allocation and returns treatment rules are not established. So the agent never reports profit, never states a margin as fact and never calls anything "profitable" (a test scans the whole output for these words).

The only derived figure is **contribution from listed costs**: price minus channel fee minus the listed cost lines. It always carries a caveat that costs not listed are not included. Target prices are labelled **"Price at target markup"**.

## Input snapshot

`Snapshot` in `lib/intelligence/costing-pricing/engine.ts`. Example: `fixtures/agents/costing-pricing/snapshot.json`. Amounts are integer minor units (paise).

### Per design

Every cost line must be **either a value with a source or `{ notApplicable: true, source }`**. An absent line is _missing_ and makes the cost **unknown**, never zero.

- `fabric`: `metres` × `rateMinorPerMetre` (for example from a purchase invoice).
- `dyeingPrinting`, `embellishment`, `trims`, `packaging`: each is `minorPerPiece`.
- `karigar.jobs[]`: `{ jobId, ownerAgreedRateMinor, karigarQuotedRateMinor?, receivedAt }`.
  - Assumed from `job_receive_records` (`supabase/migrations/005_business_native_documents.sql`): `owner_agreed_rate` and `karigar_quoted_rate`.
  - The owner-agreed rate of the latest received job is used.
  - A rate of `0` is that table's default, so it is treated as unknown.
  - Rates that vary across jobs raise an `input_conflict` review case.
  - A quoted rate that differs from the agreed rate is noted.
  - Production rules are not changed (DEC-019 / DEC-025).
- `overhead`: the merchant's stated `percentOfDirect`, or `perPieceMinor`.
- `gst`: `{ profileId, status, treatment, reference }`, as in the reviewed tax profile (`lib/tax/classification.ts` `TaxProfile`, loaded by `lib/server/item-tax-profiles.ts`).
  - This is **carried by reference only. GST is never computed or guessed.**
  - A missing or unapproved profile raises a `gst_unreviewed` review case.
- `priceBasis`: `gst_exclusive` | `gst_inclusive`.
  - Current-price comparisons are made only on a GST-exclusive basis. These are contribution, below-floor and markdown comparisons.
  - Otherwise they are withheld, because removing GST would require computing it.
- `prices`: current `retailMinor` and `wholesaleMinor`.
- `stock`: `{ available, oldestAvailableDays, soldInWindow, salesCoverage }` from Product & Stock.
- `note`: free text. Data only; never echoed.

### Policy

- `targetMarkupPercent` **or** `targetMultiple`. If both are set and disagree, no target price is proposed.
- `wholesaleMarkupPercent?`
- `priceEndings`: rupee endings, for example `[49, 99]`.
- `channels[]`: `{ id, feePercent, fixedFeeMinor }`, for example the Shopify payment fee.
- `slowStock?`: defaults to Product & Stock `REVIEW_POLICY` (`lib/intelligence/product-stock/profile.ts`).
- `markdownStepsPercent[]`
- `bundle?`: `{ pieces, discountPercent }`

## Output

Per design:

- `cost`:
  - `perPieceMinor`, which is `null` when any line is missing;
  - `lines[]`, each with `component`, `minor`, `status` (`known` / `not_applicable` / `missing`), `formula`, `sources` and `notes`;
  - `missing[]`.
- `floors[]`: per channel, `ceil((cost + fixed fee) ÷ (1 − fee%))`, rounded **up** to a price point. `null` when the cost is unknown.
- `proposals[]`:
  - `price_at_target_markup`: cost × factor, rounded up, and never below the highest floor;
  - `wholesale_at_target_markup`;
  - `markdown`;
  - `bundle`.
- `current[]`: for each channel, the fee, the contribution from listed costs and whether the price is below the floor.
- `slowStock`: `{ slow: true | false | null, basis }`.
  - Uses the Product & Stock `slow_moving` notion: at least `minSlowAvailable` available, at most `maxSlowSold` sold, oldest available at least `minSlowAge` days, and complete sales coverage.
  - Incomplete evidence gives `null`.
- `cases[]`: `cost_unknown` (blocked), `price_proposal`, `price_below_floor`, `slow_stock_proposal`, `gst_unreviewed` and `input_conflict`.
  - Each case has a stable `id` (a fingerprint of design and kind), a `revision` (a hash of the evidence), `reasonCodes`, `evidence` source references and `authorizedActions: []`.

### Markdown rule

1. Each step is applied to the current retail price and rounded **down** to a price point.
2. A step that falls below the floor is dropped. The floor is the highest of the channel floors and the cost rounded up.
3. If every step is dropped, one "Markdown to floor" proposal is offered.
4. A bundle is offered only if its per-piece price stays at or above the floor.
5. With an unknown cost, an unknown retail price or a non-exclusive price basis, no markdown or bundle is proposed.

Markdowns are never forecasts. `forecast.demand` is disabled.

## What it never does

- It never writes prices, listings, Shopify, tax profiles, production rates or Tally.
- It never posts inventory or sends messages.
- It never computes GST, and never fills a missing cost with zero.
- It never proposes a price below the listed cost.
- It never states profit, margin as fact or "profitable".
- It never interprets merchant notes.
- A design that appears twice with different inputs is not analysed. It is listed in `caveats`.

## Activation

Off. There is no route, worker, UI or schedule, and nothing reads live data. Activation would need all of the following:

- owner approval in the Brain to promote INT-AGT-008 for this agent;
- an approved cost allocation rule (so that "contribution from listed costs" is not mistaken for a full cost);
- a reviewed read adapter from purchase invoices, job receive records, tax profiles and Product & Stock;
- an env flag (exactly `"1"`, default off).

Any price change would go through the existing storefront workflow (INT-AGT-005, INT-CORE-001): preview, check, then publish with the merchant in control.

## Limitations and what was not verified

- The design was not checked against Brain decisions directly (not reachable from here).
- The engine takes per-piece inputs as given. It does not allocate fabric wastage or shrinkage, or batch-level dyeing, unless the merchant includes them.
- It does not adjust for returns or RTO cost. That is out of scope while `finance.profit` is disabled.
- It assumes a single currency. Fees are taken as a percentage of the GST-exclusive price, which is a simplification of real gateway fee bases.
- It has not been run against real Palitu data, and no adapter exists yet.

## Extensions: dead-stock rescue and quotes

Two capabilities build on this agent's cost per piece and floors. They are described in [dead-stock-quotes.md](dead-stock-quotes.md):

- **Dead-stock rescue** (`dead-stock-rescue.ts`): ranked rescue options for each slow or unsold variant, never below the explicit cost.
- **Quote builder** (`quote-builder.ts`): staff-facing quotes for bridal, custom and bulk orders, with a floor over cost and GST from the reviewed tax profile through `lib/tax`.

`channelFloor` and `feeFor` are exported from `engine.ts` for these modules.

## Reproduce

```
npm run test:agents:costing-pricing
node --import tsx lib/intelligence/costing-pricing/cli.ts fixtures/agents/costing-pricing/snapshot.json
node scripts/ci/fast-checks.mjs costing-pricing
```
