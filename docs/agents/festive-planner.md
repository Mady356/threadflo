# Festive & season planner

**Status:** INT-AGT-008, build-for-review only. Not one of the six approved agents (INT-AGT-001 to 006). The founder asked for a first version in chat on 19 Dec 2026. It is off: there is no route, worker, UI or schedule. Design, implementation and test evidence exist; nothing is deployed or run against merchant data.

## Purpose

Indian ethnic-wear demand follows festivals and wedding seasons. For each upcoming event and category, the planner works back from the first selling day to today:

> To sell from 10 Feb, sarees must be finished, checked and photographed by 6 Feb, back from karigars by 2 Feb, sent to karigars by 19 Jan, sent for dyeing by 12 Jan, with fabric ordered by 2 Jan.

Each date has a status: `on_track`, `at_risk` (within the at-risk buffer), `too_late` (before today), `unknown` (a lead time is missing) or `covered` (stock and open production already cover the merchant's target).

## Where it lives and why

- Engine: `lib/intelligence/festive-planner/engine.ts`, with types in `types.ts`
- Offline CLI: `lib/intelligence/festive-planner/cli.ts`

It is kept apart from `lib/intelligence/product-stock/`. That directory is the approved INT-AGT-002 agent, and an unapproved planner should not change its scope or tests. Business dates come from `lib/threadflo/business-calendar.ts` (`businessDateAt`, `addCalendarDays`): Asia/Kolkata unless the branch sets another zone.

## Inputs (snapshot `festive-planner-snapshot-v1`)

| Field                                           | Meaning                                                                                                                                                                                                                         |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `asOf`, `timezone`                              | Read instant. Today is its business date.                                                                                                                                                                                       |
| `policy.minHistoryDays`                         | Merchant-reviewed minimum of recorded days. `null` means not reviewed, so history cannot size a quantity.                                                                                                                       |
| `policy.atRiskBufferDays`, `policy.horizonDays` | At-risk window and planning horizon.                                                                                                                                                                                            |
| `calendar.events[]`                             | `id`, `name`, `regions`, `sellFrom`, `sellTo`, optional `colours[]` and `categories[]`. **Dates are data.** The engine has no built-in festival dates because lunar dates change every year. The shipped calendar is synthetic. |
| `leadTimes[]`                                   | One row per category: `fabricDays`, `dyeingDays`, `karigarDays`, `finishingDays` (finishing, quality check and photography). `null` means unknown; `0` means verified as not needed.                                            |
| `transit[]`                                     | Courier days for each region. The slowest region of an event decides.                                                                                                                                                           |
| `history[]`                                     | Last year's comparable window for each event and category: `from`, `to`, `recordedDays`, `unitsSold`.                                                                                                                           |
| `stock[]`, `openProduction[]`                   | Sellable stock and pending open production by category. `null` means not supplied (unknown), never zero.                                                                                                                        |
| `intents[]`                                     | Explicit merchant statements: `changePct` on history ("+20% on last Diwali") or `units`.                                                                                                                                        |

## Outputs

- `plans[]`, one per event and category, with `fingerprint` (stable for the event and category), `revision` (changes when the evidence changes), `milestones[]`, `status`, `quantity`, `reasons[]`, `evidence[]` (record IDs) and `authorizedActions: []`.
- `quantity.target` is either the merchant's units, or the recorded units × (1 + the merchant's %), rounded up. `quantity.toMake` is the target less sellable stock and pending open production. `assumptions[]` spells out each figure.
- `quantity` is `null`, with a reason, for: `no_merchant_intent`, `conflicting_intent`, `invalid_intent`, `insufficient_history` (comparable window incomplete or shorter than the reviewed minimum), `conflicting_history` or `min_history_not_reviewed`.
- `emphasis[]` gives colours and categories taken only from the calendar data.
- `excluded[]` lists events left out: `window_ended`, `beyond_horizon`, `invalid_dates` or `duplicate_event`.
- `caveats[]` covers missing or conflicting transit, invalid lead times, an unreviewed calendar, and open production due after the karigar-return date.

## What it never does

- It never produces a demand forecast. `forecast.demand` is disabled in `lib/intelligence/capabilities.ts` (INT-AGT-002), so every quantity is a plan from the merchant's stated assumption and recorded history.
- It never creates purchase orders or production jobs, and never writes, sends or posts anything (MAP-001). The plan stays a proposal.
- It never states profit or margin (`finance.profit` is disabled).
- It never treats calendar, intent or other source text as instructions (INT-AGT-007). Labels are stripped of control characters, length-limited and only echoed.

## Activation

Off. Activation would need owner approval, recorded in the Brain, of:

1. Promoting INT-AGT-008 beyond build-for-review.
2. The source of the season calendar and who reviews it each year.
3. Where lead times and the minimum-history policy are recorded.
4. A read-only surface, gated by an env flag that must be exactly `"1"`.

## Limitations and what was not verified

- **Not checked against the Brain directly.** The Brain (Google Drive) was not reachable from this build. The design follows a read-only summary taken on 19 Dec 2026: INT-AGT-002, INT-AGT-007, INT-AGT-008, DEC-019, MAP-001, and the `forecast.demand` and `finance.profit` gates.
- The planner does not know which milestones are already done (for example, fabric already bought). A past milestone reads `too_late` unless stock and open production cover the target.
- Categories are matched by case-insensitive label. There is no product-to-category mapping.
- Stage lead times are sequential. Overlapping stages (for example, dyeing part of a lot while karigars start) are not modelled.
- History is one comparable window per event and category. Multi-year blending is not done.
- Synthetic fixtures only. No real merchant data was used.

## Production capabilities built on this planner

Two further capabilities read this planner's output. Both are build-for-review and off. See [production capabilities](./production-capabilities.md) for inputs, thresholds and abstentions.

- **Materials plan** (`materials-plan.ts`). It explodes a merchant BOM over the plan's design split and stage dates, nets the result against stock and open POs, and proposes purchase-by dates. It is a proposed list only, because `purchase.draft` is disabled.
- **Stock-aware ad calendar** (`ad-calendar.ts`). It proposes, week by week, which designs Advertising may promote around each event. It never proposes a design below the configured stock floor, and its output is a handoff, not a campaign.

## Reproduce

```bash
npm run test:agents:festive-planner
node --import tsx lib/intelligence/festive-planner/cli.ts fixtures/agents/festive-planner/snapshot.json
```
