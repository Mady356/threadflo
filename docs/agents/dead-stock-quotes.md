# Dead-stock rescue and quotes for custom and bulk orders

**Status: build-for-review only (INT-AGT-008). Off. Not one of the six approved agents (INT-AGT-001–006).**
The owner asked for these two capabilities on 20 Dec 2026. They extend the [Costing & Pricing agent](costing-pricing.md) and use its cost per piece and floors. They use Product & Stock's slow-mover output. The [Returns & quality insight agent](returns-insight.md) is a sibling build on the same branch. This design was **not checked against the Threadflo Brain from this environment**. The Brain rules used come from a summary supplied by the coordinating session.

Both capabilities are pure, deterministic TypeScript. They read a snapshot and propose. They never write, send, publish or call the network. Every result carries `authorizedActions: []`. There is no route, worker, UI or schedule.

Thresholds marked **agent's choice** were picked by this agent. They are not calibrated on real data.

---

## 1. Dead-stock rescue

Module: `lib/intelligence/costing-pricing/dead-stock-rescue.ts` (`analyzeDeadStock`).
Fixture: `fixtures/agents/costing-pricing/dead-stock.json`.
Tests: `scripts/agents/dead-stock-rescue.test.ts` (`npm run test:agents:dead-stock-rescue`).

### What it does

For each slow or unsold variant, it proposes a **ranked** set of rescue options. Each option carries:

- the units it covers;
- a price per piece where one applies;
- cash recovered per piece and in total, or `null` when a figure is unknown;
- the explicit cost of the same units, and whether the cash covers it;
- reasons, unknowns and evidence references.

`finance.profit` is disabled. So the output shows **cash recovered next to explicit cost** and never a difference, a rate of return or the words profit or margin. A test scans the output for these words.

| Option                   | When it is offered                                                                                                                                                                                                                                   | Cash recovered per piece                                                                             |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `hold_for_festival`      | A festival in the input calendar shares an occasion with the design and starts within `festivalWindowDays`, or is under way.                                                                                                                         | Not stated. Sales during the festival are not forecast.                                              |
| `bundle_with_fast_mover` | A fast mover at the same location, with complete coverage and stock, is in a merchant category pair (e.g. saree + blouse) and colour pair (or a neutral colour). Only the slow variant is discounted, and only while it stays at or above the floor. | Discounted price minus the channel fee. The whole fixed fee is charged to the slow piece.            |
| `markdown`               | Retail price is known and GST-exclusive. Uses the smallest configured step at or above the floor, else "Markdown to floor".                                                                                                                          | Price minus the channel fee.                                                                         |
| `wholesale_lot`          | There are at least `minLotUnits` units and a listed buyer has bought this category. Buyers whose minimum lot is bigger than the stock are left out. Buyers are listed most recent first.                                                             | Listed GST-exclusive wholesale price, raised to cost if below it. `null` if unknown.                 |
| `rework_redye`           | The fabric base is explicitly `dyeable: true` **and** an explicit re-dye cost is given. Shows the new explicit cost and new floor, plus colours recorded selling in the same category (observed, not a forecast).                                    | Not stated. The sale price after re-dye is unknown.                                                  |
| `return_to_supplier`     | The purchase terms say `returnAllowed: true` and the return-by date has not passed.                                                                                                                                                                  | Credit minus restocking fee. `null` if the credit is not listed.                                     |
| `move_location`          | Another branch or channel recorded more sales of the **same variant** in the **same window**. Units are capped at what that location recorded selling.                                                                                               | Retail minus the destination channel fee minus the transfer cost. `null` if any of these is unknown. |

### Floor and cost

- The cost and floors come from Costing & Pricing output: `analyzeCosting(...).designs`, with `cost.perPieceMinor` and `floors[]`. That output can be passed straight in, and a test does this.
- The floor for a variant is the higher of:
  - its channel's floor (or the highest floor if the channel is unknown);
  - the explicit cost rounded up to a price point.
- No option prices a piece below the explicit cost.

### Ranking (agent's choice)

1. A fitting festival hold comes first.
2. Next come options with a known cash figure, ordered by cash recovered as a share of explicit cost, highest first.
3. Last come options whose cash figure is unknown, in a fixed order: return, move, wholesale, bundle, markdown, rework.

The ranking does not weigh speed of sale, effort or holding cost, because none of these are inputs.

### Inputs

`DeadStockSnapshot`:

- `policy`:
  - currency, price endings and channels (as in Costing & Pricing);
  - `markdownStepsPercent`;
  - `slowStock` (defaults to Product & Stock `REVIEW_POLICY`: 45 days, ≤2 sold, ≥3 available);
  - `festivalWindowDays` (default 60, **agent's choice**);
  - `staleAfterDays` (default 7, **agent's choice**);
  - `minLotUnits` (default 3, **agent's choice**);
  - `bundle` rules: category pairs, colour pairs, neutral colours and the slow-piece discount. These are merchant inputs; no defaults are built in.
- `costing`: Costing & Pricing designs.
- `items[]`, one per variant and location. Each has:
  - `productStock`, in the shape of the Product & Stock profile metrics and `slow_moving` case: `available`, `oldestAvailableDays`, `sold` (gross), `lastSaleAt`, `sellThroughPercent`, `salesCoverage`, `stockKnown`, `authority`, `window`, `asOf`. `sellThroughPercent` is usually `null` because Product & Stock leaves sell-through null until opening stock is verified. It is carried, not used;
  - `mapping`: the Shopify ↔ Threadflo variant mapping;
  - `price`, with its GST basis;
  - `fabric` (`dyeable`);
  - `reDye` cost;
  - `purchaseTerms`;
  - `otherLocations[]`;
  - category, colour and occasions;
  - `note`.
- `fastMovers[]`, `buyers[]` and `festivals[]`.

### Abstains (no options at all)

| Code                         | When                                                                                                                                             |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `cost_unknown`               | The Costing & Pricing cost is `null`, or the design is missing (`costing_design_missing`).                                                       |
| `stock_unverified`           | `stockKnown` is false or `available` is unknown. Unknown is not 0.                                                                               |
| `variant_mapping_unverified` | Shopify is the stock authority and the 1:1 variant mapping is not verified (INT-CORE-002).                                                       |
| `insufficient_history`       | Sales coverage is not complete, or the sold count is unknown.                                                                                    |
| `source_missing`             | The age of the oldest available stock is unknown.                                                                                                |
| `source_stale`               | The Product & Stock run is older than `staleAfterDays`.                                                                                          |
| `source_conflict`            | Product & Stock reported conflicts, the same variant and location appear twice with different data, costing rows disagree, or currencies differ. |
| `not_slow_by_thresholds`     | The evidence does not meet the slow-stock thresholds.                                                                                            |

Within a proposed item, a single option is skipped, with a caveat, when its own inputs are missing. Examples: no bundle rules, a re-dye cost missing, supplier terms unknown, or a return window closed.

### Guarantees

- Each variant is analysed on its own. Units are never pooled across variants (INT-CORE-002).
- Cases have a stable `id` (variant + location) and a `revision` that changes with the evidence.
- Merchant notes and buyer names are untrusted data. They are never echoed (there is an injection test). Buyers are referred to by id only.
- Staff contact buyers and suppliers themselves. Nothing is sent.

---

## 2. Quotes for custom and bulk orders

Module: `lib/intelligence/costing-pricing/quote-builder.ts` (`buildQuote`).
Fixture: `fixtures/agents/costing-pricing/quotes.json` (`bridal`, `bulk`).
Tests: `scripts/agents/quote-builder.test.ts` (`npm run test:agents:quote-builder`).

### What it does

It builds a staff-facing quote for bridal or custom work (`bridal_custom`) or for bulk wholesale (`bulk_wholesale`). The quote has:

- **Cost per piece**, from one of two bases:
  - Costing & Pricing's `perPieceMinor` (`cost.fromCosting`); or
  - explicit lines: fabric (metres × rate), work (embroidery or karigar piece rates), stitching, dyeing, finishing and packaging.

  Order-specific `extras` are always added. Each line is a value with a source or `notApplicable`. A missing line, or a piece rate of 0 (the job-record default), makes the cost unknown.

- **Shipping**, per order or per piece. It is passed through at cost and taxed as an incidental charge by the GST helper.
- **Price** at the stated `markupPercent`, rounded up to optional price endings.
- **Floor**: explicit cost × (1 + `floorPercentOverCost`%), rounded up. This is the brief's "margin floor", named as a floor over cost in the output because `finance.profit` is disabled. No price goes below it.
- **Quantity breaks** (`minQty`, `discountPercent`). The discounted price is rounded down to whole rupees. If it would fall below the floor, it is held at the floor (`clampedToFloor`), and the draft says "held at our minimum" instead of claiming the full discount.
- **Payment**: an advance % plus milestones, which must add up to 100%. Amounts are split so they add up exactly to the total.
- **Validity**: `asOf` + `validityDays`, using UTC date arithmetic.
- **GST**: computed by `calculateGst` in `lib/tax/gst.ts` from the item's **approved** tax profile (`TaxProfile`), the seller GSTIN and the place of supply.
  - No rate is hard-coded here.
  - For the apparel rule, `lib/tax` chooses the band from the per-piece value.
  - The intrastate or interstate split also comes from `lib/tax`.
- **Draft text**, in English, with an optional fixed Hindi line. Every unknown is a `[Staff to confirm] …` slot. Customer and request text is never echoed, so the greeting is always a slot. The draft ends: "Staff draft: review every figure before sharing. Nothing has been sent."

`sends: false` and `authorizedActions: []` are always set.

### Needs staff input (status `needs_staff_input`)

| Code                                                                  | When                                                                                                |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `cost_unknown`, plus `missing_<line>`                                 | Any cost line is missing, or the Costing & Pricing cost is null. No price, floor or total is given. |
| `shipping_unknown`                                                    | No shipping amount, and shipping is not marked not applicable.                                      |
| `markup_unset`                                                        | No markup is set.                                                                                   |
| `floor_unset`                                                         | No floor % is set. Explicit cost is then the hard minimum.                                          |
| `payment_terms_incomplete`                                            | The payment terms are missing or do not add up to 100%.                                             |
| `validity_unset`                                                      | No validity period is set.                                                                          |
| `gst_profile_missing`, `gst_profile_not_approved`, `gst_not_computed` | There is no approved tax profile, or the tax helper returned an issue (shown in caveats).           |
| `quantity_missing`, `currency_not_inr`                                | No valid quantity, or the quote is not in INR.                                                      |

### Open questions for the owner

1. **Ranking.** Should dead-stock ranking weigh speed or effort (for example, prefer returning stock to the supplier for very old stock) over cash share? Today it ranks by cash share only, after a festival hold.
2. **Festival window.** Is 60 days right, and should very old stock (for example, over a year) still be held for a festival?
3. **Bundle pricing.** Should bundles discount the pair rather than only the slow piece? That needs the fast mover's own floor.
4. **Wholesale lot.** Should the lot price default to Costing & Pricing's wholesale-at-target-markup when no wholesale price is listed? Today it is left for staff to confirm.
5. **Quote floor.** Which floor % applies to bridal work and which to bulk? Should karigar advances change the payment milestones?
6. **Hindi line.** Is a single fixed line enough, or should the whole draft be bilingual?
7. **Tax profiles.** Quotes for semi-stitched or set items depend on how tax profiles are reviewed for them in `lib/tax`.

### Limitations

- Neither capability has been run against real Palitu data. No read adapter exists.
- Holding cost, freight, transfer cost and return freight are only used when given explicitly. Otherwise they are listed as unknowns.
- Channel fees are a percentage of the GST-exclusive price, the same simplification as Costing & Pricing.
- Observed paces at other locations, and among fast movers, are labelled as observed. They are not forecasts (`forecast.demand` is disabled).

## Reproduce

```
npm run test:agents:dead-stock-rescue
npm run test:agents:quote-builder
node --import tsx lib/intelligence/costing-pricing/dead-stock-cli.ts fixtures/agents/costing-pricing/dead-stock.json
node --import tsx lib/intelligence/costing-pricing/quote-cli.ts fixtures/agents/costing-pricing/quotes.json bridal
node scripts/ci/fast-checks.mjs dead-stock
node scripts/ci/fast-checks.mjs quote-builder
```
