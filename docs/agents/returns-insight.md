# Returns & quality insight agent

**Status: build-for-review only (INT-AGT-008). Off. Not one of the six approved agents (INT-AGT-001–006).**
The founder asked for a first version in chat on 19 Dec 2026. Product feedback and return insights are kept as a native feature direction in INT-EXP-002. This design was **not checked against the Threadflo Brain from this environment**. The Brain rules used here come from a summary supplied by the coordinating session: INT-AGT-007, INT-RESEARCH-06, INT-EXP-002, INT-CORE-001/002, MAP-001.

## Purpose

This agent shows where returns cluster by design, colourway, size and channel, and why customers say they returned items. It then routes a review proposal to the owner who can act on it: size chart, listing (Listing Studio), production QC, supplier or fulfilment packaging. It only proposes. It never changes a listing, a size chart, stock, a refund or a production record.

## Three kinds of return, kept separate

| Kind                                        | What it is                                                                  | How it is used                                                                                                                          |
| ------------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Customer return (`kind: "customer_return"`) | A delivered item that a customer sent back                                  | Counted in the return rate. Its reason is clustered.                                                                                    |
| RTO (`kind: "rto"`)                         | The courier reports that the parcel is returning to origin without delivery | Counted separately as `rtoUnits` and in `rto`. **Never part of the customer return rate.** It always goes to the `courier_rto` cluster. |
| Inspection outcome (`inspection`)           | `passed` / `failed` / `repair` / `pending` / `not_inspected`                | Counted per row in `inspection`. Received returns with no outcome are listed as not saleable.                                           |

Courier NDR/RTO reasons are provider claims, not verified customer conduct (INT-RESEARCH-06). This holds even for a customer return reported by the courier (`source: "courier_report"`): its reason is kept as a provider claim (`providerClaim: true`) and never grouped with customer reasons. A courier-reported return is not saleable stock until it is physically received and passes QC (`rto.awaitingReceipt`, `rto.awaitingInspection`).

## Input snapshot

`Snapshot` in `lib/intelligence/returns-insight/engine.ts`. Example: `fixtures/agents/returns-insight/snapshot.json`.

- `business`, `asOf`, `window {from,to}`
- `salesCoverage` / `returnsCoverage`: `complete` | `partial` | `missing`
- `permissions?`: `{ sales, returns }`
- `sold[]`: `{ design, colourway|null, size|null, channel, sold: number|null, ref }`. `null` means unknown, which is different from a verified `0`.
- `returns[]`: `{ id, design, colourway, size, channel, quantity, kind, source, reasonCode?, text?, receipt, inspection, ref }`
  - `source`: `staff_entry` | `customer_text` | `courier_report` | `marketplace_report`
  - `receipt`: `received` | `in_transit` | `not_received` | `unknown`
- `policy?`: `minSample` (10), `adequateSample` (30), `minReasonCount` (3), `reviewShare` (0.3)

Assumed source shapes:

- `sales_returns` (`supabase/migrations/027_sales_workspace.sql`): `reason` text and `condition` (`Sellable` / `Repair` / `Damaged`). These map to `text` and `inspection` (`passed` / `repair` / `failed`).
- Order Operations dimensions `physical_return` (`rto`, `in_transit`, `received`, …) and `inspection` (`passed` / `failed`) in `lib/intelligence/order-operations/profile.ts`. These map to `kind` / `receipt` / `inspection`.
- Shiprocket `returns` / `ndr` datasets and Delhivery scans in `lib/research/adapters/`. These are always `source: "courier_report"`.

No adapter from those tables to this snapshot exists yet.

## Output

- `rates[]`: one row per level (`design`, `design_colourway`, `design_size`, `design_colourway_size`, `design_channel`). Each row has `soldUnits`, `customerReturnUnits`, `rtoUnits`, `rate`, a `denominator` string (for example "14 customer-returned / 70 sold"), `sample`, `rank`, `inspection` counts, `evidence` (sales cell and return record IDs) and `caveats`.
  - `sample`:
    - `insufficient` (fewer than `minSample` sold): the rate is **suppressed** (`null`) and never ranked.
    - `small`: ranked, with a caveat.
    - `adequate`: ranked.
    - `unknown`: sold units unknown or conflicting, or more returns than sales. The rate is withheld.
  - With partial coverage nothing is ranked.
- `clusters[]`: units and return IDs per reason cluster. Provider claims are kept apart.
- `cases[]`: `return_reason_pattern` proposals. Each case has a stable `id` (a fingerprint of level, subject and cluster) and a `revision` (a hash of the evidence), so re-running on the same input is idempotent and changed evidence produces a new revision.
  - Each case also has: `status`, `owner`, `message`, `proposal`, `counts` (citing / customer-returned / sold / inspection-failed), `reasonCodes`, `evidence`, `caveats` and `authorizedActions: []`.
  - Status is `proposed` only when the sample is adequate and coverage is complete. Otherwise it is `review`.
  - When two levels cite exactly the same returns for one reason, only the more specific case is kept.
- `rto`, `awaitingInspection`, `unmatchedReturns`, `excluded` (conflicting duplicates, invalid quantity, kind or inspection), `caveats` and `authorizedActions: []`.

### Reason taxonomy (deterministic, `taxonomy.ts`)

The clusters are:

- `size_runs_small`
- `size_runs_large`
- `colour_differs_from_photo`
- `fabric_feel`
- `stitching_defect`
- `damaged_in_transit`
- `changed_mind`
- `courier_rto`
- `unclassified`

A recognised `reasonCode` wins over free text. Otherwise the text is capped at 500 characters, lower-cased and matched against fixed English and Hinglish phrases (for example "chota", "tight", "shade"). Phrases are checked in a fixed order, and each matched phrase is blanked before the next cluster is checked: "parcel torn" counts as transit damage, and "loose thread" counts as a defect rather than a fit issue.

### Routing

| Cluster                   | Owner                      | Levels where a pattern can be raised          |
| ------------------------- | -------------------------- | --------------------------------------------- |
| runs small / large        | `size_chart`               | design × size, design × colourway × size      |
| colour differs from photo | `listing` (Listing Studio) | design × colourway, design × colourway × size |
| fabric / feel             | `supplier`                 | design, design × colourway                    |
| stitching / defect        | `production_qc`            | design, design × colourway, design × size     |
| damaged in transit        | `fulfilment` (packaging)   | design                                        |
| changed mind              | none (informational)       | design                                        |

A pattern needs all of the following:

- a usable rate (at least `minSample` sold);
- at least `minReasonCount` units citing the reason;
- a share of at least `reviewShare` of that row's customer-returned units.

## What it never does

- It never writes a merchant record. That includes listings, size charts, stock, refunds, production jobs, Shopify and Tally.
- It never sends messages or edits the Brain or HQ.
- It never echoes return free text. Reason text is matched only against fixed phrases, and the output cites return IDs.
- It never makes causal claims ("association only" is attached to every case) and never makes profit claims.
- It never treats RTO or courier text as customer conduct, and never treats a courier return as saleable.
- It never ranks tiny samples, and never turns unknown into zero.

## Activation

Off. There is no route, worker, UI or schedule, and nothing reads live data. Activation would need all of the following:

- owner approval recorded in the Brain to promote INT-AGT-008 for this agent;
- a reviewed read adapter from `sales_returns`, Order Operations and courier observations into the snapshot, permission-scoped per INT-AGT-007;
- an env flag (exactly `"1"`, default off);
- review of the thresholds and the phrase list against real Palitu return text.

## Limitations and what was not verified

- The design was not checked against Brain decisions directly (not reachable from here).
- The keyword taxonomy is shallow. Negation ("not too small") and mixed reasons are not understood. Classification is a review aid, not a verdict.
- `sales_returns.reason` is a single free-text field today. Structured reason codes are assumed to be optional.
- Sold cohorts and returns are matched by exact design / colourway / size / channel. Returns with no matching sales cell are excluded from rates and listed.
- Returns in the window may relate to sales from before the window. The window is applied by the caller.
- Thresholds are placeholders, not reviewed policy.

## Reproduce

```
npm run test:agents:returns-insight
node --import tsx lib/intelligence/returns-insight/cli.ts fixtures/agents/returns-insight/snapshot.json
node scripts/ci/fast-checks.mjs returns-insight
```

## Related

Slow or unsold stock rescue options and quotes for custom and bulk orders are described in [dead-stock-quotes.md](dead-stock-quotes.md). They build on the [Costing & Pricing agent](costing-pricing.md).
