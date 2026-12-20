# Production capabilities for the planners

**Status:** INT-AGT-008, build-for-review only. The owner asked for these on 20 Dec 2026. They are not part of the six approved agents and are not accepted scope. Each one is off: there is no route, worker, UI or schedule. Each is a pure, deterministic TypeScript function that reads a snapshot and proposes. None writes, sends, publishes or calls the network. Every result carries `authorizedActions: []`.

They extend the two planners:

- [Festive & season planner](./festive-planner.md): materials plan (9) and stock-aware ad calendar (17).
- [Karigar & production planner](./karigar-planner.md): fabric yield (6), dye lots (7) and karigar quality record (8).

Shared rules for all five:

- **Unknown is never zero.** `null` means not supplied. A row that needs it abstains with a reason code.
- **Quantities are integer thousandths.** Metres, kilograms and pieces are carried as integer thousandths internally, so there is no float drift. Money is not computed by any of the five.
- **Free text is data.** Names are stripped of control characters, cut to a fixed length and only echoed. Notes and reason texts are never read. Each capability has an injection test.
- **Fingerprints and revisions.** Proposals carry a stable `fingerprint` (same subject, same value) and a `revision` (changes when the evidence changes).
- **Thresholds are this agent's choice, not calibrated on real data.** Every threshold below is an explicit snapshot input. The fixture values are synthetic.
- **Data.** Synthetic fixtures only, under `fixtures/agents/<capability>/snapshot.json`, with fictional names and ids.
- **Helpers.** Shared helpers live in `lib/intelligence/planner-shared.ts`.

## Adapter contract (proposed)

Threadflo does not yet record several inputs these capabilities need. The table shows each input as a projection of existing records, and marks what is a **proposed new field**. No adapter is built. Snapshots are hand-made fixtures.

| Input                                    | Projection of                                                                                                                                                                  | Proposed new field                                         |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| Fabric on hand                           | `item_master` (`fabric`, `current_stock_quantity`, `default_unit` = m) less metres on open Production jobs (`Job.inputs[]`: quantity − used − unused − scrap − loss)           | fabric width (inches)                                      |
| Consumption per piece                    | none                                                                                                                                                                           | design × size × fabric metres, with the width measured for |
| Pending colour orders                    | dyer-stage work waiting to be issued (`ProductionJob.stage = "dyer"`, Production `Job.process`, metres from `Job.inputs[]`) joined to sales-order lines for buyer and set      | shade code, fabric base, set id, lot id on dyed outputs    |
| Vat capacity                             | none                                                                                                                                                                           | per dyer, metres per vat and the bases it takes            |
| QC outcomes                              | Job Receive lines: `Job.worker`, `Job.process`, `Output.accepted` (passed); held pieces resolved in `qc_records.resolution_status` (`sent_back` → rework, `rejected` → reject) | none (reason codes come from `qc_records.issue_type`)      |
| Production plan                          | Festive Planner `plans[]`: `quantity.toMake` and milestones                                                                                                                    | merchant's split of a category into designs and sizes      |
| Bill of materials                        | none                                                                                                                                                                           | design × size × material quantity, stage needed            |
| Materials stock and suppliers            | `item_master` (`current_stock_quantity`, `default_unit`, `supplier_id`)                                                                                                        | supplier lead time (days)                                  |
| Open purchase orders                     | `order_requests` with status `sent`, `accepted` or `partial`, joined to `order_items`; outstanding = ordered − received                                                        | expected date per line                                     |
| Sellable stock by design                 | `inventory_units` with `status = in_stock`, grouped by Threadflo variant                                                                                                       | none; the variant's verified one-to-one Shopify mapping    |
| Production readiness for the ad calendar | open Production jobs (`Job.outputs[]`: quantity − returned, `Job.due`) plus the Karigar Planner's `jobRisks[]`                                                                 | "confirmed" flag                                           |

## 6. Fabric yield

`lib/intelligence/karigar-planner/fabric-yield.ts` → `planFabricYield(snapshot)`.

**What it does.** For each design and size it works out how many pieces the fabric allows, if that design-size had the fabric to itself (`piecesIfAlone`). The calculation is:

- usable metres = on hand − committed, less the stated wastage %;
- pieces from each fabric = floor(usable ÷ metres per piece);
- `piecesIfAlone` is the smallest of these across the fabrics the design needs, and that fabric is `limitingFabricId`.

**Shared fabric.** When two or more design-sizes draw on one fabric, `contention[]` lists every claimant with its solo figure. It also gives the trade-off for each pair, for example "1 piece of D-101 (M) uses 3 m, the fabric for 1.2 pieces of D-102 (M)". `decision` is always `"merchant"`; the capability never splits fabric between designs. The merchant can state mixes (`mixes[]`), and each one is checked for feasibility per fabric, with the metres short.

**Inputs** (`fabric-yield-snapshot-v1`):

- `fabrics[]`: `metresOnHand`, `committedMetres` and `widthInches`.
- `consumption[]`: `designId`, `size`, `fabricId`, `metresPerPiece` and `forWidthInches`.
- `policy.wastagePct`: optional, 0 to 50. `null` means figures are before wastage, with a `wastage_not_stated` caveat.

**Abstains on:**

- `consumption_missing`, `invalid_consumption` and `duplicate_consumption`;
- `fabric_unknown`;
- `stock_unknown` and `committed_unknown`;
- `width_unknown`;
- `width_mismatch`. Consumption depends on the lay plan, so it is never rescaled from one width to another.

**Open questions:**

- Where should width and consumption be recorded: on the item master, or on a design spec?
- Should consumption be per size, or should there be a base size plus grading rules?
- Is a single wastage % per run right, or should it be per fabric?

## 7. Dye-lot planning and shade tracking

`lib/intelligence/karigar-planner/dye-lots.ts` → `planDyeLots(snapshot)`.

**What it does.** It groups pending colour orders into lots. A lot holds one shade code on one fabric base, and fits the largest vat that takes that base. Orders are taken earliest due first, by first fit.

- **Bundles.** A set's components (`setId`) and one wholesale buyer's orders (`buyerId`) for the same shade and base form a bundle. A bundle goes whole into one lot when it fits. It is split only when it is larger than a vat, and then it is flagged `set_split_across_lots` or `buyer_split_across_lots`.
- **Set components on different shades or bases.** When a set's components differ in shade or base, they cannot share a vat. This is flagged `set_components_differ_in_shade_or_base`.
- **Repeat orders.** A repeat order (`repeatOfLotId`) is served from the earlier lot (`from_prior_lot`) only when that lot has the same shade and base and enough dyed metres left. Otherwise it is flagged `shade_lot_mismatch_risk`, with the cause: `prior_lot_unknown`, `prior_lot_shade_or_base_differs`, `prior_lot_remaining_unknown` or `prior_lot_remaining_short`. A buyer's shade split across lots is also flagged `shade_lot_mismatch_risk`.
- **Oversized orders.** An order larger than any vat is split (`order_split_across_lots`).
- **Piece trace.** `pieces[]` traces each piece to its lot id, so later QC can follow a shade complaint back. A piece of a split order is `ambiguous_split`, with candidate lots. It is never guessed into one lot.

Lot ids are `DL-` plus 8 hex characters of the fingerprint, so they are stable while the shade, base and first order stay the same.

**Inputs** (`dye-lots-snapshot-v1`): `vats[]` (`capacityMetres` and `bases`), `orders[]` and `priorLots[]` (`remainingMetres`).

**Abstains on:** `shade_code_missing`, `fabric_base_missing`, `metres_invalid` and `no_vat_for_base`.

**Never reads:** order notes.

**Open questions:**

- How are shade codes named and owned? Is it the dyer's card, or the merchant's?
- Does a lot id need to be printed on the dyer's job slip?
- Should lots also respect dyer dates and vat turns per day? Those are not modelled. Lots are grouped, not scheduled.

## 8. Karigar quality record

`lib/intelligence/karigar-planner/karigar-quality.ts` → `recordKarigarQuality(snapshot)`.

**What it does.** For each karigar and skill, it adds up the pieces passed, sent for rework and rejected over the last `windowDays`. It reports `reworkRate` and `rejectRate` as shares of checked pieces, plus counts of each reason code.

- **Sample gate.** With fewer than `minJobs` distinct jobs, the record shows "Not enough jobs (n of m needed)" and no rate.
- **Planner signal.** `signal` marks each karigar-skill pair as `within_threshold`, `above_threshold` or `not_enough_jobs`, against `concernAboveRate` (the rework plus reject share).
- **Use in the Karigar Planner.** Pass `planKarigars(snapshot, { quality: signal })`. Candidates are ranked by:
  1. finishing by the need-by week;
  2. not `above_threshold`;
  3. headroom;
  4. on-time rate.

  "Not enough jobs" and "no record" never count against anyone. An above-threshold karigar is still proposed when no one else can finish in time. Each candidate shows its `quality` standing, and `why[]` says how quality was used. Without the option, the planner's behaviour and output are unchanged.

**Tone (documented rule).** These are recorded outcomes of work, not judgements of people.

- Records are listed alphabetically by karigar and skill, never sorted by rate.
- No output uses words such as best, worst, good, bad, poor, rank or score. A test checks this.
- The signal is a coarse threshold set by the merchant, not a league table.
- Nothing changes a rate, a payment or a karigar record.

**Inputs** (`karigar-quality-snapshot-v1`):

- `outcomes[]`: `jobId`, `karigarId`, `skill`, `checkedOn`, `passed`, `rework`, `rejected`, and `reasons[].code`. Reason `text` is never read.
- `policy`: `minJobs`, `windowDays` and `concernAboveRate`. Fixture values are 5, 180 and 0.15, which are this agent's choice, not calibrated.

**Abstains or leaves out:**

- outcomes with invalid counts, a missing check date, or a missing karigar or skill;
- duplicate outcomes;
- outcomes outside the window.

An invalid `minJobs` shows no rates. An invalid threshold turns the signal off.

**Open questions:**

- Should rework and reject be weighted differently?
- Should a rejected piece caused by fabric damage (not the karigar's work) be excluded? This needs a reviewed list of reason codes.
- Who may see these records? The proposal is the same `view_external_worker_ledger` permission as the planner.

## 9. Materials plan

`lib/intelligence/festive-planner/materials-plan.ts` → `planMaterials(snapshot)` and `planRowsFromFestive(festiveOutput, splits)`.

**What it does.**

- **Plan rows.** `planRowsFromFestive` turns Festive Planner plans into design and size rows. It uses the merchant's explicit split, which must add up to `quantity.toMake`, and copies the `dyeing_start` and `karigar_issue` milestones.
- **Explode.** `planMaterials` explodes the BOM (fabric, lining, thread, zari, dye, buttons, latkans) into quantities. An explicit per-line wastage % is applied.
- **Net.** It nets the requirement against stock and open POs **in date order**. At each need date, the cumulative requirement is compared with stock plus the POs expected by that date.
- **Purchase-by date.** The first short date, minus the supplier lead time, is `purchaseBy`. Its status is `on_track`, `at_risk` (within `atRiskBufferDays`), `too_late`, `covered` or `unknown`.
- **Undated POs.** Open POs with no expected date are shown (`openPoUndated`) but never counted as arriving.

**Never a purchase draft.** `purchase.draft` is disabled in `lib/intelligence/capabilities.ts`. The output reads it (`purchaseDraftEnabled: false`) and is a proposed list only. No draft, purchase order, order request or supplier message is created.

**Inputs** (`materials-plan-snapshot-v1`): `plan[]`, `bom[]`, `materials[]` (`onHand` and `leadTimeDays`), `openPurchaseOrders[]` and `policy.atRiskBufferDays`.

**Abstains on:**

- `bom_missing` (plan row), `bom_quantity_missing`, `bom_quantity_invalid` and `wastage_invalid`;
- `material_unknown` and `unit_mismatch`;
- `stock_unknown`, `lead_time_unknown` and `need_date_unknown`.

**Also flags:** `purchase_order_date_unknown`, `purchase_order_after_need_by` and `purchase_order_unit_mismatch`.

**Open questions:**

- Where would the BOM and supplier lead times be recorded?
- Should minimum order quantities and pack sizes round up the proposal? They are not modelled.
- Fabric that the dyer receives directly from the supplier changes the need stage. Which stage applies?

## 17. Stock-aware ad calendar

`lib/intelligence/festive-planner/ad-calendar.ts` → `planAdCalendar(snapshot)`.

**What it does.** For each Festive Planner plan (event × category), it walks 7-day weeks. The weeks start `leadWeeks` before `sellFrom`, or today if that is later, and run to `sellTo`. For each design in the category, each week, it counts units = sellable stock + confident production-ready quantity.

- **Sellable stock.** Only verified variants count. One Shopify variant maps to one Threadflo variant (INT-CORE-002); unverified variants are left out with a caveat and never pooled.
- **Confident production-ready quantity.** A job counts only if it is "confirmed", its `readyBy` is on or before the week's start, and it is not in the Karigar Planner's `atRiskJobIds`.

A design is listed under `mayPromote` only when its units reach `minPromotableUnits`. Otherwise it is under `hold`, with the reason and the figures, for example "4 sellable + 0 confidently production-ready = 4, below the floor of 10."

**Handoff, not a campaign.** `handoff` (`ad-calendar-handoff-v1`, `consumer: "advertising"`) lists `productId`, `eventId`, `promoteFrom`/`promoteTo`, `unitsAtStart` and a plain `objective` string. The objective fits the Advertising agent's strategy input, which takes a product and an objective (`researchStrategy(product, objective, …)` in `lib/intelligence/creative/director.ts`). The handoff has `campaignAuthority: "none"` and `spendAuthority: "none"`. It carries no creative, budget, audience or publication field, and the Advertising agent's own review and approval gates still apply.

**Inputs** (`ad-calendar-snapshot-v1`):

- `festive.plans[]` (the Festive Planner output as is);
- `designs[].variants[]` (`verified` and `sellable`);
- `production[]` and `atRiskJobIds`;
- `stockAsOf`;
- `policy`: `minPromotableUnits`, `leadWeeks` and `maxStockAgeDays`. Fixture values are 10, 2 and 2, which are this agent's choice, not calibrated.

**Abstains (holds) on:**

- `below_floor`;
- `stock_unknown`;
- `no_verified_variant`;
- `source_stale`: stock older than `maxStockAgeDays`, or of unknown age. Nothing is proposed.
- `floor_not_set`: no valid floor. Nothing is proposed.

**Open questions:**

- Should the floor be per category or per price band?
- Stock is a snapshot. Sales during a promotion will reduce it, so the calendar should be re-run weekly. Should it hold back stock already reserved for wholesale orders?
- Should Navratri-style day colours from the Festive Planner's `emphasis[]` influence which designs are listed? That is not done.

## What none of them do

- No demand forecast. `forecast.demand` stays disabled, and every quantity comes from merchant inputs or records.
- No profit or margin. `finance.profit` stays disabled, and no cost or price is computed.
- No purchase draft, production job, Job Receive, dyer issue, campaign, message or record write.
- No private messaging ingestion and no bots (INT-RESEARCH-07, INT-AGT-006).

## Limitations

- The adapters are not built. Every input shape above is a proposal, and real records may not map as cleanly.
- The Brain was not consulted directly from this build. The rules come from the owner's brief of 20 Dec 2026.
- Fixtures are synthetic and small. No figure has been checked against a real merchant's data.

## Reproduce

```bash
npm run -s test:agents:fabric-yield
npm run -s test:agents:dye-lots
npm run -s test:agents:karigar-quality
npm run -s test:agents:materials-plan
npm run -s test:agents:ad-calendar
```
